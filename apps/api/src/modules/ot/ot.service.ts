import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import { hasPermission } from '@chikitsaalye/auth';
import {
  preOpMissing,
  OT_CHECKLIST_SCHEMAS,
  type OtAnaesthesiaEntryInput,
  type OtOperativeNoteInput,
  type OtPacInput,
  type OtPreOpInput,
  type OtRecoveryDischargeInput,
  type OtRescheduleInput,
  type OtScheduleInput,
  type OtTimeInput,
} from '@chikitsaalye/validation';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { ipdService } from '../ipd/ipd.service.js';
import { addDays, localDate, localDateTimeToInstant } from '../../lib/facility-time.js';

const MIN = 60 * 1000;
/** Bookings that hold the theatre and the surgeon. */
const BOOKED = ['SCHEDULED', 'IN_THEATRE'];
export const ACTIVE_SURGERY = ['SCHEDULED', 'IN_THEATRE', 'IN_RECOVERY'];
/** Recorded times, in the order they must happen. */
const TIME_FIELDS = {
  IN_ROOM: 'inRoomAt',
  ANAESTHESIA_START: 'anaesthesiaStartAt',
  INCISION: 'incisionAt',
  CLOSURE: 'closureAt',
  ANAESTHESIA_END: 'anaesthesiaEndAt',
  OUT_OF_ROOM: 'outOfRoomAt',
} as const;
const TIME_LABEL: Record<keyof typeof TIME_FIELDS, string> = {
  IN_ROOM: 'Patient in theatre',
  ANAESTHESIA_START: 'Anaesthesia started',
  INCISION: 'Incision',
  CLOSURE: 'Closure',
  ANAESTHESIA_END: 'Anaesthesia ended',
  OUT_OF_ROOM: 'Out of theatre',
};

const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const reqId = (auth?: AuthContext) => auth?.requestId || 'req_unknown';
const isDoctor = (auth?: AuthContext) => hasPermission(auth, 'ENCOUNTER.CREATE') && hasPermission(auth, 'ENCOUNTER.UPDATE');
const json = (v: unknown) => v as Prisma.InputJsonValue;
const obj = (v: Prisma.JsonValue | null) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const hhmm = (d: Date) => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

async function nextNumber(tx: Prisma.TransactionClient, seq: string, prefix: string) {
  const rows = await tx.$queryRawUnsafe<{ seq: bigint }[]>(`SELECT nextval('${seq}') AS seq`);
  return `${prefix}-${new Date().getFullYear()}-${String(Number(rows[0].seq)).padStart(6, '0')}`;
}

function ageYears(dob: Date | null) {
  if (!dob) return null;
  const now = new Date();
  let a = now.getFullYear() - dob.getFullYear();
  if (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate())) a--;
  return a;
}

const include = {
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true, allergies: { where: { status: 'ACTIVE' }, select: { allergen: true, severity: true, reaction: true } } } },
  theatre: true,
  procedure: { select: { id: true, code: true, name: true } },
} satisfies Prisma.SurgeryInclude;
type Row = Prisma.SurgeryGetPayload<{ include: typeof include }>;

