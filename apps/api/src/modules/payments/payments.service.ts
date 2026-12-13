import crypto from 'crypto';
import { prisma, Prisma, runWithHospital, runAsSystem } from '@chikitsaalye/database';
import { currentHospitalSettings, getHospitalSettings } from '../../services/hospital-settings.js';
import { env } from '@chikitsaalye/config';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ServiceUnavailableError, UnauthorizedError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { statusFor } from '../billing/billing.service.js';

/** Deep link the app listens for when the payment page finishes. */
export const APP_RETURN_URL = 'chikitsaalye://payment-result';
const LINK_TTL_MIN = 30;

const baseUrl = () => env.PUBLIC_BASE_URL || env.API_URL;
const rupees = (d: Prisma.Decimal | number) => Number(d);
const hmac = (secret: string, data: string) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function safeEqualHex(a: string, b: string) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

export interface PaymentStatus {
  appointmentId: string;
  required: boolean;
  amount: number;
  currency: 'INR';
  status: 'NOT_REQUIRED' | 'UNPAID' | 'PAID';
  invoiceNumber: string | null;
  receiptNumber: string | null;
  paidAt: string | null;
}

export class PaymentsService {
  /** Online payment is set per hospital (Admin > Hospitals); this is the current request's hospital. */
  async isEnabled() {
    return (await currentHospitalSettings()).payment.provider !== 'none';
  }

  /** Finds a payment link's attempt across hospitals (gateway calls carry no login) and its hospital. */
  private async attemptByLink(linkId: string) {
    return runAsSystem(() => prisma.onlinePaymentAttempt.findUnique({ where: { providerLinkId: linkId }, include: { invoice: true } }));
  }

  private async appointmentForPatient(appointmentId: string, patientId: string) {
    const appt = await prisma.appointment.findFirst({
      where: { id: appointmentId, patientId },
      include: { doctor: { include: { staffProfile: true } }, invoice: { include: { payments: true } }, patient: true },
    });
    if (!appt) throw new NotFoundError('Appointment not found');
    return appt;
  }

  async status(appointmentId: string, patientId: string): Promise<PaymentStatus> {
    const appt = await this.appointmentForPatient(appointmentId, patientId);
    const fee = rupees(appt.doctor.consultationFee);
    const inv = appt.invoice;
    const paid = inv?.status === 'PAID';
    return {
      appointmentId,
      required: fee > 0,
      amount: inv ? rupees(inv.payableAmount) : fee,
      currency: 'INR',
      status: fee <= 0 ? 'NOT_REQUIRED' : paid ? 'PAID' : 'UNPAID',
      invoiceNumber: inv?.invoiceNumber ?? null,
      receiptNumber: paid ? inv!.payments[0]?.receiptNumber ?? null : null,
      paidAt: paid ? inv!.payments[0]?.paidAt.toISOString() ?? null : null,
    };
  }

