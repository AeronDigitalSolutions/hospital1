import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { hasPermission } from '@chikitsaalye/auth';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { dateOnly, localDate, localDateTimeToInstant, addDays } from '../../lib/facility-time.js';

export type ChargeSource = 'CONSULTATION' | 'LAB' | 'RADIOLOGY' | 'PHARMACY' | 'SERVICE';

export interface Charge {
  source: ChargeSource;
  sourceRefId: string;
  description: string;
  date: string;
  unitPrice: number;
  schemePrice: number | null;
  quantity: number;
  tariffCode: string | null;
  /** false when no tariff exists: the hospital must set a price before it can be billed. */
  priced: boolean;
}

const money = (n: number) => Math.round(n * 100) / 100;
const dec = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });

const invoiceInclude = {
  items: { orderBy: { serviceName: 'asc' } },
  payments: { orderBy: { paidAt: 'asc' } },
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true } },
} satisfies Prisma.InvoiceInclude;
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

export function toInvoiceDto(inv: InvoiceRow, options: { patientView?: boolean } = {}) {
  const paid = dec(inv.paidAmount);
  const refunded = dec(inv.refundedAmount);
  const payable = dec(inv.payableAmount);
  const net = money(paid - refunded);
  const p = inv.patient;
  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    status: inv.status,
    createdAt: inv.createdAt.toISOString(),
    patient: { id: p.id, uhid: p.uhid, name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ') },
    items: inv.items.map((i) => ({
      id: i.id,
      description: i.serviceName,
      source: i.source,
      quantity: i.quantity,
      unitPrice: dec(i.unitPrice),
      total: dec(i.totalPrice),
    })),
    totalAmount: dec(inv.totalAmount),
    discountAmount: dec(inv.discountAmount),
    discountReason: options.patientView ? undefined : inv.discountReason,
    schemeCode: inv.schemeCode,
    schemeCoveredAmount: dec(inv.schemeCoveredAmount),
    payableAmount: payable,
    paidAmount: paid,
    refundedAmount: refunded,
    balanceDue: inv.status === 'CANCELLED' ? 0 : Math.max(0, money(payable - net)),
    refundDue: Math.max(0, money(net - (inv.status === 'CANCELLED' ? 0 : payable))),
    payments: inv.payments.map((t) => ({
      receiptNumber: t.receiptNumber,
      type: t.type,
      amount: dec(t.amount),
      method: t.paymentMethod,
      reference: options.patientView ? undefined : t.transactionReference,
      paidAt: t.paidAt.toISOString(),
    })),
    cancelledAt: inv.cancelledAt?.toISOString() ?? null,
    cancelReason: inv.cancelReason,
  };
}
export type InvoiceDto = ReturnType<typeof toInvoiceDto>;

/** Status from the money actually received net of refunds. */
export function statusFor(payable: number, paid: number, refunded: number, current: string) {
  if (current === 'CANCELLED') return 'CANCELLED';
  const net = paid - refunded;
  if (net >= payable - 0.005) return 'PAID';
  if (net > 0) return 'PARTIALLY_PAID';
  return 'PENDING';
}

async function nextNumber(tx: Prisma.TransactionClient, seq: 'invoice_number_seq' | 'receipt_number_seq', prefix: string) {
  const rows = await tx.$queryRawUnsafe<{ seq: bigint }[]>(`SELECT nextval('${seq}') AS seq`);
  return `${prefix}-${new Date().getFullYear()}-${String(Number(rows[0].seq)).padStart(6, '0')}`;
}

/**
 * Current prices of an investigation from the tariff master: the STANDARD rate, and the lowest
 * scheme rate (rows whose rateType is not STANDARD), if any.
 */
/** Catalogue service whose tariff prices the emergency evaluation charge. */
export const ER_SERVICE_ID = 'srv-emr-tri';
/** Catalogue service whose tariff prices anaesthesia for an operation (not charged for local anaesthesia). */
export const ANAESTHESIA_SERVICE_ID = 'srv-ot-anaes';

async function tariffForService(serviceId: string) {
  return tariffWhere({ serviceId });
}

