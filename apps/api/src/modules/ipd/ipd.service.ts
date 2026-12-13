import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import type { AdmitInput, IpdDischargeSummaryInput } from '@chikitsaalye/validation';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { hasPermission } from '@chikitsaalye/auth';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { billingService, statusFor, toInvoiceDto, type Charge } from '../billing/billing.service.js';
import { dosesPerDay } from '../pharmacy/pharmacy.service.js';
import { addDays, localDate, localDateTimeToInstant } from '../../lib/facility-time.js';
import { careContextReady } from '../integrations/abdm/abdm.service.js';

const ACTIVE = ['ADMITTED', 'DISCHARGE_INITIATED'];
const HOUR = 3600 * 1000;
/** A bed held for less than this after a transfer is not charged (it is the transfer correction). */
const SHORT_STAY_HOURS = 4;

const money = (n: number) => Math.round(n * 100) / 100;
const dec = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const reqId = (auth?: AuthContext) => auth?.requestId || 'req_unknown';

async function nextNumber(tx: Prisma.TransactionClient, seq: string, prefix: string) {
  const rows = await tx.$queryRawUnsafe<{ seq: bigint }[]>(`SELECT nextval('${seq}') AS seq`);
  return `${prefix}-${new Date().getFullYear()}-${String(Number(rows[0].seq)).padStart(6, '0')}`;
}

/** Standard administration times (facility local) for a frequency. Empty for SOS / PRN. */
export function doseTimes(frequency: string): string[] {
  const f = frequency.trim().toUpperCase();
  if (/^\d+(\.\d+)?(-\d+(\.\d+)?){2}$/.test(f)) {
    // morning-afternoon-night pattern, e.g. 1-0-1
    const slots = ['08:00', '14:00', '20:00'];
    return f.split('-').flatMap((x, i) => (Number(x) > 0 ? [slots[i]] : []));
  }
  if (/^\d+(\.\d+)?(-\d+(\.\d+)?){3}$/.test(f)) {
    const slots = ['06:00', '12:00', '18:00', '22:00'];
    return f.split('-').flatMap((x, i) => (Number(x) > 0 ? [slots[i]] : []));
  }
  const n = dosesPerDay(f);
  if (f.startsWith('HS')) return ['21:00'];
  switch (n) {
    case 1: return ['09:00'];
    case 2: return ['09:00', '21:00'];
    case 3: return ['08:00', '14:00', '20:00'];
    case 4: return ['06:00', '12:00', '18:00', '22:00'];
    default: return [];
  }
}

/**
 * Bed-days for one stay: started 24-hour periods. A bed the patient was moved out of within a
 * few hours (a transfer correction) is free; the last bed is always charged at least one day.
 */
export function stayDays(start: Date, end: Date, lastStay: boolean): number {
  const hours = Math.max(0, (end.getTime() - start.getTime()) / HOUR);
  if (!lastStay && hours < SHORT_STAY_HOURS) return 0;
  return Math.max(1, Math.ceil(hours / 24));
}

const admissionInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true } },
  bed: { select: { id: true, code: true, name: true, dailyRate: true } },
  ward: { select: { id: true, name: true, wardType: true } },
  stays: { orderBy: { startAt: 'asc' }, include: { bed: { select: { name: true } } } },
  deposits: { orderBy: { collectedAt: 'asc' } },
} satisfies Prisma.AdmissionInclude;
type AdmissionRow = Prisma.AdmissionGetPayload<{ include: typeof admissionInclude }>;

/** Encounters billed on the stay: the admission, plus the emergency visit it came from. */
function stayEncounters(a: { encounterId: string; source: string; sourceEncounterId: string | null }) {
  return a.source === 'EMERGENCY' && a.sourceEncounterId ? [a.encounterId, a.sourceEncounterId] : [a.encounterId];
}

async function userNames(ids: Array<string | null | undefined>) {
  const list = Array.from(new Set(ids.filter((x): x is string => Boolean(x))));
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

function ageYears(dob: Date | null) {
  if (!dob) return null;
  const now = new Date();
  let a = now.getFullYear() - dob.getFullYear();
  if (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate())) a--;
  return a;
}

