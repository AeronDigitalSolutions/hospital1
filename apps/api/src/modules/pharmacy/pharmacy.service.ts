import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { addDays, dateOnly, localDate } from '../../lib/facility-time.js';
import { billingService, toInvoiceDto } from '../billing/billing.service.js';

const dec = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const money = (n: number) => Math.round(n * 100) / 100;
const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const EXPIRY_WARNING_DAYS = 90;

/**
 * Units per day from common Indian prescription notations: "1-0-1", "1-1-1-1", OD, BD, TDS, QID, HS.
 * Returns null for SOS/PRN or anything unrecognised (pharmacist decides the quantity).
 */
export function dosesPerDay(frequency: string): number | null {
  const f = frequency.trim().toUpperCase();
  if (/^\d+(\.\d+)?(-\d+(\.\d+)?){2,3}$/.test(f)) return f.split('-').reduce((s, x) => s + Number(x), 0);
  const map: Record<string, number> = { OD: 1, QD: 1, HS: 1, BD: 2, BID: 2, TDS: 3, TID: 3, QID: 4, '1': 1 };
  const key = Object.keys(map).find((k) => f === k || f.startsWith(`${k} `) || f.startsWith(`${k}(`));
  return key ? map[key] : null;
}

/** Dispensing-unit forms where quantity = doses x days (not syrups, ointments, drops...). */
const COUNTABLE_FORMS = ['TABLET', 'CAPSULE', 'INJECTION'];