async function names(ids: Array<string | null | undefined>) {
  const list = Array.from(new Set(ids.filter((x): x is string => Boolean(x))));
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

/** What stops the patient from being wheeled in. */
function blockers(s: Row) {
  const b: string[] = [];
  if (!s.pacAt) b.push('Pre-anaesthetic check');
  else if (s.pacFitness === 'UNFIT') b.push('Anaesthetist has marked the patient unfit');
  for (const m of preOpMissing(obj(s.preOp) as Partial<OtPreOpInput> | null, s)) b.push(`Pre-op: ${m}`);
  return b;
}

function toDto(s: Row, n: Map<string, string>, admission?: { admissionNumber: string; bed: string; ward: string; status: string } | null) {
  const p = s.patient;
  const who = (id: string | null) => (id ? { id, name: n.get(id) ?? id } : null);
  const step = (data: Prisma.JsonValue | null, at: Date | null, by: string | null) => (at ? { ...(obj(data) ?? {}), at: at.toISOString(), by: who(by) } : null);
  const block = s.status === 'SCHEDULED' ? blockers(s) : [];
  return {
    id: s.id,
    surgeryNumber: s.surgeryNumber,
    status: s.status,
    priority: s.priority,
    side: s.side,
    diagnosis: s.diagnosis,
    patient: {
      id: p.id,
      uhid: p.uhid,
      name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
      gender: p.gender,
      age: ageYears(p.dateOfBirth),
      allergies: p.allergies,
    },
    admissionId: s.admissionId,
    encounterId: s.encounterId,
    admission: admission ?? null,
    theatre: { id: s.theatre.id, code: s.theatre.code, name: s.theatre.name, isEmergency: s.theatre.isEmergency },
    procedure: { id: s.procedure.id, code: s.procedure.code, name: s.procedureName },
    scheduledStart: s.scheduledStart.toISOString(),
    scheduledEnd: s.scheduledEnd.toISOString(),
    durationMinutes: Math.round((s.scheduledEnd.getTime() - s.scheduledStart.getTime()) / MIN),
    surgeon: who(s.surgeonId)!,
    anaesthetist: who(s.anaesthetistId),
    assistants: s.assistants,
    plannedAnaesthesia: s.plannedAnaesthesia,
    anaesthesiaType: s.anaesthesiaType,
    bloodUnitsRequired: s.bloodUnitsRequired,
    pac: s.pacAt ? { ...(obj(s.pac) ?? {}), asaGrade: s.asaGrade, fitness: s.pacFitness, at: s.pacAt.toISOString(), by: who(s.pacById) } : null,
    preOp: {
      ...(obj(s.preOp) ?? {}),
      complete: s.preOpComplete,
      missing: preOpMissing(obj(s.preOp) as Partial<OtPreOpInput> | null, s),
      at: s.preOpAt?.toISOString() ?? null,
      by: who(s.preOpById),
    },
    checklist: {
      signIn: step(s.signIn, s.signInAt, s.signInById),
      timeOut: step(s.timeOut, s.timeOutAt, s.timeOutById),
      signOut: step(s.signOut, s.signOutAt, s.signOutById),
    },
    times: {
      inRoomAt: s.inRoomAt?.toISOString() ?? null,
      anaesthesiaStartAt: s.anaesthesiaStartAt?.toISOString() ?? null,
      incisionAt: s.incisionAt?.toISOString() ?? null,
      closureAt: s.closureAt?.toISOString() ?? null,
      anaesthesiaEndAt: s.anaesthesiaEndAt?.toISOString() ?? null,
      outOfRoomAt: s.outOfRoomAt?.toISOString() ?? null,
      recoveryOutAt: s.recoveryOutAt?.toISOString() ?? null,
    },
    operativeNote: s.operativeNoteAt ? { ...(obj(s.operativeNote) ?? {}), at: s.operativeNoteAt.toISOString(), by: who(s.operativeNoteById) } : null,
    recovery: s.recoveryOutAt ? { aldreteScore: s.aldreteScore, notes: s.recoveryNotes, destination: s.destination } : null,
    cancellation: s.cancelledAt ? { reason: s.cancelReason, at: s.cancelledAt.toISOString(), by: who(s.cancelledById) } : null,
    rescheduleCount: s.rescheduleCount,
    readiness: { canWheelIn: s.status === 'SCHEDULED' && block.length === 0, blockers: block },
  };
}
export type SurgeryDto = ReturnType<typeof toDto>;

export class OtService {
  private async load(id: string) {
    const s = await prisma.surgery.findFirst({ where: { OR: [{ id }, { surgeryNumber: id }] }, include });
    if (!s) throw new NotFoundError('Surgery not found');
    return s;
  }

  private async dtos(rows: Row[]) {
    const n = await names(rows.flatMap((s) => [s.surgeonId, s.anaesthetistId, s.pacById, s.preOpById, s.signInById, s.timeOutById, s.signOutById, s.operativeNoteById, s.cancelledById]));
    const adm = await prisma.admission.findMany({
      where: { id: { in: rows.map((s) => s.admissionId) } },
      select: { id: true, admissionNumber: true, status: true, bed: { select: { name: true } }, ward: { select: { name: true } } },
    });
    const byId = new Map(adm.map((a) => [a.id, { admissionNumber: a.admissionNumber, bed: a.bed.name, ward: a.ward.name, status: a.status }]));
    return rows.map((s) => toDto(s, n, byId.get(s.admissionId)));
  }

  async get(id: string) {
    const s = await this.load(id);
    const [dto] = await this.dtos([s]);
    const events = await prisma.surgeryEvent.findMany({ where: { surgeryId: s.id }, orderBy: { at: 'asc' } });
    const n = await names(events.map((e) => e.byId));
    return {
      ...dto,
      events: events.map((e) => ({ id: e.id, type: e.type, at: e.at.toISOString(), by: e.byId ? n.get(e.byId) ?? e.byId : null, details: e.details })),
    };
  }

  /** Bookable procedures, with the typical duration to prefill the slot. */
  async procedures() {
    return prisma.procedureMaster.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true, category: true, typicalDurationMinutes: true },
      orderBy: { name: 'asc' },
    });
  }

  async theatres() {
    return prisma.operationTheatre.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
  }

  /** The day's list per theatre, plus anything still in theatre or recovery from earlier. */
  async schedule(date = localDate()) {
    const from = localDateTimeToInstant(date, '00:00');
    const to = localDateTimeToInstant(addDays(date, 1), '00:00');
    const rows = await prisma.surgery.findMany({
      where: { OR: [{ scheduledStart: { gte: from, lt: to } }, { status: { in: ['IN_THEATRE', 'IN_RECOVERY'] } }] },
      include,
      orderBy: { scheduledStart: 'asc' },
    });
    const list = await this.dtos(rows);
    const theatres = await this.theatres();
    return {
      date,
      theatres: theatres.map((t) => ({
        id: t.id,
        code: t.code,
        name: t.name,
        isEmergency: t.isEmergency,
        inUse: list.find((s) => s.theatre.id === t.id && s.status === 'IN_THEATRE')?.surgeryNumber ?? null,
        surgeries: list.filter((s) => s.theatre.id === t.id && s.status !== 'IN_RECOVERY'),
      })),
      recovery: list.filter((s) => s.status === 'IN_RECOVERY'),
      counts: {
        scheduled: list.filter((s) => s.status === 'SCHEDULED').length,
        ready: list.filter((s) => s.readiness.canWheelIn).length,
        inTheatre: list.filter((s) => s.status === 'IN_THEATRE').length,
        inRecovery: list.filter((s) => s.status === 'IN_RECOVERY').length,
        completed: list.filter((s) => s.status === 'COMPLETED').length,
        cancelled: list.filter((s) => s.status === 'CANCELLED').length,
      },
    };
  }

  async list(filter: { admissionId?: string; patientId?: string; status?: string; from?: string; to?: string } = {}) {
    const where: Prisma.SurgeryWhereInput = {};
    if (filter.admissionId) where.admissionId = filter.admissionId;
    if (filter.patientId) where.patientId = filter.patientId;
    if (filter.status) where.status = { in: filter.status.split(',') };
    if (filter.from || filter.to) {
      where.scheduledStart = {
        ...(filter.from ? { gte: localDateTimeToInstant(filter.from, '00:00') } : {}),
        ...(filter.to ? { lt: localDateTimeToInstant(addDays(filter.to, 1), '00:00') } : {}),
      };
    }
    const rows = await prisma.surgery.findMany({ where, include, orderBy: { scheduledStart: 'desc' }, take: 200 });
    return this.dtos(rows);
  }

  private async doctor(id: string, role: string) {
    const u = await prisma.user.findFirst({ where: { id, status: 'ACTIVE', userRoles: { some: { role: { code: 'DOCTOR' } } } }, select: { id: true, fullName: true } });
    if (!u) throw new ValidationError(`${role} must be an active doctor`);
    return u;
  }

  /** Theatre, surgeon and patient may not be double-booked. Runs inside the booking transaction. */
  private async assertFree(
    tx: Prisma.TransactionClient,
    w: { theatreId: string; surgeonId: string; patientId: string; start: Date; end: Date; exceptId?: string }
  ) {
    // Serialise bookings for the same theatre / surgeon so two desks cannot take the same slot.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'ot:' + w.theatreId}))`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'surgeon:' + w.surgeonId}))`;
    const clash = await tx.surgery.findMany({
      where: {
        id: w.exceptId ? { not: w.exceptId } : undefined,
        status: { in: BOOKED },
        scheduledStart: { lt: w.end },
        scheduledEnd: { gt: w.start },
        OR: [{ theatreId: w.theatreId }, { surgeonId: w.surgeonId }, { patientId: w.patientId }],
      },
      include: { theatre: true },
    });
    for (const c of clash) {
      const when = `${hhmm(c.scheduledStart)}–${hhmm(c.scheduledEnd)}`;
      if (c.theatreId === w.theatreId) throw new ConflictError(`${c.theatre.code} is booked ${when} (${c.surgeryNumber})`);
      if (c.surgeonId === w.surgeonId) throw new ConflictError(`The surgeon is operating in ${c.theatre.code} ${when} (${c.surgeryNumber})`);
      throw new ConflictError(`This patient already has an operation booked ${when} (${c.surgeryNumber})`);
    }
  }

  async scheduleSurgery(input: OtScheduleInput, auth?: AuthContext) {
    const a = await prisma.admission.findFirst({ where: { OR: [{ id: input.admissionId }, { admissionNumber: input.admissionId }] } });
    if (!a) throw new NotFoundError('Admission not found');
    if (a.status !== 'ADMITTED') throw new ConflictError(a.status === 'DISCHARGE_INITIATED' ? 'Discharge has been initiated for this patient' : `This admission is ${a.status.toLowerCase()}`);
    const [theatre, procedure] = await Promise.all([
      prisma.operationTheatre.findFirst({ where: { id: input.theatreId, isActive: true } }),
      prisma.procedureMaster.findFirst({ where: { id: input.procedureId, isActive: true } }),
    ]);
    if (!theatre) throw new NotFoundError('Theatre not found');
    if (!procedure) throw new NotFoundError('Procedure not found');
    await this.doctor(input.surgeonId, 'Surgeon');
    if (input.anaesthetistId) await this.doctor(input.anaesthetistId, 'Anaesthetist');
    const start = new Date(input.scheduledStart);
    if (start.getTime() < Date.now() - 15 * MIN) throw new ValidationError('The start time is in the past');
    const end = new Date(start.getTime() + input.durationMinutes * MIN);

    const s = await prisma.$transaction(async (tx) => {
      await this.assertFree(tx, { theatreId: theatre.id, surgeonId: input.surgeonId, patientId: a.patientId, start, end });
      const created = await tx.surgery.create({
        data: {
          surgeryNumber: await nextNumber(tx, 'surgery_number_seq', 'SRG'),
          patientId: a.patientId,
          admissionId: a.id,
          encounterId: a.encounterId,
          theatreId: theatre.id,
          procedureId: procedure.id,
          procedureName: procedure.name,
          side: input.side,
          priority: input.priority,
          diagnosis: input.diagnosis,
          scheduledStart: start,
          scheduledEnd: end,
          surgeonId: input.surgeonId,
          assistants: input.assistants ?? null,
          anaesthetistId: input.anaesthetistId ?? null,
          plannedAnaesthesia: input.plannedAnaesthesia,
          bloodUnitsRequired: input.bloodUnitsRequired,
          createdById: auth?.userId ?? null,
        },
      });
      await tx.surgeryEvent.create({ data: { surgeryId: created.id, type: 'SCHEDULED', byId: auth?.userId, details: json({ theatre: theatre.code, start: start.toISOString(), durationMinutes: input.durationMinutes }) } });
      return created;
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'SURGERY_SCHEDULED',
      resource: 'Surgery',
      resourceId: s.id,
      requestId: reqId(auth),
      metadata: { surgeryNumber: s.surgeryNumber, admissionNumber: a.admissionNumber, theatre: theatre.code, procedure: procedure.code, priority: input.priority },
    });
    if (input.surgeonId !== auth?.userId) {
      await notify({ userId: input.surgeonId }, { kind: 'OT_SCHEDULED', title: 'Operation scheduled', body: `${s.surgeryNumber} in ${theatre.code} at ${hhmm(start)}`, data: { surgeryId: s.id } });
    }
    return this.get(s.id);
  }

  async reschedule(id: string, input: OtRescheduleInput, auth?: AuthContext) {
    const s = await this.load(id);
    if (s.status !== 'SCHEDULED') throw new ConflictError('Only a scheduled operation can be moved');
    const theatreId = input.theatreId ?? s.theatreId;
    if (!(await prisma.operationTheatre.findFirst({ where: { id: theatreId, isActive: true } }))) throw new NotFoundError('Theatre not found');
    const start = new Date(input.scheduledStart);
    if (start.getTime() < Date.now() - 15 * MIN) throw new ValidationError('The start time is in the past');
    const end = new Date(start.getTime() + input.durationMinutes * MIN);
    await prisma.$transaction(async (tx) => {
      await this.assertFree(tx, { theatreId, surgeonId: s.surgeonId, patientId: s.patientId, start, end, exceptId: s.id });
      const done = await tx.surgery.updateMany({
        where: { id: s.id, status: 'SCHEDULED' },
        data: { theatreId, scheduledStart: start, scheduledEnd: end, rescheduleCount: { increment: 1 } },
      });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({
        data: {
          surgeryId: s.id,
          type: 'RESCHEDULED',
          byId: auth?.userId,
          details: json({ from: s.scheduledStart.toISOString(), to: start.toISOString(), fromTheatre: s.theatre.code, theatreId, reason: input.reason }),
        },
      });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'SURGERY_RESCHEDULED', resource: 'Surgery', resourceId: s.id, requestId: reqId(auth), metadata: { surgeryNumber: s.surgeryNumber, reason: input.reason } });
    return this.get(s.id);
  }

  async cancel(id: string, reason: string, auth?: AuthContext) {
    const s = await this.load(id);
    if (s.status !== 'SCHEDULED') throw new ConflictError('Only an operation that has not started can be cancelled');
    await prisma.$transaction(async (tx) => {
      const done = await tx.surgery.updateMany({ where: { id: s.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', cancelReason: reason, cancelledAt: new Date(), cancelledById: auth?.userId } });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: 'CANCELLED', byId: auth?.userId, details: json({ reason }) } });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'SURGERY_CANCELLED', resource: 'Surgery', resourceId: s.id, requestId: reqId(auth), metadata: { surgeryNumber: s.surgeryNumber, reason } });
    return this.get(s.id);
  }

  /** Pre-anaesthetic check: the anaesthetist who does it becomes the case's anaesthetist if none was named. */
  async pac(id: string, input: OtPacInput, auth?: AuthContext) {
    if (!isDoctor(auth)) throw new ForbiddenError('Only an anaesthetist (doctor) records the pre-anaesthetic check');
    const s = await this.load(id);
    if (s.status !== 'SCHEDULED') throw new ConflictError('The pre-anaesthetic check is done before the patient goes in');
    const { asaGrade, fitness, plannedAnaesthesia, ...rest } = input;
    await prisma.$transaction(async (tx) => {
      const done = await tx.surgery.updateMany({
        where: { id: s.id, status: 'SCHEDULED' },
        data: {
          pacAt: new Date(),
          pacById: auth?.userId,
          asaGrade,
          pacFitness: fitness,
          pac: json(rest),
          plannedAnaesthesia,
          anaesthetistId: s.anaesthetistId ?? auth?.userId ?? null,
        },
      });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: 'PAC_RECORDED', byId: auth?.userId, details: json({ asaGrade: `${asaGrade}${input.emergency ? 'E' : ''}`, fitness, plannedAnaesthesia }) } });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'SURGERY_PAC_RECORDED', resource: 'Surgery', resourceId: s.id, requestId: reqId(auth), metadata: { asaGrade, fitness } });
    return this.get(s.id);
  }

  async preOp(id: string, input: OtPreOpInput, auth?: AuthContext) {
    if (!hasPermission(auth, 'NURSING.ACCESS') && !hasPermission(auth, 'OT.ACCESS')) throw new ForbiddenError('Only nursing or theatre staff fill the pre-op checklist');
    const s = await this.load(id);
    if (s.status !== 'SCHEDULED') throw new ConflictError('The pre-op checklist is closed once the patient is in theatre');
    const complete = preOpMissing(input, s).length === 0;
    await prisma.$transaction(async (tx) => {
      const done = await tx.surgery.updateMany({ where: { id: s.id, status: 'SCHEDULED' }, data: { preOp: json(input), preOpComplete: complete, preOpAt: new Date(), preOpById: auth?.userId } });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: 'PRE_OP_CHECKLIST', byId: auth?.userId, details: json({ complete }) } });
    });
    return this.get(s.id);
  }

  /** WHO surgical safety checklist: sign in before induction, time out before incision, sign out before leaving. */
  async checklist(id: string, phase: keyof typeof OT_CHECKLIST_SCHEMAS, input: Record<string, unknown>, auth?: AuthContext) {
    const s = await this.load(id);
    if (s.status !== 'IN_THEATRE') throw new ConflictError('The safety checklist is done with the patient in theatre');
    let data: Prisma.SurgeryUpdateManyMutationInput;
    let where: Prisma.SurgeryWhereInput;
    const now = new Date();
    if (phase === 'sign-in') {
      if (s.signInAt) throw new ConflictError('Sign in is already done');
      if (s.anaesthesiaStartAt) throw new ConflictError('Sign in must be done before induction of anaesthesia');
      data = { signIn: json(input), signInAt: now, signInById: auth?.userId };
      where = { signInAt: null, anaesthesiaStartAt: null };
    } else if (phase === 'time-out') {
      if (!s.signInAt) throw new ConflictError('Complete sign in first');
      if (s.timeOutAt) throw new ConflictError('Time out is already done');
      if (s.incisionAt) throw new ConflictError('Time out must be done before the incision');
      data = { timeOut: json(input), timeOutAt: now, timeOutById: auth?.userId };
      where = { timeOutAt: null, incisionAt: null, signInAt: { not: null } };
    } else {
      if (!s.closureAt) throw new ConflictError('Sign out is done at closure: record the closure time first');
      if (s.signOutAt) throw new ConflictError('Sign out is already done');
      data = { signOut: json(input), signOutAt: now, signOutById: auth?.userId };
      where = { signOutAt: null, closureAt: { not: null } };
    }
    const type = `WHO_${phase.replace('-', '_').toUpperCase()}`;
    await prisma.$transaction(async (tx) => {
      const done = await tx.surgery.updateMany({ where: { id: s.id, status: 'IN_THEATRE', ...where }, data });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type, byId: auth?.userId } });
      if (phase === 'sign-out' && input.countsCorrect === false) {
        await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: 'COUNT_DISCREPANCY', byId: auth?.userId, details: json({ action: input.countDiscrepancyAction }) } });
      }
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: phase === 'sign-out' && input.countsCorrect === false ? 'SURGERY_COUNT_DISCREPANCY' : `SURGERY_${type}`,
      resource: 'Surgery',
      resourceId: s.id,
      requestId: reqId(auth),
      metadata: { surgeryNumber: s.surgeryNumber },
    });
    return this.get(s.id);
  }

  /** Theatre times, in order. In-room starts the case; out-of-room moves the patient to recovery. */
  async recordTime(id: string, input: OtTimeInput, auth?: AuthContext) {
    const s = await this.load(id);
    const field = TIME_FIELDS[input.event];
    const at = input.at ? new Date(input.at) : new Date();
    if (at.getTime() > Date.now() + 5 * MIN) throw new ValidationError('The time cannot be in the future');
    if (s[field]) throw new ConflictError(`${TIME_LABEL[input.event]} is already recorded`);

    const order = Object.keys(TIME_FIELDS) as Array<keyof typeof TIME_FIELDS>;
    const idx = order.indexOf(input.event);
    for (const prev of order.slice(0, idx)) {
      const t = s[TIME_FIELDS[prev]];
      if (t && at < t) throw new ValidationError(`${TIME_LABEL[input.event]} cannot be before ${TIME_LABEL[prev].toLowerCase()} (${hhmm(t)})`);
    }

    const data: Prisma.SurgeryUpdateManyMutationInput = { [field]: at };
    let fromStatus = 'IN_THEATRE';
    switch (input.event) {
      case 'IN_ROOM': {
        if (s.status !== 'SCHEDULED') throw new ConflictError(`This operation is ${s.status.toLowerCase().replace('_', ' ')}`);
        const b = blockers(s);
        if (b.length) throw new ConflictError(`Not ready for theatre: ${b.join('; ')}`);
        const adm = await prisma.admission.findUnique({ where: { id: s.admissionId } });
        if (!adm || !['ADMITTED', 'DISCHARGE_INITIATED'].includes(adm.status)) throw new ConflictError('The patient is no longer admitted');
        fromStatus = 'SCHEDULED';
        data.status = 'IN_THEATRE';
        break;
      }
      case 'ANAESTHESIA_START':
        if (!s.inRoomAt) throw new ConflictError('Record the patient in theatre first');
        if (!s.signInAt) throw new ConflictError('Complete the WHO sign in before induction');
        data.anaesthesiaType = input.anaesthesiaType!;
        break;
      case 'INCISION':
        if (!s.anaesthesiaStartAt) throw new ConflictError('Record the start of anaesthesia first');
        if (!s.timeOutAt) throw new ConflictError('Complete the WHO time out before the incision');
        break;
      case 'CLOSURE':
        if (!s.incisionAt) throw new ConflictError('Record the incision first');
        break;
      case 'ANAESTHESIA_END':
        if (!s.anaesthesiaStartAt) throw new ConflictError('Anaesthesia was not started');
        if (!s.closureAt) throw new ConflictError('Record the closure first');
        break;
      case 'OUT_OF_ROOM':
        if (!s.closureAt || !s.anaesthesiaEndAt) throw new ConflictError('Record closure and the end of anaesthesia first');
        if (!s.signOutAt) throw new ConflictError('Complete the WHO sign out before the patient leaves theatre');
        data.status = 'IN_RECOVERY';
        break;
    }
    try {
      await prisma.$transaction(async (tx) => {
        const done = await tx.surgery.updateMany({ where: { id: s.id, status: fromStatus, [field]: null }, data });
        if (done.count === 0) throw new ConflictError('The operation changed; reload');
        await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: input.event, at, byId: auth?.userId, details: input.anaesthesiaType ? json({ anaesthesiaType: input.anaesthesiaType }) : undefined } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictError(`${s.theatre.code} already has a patient on the table, or this patient is in another operation`);
      }
      throw e;
    }
    await auditService.logEvent({ actor: actor(auth), action: `SURGERY_${input.event}`, resource: 'Surgery', resourceId: s.id, requestId: reqId(auth), metadata: { surgeryNumber: s.surgeryNumber, at: at.toISOString() } });
    return this.get(s.id);
  }

  /** Intra-operative and recovery chart: vitals, drugs, fluids, blood, notes. */
  async anaesthesiaEntry(id: string, input: OtAnaesthesiaEntryInput, auth?: AuthContext) {
    const s = await this.load(id);
    if (s.status !== 'IN_THEATRE' && s.status !== 'IN_RECOVERY') throw new ConflictError('The anaesthesia chart is open while the patient is in theatre or recovery');
    const { kind, at, ...details } = input;
    const when = at ? new Date(at) : new Date();
    if (when.getTime() > Date.now() + 5 * MIN) throw new ValidationError('The time cannot be in the future');
    if (s.inRoomAt && when < s.inRoomAt) throw new ValidationError('The entry is before the patient came into theatre');
    await prisma.surgeryEvent.create({ data: { surgeryId: s.id, type: `ANAES_${kind}`, at: when, byId: auth?.userId, details: json(details) } });
    return this.get(s.id);
  }

  async operativeNote(id: string, input: OtOperativeNoteInput, auth?: AuthContext) {
    if (!isDoctor(auth)) throw new ForbiddenError('Only the operating surgeon writes the operative note');
    const s = await this.load(id);
    if (!s.incisionAt) throw new ConflictError('The operative note is written after the operation has started');
    if (s.status === 'COMPLETED') throw new ConflictError('The case is closed; add a progress note to the inpatient chart instead');
    if (s.status === 'CANCELLED') throw new ConflictError('This operation was cancelled');
    await prisma.$transaction(async (tx) => {
      await tx.surgery.update({ where: { id: s.id }, data: { operativeNote: json(input), operativeNoteAt: new Date(), operativeNoteById: auth?.userId } });
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: s.operativeNoteAt ? 'OPERATIVE_NOTE_AMENDED' : 'OPERATIVE_NOTE_SIGNED', byId: auth?.userId } });
    });
    await auditService.logEvent({ actor: actor(auth), action: 'SURGERY_OPERATIVE_NOTE', resource: 'Surgery', resourceId: s.id, requestId: reqId(auth), metadata: { surgeryNumber: s.surgeryNumber, amended: Boolean(s.operativeNoteAt) } });
    return this.get(s.id);
  }

  /** Out of recovery to the ward or ICU. The operative note goes into the inpatient chart. */
  async recoveryDischarge(id: string, input: OtRecoveryDischargeInput, auth?: AuthContext) {
    const s = await this.load(id);
    if (s.status !== 'IN_RECOVERY') throw new ConflictError('The patient is not in recovery');
    if (!s.operativeNoteAt) throw new ConflictError('The surgeon must sign the operative note before the patient leaves recovery');
    const now = new Date();
    if (input.destination === 'ICU') {
      const bed = await prisma.bed.findFirst({ where: { id: input.icuBedId!, isActive: true }, include: { ward: true } });
      if (!bed || bed.ward.wardType !== 'ICU') throw new ValidationError('Choose a bed in an ICU');
    }
    const note = obj(s.operativeNote) as OtOperativeNoteInput | null;
    await prisma.$transaction(async (tx) => {
      const done = await tx.surgery.updateMany({
        where: { id: s.id, status: 'IN_RECOVERY' },
        data: {
          status: 'COMPLETED',
          recoveryOutAt: now,
          aldreteScore: input.aldreteScore,
          recoveryNotes: [input.notes, input.lowScoreReason ? `Shifted with Aldrete ${input.aldreteScore}: ${input.lowScoreReason}` : null].filter(Boolean).join('\n') || null,
          destination: input.destination,
        },
      });
      if (done.count === 0) throw new ConflictError('The operation changed; reload');
      await tx.surgeryEvent.create({ data: { surgeryId: s.id, type: 'RECOVERY_DISCHARGE', byId: auth?.userId, details: json({ aldreteScore: input.aldreteScore, destination: input.destination }) } });
      if (note) {
        await tx.clinicalNote.create({
          data: {
            patientId: s.patientId,
            encounterId: s.encounterId,
            noteType: 'OPERATIVE_NOTE',
            title: `Operative note — ${s.surgeryNumber}`,
            subjective: [
              `${note.procedurePerformed} (${s.surgeryNumber}, ${s.theatre.code}).`,
              `Diagnosis: ${note.postOpDiagnosis}.`,
              `Findings: ${note.findings}`,
              `Blood loss: ${note.estimatedBloodLossMl} ml. Complications: ${note.complications}.`,
              note.implants?.length ? `Implants: ${note.implants.map((i) => `${i.name} ×${i.quantity} (lot ${i.lotNumber})`).join(', ')}.` : null,
              note.specimens?.length ? `Specimens: ${note.specimens.map((x) => `${x.name} → ${x.sentFor.toLowerCase()}`).join(', ')}.` : null,
              note.drains ? `Drains: ${note.drains}.` : null,
              `Post-op orders: ${note.postOpInstructions}`,
            ]
              .filter(Boolean)
              .join('\n'),
            authorId: s.operativeNoteById || auth?.userId || 'system',
          },
        });
      }
    });
    if (input.destination === 'ICU') {
      try {
        await ipdService.transfer(s.admissionId, { bedId: input.icuBedId!, reason: `Post-operative care after ${s.surgeryNumber}` }, auth);
      } catch (e) {
        // Keep the patient in recovery if the ICU bed could not be taken.
        await prisma.$transaction([
          prisma.surgery.update({ where: { id: s.id }, data: { status: 'IN_RECOVERY', recoveryOutAt: null, aldreteScore: null, recoveryNotes: null, destination: null } }),
          prisma.surgeryEvent.deleteMany({ where: { surgeryId: s.id, type: 'RECOVERY_DISCHARGE' } }),
          prisma.clinicalNote.deleteMany({ where: { encounterId: s.encounterId, noteType: 'OPERATIVE_NOTE', title: `Operative note — ${s.surgeryNumber}` } }),
        ]);
        throw e;
      }
    }
    await auditService.logEvent({
      actor: actor(auth),
      action: 'SURGERY_COMPLETED',
      resource: 'Surgery',
      resourceId: s.id,
      requestId: reqId(auth),
      metadata: { surgeryNumber: s.surgeryNumber, aldreteScore: input.aldreteScore, destination: input.destination },
    });
    return this.get(s.id);
  }
}

export const otService = new OtService();