function toDto(a: AdmissionRow, names: Map<string, string>) {
  const p = a.patient;
  const end = a.dischargeDate ?? new Date();
  return {
    id: a.id,
    admissionNumber: a.admissionNumber,
    status: a.status,
    encounterId: a.encounterId,
    patient: { id: p.id, uhid: p.uhid, name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), gender: p.gender, age: ageYears(p.dateOfBirth) },
    ward: { id: a.ward.id, name: a.ward.name, type: a.ward.wardType },
    bed: { id: a.bed.id, code: a.bed.code, name: a.bed.name },
    admittingDoctor: { id: a.admittingDoctorId, name: names.get(a.admittingDoctorId) ?? null },
    attendingDoctor: a.attendingDoctorId ? { id: a.attendingDoctorId, name: names.get(a.attendingDoctorId) ?? null } : null,
    admissionDate: a.admissionDate.toISOString(),
    dischargeDate: a.dischargeDate?.toISOString() ?? null,
    lengthOfStayDays: Math.max(1, Math.ceil((end.getTime() - a.admissionDate.getTime()) / (24 * HOUR))),
    reason: a.reason,
    provisionalDiagnosis: a.provisionalDiagnosis,
    source: a.source,
    schemeCode: a.schemeCode,
    isMlc: a.isMlc,
    attendant: a.attendantName || a.attendantPhone ? { name: a.attendantName, phone: a.attendantPhone } : null,
    dischargeType: a.dischargeType,
    dischargeInitiatedAt: a.dischargeInitiatedAt?.toISOString() ?? null,
    finalInvoiceId: a.finalInvoiceId,
    creditApproved: Boolean(a.creditApprovedById),
    stays: a.stays.map((s) => ({ bed: s.bed.name, startAt: s.startAt.toISOString(), endAt: s.endAt?.toISOString() ?? null, dailyRate: dec(s.dailyRate), reason: s.reason })),
    deposits: a.deposits.map((d) => ({ receiptNumber: d.receiptNumber, amount: dec(d.amount), method: d.method, collectedAt: d.collectedAt.toISOString(), applied: Boolean(d.appliedInvoiceId) })),
    depositTotal: money(a.deposits.reduce((s, d) => s + dec(d.amount), 0)),
  };
}
export type AdmissionDto = ReturnType<typeof toDto>;

export class IpdService {
  private async load(id: string) {
    const a = await prisma.admission.findFirst({ where: { OR: [{ id }, { admissionNumber: id }] }, include: admissionInclude });
    if (!a) throw new NotFoundError('Admission not found');
    return a;
  }

  private async active(id: string) {
    const a = await this.load(id);
    if (!ACTIVE.includes(a.status)) throw new ConflictError(`This admission is ${a.status.toLowerCase()}`);
    return a;
  }

  async get(id: string, options: { patientId?: string } = {}) {
    const a = await this.load(id);
    if (options.patientId && a.patientId !== options.patientId) throw new NotFoundError('Admission not found');
    const names = await userNames([a.admittingDoctorId, a.attendingDoctorId]);
    return toDto(a, names);
  }