  /** Creates (or reuses) the consultation-fee invoice and a payment link for it. */
  async startPayment(appointmentId: string, patientId: string, auth?: AuthContext) {
    if (!(await this.isEnabled())) throw new ServiceUnavailableError('Online payment is not available. Please pay at the hospital counter.');
    const appt = await this.appointmentForPatient(appointmentId, patientId);
    if (appt.status === 'CANCELLED' || appt.status === 'NO_SHOW') throw new ConflictError('This appointment is not active');
    const fee = rupees(appt.doctor.consultationFee);
    if (fee <= 0) throw new ValidationError('There is no fee for this consultation');
    if (appt.invoice?.status === 'PAID') throw new ConflictError('This appointment is already paid');

    const invoice =
      appt.invoice ??
      (await prisma.$transaction(async (tx) => {
        const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('invoice_number_seq') AS seq`;
        return tx.invoice.create({
          data: {
            invoiceNumber: `INV-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
            patientId,
            appointmentId,
            totalAmount: fee,
            payableAmount: fee,
            items: { create: [{ serviceName: `OPD consultation — ${appt.doctor.staffProfile.displayName || 'Doctor'}`, tariffCode: 'OPD-CONSULT', unitPrice: fee, quantity: 1, totalPrice: fee, source: 'CONSULTATION', sourceRefId: appointmentId }] },
          },
          include: { payments: true },
        });
      }));

    return this.startInvoicePayment(invoice.id, patientId, auth);
  }

  /** Payment link for the outstanding balance of any of the patient's bills. */
  async startInvoicePayment(invoiceId: string, patientId: string, auth?: AuthContext) {
    if (!(await this.isEnabled())) throw new ServiceUnavailableError('Online payment is not available. Please pay at the hospital counter.');
    const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, patientId }, include: { patient: true } });
    if (!invoice) throw new NotFoundError('Bill not found');
    if (invoice.status === 'CANCELLED') throw new ConflictError('This bill is cancelled');
    const due = Math.round((rupees(invoice.payableAmount) - (rupees(invoice.paidAmount) - rupees(invoice.refundedAmount))) * 100) / 100;
    if (due <= 0) throw new ConflictError('This bill is already paid');

    // Reuse a still-valid link for the same amount so repeated taps do not create duplicates.
    const live = await prisma.onlinePaymentAttempt.findFirst({
      where: { invoiceId: invoice.id, status: 'CREATED', amount: due, expiresAt: { gt: new Date(Date.now() + 5 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (live) return { paymentUrl: live.paymentUrl, invoiceNumber: invoice.invoiceNumber, amount: due, returnUrl: APP_RETURN_URL };

    const expiresAt = new Date(Date.now() + LINK_TTL_MIN * 60 * 1000);
    const amountPaise = Math.round(due * 100);
    const pay = (await currentHospitalSettings()).payment;
    let link: { id: string; url: string };
    if (pay.provider === 'razorpay') {
      if (!pay.keyId || !pay.keySecret) throw new ServiceUnavailableError('Online payment is not set up for this hospital. Please pay at the counter.');
      const res = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Basic ${Buffer.from(`${pay.keyId}:${pay.keySecret}`).toString('base64')}`,
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          reference_id: invoice.id,
          description: `${invoice.invoiceNumber} hospital bill`,
          customer: { name: `${invoice.patient.firstName} ${invoice.patient.lastName}` },
          notify: { sms: false, email: false },
          reminder_enable: false,
          callback_url: `${baseUrl()}/api/v1/payments/razorpay/callback`,
          callback_method: 'get',
          expire_by: Math.floor(expiresAt.getTime() / 1000),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
      if (!res.ok || !body.id || !body.short_url) {
        console.error('[Payments] Razorpay rejected payment link:', res.status, body.error?.description);
        throw new ServiceUnavailableError('The payment service is unavailable. Please try again or pay at the counter.');
      }
      link = { id: body.id, url: body.short_url };
    } else {
      if (env.NODE_ENV === 'production') throw new ServiceUnavailableError('Online payment is not available. Please pay at the hospital counter.');
      const id = `mock_${crypto.randomUUID()}`;
      link = { id, url: `${baseUrl()}/api/v1/payments/mock/${id}` };
    }

    await prisma.onlinePaymentAttempt.create({
      data: { invoiceId: invoice.id, provider: pay.provider, providerLinkId: link.id, paymentUrl: link.url, amount: due, expiresAt },
    });
    await auditService.logEvent({
      actor: { id: auth?.userId || 'system', type: 'PATIENT' },
      action: 'PAYMENT_LINK_CREATED',
      resource: 'Invoice',
      resourceId: invoice.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { invoiceNumber: invoice.invoiceNumber, amount: due, provider: pay.provider },
    });
    return { paymentUrl: link.url, invoiceNumber: invoice.invoiceNumber, amount: due, returnUrl: APP_RETURN_URL };
  }

  /**
   * Records a confirmed gateway payment exactly once (the webhook and the browser callback may
   * both arrive). Amount must match the invoice.
   */
  async recordPaid(linkId: string, paymentId: string, amountPaise: number, method: string, requestId = 'req_unknown') {
    const attempt = await this.attemptByLink(linkId);
    if (!attempt) throw new NotFoundError('Unknown payment link');
    // Everything below is written in the hospital the bill belongs to.
    return runWithHospital(attempt.hospitalId, () => this.recordPaidIn(attempt, paymentId, amountPaise, method, requestId));
  }

  private async recordPaidIn(
    attempt: NonNullable<Awaited<ReturnType<PaymentsService['attemptByLink']>>>,
    paymentId: string,
    amountPaise: number,
    method: string,
    requestId: string
  ) {
    const expected = Math.round(rupees(attempt.amount) * 100);
    if (amountPaise !== expected) {
      await auditService.logEvent({
        actor: { id: 'payment-gateway', type: 'INTEGRATION' },
        action: 'PAYMENT_AMOUNT_MISMATCH',
        resource: 'Invoice',
        resourceId: attempt.invoiceId,
        requestId,
        metadata: { expectedPaise: expected, receivedPaise: amountPaise, paymentId },
      });
      throw new ValidationError('Paid amount does not match the invoice');
    }

    const recorded = await prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({ where: { transactionReference: paymentId } });
      if (existing) return null; // already recorded
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('receipt_number_seq') AS seq`;
      const receipt = await tx.paymentTransaction.create({
        data: {
          receiptNumber: `REC-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          invoiceId: attempt.invoiceId,
          amount: attempt.amount,
          paymentMethod: `ONLINE_${method.toUpperCase()}`,
          transactionReference: paymentId,
          collectedById: 'payment-gateway',
        },
      });
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: attempt.invoiceId } });
      const paid = rupees(inv.paidAmount) + rupees(attempt.amount);
      await tx.invoice.update({
        where: { id: attempt.invoiceId },
        data: { paidAmount: paid, status: statusFor(rupees(inv.payableAmount), paid, rupees(inv.refundedAmount), inv.status) },
      });
      await tx.onlinePaymentAttempt.update({ where: { id: attempt.id }, data: { status: 'PAID', providerPaymentId: paymentId, paidAt: new Date() } });
      return receipt;
    });
    if (recorded) {
      await auditService.logEvent({
        actor: { id: 'payment-gateway', type: 'INTEGRATION' },
        action: 'PAYMENT_RECEIVED',
        resource: 'Invoice',
        resourceId: attempt.invoiceId,
        requestId,
        metadata: { receiptNumber: recorded.receiptNumber, amount: rupees(recorded.amount), method },
      });
      await notify(
        { patientId: attempt.invoice.patientId },
        {
          kind: 'APPOINTMENT_BOOKED',
          title: 'Payment received',
          body: `Receipt ${recorded.receiptNumber} for ₹${rupees(recorded.amount)}.`,
          data: { appointmentId: attempt.invoice.appointmentId },
        }
      );
    }
    return recorded;
  }

  /** Razorpay webhook: signature is HMAC-SHA256 of the raw body with the webhook secret. */
  async handleRazorpayWebhook(rawBody: Buffer, signature: string | undefined, requestId: string) {
    // Each hospital has its own Razorpay account and webhook secret. The body is parsed only to find
    // which hospital's secret to check; nothing in it is used until the signature verifies.
    let event: {
      event: string;
      payload?: {
        payment_link?: { entity?: { id: string } };
        payment?: { entity?: { id: string; amount: number; method?: string; status?: string } };
      };
    };
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new UnauthorizedError('Invalid webhook signature');
    }
    const linkId = event.payload?.payment_link?.entity?.id;
    const attempt = linkId ? await this.attemptByLink(linkId) : null;
    const secrets = attempt
      ? [(await getHospitalSettings(attempt.hospitalId)).payment.webhookSecret]
      : [env.RAZORPAY_WEBHOOK_SECRET ?? null]; // events for links we do not know: home account only
    const valid = Boolean(signature) && secrets.some((s) => s && safeEqualHex(hmac(s, rawBody.toString('utf8')), signature!));
    if (!valid) throw new UnauthorizedError('Invalid webhook signature');
    if (event.event !== 'payment_link.paid') return { ignored: event.event };
    const link = event.payload?.payment_link?.entity;
    const pay = event.payload?.payment?.entity;
    if (!link || !pay) throw new ValidationError('Malformed webhook');
    await this.recordPaid(link.id, pay.id, pay.amount, pay.method || 'razorpay', requestId);
    return { ok: true };
  }

  /**
   * Browser return from Razorpay. Signature = HMAC(key_secret, "linkId|referenceId|status|paymentId").
   * Recording here makes the app update immediately; the webhook stays the source of truth.
   */
  async handleRazorpayCallback(q: Record<string, string | undefined>, requestId: string): Promise<'paid' | 'failed'> {
    const { razorpay_payment_id: pid, razorpay_payment_link_id: lid, razorpay_payment_link_reference_id: ref, razorpay_payment_link_status: st, razorpay_signature: sig } = q;
    if (!pid || !lid || !ref || !st || !sig) return 'failed';
    const attempt = await this.attemptByLink(lid);
    if (!attempt || attempt.invoiceId !== ref) return 'failed';
    const keySecret = (await getHospitalSettings(attempt.hospitalId)).payment.keySecret;
    if (!keySecret || !safeEqualHex(hmac(keySecret, `${lid}|${ref}|${st}|${pid}`), sig)) return 'failed';
    if (st !== 'paid') return 'failed';
    await this.recordPaid(lid, pid, Math.round(rupees(attempt.amount) * 100), 'razorpay', requestId);
    return 'paid';
  }

  /** Development/test only: simulates the gateway marking a link as paid. */
  async mockPay(linkId: string, requestId: string) {
    if (env.NODE_ENV === 'production') throw new NotFoundError('Not found');
    const attempt = await this.attemptByLink(linkId);
    if (!attempt || attempt.provider !== 'mock') throw new NotFoundError('Unknown payment link');
    await this.recordPaid(linkId, `pay_mock_${crypto.randomUUID().slice(0, 12)}`, Math.round(rupees(attempt.amount) * 100), 'mock', requestId);
  }
}

export const paymentsService = new PaymentsService();