async function tariffFor(investigationId: string | null) {
  if (!investigationId) return null;
  return tariffWhere({ investigationId });
}

async function tariffWhere(link: { investigationId?: string; serviceId?: string; procedureId?: string }) {
  const now = new Date();
  const rows = await prisma.tariffMaster.findMany({
    where: { ...link, isActive: true, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
    orderBy: { effectiveFrom: 'desc' },
  });
  const standard = rows.find((r) => r.rateType === 'STANDARD') ?? rows[0];
  if (!standard) return null;
  const schemeRates = rows.filter((r) => r.rateType !== 'STANDARD' && dec(r.schemePrice) > 0).map((r) => dec(r.schemePrice));
  return { code: standard.code, standardPrice: dec(standard.standardPrice), schemePrice: schemeRates.length ? Math.min(...schemeRates) : null };
}

export class BillingService {
  /** Everything chargeable for a patient that is not on any invoice yet. */
  async unbilledCharges(patientId: string, filter: { encounterId?: string | string[] } = {}): Promise<Charge[]> {
    // One encounter, or several (an inpatient stay plus the emergency visit it came from).
    const encIds = filter.encounterId === undefined ? null : Array.isArray(filter.encounterId) ? filter.encounterId : [filter.encounterId];
    const encWhere = encIds ? { encounterId: { in: encIds } } : {};
    const billed = new Set(
      (
        await prisma.invoiceItem.findMany({
          where: { invoice: { patientId }, sourceRefId: { not: null } },
          select: { source: true, sourceRefId: true },
        })
      ).map((b) => `${b.source}:${b.sourceRefId}`)
    );
    const charges: Charge[] = [];

    // Consultations: completed or in-progress visits booked through an appointment.
    const appts = encIds ? [] : await prisma.appointment.findMany({
      where: { patientId, status: { in: ['CHECKED_IN', 'IN_CONSULTATION', 'COMPLETED'] }, invoice: null },
      include: { doctor: { include: { staffProfile: true } } },
    });
    for (const a of appts) {
      if (billed.has(`CONSULTATION:${a.id}`)) continue;
      const fee = dec(a.doctor.consultationFee);
      charges.push({
        source: 'CONSULTATION',
        sourceRefId: a.id,
        description: `OPD consultation — ${a.doctor.staffProfile.displayName || 'Doctor'}`,
        date: a.appointmentDate.toISOString().slice(0, 10),
        unitPrice: fee,
        schemePrice: null,
        quantity: 1,
        tariffCode: 'OPD-CONSULT',
        priced: true,
      });
    }

    const labItems = await prisma.labOrderItem.findMany({
      where: { labOrder: { patientId, ...encWhere }, status: { not: 'CANCELLED' } },
      include: { labOrder: true },
    });
    for (const i of labItems) {
      if (billed.has(`LAB:${i.id}`)) continue;
      const t = await tariffFor(i.investigationId);
      charges.push({
        source: 'LAB',
        sourceRefId: i.id,
        description: `${i.testName} (${i.labOrder.orderNumber})`,
        date: i.labOrder.createdAt.toISOString().slice(0, 10),
        unitPrice: t?.standardPrice ?? 0,
        schemePrice: t?.schemePrice ?? null,
        quantity: 1,
        tariffCode: t?.code ?? null,
        priced: Boolean(t),
      });
    }

    const imaging = await prisma.radiologyOrder.findMany({
      where: { patientId, status: { not: 'CANCELLED' }, ...encWhere },
    });
    for (const r of imaging) {
      if (billed.has(`RADIOLOGY:${r.id}`)) continue;
      const t = await tariffFor(r.investigationId);
      charges.push({
        source: 'RADIOLOGY',
        sourceRefId: r.id,
        description: `${r.procedureName} (${r.orderNumber})`,
        date: r.createdAt.toISOString().slice(0, 10),
        unitPrice: t?.standardPrice ?? 0,
        schemePrice: t?.schemePrice ?? null,
        quantity: 1,
        tariffCode: t?.code ?? null,
        priced: Boolean(t),
      });
    }

    // Emergency department evaluation, once a doctor has seen the patient.
    const erCases = await prisma.emergencyCase.findMany({ where: { patientId, seenAt: { not: null }, ...encWhere } });
    if (erCases.length) {
      const t = await tariffForService(ER_SERVICE_ID);
      for (const c of erCases) {
        if (billed.has(`SERVICE:ER:${c.id}`)) continue;
        charges.push({
          source: 'SERVICE',
          sourceRefId: `ER:${c.id}`,
          description: `Emergency evaluation (${c.caseNumber})`,
          date: c.arrivalAt.toISOString().slice(0, 10),
          unitPrice: t?.standardPrice ?? 0,
          schemePrice: t?.schemePrice ?? null,
          quantity: 1,
          tariffCode: t?.code ?? null,
          priced: Boolean(t),
        });
      }
    }

    // Operations: the procedure at its tariff, plus anaesthesia, once the patient has left theatre.
    const surgeries = await prisma.surgery.findMany({ where: { patientId, outOfRoomAt: { not: null }, status: { not: 'CANCELLED' }, ...encWhere } });
    for (const sg of surgeries) {
      const day = sg.outOfRoomAt!.toISOString().slice(0, 10);
      if (!billed.has(`SERVICE:OT:${sg.id}`)) {
        const t = await tariffWhere({ procedureId: sg.procedureId });
        charges.push({
          source: 'SERVICE',
          sourceRefId: `OT:${sg.id}`,
          description: `Surgery: ${sg.procedureName}${sg.side !== 'NA' ? ` (${sg.side.toLowerCase()})` : ''} (${sg.surgeryNumber})`,
          date: day,
          unitPrice: t?.standardPrice ?? 0,
          schemePrice: t?.schemePrice ?? null,
          quantity: 1,
          tariffCode: t?.code ?? null,
          priced: Boolean(t),
        });
      }
      if (sg.anaesthesiaType && sg.anaesthesiaType !== 'LOCAL' && !billed.has(`SERVICE:ANAES:${sg.id}`)) {
        const t = await tariffForService(ANAESTHESIA_SERVICE_ID);
        charges.push({
          source: 'SERVICE',
          sourceRefId: `ANAES:${sg.id}`,
          description: `Anaesthesia — ${sg.anaesthesiaType.replace('_', ' ').toLowerCase()} (${sg.surgeryNumber})`,
          date: day,
          unitPrice: t?.standardPrice ?? 0,
          schemePrice: t?.schemePrice ?? null,
          quantity: 1,
          tariffCode: t?.code ?? null,
          priced: Boolean(t),
        });
      }
    }

    // Medicines issued to inpatients are charged to the stay (no bill at the pharmacy counter).
    const issued = await prisma.dispenseItem.findMany({
      where: { dispense: { patientId, invoiceId: null } },
      include: { dispense: { select: { dispensedAt: true, dispenseNumber: true, prescriptionId: true } } },
    });
    const rxIds = Array.from(new Set(issued.map((i) => i.dispense.prescriptionId).filter((x): x is string => Boolean(x))));
    const rxEncounter = new Map(
      (await prisma.clinicalPrescription.findMany({ where: { id: { in: rxIds } }, select: { id: true, encounterId: true } })).map((r) => [r.id, r.encounterId])
    );
    for (const i of issued) {
      const net = i.quantity - i.returnedQuantity;
      if (net <= 0 || billed.has(`PHARMACY:${i.id}`)) continue;
      if (encIds && !encIds.includes(rxEncounter.get(i.dispense.prescriptionId ?? '') ?? '')) continue;
      charges.push({
        source: 'PHARMACY',
        sourceRefId: i.id,
        description: `${i.medicineName} (batch ${i.batchNumber}, ${i.dispense.dispenseNumber})`,
        date: i.dispense.dispensedAt.toISOString().slice(0, 10),
        unitPrice: dec(i.unitPrice),
        schemePrice: null,
        quantity: net,
        tariffCode: null,
        priced: true,
      });
    }
    return charges;
  }

  /**
   * Creates an invoice from selected charges (re-priced on the server) or from ready-made lines
   * (pharmacy). Discounts above BILLING_DISCOUNT_LIMIT_PERCENT need BILLING.APPROVE.
   * A government scheme makes the bill cashless: the scheme covers the whole amount.
   */
  async createInvoice(
    patientId: string,
    input: {
      charges?: Array<{ source: ChargeSource; sourceRefId: string }>;
      lines?: Array<{ source: ChargeSource; sourceRefId: string; description: string; unitPrice: number; quantity: number; tariffCode?: string | null }>;
      schemeCode?: string | null;
      discount?: { amount: number; reason: string } | null;
      encounterId?: string | null;
    },
    auth?: AuthContext,
    tx?: Prisma.TransactionClient
  ) {
    const patient = await prisma.patient.findFirst({ where: { id: patientId, deletedAt: null } });
    if (!patient) throw new NotFoundError('Patient not found');

    let lines = input.lines ? [...input.lines] : [];
    if (input.charges?.length) {
      const available = await this.unbilledCharges(patientId);
      for (const c of input.charges) {
        const found = available.find((a) => a.source === c.source && a.sourceRefId === c.sourceRefId);
        if (!found) throw new ConflictError(`Charge ${c.source} ${c.sourceRefId} is not available (already billed or not found)`);
        if (!found.priced) throw new ValidationError(`"${found.description}" has no tariff. Add a tariff in master data before billing it.`);
        lines.push({
          source: found.source,
          sourceRefId: found.sourceRefId,
          description: found.description,
          unitPrice: input.schemeCode && found.schemePrice !== null ? found.schemePrice : found.unitPrice,
          quantity: found.quantity,
          tariffCode: found.tariffCode,
        });
      }
    }
    lines = lines.filter((l) => l.quantity > 0);
    if (lines.length === 0) throw new ValidationError('Select at least one charge');

    let scheme = null as null | { code: string };
    if (input.schemeCode) {
      scheme = await prisma.governmentSchemeMaster.findFirst({ where: { code: input.schemeCode, isActive: true }, select: { code: true } });
      if (!scheme) throw new ValidationError(`Unknown or inactive scheme ${input.schemeCode}`);
      if (input.discount?.amount) throw new ValidationError('Discounts cannot be combined with a scheme bill');
    }

    const total = money(lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
    const discount = money(input.discount?.amount ?? 0);
    if (discount < 0 || discount > total) throw new ValidationError('Discount must be between 0 and the bill total');
    if (discount > 0) {
      if (!input.discount?.reason || input.discount.reason.trim().length < 3) throw new ValidationError('A reason is required for a discount');
      if (total > 0 && (discount / total) * 100 > env.BILLING_DISCOUNT_LIMIT_PERCENT && !hasPermission(auth, 'BILLING.APPROVE')) {
        throw new ForbiddenError(`Discounts above ${env.BILLING_DISCOUNT_LIMIT_PERCENT}% need approval from a billing supervisor`);
      }
    }
    const schemeCovered = scheme ? total : 0;
    const payable = money(total - discount - schemeCovered);

    const run = async (t: Prisma.TransactionClient) => {
      const inv = await t.invoice.create({
        data: {
          invoiceNumber: await nextNumber(t, 'invoice_number_seq', 'INV'),
          patientId,
          encounterId: input.encounterId ?? null,
          totalAmount: total,
          discountAmount: discount,
          discountReason: discount > 0 ? input.discount!.reason.trim() : null,
          discountApprovedById: discount > 0 ? auth?.userId : null,
          schemeCode: scheme?.code ?? null,
          schemeCoveredAmount: schemeCovered,
          payableAmount: payable,
          status: payable <= 0 ? 'PAID' : 'PENDING',
          createdById: auth?.userId,
          items: {
            create: lines.map((l) => ({
              serviceName: l.description,
              tariffCode: l.tariffCode ?? null,
              unitPrice: l.unitPrice,
              quantity: l.quantity,
              totalPrice: money(l.unitPrice * l.quantity),
              source: l.source,
              sourceRefId: l.sourceRefId,
            })),
          },
        },
      });
      return inv;
    };
    let inv;
    try {
      inv = tx ? await run(tx) : await prisma.$transaction(run);
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictError('One of these charges has just been billed. Reload and try again.');
      throw e;
    }
    // Inside a caller's transaction the caller audits after commit (so a rollback leaves no trace).
    if (tx) return inv.id;
    await auditService.logEvent({
      actor: actor(auth),
      action: 'INVOICE_CREATED',
      resource: 'Invoice',
      resourceId: inv.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { invoiceNumber: inv.invoiceNumber, total, discount, schemeCode: scheme?.code ?? null, items: lines.length },
    });
    return inv.id;
  }

  async get(idOrNumber: string, options: { patientId?: string } = {}) {
    const inv = await prisma.invoice.findFirst({ where: { OR: [{ id: idOrNumber }, { invoiceNumber: idOrNumber }] }, include: invoiceInclude });
    if (!inv || (options.patientId && inv.patientId !== options.patientId)) throw new NotFoundError('Bill not found');
    return inv;
  }

  async list(filter: { patientId?: string; status?: string; date?: string; refundDue?: boolean; limit?: number }) {
    const where: Prisma.InvoiceWhereInput = { patientId: filter.patientId, status: filter.status || undefined };
    if (filter.date) {
      const from = localDateTimeToInstant(filter.date, '00:00');
      where.createdAt = { gte: from, lt: localDateTimeToInstant(addDays(filter.date, 1), '00:00') };
    }
    const rows = await prisma.invoice.findMany({ where, include: invoiceInclude, orderBy: { createdAt: 'desc' }, take: Math.min(filter.limit ?? 100, 300) });
    let dtos = rows.map((r) => toInvoiceDto(r));
    if (filter.refundDue) dtos = dtos.filter((d) => d.refundDue > 0);
    return dtos;
  }

  /** Counter payment (cash / card / UPI). */
  async collect(invoiceId: string, input: { amount: number; method: 'CASH' | 'CARD' | 'UPI'; reference?: string | null }, auth?: AuthContext) {
    const result = await prisma.$transaction(async (tx) => {
      // Lock the invoice row so two cashiers cannot both collect the last balance.
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundError('Bill not found');
      if (inv.status === 'CANCELLED') throw new ConflictError('Bill is cancelled');
      const due = money(dec(inv.payableAmount) - (dec(inv.paidAmount) - dec(inv.refundedAmount)));
      const amount = money(input.amount);
      if (amount <= 0) throw new ValidationError('Amount must be positive');
      if (amount > due + 0.001) throw new ValidationError(`Amount is more than the balance due (₹${due})`);
      if (input.method !== 'CASH' && !input.reference?.trim()) throw new ValidationError('Enter the card RRN / UPI UTR of the transaction');
      if (input.method !== 'CASH') {
        // A UPI UTR / card RRN identifies one transaction: recording it twice would double-count it.
        const dup = await tx.paymentTransaction.findUnique({ where: { transactionReference: input.reference!.trim() } });
        if (dup) throw new ConflictError(`This transaction reference is already recorded on receipt ${dup.receiptNumber}`);
      }
      const receipt = await tx.paymentTransaction.create({
        data: {
          receiptNumber: await nextNumber(tx, 'receipt_number_seq', 'REC'),
          invoiceId,
          amount,
          paymentMethod: input.method,
          transactionReference: input.method === 'CASH' ? null : input.reference!.trim(),
          collectedById: auth?.userId || 'system',
        },
      });
      const paid = money(dec(inv.paidAmount) + amount);
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { paidAmount: paid, status: statusFor(dec(inv.payableAmount), paid, dec(inv.refundedAmount), inv.status) },
      });
      return receipt;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'PAYMENT_COLLECTED',
      resource: 'Invoice',
      resourceId: invoiceId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { receiptNumber: result.receiptNumber, amount: dec(result.amount), method: input.method },
    });
    return toInvoiceDto(await this.get(invoiceId));
  }

  /**
   * Refund (needs BILLING.APPROVE). Online payments must also be refunded in the gateway
   * dashboard; record the gateway refund id as the reference.
   */
  async refund(invoiceId: string, input: { amount: number; method: string; reason: string; reference?: string | null }, auth?: AuthContext) {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundError('Bill not found');
      const refundable = money(dec(inv.paidAmount) - dec(inv.refundedAmount));
      const amount = money(input.amount);
      if (amount <= 0) throw new ValidationError('Amount must be positive');
      if (amount > refundable + 0.001) throw new ValidationError(`Only ₹${refundable} can be refunded on this bill`);
      if (input.reason.trim().length < 3) throw new ValidationError('A reason is required');
      if (input.reference?.trim()) {
        const dup = await tx.paymentTransaction.findUnique({ where: { transactionReference: input.reference.trim() } });
        if (dup) throw new ConflictError(`This reference is already recorded on ${dup.receiptNumber}`);
      }
      const tr = await tx.paymentTransaction.create({
        data: {
          receiptNumber: await nextNumber(tx, 'receipt_number_seq', 'RFD'),
          invoiceId,
          amount,
          type: 'REFUND',
          paymentMethod: `REFUND_${input.method.toUpperCase()}`,
          transactionReference: input.reference?.trim() || null,
          reason: input.reason.trim(),
          approvedById: auth?.userId,
          collectedById: auth?.userId || 'system',
        },
      });
      const refunded = money(dec(inv.refundedAmount) + amount);
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { refundedAmount: refunded, status: statusFor(dec(inv.payableAmount), dec(inv.paidAmount), refunded, inv.status) },
      });
      return tr;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'REFUND_ISSUED',
      resource: 'Invoice',
      resourceId: invoiceId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { refundNumber: result.receiptNumber, amount: dec(result.amount), method: input.method, reason: input.reason },
    });
    return toInvoiceDto(await this.get(invoiceId));
  }

  /** Cancels an unpaid bill and releases its charges so they can be billed again. */
  async cancel(invoiceId: string, reason: string, auth?: AuthContext) {
    const found = await this.get(invoiceId);
    const inv = await prisma.$transaction(async (tx) => {
      // Same row lock as collect(): a payment cannot slip in while the bill is being cancelled.
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${found.id} FOR UPDATE`;
      const cur = await tx.invoice.findUniqueOrThrow({ where: { id: found.id }, include: { items: true } });
      if (cur.status === 'CANCELLED') throw new ConflictError('Bill is already cancelled');
      // An inpatient final bill can be withdrawn (e.g. late charges) while the patient is still in:
      // the deposits applied to it go back to the admission.
      const admission = await tx.admission.findFirst({ where: { finalInvoiceId: cur.id } });
      if (admission && admission.status === 'DISCHARGED') throw new ConflictError('The patient has been discharged; this final bill cannot be cancelled');
      const depositApplied = admission
        ? (await tx.paymentTransaction.findMany({ where: { invoiceId: cur.id, paymentMethod: 'DEPOSIT' } })).reduce((s2, t) => s2 + dec(t.amount), 0)
        : 0;
      if (dec(cur.paidAmount) - depositApplied - dec(cur.refundedAmount) > 0.001) throw new ConflictError('Refund the payments before cancelling this bill');
      if (admission) {
        await tx.paymentTransaction.deleteMany({ where: { invoiceId: cur.id, paymentMethod: 'DEPOSIT' } });
        await tx.admissionDeposit.updateMany({ where: { appliedInvoiceId: cur.id }, data: { appliedInvoiceId: null } });
        await tx.invoice.update({ where: { id: cur.id }, data: { paidAmount: dec(cur.paidAmount) - depositApplied } });
        await tx.admission.update({ where: { id: admission.id }, data: { finalInvoiceId: null } });
      }
      if (!admission && cur.items.some((i) => i.source === 'PHARMACY')) {
        throw new ConflictError('Pharmacy bills are reversed by returning the medicines at the pharmacy');
      }
      await tx.invoice.update({ where: { id: cur.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, appointmentId: null } });
      // Free the charges: keep the line for the record but drop the link that blocks re-billing.
      await tx.invoiceItem.updateMany({ where: { invoiceId: cur.id }, data: { sourceRefId: null } });
      return cur;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'INVOICE_CANCELLED',
      resource: 'Invoice',
      resourceId: inv.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { invoiceNumber: inv.invoiceNumber, reason },
    });
    return toInvoiceDto(await this.get(inv.id));
  }

  /** Pharmacy return: reduces the bill line; a paid bill then shows a refund due. */
  async creditPharmacyReturn(dispenseItemId: string, quantity: number, tx: Prisma.TransactionClient) {
    const item = await tx.invoiceItem.findFirst({ where: { source: 'PHARMACY', sourceRefId: dispenseItemId }, include: { invoice: true } });
    if (!item) return;
    const newQty = item.quantity - quantity;
    if (newQty < 0) throw new ValidationError('Return quantity exceeds the billed quantity');
    const credit = money(dec(item.unitPrice) * quantity);
    await tx.invoiceItem.update({ where: { id: item.id }, data: { quantity: newQty, totalPrice: money(dec(item.unitPrice) * newQty) } });
    const inv = item.invoice;
    const total = money(dec(inv.totalAmount) - credit);
    const payable = Math.max(0, money(dec(inv.payableAmount) - credit));
    await tx.invoice.update({
      where: { id: inv.id },
      data: { totalAmount: total, payableAmount: payable, status: statusFor(payable, dec(inv.paidAmount), dec(inv.refundedAmount), inv.status) },
    });
  }

  /** Cash-up report for one facility-local day. */
  async dailyCollection(date = localDate()) {
    const from = localDateTimeToInstant(date, '00:00');
    const to = localDateTimeToInstant(addDays(date, 1), '00:00');
    // Deposits count when they are collected; applying one to the final bill moves no money.
    const rows = (await prisma.paymentTransaction.findMany({ where: { paidAt: { gte: from, lt: to }, paymentMethod: { not: 'DEPOSIT' } }, orderBy: { paidAt: 'asc' } })).map((r) => ({
      amount: r.amount,
      type: r.type,
      paymentMethod: r.paymentMethod,
      collectedById: r.collectedById,
    }));
    const deposits = await prisma.admissionDeposit.findMany({ where: { collectedAt: { gte: from, lt: to } } });
    for (const d of deposits) rows.push({ amount: d.amount, type: 'PAYMENT', paymentMethod: d.method, collectedById: d.collectedById });
    const byMethod: Record<string, { payments: number; refunds: number; count: number }> = {};
    const byCollector: Record<string, { payments: number; refunds: number }> = {};
    let payments = 0;
    let refunds = 0;
    for (const r of rows) {
      const amt = dec(r.amount);
      const method = r.paymentMethod.replace(/^REFUND_/, '');
      byMethod[method] ??= { payments: 0, refunds: 0, count: 0 };
      byCollector[r.collectedById] ??= { payments: 0, refunds: 0 };
      if (r.type === 'REFUND') {
        refunds += amt;
        byMethod[method].refunds = money(byMethod[method].refunds + amt);
        byCollector[r.collectedById].refunds = money(byCollector[r.collectedById].refunds + amt);
      } else {
        payments += amt;
        byMethod[method].payments = money(byMethod[method].payments + amt);
        byCollector[r.collectedById].payments = money(byCollector[r.collectedById].payments + amt);
      }
      byMethod[method].count++;
    }
    const users = await prisma.user.findMany({ where: { id: { in: Object.keys(byCollector) } }, select: { id: true, fullName: true } });
    const invoices = await prisma.invoice.count({ where: { createdAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } } });
    return {
      date,
      invoicesRaised: invoices,
      depositsCollected: money(deposits.reduce((sum, d) => sum + dec(d.amount), 0)),
      totalCollected: money(payments),
      totalRefunded: money(refunds),
      net: money(payments - refunds),
      byMethod,
      byCollector: Object.entries(byCollector).map(([id, v]) => ({ userId: id, name: users.find((u) => u.id === id)?.fullName || id, ...v })),
    };
  }
}

export const billingService = new BillingService();