  async list(filter: { status?: string; wardId?: string; search?: string; patientId?: string } = {}) {
    const rows = await prisma.admission.findMany({
      where: {
        status: filter.status ? filter.status : { in: ACTIVE },
        wardId: filter.wardId || undefined,
        patientId: filter.patientId || undefined,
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
      include: admissionInclude,
      orderBy: { admissionDate: 'desc' },
      take: 200,
    });
    const names = await userNames(rows.flatMap((r) => [r.admittingDoctorId, r.attendingDoctorId]));
    return rows.map((r) => toDto(r, names));
  }

  /** Doctors who can be named as admitting consultant. */
  async doctors() {
    const users = await prisma.user.findMany({
      where: { status: 'ACTIVE', userRoles: { some: { role: { code: 'DOCTOR' } } } },
      select: { id: true, fullName: true, department: true },
      orderBy: { fullName: 'asc' },
    });
    return users;
  }

  // -------------------------------------------------------------- Beds
  async bedBoard() {
    const wards = await prisma.ward.findMany({
      where: { isActive: true },
      include: { beds: { where: { isActive: true }, orderBy: { code: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const occupied = await prisma.admission.findMany({ where: { status: { in: ACTIVE } }, include: admissionInclude });
    const byBed = new Map(occupied.map((a) => [a.bedId, a]));
    const erCases = await prisma.emergencyCase.findMany({
      where: { status: { not: 'DISPOSED' }, bedId: { not: null } },
      select: { id: true, caseNumber: true, bedId: true, acuity: true, patient: { select: { firstName: true, lastName: true, uhid: true } } },
    });
    const erByBed = new Map(erCases.map((c) => [c.bedId, c]));
    return wards
      .filter((w) => w.beds.length > 0)
      .map((w) => {
        const beds = w.beds.map((b) => {
          const a = byBed.get(b.id);
          return {
            id: b.id,
            code: b.code,
            name: b.name,
            bedType: b.bedType,
            status: b.status,
            dailyRate: dec(b.dailyRate),
            admission: a
              ? {
                  id: a.id,
                  admissionNumber: a.admissionNumber,
                  status: a.status,
                  patient: { name: [a.patient.firstName, a.patient.lastName].join(' '), uhid: a.patient.uhid, gender: a.patient.gender },
                  admissionDate: a.admissionDate.toISOString(),
                }
              : null,
            emergencyCase: erByBed.has(b.id)
              ? (({ id, caseNumber, acuity, patient }) => ({ id, caseNumber, acuity, patient: { name: `${patient.firstName} ${patient.lastName}`, uhid: patient.uhid } }))(erByBed.get(b.id)!)
              : null,
          };
        });
        const count = (s: string) => beds.filter((b) => b.status === s).length;
        return {
          id: w.id,
          name: w.name,
          wardType: w.wardType,
          floor: w.floor,
          genderAllowed: w.genderAllowed,
          counts: { total: beds.length, available: count('AVAILABLE'), occupied: count('OCCUPIED'), cleaning: count('CLEANING'), other: count('MAINTENANCE') + count('RESERVED') },
          beds,
        };
      });
  }

  /** Housekeeping / maintenance states. Occupancy itself only changes through admission, transfer and discharge. */
  async setBedStatus(bedId: string, status: 'AVAILABLE' | 'CLEANING' | 'MAINTENANCE' | 'RESERVED', auth?: AuthContext) {
    const allowedFrom: Record<string, string[]> = {
      AVAILABLE: ['CLEANING', 'MAINTENANCE', 'RESERVED'],
      CLEANING: ['AVAILABLE'],
      MAINTENANCE: ['AVAILABLE', 'CLEANING'],
      RESERVED: ['AVAILABLE'],
    };
    const res = await prisma.bed.updateMany({ where: { id: bedId, isActive: true, status: { in: allowedFrom[status] as any } }, data: { status } });
    if (res.count === 0) {
      const bed = await prisma.bed.findUnique({ where: { id: bedId } });
      if (!bed) throw new NotFoundError('Bed not found');
      throw new ConflictError(bed.status === 'OCCUPIED' ? 'An occupied bed is released by discharging or transferring the patient' : `Bed is ${bed.status.toLowerCase()}; cannot mark it ${status.toLowerCase()}`);
    }
    await auditService.logEvent({ actor: actor(auth), action: 'BED_STATUS_CHANGED', resource: 'Bed', resourceId: bedId, requestId: reqId(auth), metadata: { status } });
    return { bedId, status };
  }

  // -------------------------------------------------------- Admission
  async admit(input: AdmitInput, auth?: AuthContext) {
    const patient = await prisma.patient.findFirst({ where: { id: input.patientId, deletedAt: null } });
    if (!patient) throw new NotFoundError('Patient not found');
    if (patient.deceasedAt) throw new ConflictError('Patient is recorded as deceased');
    const bed = await prisma.bed.findFirst({ where: { id: input.bedId, isActive: true }, include: { ward: true } });
    if (!bed) throw new NotFoundError('Bed not found');
    if (bed.ward.genderAllowed !== 'ALL' && bed.ward.genderAllowed !== patient.gender) {
      throw new ValidationError(`${bed.ward.name} admits ${bed.ward.genderAllowed.toLowerCase()} patients only`);
    }
    const doctor = await prisma.user.findFirst({ where: { id: input.admittingDoctorId, status: 'ACTIVE', userRoles: { some: { role: { code: 'DOCTOR' } } } } });
    if (!doctor) throw new ValidationError('Choose an active doctor as the admitting consultant');
    if (input.schemeCode) {
      const sch = await prisma.governmentSchemeMaster.findFirst({ where: { code: input.schemeCode, isActive: true } });
      if (!sch) throw new ValidationError(`Unknown or inactive scheme ${input.schemeCode}`);
    }

    let admissionId = '';
    try {
      admissionId = await prisma.$transaction(async (tx) => {
        const took = await tx.bed.updateMany({ where: { id: bed.id, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
        if (took.count === 0) throw new ConflictError(`${bed.name} is not available (${bed.status.toLowerCase()}). Choose another bed.`);
        const encounter = await tx.encounter.create({
          data: {
            encounterNumber: await nextNumber(tx, 'encounter_number_seq', 'ENC'),
            patientId: patient.id,
            type: 'IPD',
            status: 'IN_PROGRESS',
            priority: input.source === 'EMERGENCY' ? 'EMERGENCY' : 'ROUTINE',
            department: bed.ward.departmentId,
            attendingDoctorId: doctor.id,
            reasonForVisit: input.reason,
            createdById: auth?.userId,
          },
        });
        const adm = await tx.admission.create({
          data: {
            admissionNumber: await nextNumber(tx, 'admission_number_seq', 'ADM'),
            patientId: patient.id,
            encounterId: encounter.id,
            departmentId: bed.ward.departmentId,
            admittingDoctorId: doctor.id,
            attendingDoctorId: doctor.id,
            wardId: bed.wardId,
            roomId: bed.roomId,
            bedId: bed.id,
            reason: input.reason,
            provisionalDiagnosis: input.provisionalDiagnosis ?? null,
            source: input.source,
            sourceEncounterId: input.sourceEncounterId ?? null,
            schemeCode: input.schemeCode ?? null,
            isMlc: input.isMlc,
            attendantName: input.attendantName ?? null,
            attendantPhone: input.attendantPhone ?? null,
            createdById: auth?.userId,
          },
        });
        await tx.bedStay.create({ data: { admissionId: adm.id, bedId: bed.id, wardId: bed.wardId, dailyRate: bed.dailyRate, reason: 'Admission', movedById: auth?.userId } });
        return adm.id;
      });
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictError('This patient is already admitted, or the bed was just taken. Reload and check.');
      throw e;
    }
    const dto = await this.get(admissionId);
    await auditService.logEvent({
      actor: actor(auth),
      action: 'PATIENT_ADMITTED',
      resource: 'Admission',
      resourceId: admissionId,
      requestId: reqId(auth),
      metadata: { admissionNumber: dto.admissionNumber, bed: bed.code, ward: bed.ward.code, isMlc: input.isMlc, schemeCode: input.schemeCode ?? null },
    });
    await notify({ patientId: patient.id }, { kind: 'ADMITTED', title: 'Admission confirmed', body: 'Your ward and bed details are in the app.', data: { admissionId } });
    return dto;
  }

  async transfer(id: string, input: { bedId: string; reason: string }, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.bedId === input.bedId) throw new ValidationError('Patient is already in this bed');
    const bed = await prisma.bed.findFirst({ where: { id: input.bedId, isActive: true }, include: { ward: true } });
    if (!bed) throw new NotFoundError('Bed not found');
    if (bed.ward.genderAllowed !== 'ALL' && bed.ward.genderAllowed !== a.patient.gender) {
      throw new ValidationError(`${bed.ward.name} admits ${bed.ward.genderAllowed.toLowerCase()} patients only`);
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const took = await tx.bed.updateMany({ where: { id: bed.id, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
      if (took.count === 0) throw new ConflictError(`${bed.name} is not available`);
      const moved = await tx.admission.updateMany({ where: { id: a.id, bedId: a.bedId, status: { in: ACTIVE } }, data: { bedId: bed.id, wardId: bed.wardId, roomId: bed.roomId } });
      if (moved.count === 0) throw new ConflictError('Admission changed; reload and try again');
      await tx.bed.update({ where: { id: a.bedId }, data: { status: 'CLEANING' } });
      await tx.bedStay.updateMany({ where: { admissionId: a.id, endAt: null }, data: { endAt: now } });
      await tx.bedStay.create({ data: { admissionId: a.id, bedId: bed.id, wardId: bed.wardId, startAt: now, dailyRate: bed.dailyRate, reason: input.reason, movedById: auth?.userId } });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'PATIENT_TRANSFERRED',
      resource: 'Admission',
      resourceId: a.id,
      requestId: reqId(auth),
      metadata: { from: a.bed.code, to: bed.code, reason: input.reason },
    });
    return this.get(a.id);
  }

  /** Wrongly created admission: only before anything has been charged or collected. */
  async cancel(id: string, reason: string, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.deposits.length) throw new ConflictError('Deposits have been collected on this admission; discharge it instead');
    if (await prisma.surgery.count({ where: { admissionId: a.id, status: { not: 'CANCELLED' } } })) throw new ConflictError('An operation is booked on this admission; cancel it first');
    const charges = await billingService.unbilledCharges(a.patientId, { encounterId: a.encounterId });
    if (charges.length) throw new ConflictError('Orders or medicines are already recorded on this admission; discharge it instead');
    if (Date.now() - a.admissionDate.getTime() > 24 * HOUR) throw new ConflictError('Admissions older than 24 hours cannot be cancelled');
    await prisma.$transaction(async (tx) => {
      const done = await tx.admission.updateMany({ where: { id: a.id, status: 'ADMITTED' }, data: { status: 'CANCELLED', dischargeDate: new Date() } });
      if (done.count === 0) throw new ConflictError('Admission changed; reload');
      await tx.bedStay.updateMany({ where: { admissionId: a.id, endAt: null }, data: { endAt: new Date() } });
      await tx.bed.update({ where: { id: a.bedId }, data: { status: 'AVAILABLE' } });
      await tx.encounter.update({ where: { id: a.encounterId }, data: { status: 'CANCELLED', endTime: new Date() } });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'ADMISSION_CANCELLED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { reason } });
    return this.get(a.id);
  }

  // ---------------------------------------------------------- Money
  async collectDeposit(id: string, input: { amount: number; method: 'CASH' | 'CARD' | 'UPI'; reference?: string | null }, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.finalInvoiceId) throw new ConflictError('The final bill is ready; collect the balance on the bill instead');
    const ref = input.method === 'CASH' ? null : input.reference?.trim();
    if (input.method !== 'CASH' && !ref) throw new ValidationError('Enter the card RRN / UPI UTR of the transaction');
    if (ref) {
      const dup = (await prisma.paymentTransaction.findUnique({ where: { transactionReference: ref } })) || (await prisma.admissionDeposit.findUnique({ where: { reference: ref } }));
      if (dup) throw new ConflictError(`This transaction reference is already recorded on receipt ${dup.receiptNumber}`);
    }
    const dep = await prisma.$transaction(async (tx) =>
      tx.admissionDeposit.create({
        data: {
          receiptNumber: await nextNumber(tx, 'deposit_number_seq', 'DEP'),
          admissionId: a.id,
          amount: money(input.amount),
          method: input.method,
          reference: ref ?? null,
          collectedById: auth?.userId || 'system',
        },
      })
    );
    await auditService.logEvent({
      actor: actor(auth),
      action: 'DEPOSIT_COLLECTED',
      resource: 'Admission',
      resourceId: a.id,
      requestId: reqId(auth),
      metadata: { receiptNumber: dep.receiptNumber, amount: dec(dep.amount), method: input.method },
    });
    return this.get(a.id);
  }

  /** Bed-day lines for the stay, counted up to `until`. */
  private bedLines(a: AdmissionRow, until: Date) {
    return a.stays
      .map((s, i) => {
        const days = stayDays(s.startAt, s.endAt ?? until, i === a.stays.length - 1);
        return {
          source: 'SERVICE' as const,
          sourceRefId: `BED:${s.id}`,
          description: `Bed charges — ${s.bed.name} (${days} day${days === 1 ? '' : 's'} × ₹${dec(s.dailyRate)})`,
          unitPrice: dec(s.dailyRate),
          quantity: days,
          tariffCode: 'BED-DAY',
        };
      })
      .filter((l) => l.quantity > 0 && l.unitPrice > 0);
  }

  /** Estimate of the bill so far: bed-days to now plus everything ordered or issued on this stay. */
  async runningBill(id: string) {
    const a = await this.load(id);
    if (a.finalInvoiceId) {
      const inv = toInvoiceDto(await billingService.get(a.finalInvoiceId));
      return { final: true, invoice: inv, lines: [], total: inv.totalAmount, deposits: this.depositTotal(a), unpriced: [] as Charge[] };
    }
    const charges = await billingService.unbilledCharges(a.patientId, { encounterId: stayEncounters(a) });
    const bed = this.bedLines(a, new Date());
    const lines = [
      ...bed.map((l) => ({ source: 'BED', description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, total: money(l.unitPrice * l.quantity) })),
      ...charges.filter((c) => c.priced).map((c) => {
        const price = a.schemeCode && c.schemePrice !== null ? c.schemePrice : c.unitPrice;
        return { source: c.source, description: c.description, quantity: c.quantity, unitPrice: price, total: money(price * c.quantity) };
      }),
    ];
    const total = money(lines.reduce((s, l) => s + l.total, 0));
    return { final: false, invoice: null, lines, total, deposits: this.depositTotal(a), unpriced: charges.filter((c) => !c.priced), schemeCode: a.schemeCode };
  }

  private depositTotal(a: AdmissionRow) {
    return money(a.deposits.reduce((s, d) => s + dec(d.amount), 0));
  }

  // ---------------------------------------------------- Clinical chart
  async notes(id: string) {
    const a = await this.load(id);
    const rows = await prisma.clinicalNote.findMany({
      where: { encounterId: a.encounterId, noteType: { in: ['PROGRESS_NOTE', 'NURSING_NOTE', 'OPERATIVE_NOTE'] } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const names = await userNames(rows.map((r) => r.authorId));
    return rows.map((r) => ({ id: r.id, type: r.noteType, text: r.subjective ?? '', author: names.get(r.authorId) ?? r.authorId, at: r.createdAt.toISOString() }));
  }

  /** Notes are append-only: corrections are written as a new note. */
  async addNote(id: string, input: { type: 'PROGRESS_NOTE' | 'NURSING_NOTE'; text: string }, auth?: AuthContext) {
    const a = await this.active(id);
    if (input.type === 'PROGRESS_NOTE' && !hasPermission(auth, 'ENCOUNTER.CREATE')) throw new ForbiddenError('Only doctors write progress notes');
    if (input.type === 'NURSING_NOTE' && !hasPermission(auth, 'NURSING.ACCESS')) throw new ForbiddenError('Only nursing staff write nursing notes');
    await prisma.clinicalNote.create({
      data: {
        patientId: a.patientId,
        encounterId: a.encounterId,
        noteType: input.type,
        title: input.type === 'PROGRESS_NOTE' ? 'Progress note' : 'Nursing note',
        subjective: input.text,
        authorId: auth?.userId || 'system',
      },
    });
    await auditService.logEvent({ actor: actor(auth), action: 'IPD_NOTE_ADDED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { type: input.type } });
    return this.notes(a.id);
  }

  async stopOrder(id: string, prescriptionItemId: string, auth?: AuthContext) {
    const a = await this.active(id);
    const item = await prisma.prescriptionItem.findFirst({ where: { id: prescriptionItemId, prescription: { encounterId: a.encounterId } } });
    if (!item) throw new NotFoundError('Medicine order not found on this admission');
    const res = await prisma.prescriptionItem.updateMany({ where: { id: item.id, stoppedAt: null }, data: { stoppedAt: new Date(), stoppedById: auth?.userId } });
    if (res.count === 0) throw new ConflictError('Order is already stopped');
    await auditService.logEvent({ actor: actor(auth), action: 'MEDICATION_ORDER_STOPPED', resource: 'PrescriptionItem', resourceId: item.id, requestId: reqId(auth), metadata: { admissionId: a.id, medicine: item.medicineName } });
    return this.mar(a.id, localDate());
  }

  /** Medication administration record for one facility-local day. */
  async mar(id: string, date: string) {
    const a = await this.load(id);
    const rxs = await prisma.clinicalPrescription.findMany({
      where: { encounterId: a.encounterId, status: { not: 'CANCELLED' } },
      include: { items: true },
      orderBy: { createdAt: 'asc' },
    });
    const dayStart = localDateTimeToInstant(date, '00:00');
    const dayEnd = localDateTimeToInstant(addDays(date, 1), '00:00');
    const itemIds = rxs.flatMap((r) => r.items.map((i) => i.id));
    const given = await prisma.medicationAdministration.findMany({ where: { prescriptionItemId: { in: itemIds }, scheduledAt: { gte: dayStart, lt: dayEnd } } });
    const names = await userNames(given.map((g) => g.nurseId));
    const items = rxs.flatMap((rx) =>
      rx.items.map((i) => {
        const start = rx.createdAt;
        const courseEnd = new Date(start.getTime() + i.durationDays * 24 * HOUR);
        const end = i.stoppedAt && i.stoppedAt < courseEnd ? i.stoppedAt : courseEnd;
        const times = doseTimes(i.frequency);
        const slots = times
          .map((t) => localDateTimeToInstant(date, t))
          .filter((at) => at >= start && at < end)
          .map((at) => ({ scheduledAt: at.toISOString(), record: given.find((g) => g.prescriptionItemId === i.id && g.scheduledAt.getTime() === at.getTime()) }));
        const extra = given.filter((g) => g.prescriptionItemId === i.id && !slots.some((s) => s.record?.id === g.id));
        const fmt = (g: (typeof given)[number]) => ({ status: g.status, at: g.administeredAt?.toISOString() ?? null, by: names.get(g.nurseId) ?? g.nurseId, dose: g.doseGiven, notes: g.notes });
        return {
          prescriptionItemId: i.id,
          prescriptionNumber: rx.prescriptionNumber,
          medicineName: i.medicineName,
          dosage: i.dosage,
          frequency: i.frequency,
          route: i.route,
          instructions: i.instructions,
          startedAt: start.toISOString(),
          endsAt: end.toISOString(),
          stopped: Boolean(i.stoppedAt),
          active: !i.stoppedAt && courseEnd > new Date(),
          asNeeded: times.length === 0,
          slots: slots.map((s) => ({ scheduledAt: s.scheduledAt, record: s.record ? fmt(s.record) : null })),
          asNeededDoses: extra.map((g) => ({ scheduledAt: g.scheduledAt.toISOString(), record: fmt(g) })),
        };
      })
    );
    return { date, items: items.filter((i) => i.slots.length || i.asNeededDoses.length || (i.asNeeded && i.active) || (i.active && new Date(i.startedAt) < dayEnd)) };
  }

  async administer(
    id: string,
    input: { prescriptionItemId: string; scheduledAt: string; status: 'GIVEN' | 'HELD' | 'REFUSED'; doseGiven?: string | null; notes?: string | null },
    auth?: AuthContext
  ) {
    const a = await this.active(id);
    const item = await prisma.prescriptionItem.findFirst({ where: { id: input.prescriptionItemId, prescription: { encounterId: a.encounterId, status: { not: 'CANCELLED' } } }, include: { prescription: true } });
    if (!item) throw new NotFoundError('Medicine order not found on this admission');
    const at = new Date(input.scheduledAt);
    const now = new Date();
    if (item.stoppedAt && at >= item.stoppedAt) throw new ConflictError('This order was stopped by the doctor');
    if (at < item.prescription.createdAt) throw new ValidationError('Dose time is before the order was written');
    if (input.status === 'GIVEN' && at.getTime() - now.getTime() > HOUR) throw new ValidationError('A dose cannot be charted as given more than an hour early');
    if (input.status !== 'GIVEN' && !input.notes?.trim()) throw new ValidationError('Record why the dose was held or refused');
    const times = doseTimes(item.frequency);
    if (times.length) {
      const date = localDate(at);
      const matches = times.some((t) => localDateTimeToInstant(date, t).getTime() === at.getTime());
      if (!matches) throw new ValidationError('Dose time does not match the order schedule');
    }
    try {
      await prisma.medicationAdministration.create({
        data: {
          prescriptionItemId: item.id,
          patientId: a.patientId,
          nurseId: auth?.userId || 'system',
          scheduledAt: at,
          administeredAt: input.status === 'GIVEN' ? now : null,
          doseGiven: input.doseGiven?.trim() || item.dosage,
          status: input.status,
          notes: input.notes?.trim() || null,
        },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictError('This dose has already been charted');
      throw e;
    }
    await auditService.logEvent({
      actor: actor(auth),
      action: 'MEDICATION_ADMINISTERED',
      resource: 'PrescriptionItem',
      resourceId: item.id,
      requestId: reqId(auth),
      metadata: { admissionId: a.id, status: input.status, scheduledAt: at.toISOString() },
    });
    return this.mar(a.id, localDate(at));
  }

  // ------------------------------------------------------- Discharge
  async getSummary(id: string, options: { patientId?: string; finalOnly?: boolean } = {}) {
    const a = await this.load(id);
    if (options.patientId && a.patientId !== options.patientId) throw new NotFoundError('Admission not found');
    const s = await prisma.dischargeSummary.findUnique({ where: { encounterId: a.encounterId } });
    if (!s || (options.finalOnly && s.status !== 'FINAL')) {
      if (options.finalOnly) throw new NotFoundError('The discharge summary is not ready yet');
      return null;
    }
    const names = await userNames([s.attendingDoctorId, s.authorizedById]);
    const diagnoses = await prisma.clinicalDiagnosis.findMany({ where: { encounterId: a.encounterId }, orderBy: { createdAt: 'asc' } });
    return {
      summaryNumber: s.summaryNumber,
      status: s.status,
      admissionNumber: a.admissionNumber,
      patient: { name: [a.patient.firstName, a.patient.middleName, a.patient.lastName].filter(Boolean).join(' '), uhid: a.patient.uhid, gender: a.patient.gender, age: ageYears(a.patient.dateOfBirth) },
      ward: a.ward.name,
      admissionDate: s.admissionDate.toISOString(),
      dischargeDate: a.dischargeDate?.toISOString() ?? null,
      dischargeType: a.dischargeType,
      finalDiagnosis: s.finalDiagnosis,
      diagnoses: diagnoses.map((d) => ({ icd10Code: d.icd10Code, name: d.name, type: d.type })),
      clinicalCourse: s.clinicalCourse,
      investigationsSummary: s.investigationsSummary,
      proceduresDone: s.proceduresDone,
      dischargeMedications: s.dischargeMedicationsJson as unknown[],
      conditionAtDischarge: s.conditionAtDischarge,
      followUpDate: s.followUpDate?.toISOString().slice(0, 10) ?? null,
      followUpAdvice: s.followUpAdvice,
      doctor: names.get(s.attendingDoctorId) ?? null,
      authorizedBy: s.authorizedById ? names.get(s.authorizedById) ?? null : null,
      authorizedAt: s.authorizedAt?.toISOString() ?? null,
    };
  }

  async saveSummary(id: string, input: IpdDischargeSummaryInput, auth?: AuthContext) {
    const a = await this.active(id);
    if (input.followUpDate && input.followUpDate <= localDate()) throw new ValidationError('Follow-up date must be in the future');
    const data = {
      finalDiagnosis: input.finalDiagnosis,
      clinicalCourse: input.clinicalCourse,
      investigationsSummary: input.investigationsSummary ?? null,
      proceduresDone: input.proceduresDone ?? null,
      dischargeMedicationsJson: input.dischargeMedications as Prisma.InputJsonValue,
      conditionAtDischarge: input.conditionAtDischarge,
      followUpDate: input.followUpDate ? new Date(`${input.followUpDate}T00:00:00Z`) : null,
      followUpAdvice: input.followUpAdvice ?? null,
      attendingDoctorId: auth?.userId || a.admittingDoctorId,
    };
    await prisma.$transaction(async (tx) => {
      const existing = await tx.dischargeSummary.findUnique({ where: { encounterId: a.encounterId } });
      if (existing?.status === 'FINAL') throw new ConflictError('The discharge summary is final');
      if (existing) await tx.dischargeSummary.update({ where: { id: existing.id }, data });
      else
        await tx.dischargeSummary.create({
          data: {
            ...data,
            summaryNumber: await nextNumber(tx, 'discharge_summary_number_seq', 'DCS'),
            encounterId: a.encounterId,
            admissionId: a.id,
            patientId: a.patientId,
            admissionDate: a.admissionDate,
          },
        });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'DISCHARGE_SUMMARY_SAVED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: {} });
    return this.getSummary(a.id);
  }

  /** A patient cannot be discharged with an operation booked or in progress. */
  private async assertNoOpenSurgery(admissionId: string) {
    const open = await prisma.surgery.findFirst({ where: { admissionId, status: { in: ['SCHEDULED', 'IN_THEATRE', 'IN_RECOVERY'] } } });
    if (!open) return;
    if (open.status === 'SCHEDULED') throw new ConflictError(`Operation ${open.surgeryNumber} is still booked; cancel it before discharge`);
    throw new ConflictError(`The patient is ${open.status === 'IN_THEATRE' ? 'in theatre' : 'in recovery'} (${open.surgeryNumber})`);
  }

  /** Doctor's decision to discharge: needs a summary. Billing then prepares the final bill. */
  async initiateDischarge(id: string, dischargeType: string, auth?: AuthContext) {
    const a = await this.active(id);
    await this.assertNoOpenSurgery(a.id);
    const s = await prisma.dischargeSummary.findUnique({ where: { encounterId: a.encounterId } });
    if (!s) throw new ValidationError('Write the discharge summary before initiating discharge');
    const res = await prisma.admission.updateMany({
      where: { id: a.id, status: 'ADMITTED' },
      data: { status: 'DISCHARGE_INITIATED', dischargeType, dischargeInitiatedAt: new Date(), attendingDoctorId: auth?.userId ?? a.attendingDoctorId },
    });
    if (res.count === 0) throw new ConflictError('Discharge has already been initiated');
    await prisma.dischargeSummary.update({ where: { id: s.id }, data: { authorizedById: auth?.userId ?? null } });
    await auditService.logEvent({ actor: actor(auth), action: 'DISCHARGE_INITIATED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { dischargeType } });
    return this.get(a.id);
  }

  /** Back to ADMITTED (plan changed), only while there is no final bill. */
  async revokeDischarge(id: string, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.finalInvoiceId) throw new ConflictError('The final bill has been prepared; ask billing to cancel it first');
    const res = await prisma.admission.updateMany({ where: { id: a.id, status: 'DISCHARGE_INITIATED', finalInvoiceId: null }, data: { status: 'ADMITTED', dischargeType: null, dischargeInitiatedAt: null } });
    if (res.count === 0) throw new ConflictError('Discharge is not initiated');
    await auditService.logEvent({ actor: actor(auth), action: 'DISCHARGE_REVOKED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: {} });
    return this.get(a.id);
  }

  /**
   * Final bill: bed-days up to now, every lab test, imaging study and medicine on this stay
   * (scheme rates for scheme patients), with the deposits applied. Excess deposit shows as a refund due.
   */
  async finalBill(id: string, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.status !== 'DISCHARGE_INITIATED') throw new ConflictError('The doctor must initiate discharge before the final bill');
    if (a.finalInvoiceId) throw new ConflictError('The final bill already exists');
    const charges = await billingService.unbilledCharges(a.patientId, { encounterId: stayEncounters(a) });
    const unpriced = charges.filter((c) => !c.priced);
    if (unpriced.length) throw new ValidationError(`No tariff for: ${unpriced.map((c) => c.description).join('; ')}. Add tariffs before the final bill.`);
    const bedLines = this.bedLines(a, new Date());
    if (!charges.length && !bedLines.length) throw new ValidationError('Nothing to bill on this stay');

    const invoiceId = await prisma.$transaction(async (tx) => {
      // Lock the admission so two cashiers cannot raise two final bills.
      await tx.$queryRaw`SELECT id FROM inpatient_admissions WHERE id = ${a.id} FOR UPDATE`;
      const cur = await tx.admission.findUniqueOrThrow({ where: { id: a.id } });
      if (cur.finalInvoiceId) throw new ConflictError('The final bill already exists');
      const invId = await billingService.createInvoice(
        a.patientId,
        { charges: charges.map((c) => ({ source: c.source, sourceRefId: c.sourceRefId })), lines: bedLines, schemeCode: a.schemeCode, encounterId: a.encounterId },
        auth,
        tx
      );
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invId } });
      let paid = 0;
      const deposits = await tx.admissionDeposit.findMany({ where: { admissionId: a.id, appliedInvoiceId: null }, orderBy: { collectedAt: 'asc' } });
      for (const d of deposits) {
        await tx.paymentTransaction.create({
          data: {
            receiptNumber: `ADJ-${d.receiptNumber}`,
            invoiceId: invId,
            amount: d.amount,
            paymentMethod: 'DEPOSIT',
            transactionReference: `DEPOSIT:${d.receiptNumber}`,
            collectedById: auth?.userId || 'system',
          },
        });
        await tx.admissionDeposit.update({ where: { id: d.id }, data: { appliedInvoiceId: invId } });
        paid += dec(d.amount);
      }
      if (paid > 0) {
        await tx.invoice.update({ where: { id: invId }, data: { paidAmount: money(paid), status: statusFor(dec(inv.payableAmount), paid, 0, inv.status) } });
      }
      await tx.admission.update({ where: { id: a.id }, data: { finalInvoiceId: invId } });
      return invId;
    });
    const inv = toInvoiceDto(await billingService.get(invoiceId));
    await auditService.logEvent({
      actor: actor(auth),
      action: 'IPD_FINAL_BILL_CREATED',
      resource: 'Admission',
      resourceId: a.id,
      requestId: reqId(auth),
      metadata: { invoiceNumber: inv.invoiceNumber, total: inv.totalAmount, deposits: this.depositTotal(a), schemeCode: a.schemeCode },
    });
    return inv;
  }

  /** Billing supervisor lets the patient go with an unpaid balance (e.g. scheme pre-auth pending). */
  async approveCredit(id: string, reason: string, auth?: AuthContext) {
    const a = await this.active(id);
    await prisma.admission.update({ where: { id: a.id }, data: { creditApprovedById: auth?.userId ?? 'system' } });
    await auditService.logEvent({ actor: actor(auth), action: 'DISCHARGE_CREDIT_APPROVED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { reason } });
    return this.get(a.id);
  }

  /** Patient leaves: needs the final bill settled (or credit approved). Bed goes for cleaning. */
  async completeDischarge(id: string, auth?: AuthContext) {
    const a = await this.active(id);
    if (a.status !== 'DISCHARGE_INITIATED') throw new ConflictError('Discharge has not been initiated by the doctor');
    if (!a.finalInvoiceId && !a.creditApprovedById) throw new ConflictError('The final bill has not been prepared');
    if (a.finalInvoiceId) {
      const inv = toInvoiceDto(await billingService.get(a.finalInvoiceId));
      if (inv.balanceDue > 0 && !a.creditApprovedById) throw new ConflictError(`₹${inv.balanceDue} is still due on ${inv.invoiceNumber}. Collect it, or get a billing supervisor to approve credit.`);
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const done = await tx.admission.updateMany({ where: { id: a.id, status: 'DISCHARGE_INITIATED' }, data: { status: 'DISCHARGED', dischargeDate: now, dischargedById: auth?.userId } });
      if (done.count === 0) throw new ConflictError('Admission changed; reload');
      await tx.bedStay.updateMany({ where: { admissionId: a.id, endAt: null }, data: { endAt: now } });
      await tx.bed.update({ where: { id: a.bedId }, data: { status: 'CLEANING' } });
      await tx.encounter.update({ where: { id: a.encounterId }, data: { status: 'COMPLETED', endTime: now, updatedById: auth?.userId } });
      await tx.clinicalPrescription.updateMany({ where: { encounterId: a.encounterId, status: 'ACTIVE' }, data: { status: 'COMPLETED' } });
      await tx.patientDevice.updateMany({ where: { admissionId: a.id, removedAt: null }, data: { removedAt: now, removedById: auth?.userId, removalReason: 'Discharged' } });
      await tx.dischargeSummary.update({ where: { encounterId: a.encounterId }, data: { status: 'FINAL', dischargeDate: now, authorizedAt: now } });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'PATIENT_DISCHARGED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { dischargeType: a.dischargeType, creditApproved: Boolean(a.creditApprovedById) } });
    await careContextReady('discharge', a.id, a.patientId, `Discharge summary ${a.admissionNumber}`, auth?.userId);
    await notify({ patientId: a.patientId }, { kind: 'DISCHARGED', title: 'Discharge summary ready', body: 'Your discharge summary and medicines are in the app.', data: { admissionId: a.id } });
    return this.get(a.id);
  }
}

export const ipdService = new IpdService();