export class PharmacyService {
  // ------------------------------------------------------------------ Stock
  async stock(filter: { search?: string; onlyAlerts?: boolean } = {}) {
    const today = dateOnly(localDate());
    const soon = dateOnly(addDays(localDate(), EXPIRY_WARNING_DAYS));
    const meds = await prisma.medicineMaster.findMany({
      where: {
        isActive: true,
        OR: filter.search
          ? [
              { genericName: { contains: filter.search, mode: 'insensitive' } },
              { brandName: { contains: filter.search, mode: 'insensitive' } },
              { code: { contains: filter.search, mode: 'insensitive' } },
            ]
          : undefined,
      },
      include: { stockBatches: { where: { quantityOnHand: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
      orderBy: { genericName: 'asc' },
    });
    const rows = meds.map((m) => {
      const usable = m.stockBatches.filter((b) => b.expiryDate > today);
      const qty = usable.reduce((s, b) => s + b.quantityOnHand, 0);
      const expired = m.stockBatches.filter((b) => b.expiryDate <= today).reduce((s, b) => s + b.quantityOnHand, 0);
      const expiringSoon = usable.filter((b) => b.expiryDate <= soon).reduce((s, b) => s + b.quantityOnHand, 0);
      return {
        medicineId: m.id,
        code: m.code,
        name: `${m.genericName}${m.brandName ? ` (${m.brandName})` : ''} ${m.strength}${m.unit.toLowerCase()}`,
        dosageForm: m.dosageForm,
        isNarcotic: m.isNarcotic,
        reorderLevel: m.reorderLevel,
        quantityAvailable: qty,
        quantityExpired: expired,
        quantityExpiringSoon: expiringSoon,
        lowStock: qty <= m.reorderLevel,
        batches: m.stockBatches.map((b) => ({
          id: b.id,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate.toISOString().slice(0, 10),
          quantityOnHand: b.quantityOnHand,
          mrp: dec(b.mrp),
          expired: b.expiryDate <= today,
          expiringSoon: b.expiryDate > today && b.expiryDate <= soon,
        })),
      };
    });
    return filter.onlyAlerts ? rows.filter((r) => r.lowStock || r.quantityExpired > 0 || r.quantityExpiringSoon > 0) : rows;
  }

  /** Goods received note: adds stock batches and writes RECEIPT movements. */
  async receive(
    input: {
      supplier: string;
      supplierInvoice?: string | null;
      lines: Array<{ medicineId: string; batchNumber: string; expiryDate: string; quantity: number; mrp: number; purchasePrice: number }>;
    },
    auth?: AuthContext
  ) {
    const today = localDate();
    for (const l of input.lines) {
      if (l.expiryDate <= addDays(today, 30)) throw new ValidationError(`Batch ${l.batchNumber} expires too soon (${l.expiryDate}); do not accept short-expiry stock`);
      if (l.purchasePrice > l.mrp) throw new ValidationError(`Batch ${l.batchNumber}: purchase price is above MRP`);
    }
    const ids = Array.from(new Set(input.lines.map((l) => l.medicineId)));
    const meds = await prisma.medicineMaster.findMany({ where: { id: { in: ids }, isActive: true } });
    const unknown = ids.filter((id) => !meds.some((m) => m.id === id));
    if (unknown.length) throw new ValidationError(`Unknown medicine(s): ${unknown.join(', ')}`);

    const grn = await prisma.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('grn_number_seq') AS seq`;
      const grnNumber = `GRN-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`;
      for (const l of input.lines) {
        const batchNumber = l.batchNumber.trim().toUpperCase();
        const existing = await tx.stockBatch.findUnique({ where: { medicineId_batchNumber: { medicineId: l.medicineId, batchNumber } } });
        if (existing && (existing.expiryDate.toISOString().slice(0, 10) !== l.expiryDate || dec(existing.mrp) !== l.mrp)) {
          throw new ConflictError(`Batch ${batchNumber} already exists with a different expiry date or MRP`);
        }
        const batch = existing
          ? await tx.stockBatch.update({ where: { id: existing.id }, data: { quantityOnHand: { increment: l.quantity } } })
          : await tx.stockBatch.create({
              data: {
                medicineId: l.medicineId,
                batchNumber,
                expiryDate: dateOnly(l.expiryDate),
                quantityOnHand: l.quantity,
                mrp: l.mrp,
                purchasePrice: l.purchasePrice,
                supplier: input.supplier,
                grnNumber,
              },
            });
        await tx.stockMovement.create({
          data: { batchId: batch.id, type: 'RECEIPT', quantity: l.quantity, balance: batch.quantityOnHand, reference: grnNumber, reason: input.supplierInvoice ?? null, userId: auth?.userId || 'system' },
        });
      }
      return grnNumber;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'STOCK_RECEIVED',
      resource: 'StockBatch',
      resourceId: grn,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { supplier: input.supplier, supplierInvoice: input.supplierInvoice, lines: input.lines.length },
    });
    return { grnNumber: grn };
  }

  /** Manual correction (breakage, count difference) or expiry write-off. */
  async adjust(batchId: string, input: { quantity: number; type: 'ADJUSTMENT' | 'EXPIRY_WRITE_OFF'; reason: string }, auth?: AuthContext) {
    if (input.quantity === 0) throw new ValidationError('Quantity cannot be zero');
    if (input.type === 'EXPIRY_WRITE_OFF' && input.quantity > 0) throw new ValidationError('A write-off removes stock; use a negative quantity');
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.stockBatch.updateMany({
        where: { id: batchId, ...(input.quantity < 0 ? { quantityOnHand: { gte: -input.quantity } } : {}) },
        data: { quantityOnHand: { increment: input.quantity } },
      });
      if (updated.count === 0) throw new ConflictError('Not enough stock in this batch, or batch not found');
      const b = await tx.stockBatch.findUniqueOrThrow({ where: { id: batchId } });
      await tx.stockMovement.create({
        data: { batchId, type: input.type, quantity: input.quantity, balance: b.quantityOnHand, reason: input.reason, userId: auth?.userId || 'system' },
      });
      return b;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'STOCK_ADJUSTED',
      resource: 'StockBatch',
      resourceId: batchId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { quantity: input.quantity, type: input.type, reason: input.reason, balance: row.quantityOnHand },
    });
    return { batchId, quantityOnHand: row.quantityOnHand };
  }

  async ledger(batchId: string) {
    const rows = await prisma.stockMovement.findMany({ where: { batchId }, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({ type: r.type, quantity: r.quantity, balance: r.balance, reference: r.reference, reason: r.reason, userId: r.userId, at: r.createdAt.toISOString() }));
  }

  // ------------------------------------------------------------ Dispensing
  /** Prescriptions with medicines still to be dispensed, with stock and a suggested quantity. */
  async queue(filter: { search?: string; days?: number } = {}) {
    const since = new Date(Date.now() - (filter.days ?? 7) * 24 * 3600 * 1000);
    // Inpatient orders stay in the queue for the whole stay (issued a day's supply at a time).
    const inpatients = await prisma.admission.findMany({
      where: { status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] } },
      select: { encounterId: true, admissionNumber: true, bed: { select: { name: true } }, ward: { select: { name: true } } },
    });
    const ipd = new Map(inpatients.map((a) => [a.encounterId, a]));
    const erOpen = await prisma.emergencyCase.findMany({
      where: { status: { not: 'DISPOSED' } },
      select: { encounterId: true, caseNumber: true, bed: { select: { name: true } } },
    });
    const er = new Map(erOpen.map((c) => [c.encounterId, c]));
    const rxs = await prisma.clinicalPrescription.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ createdAt: { gte: since } }, { encounterId: { in: Array.from(ipd.keys()) } }],
        items: { some: { dispenseStatus: { not: 'DISPENSED' }, stoppedAt: null } },
        patient: filter.search
          ? {
              OR: [
                { uhid: { contains: filter.search, mode: 'insensitive' } },
                { firstName: { contains: filter.search, mode: 'insensitive' } },
                { lastName: { contains: filter.search, mode: 'insensitive' } },
              ],
            }
          : undefined,
      },
      include: { items: true, patient: { select: { id: true, uhid: true, firstName: true, lastName: true, allergies: { where: { status: 'ACTIVE' }, select: { allergen: true } } } } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    const stock = await this.stock();
    return rxs.map((rx) => ({
      prescriptionId: rx.id,
      prescriptionNumber: rx.prescriptionNumber,
      createdAt: rx.createdAt.toISOString(),
      inpatient: ipd.has(rx.encounterId)
        ? { admissionNumber: ipd.get(rx.encounterId)!.admissionNumber, ward: ipd.get(rx.encounterId)!.ward.name, bed: ipd.get(rx.encounterId)!.bed.name }
        : null,
      emergency: er.has(rx.encounterId) ? { caseNumber: er.get(rx.encounterId)!.caseNumber, bed: er.get(rx.encounterId)!.bed?.name ?? null } : null,
      patient: { id: rx.patient.id, uhid: rx.patient.uhid, name: `${rx.patient.firstName} ${rx.patient.lastName}`, allergies: rx.patient.allergies.map((a) => a.allergen) },
      items: rx.items.filter((i) => !i.stoppedAt).map((i) => {
        const match =
          stock.find((s) => s.medicineId === i.medicineId) ||
          stock.find((s) => s.name.toLowerCase().startsWith(i.medicineName.toLowerCase().split(' ')[0]));
        const perDay = dosesPerDay(i.frequency);
        const countable = match ? COUNTABLE_FORMS.includes(match.dosageForm) : false;
        return {
          prescriptionItemId: i.id,
          medicineName: i.medicineName,
          dosage: i.dosage,
          frequency: i.frequency,
          durationDays: i.durationDays,
          instructions: i.instructions,
          dispenseStatus: i.dispenseStatus,
          matchedMedicineId: match?.medicineId ?? null,
          matchedName: match?.name ?? null,
          available: match?.quantityAvailable ?? 0,
          // Inpatients: one day's supply; outpatients: the whole course.
          suggestedQuantity: countable && perDay ? Math.ceil(ipd.has(rx.encounterId) ? perDay : perDay * i.durationDays) : null,
        };
      }),
    }));
  }

  /**
   * Dispenses against a prescription. Batches are picked first-expiry-first-out, never expired,
   * with conditional decrements so two counters cannot oversell the same batch. A pharmacy bill
   * is created in the same transaction.
   */
  async dispense(
    prescriptionId: string,
    lines: Array<{ prescriptionItemId: string; medicineId: string; quantity: number }>,
    auth?: AuthContext
  ) {
    const rx = await prisma.clinicalPrescription.findUnique({ where: { id: prescriptionId }, include: { items: true } });
    if (!rx) throw new NotFoundError('Prescription not found');
    if (rx.status !== 'ACTIVE') throw new ConflictError(`Prescription is ${rx.status.toLowerCase()}`);
    const active = lines.filter((l) => l.quantity > 0);
    if (active.length === 0) throw new ValidationError('Enter a quantity for at least one medicine');
    for (const l of active) {
      const item = rx.items.find((i) => i.id === l.prescriptionItemId);
      if (!item) throw new ValidationError('Medicine is not on this prescription');
      if (item.dispenseStatus === 'DISPENSED') throw new ConflictError(`${item.medicineName} has already been dispensed`);
      if (item.stoppedAt) throw new ConflictError(`${item.medicineName} was stopped by the doctor`);
    }
    // Inpatient issues are charged to the stay and settled on the final bill.
    const admission = await prisma.admission.findFirst({ where: { encounterId: rx.encounterId, status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] } } });
    const inpatient = Boolean(admission);
    // Emergency department: issued to the case and billed when the case is settled (or on the admission's final bill).
    const erCase = admission ? null : await prisma.emergencyCase.findFirst({ where: { encounterId: rx.encounterId, status: { not: 'DISPOSED' } } });
    const wardIssue = inpatient || Boolean(erCase);
    const meds = await prisma.medicineMaster.findMany({ where: { id: { in: active.map((l) => l.medicineId) }, isActive: true } });
    const today = dateOnly(localDate());

    const result = await prisma.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('dispense_number_seq') AS seq`;
      const dispense = await tx.pharmacyDispense.create({
        data: {
          dispenseNumber: `DSP-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          prescriptionId,
          patientId: rx.patientId,
          pharmacistId: auth?.userId || 'system',
        },
      });
      const billLines: Array<{ source: 'PHARMACY'; sourceRefId: string; description: string; unitPrice: number; quantity: number }> = [];
      let total = 0;

      for (const l of active) {
        const med = meds.find((m) => m.id === l.medicineId);
        if (!med) throw new ValidationError('Unknown medicine');
        let remaining = l.quantity;
        const batches = await tx.stockBatch.findMany({
          where: { medicineId: med.id, quantityOnHand: { gt: 0 }, expiryDate: { gt: today } },
          orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
        });
        for (const b of batches) {
          if (remaining === 0) break;
          const take = Math.min(remaining, b.quantityOnHand);
          const dec1 = await tx.stockBatch.updateMany({ where: { id: b.id, quantityOnHand: { gte: take } }, data: { quantityOnHand: { decrement: take } } });
          if (dec1.count === 0) throw new ConflictError('Stock changed while dispensing; please try again');
          const after = b.quantityOnHand - take;
          const di = await tx.dispenseItem.create({
            data: {
              dispenseId: dispense.id,
              medicineId: med.id,
              medicineName: `${med.genericName} ${med.strength}${med.unit.toLowerCase()}`,
              prescriptionItemId: l.prescriptionItemId,
              batchId: b.id,
              batchNumber: b.batchNumber,
              expiryDate: b.expiryDate,
              quantity: take,
              unitPrice: b.mrp,
              totalPrice: money(dec(b.mrp) * take),
            },
          });
          await tx.stockMovement.create({ data: { batchId: b.id, type: 'DISPENSE', quantity: -take, balance: after, reference: dispense.dispenseNumber, userId: auth?.userId || 'system' } });
          billLines.push({ source: 'PHARMACY', sourceRefId: di.id, description: `${di.medicineName} (batch ${b.batchNumber})`, unitPrice: dec(b.mrp), quantity: take });
          total += dec(b.mrp) * take;
          remaining -= take;
        }
        if (remaining > 0) {
          const have = l.quantity - remaining;
          throw new ConflictError(`Not enough usable stock of ${med.genericName}: ${have} available, ${l.quantity} requested`);
        }
        await tx.prescriptionItem.update({
          where: { id: l.prescriptionItemId },
          data: { dispenseStatus: inpatient ? 'PARTIALLY_DISPENSED' : 'DISPENSED', dispensedAt: new Date(), medicineId: med.id },
        });
      }

      if (wardIssue) {
        if (erCase) {
          const left = await tx.prescriptionItem.count({ where: { prescriptionId, dispenseStatus: { not: 'DISPENSED' } } });
          if (left === 0) await tx.clinicalPrescription.update({ where: { id: prescriptionId }, data: { status: 'DISPENSED' } });
        }
        await tx.pharmacyDispense.update({ where: { id: dispense.id }, data: { totalAmount: money(total) } });
        return { dispenseId: dispense.id, dispenseNumber: dispense.dispenseNumber, invoiceId: null as string | null };
      }

      const remainingItems = await tx.prescriptionItem.count({ where: { prescriptionId, dispenseStatus: { not: 'DISPENSED' } } });
      if (remainingItems === 0) await tx.clinicalPrescription.update({ where: { id: prescriptionId }, data: { status: 'DISPENSED' } });

      const invoiceId: string | null = await billingService.createInvoice(rx.patientId, { lines: billLines, encounterId: rx.encounterId }, auth, tx);
      await tx.pharmacyDispense.update({ where: { id: dispense.id }, data: { totalAmount: money(total), invoiceId } });
      return { dispenseId: dispense.id, dispenseNumber: dispense.dispenseNumber, invoiceId };
    });

    await auditService.logEvent({
      actor: actor(auth),
      action: 'MEDICINES_DISPENSED',
      resource: 'PharmacyDispense',
      resourceId: result.dispenseId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { dispenseNumber: result.dispenseNumber, invoiceId: result.invoiceId, inpatient: admission?.admissionNumber ?? null, emergencyCase: erCase?.caseNumber ?? null, prescriptionId, lines: active.length, narcotics: meds.filter((m) => m.isNarcotic).map((m) => m.code) },
    });
    return {
      ...(await this.getDispense(result.dispenseId)),
      invoice: result.invoiceId ? toInvoiceDto(await billingService.get(result.invoiceId)) : null,
      chargedToAdmission: admission?.admissionNumber ?? null,
      chargedToEmergencyCase: erCase?.caseNumber ?? null,
    };
  }

  async getDispense(id: string) {
    const d = await prisma.pharmacyDispense.findFirst({ where: { OR: [{ id }, { dispenseNumber: id }] }, include: { items: true } });
    if (!d) throw new NotFoundError('Dispense not found');
    return {
      id: d.id,
      dispenseNumber: d.dispenseNumber,
      prescriptionId: d.prescriptionId,
      status: d.status,
      totalAmount: dec(d.totalAmount),
      invoiceId: d.invoiceId,
      dispensedAt: d.dispensedAt.toISOString(),
      items: d.items.map((i) => ({
        id: i.id,
        medicineName: i.medicineName,
        batchNumber: i.batchNumber,
        expiryDate: i.expiryDate?.toISOString().slice(0, 10) ?? null,
        quantity: i.quantity,
        returnedQuantity: i.returnedQuantity,
        unitPrice: dec(i.unitPrice),
        totalPrice: dec(i.totalPrice),
      })),
    };
  }

  /** Patient returns unused medicines: back into stock (if not expired) and credited on the bill. */
  async returnItems(dispenseId: string, lines: Array<{ dispenseItemId: string; quantity: number }>, reason: string, auth?: AuthContext) {
    const d = await prisma.pharmacyDispense.findUnique({ where: { id: dispenseId }, include: { items: true } });
    if (!d) throw new NotFoundError('Dispense not found');
    const today = dateOnly(localDate());
    await prisma.$transaction(async (tx) => {
      for (const l of lines.filter((x) => x.quantity > 0)) {
        const item = d.items.find((i) => i.id === l.dispenseItemId);
        if (!item) throw new ValidationError('Item is not part of this dispense');
        if (l.quantity > item.quantity - item.returnedQuantity) throw new ValidationError(`Only ${item.quantity - item.returnedQuantity} of ${item.medicineName} can be returned`);
        // Conditional increment: two simultaneous returns cannot together exceed what was dispensed.
        const ok = await tx.$executeRaw`UPDATE dispense_items SET "returnedQuantity" = "returnedQuantity" + ${l.quantity} WHERE id = ${item.id} AND "returnedQuantity" + ${l.quantity} <= quantity`;
        if (ok === 0) throw new ConflictError(`${item.medicineName} has already been returned`);
        if (item.batchId && item.expiryDate && item.expiryDate > today) {
          const b = await tx.stockBatch.update({ where: { id: item.batchId }, data: { quantityOnHand: { increment: l.quantity } } });
          await tx.stockMovement.create({ data: { batchId: b.id, type: 'RETURN', quantity: l.quantity, balance: b.quantityOnHand, reference: d.dispenseNumber, reason, userId: auth?.userId || 'system' } });
        }
        await billingService.creditPharmacyReturn(item.id, l.quantity, tx);
      }
      const items = await tx.dispenseItem.findMany({ where: { dispenseId } });
      const all = items.every((i) => i.returnedQuantity >= i.quantity);
      const any = items.some((i) => i.returnedQuantity > 0);
      await tx.pharmacyDispense.update({ where: { id: dispenseId }, data: { status: all ? 'RETURNED' : any ? 'PARTIALLY_RETURNED' : 'COMPLETED' } });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'MEDICINES_RETURNED',
      resource: 'PharmacyDispense',
      resourceId: dispenseId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { reason, lines: lines.length },
    });
    const dispense = await this.getDispense(dispenseId);
    return { ...dispense, invoice: d.invoiceId ? toInvoiceDto(await billingService.get(d.invoiceId)) : null };
  }
}

export const pharmacyService = new PharmacyService();
