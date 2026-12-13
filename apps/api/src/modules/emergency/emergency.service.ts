import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import type { ErDispositionInput, ErRegisterInput, ErTriageInput } from '@chikitsaalye/validation';
import { ER_RED_SIGNS, ER_YELLOW_SIGNS } from '@chikitsaalye/validation';
import { hasPermission } from '@chikitsaalye/auth';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { patientsService } from '../patients/patients.service.js';
import { ipdService } from '../ipd/ipd.service.js';

const MINUTE = 60 * 1000;
export type Acuity = 'RED' | 'YELLOW' | 'GREEN';
const RANK: Record<Acuity, number> = { RED: 0, YELLOW: 1, GREEN: 2 };
/** Minutes within which a doctor should see the patient, by acuity. */
export const TARGET_MINUTES: Record<Acuity, number> = { RED: 0, YELLOW: 30, GREEN: 120 };

const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const reqId = (auth?: AuthContext) => auth?.requestId || 'req_unknown';

async function nextNumber(tx: Prisma.TransactionClient, seq: string, prefix: string) {
  const rows = await tx.$queryRawUnsafe<{ seq: bigint }[]>(`SELECT nextval('${seq}') AS seq`);
  return `${prefix}-${new Date().getFullYear()}-${String(Number(rows[0].seq)).padStart(6, '0')}`;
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

export interface Vitals {
  heartRate?: number | null;
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  respiratoryRate?: number | null;
  temperature?: number | null;
  spo2?: number | null;
  painScore?: number | null;
}
export interface VitalAlert {
  level: 'RED' | 'YELLOW';
  label: string;
}

/**
 * Warning signs in a set of vitals (adult thresholds). RED: needs immediate attention;
 * YELLOW: abnormal, needs a doctor soon. Temperatures above 45 are taken as °F.
 */
export function vitalAlerts(v: Vitals, gcs?: number | null): VitalAlert[] {
  const out: VitalAlert[] = [];
  const add = (level: 'RED' | 'YELLOW', label: string) => out.push({ level, label });
  const { heartRate: hr, bloodPressureSystolic: sbp, bloodPressureDiastolic: dbp, respiratoryRate: rr, spo2, painScore: pain } = v;
  const temp = v.temperature == null ? null : v.temperature > 45 ? ((v.temperature - 32) * 5) / 9 : v.temperature;
  if (spo2 != null) {
    if (spo2 < 90) add('RED', `SpO₂ ${spo2}%`);
    else if (spo2 < 94) add('YELLOW', `SpO₂ ${spo2}%`);
  }
  if (sbp != null) {
    if (sbp < 90) add('RED', `BP ${sbp}/${dbp ?? '?'}`);
    else if (sbp < 100 || sbp >= 200 || (dbp ?? 0) >= 120) add('YELLOW', `BP ${sbp}/${dbp ?? '?'}`);
  }
  if (hr != null) {
    if (hr < 40 || hr > 140) add('RED', `Pulse ${hr}`);
    else if (hr < 50 || hr > 120) add('YELLOW', `Pulse ${hr}`);
  }
  if (rr != null) {
    if (rr < 8 || rr > 30) add('RED', `Resp ${rr}/min`);
    else if (rr > 24) add('YELLOW', `Resp ${rr}/min`);
  }
  if (temp != null && (temp >= 39.5 || temp < 35)) add('YELLOW', `Temp ${Math.round(temp * 10) / 10}°C`);
  if (gcs != null) {
    if (gcs <= 8) add('RED', `GCS ${gcs}`);
    else if (gcs <= 13) add('YELLOW', `GCS ${gcs}`);
  }
  if (pain != null && pain >= 8) add('YELLOW', `Pain ${pain}/10`);
  return out;
}

/** Acuity the vitals and danger signs point to. The nurse may go higher; going lower needs a reason. */
export function suggestAcuity(v: Vitals, gcs: number | null | undefined, signs: string[]): Acuity {
  const alerts = vitalAlerts(v, gcs);
  if (alerts.some((a) => a.level === 'RED') || signs.some((s) => (ER_RED_SIGNS as readonly string[]).includes(s))) return 'RED';
  if (alerts.length || signs.some((s) => (ER_YELLOW_SIGNS as readonly string[]).includes(s))) return 'YELLOW';
  return 'GREEN';
}

const caseInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true, isEstimatedDob: true } },
  bed: { select: { id: true, code: true, name: true } },
} satisfies Prisma.EmergencyCaseInclude;
type CaseRow = Prisma.EmergencyCaseGetPayload<{ include: typeof caseInclude }>;

function toDto(c: CaseRow, names: Map<string, string>, latest: Vitals | null, now = new Date()) {
  const p = c.patient;
  const acuity = c.acuity as Acuity | null;
  const waitingUntil = c.seenAt ?? (c.status === 'DISPOSED' ? c.dispositionAt : null) ?? now;
  const waitingMinutes = Math.max(0, Math.floor((waitingUntil.getTime() - c.arrivalAt.getTime()) / MINUTE));
  const target = acuity ? TARGET_MINUTES[acuity] : null;
  return {
    id: c.id,
    caseNumber: c.caseNumber,
    encounterId: c.encounterId,
    status: c.status,
    patient: {
      id: p.id,
      uhid: p.uhid,
      name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
      gender: p.gender,
      age: ageYears(p.dateOfBirth),
      ageEstimated: p.isEstimatedDob,
    },
    isUnidentified: c.isUnidentified,
    arrivalAt: c.arrivalAt.toISOString(),
    arrivalMode: c.arrivalMode,
    broughtBy: c.broughtBy,
    broughtByPhone: c.broughtByPhone,
    referredFrom: c.referredFrom,
    chiefComplaint: c.chiefComplaint,
    acuity,
    suggestedAcuity: c.suggestedAcuity,
    acuityOverrideReason: c.acuityOverrideReason,
    dangerSigns: c.dangerSigns,
    gcsScore: c.gcsScore,
    triageNotes: c.triageNotes,
    triagedAt: c.triagedAt?.toISOString() ?? null,
    triagedBy: c.triagedById ? names.get(c.triagedById) ?? null : null,
    bed: c.bed ? { id: c.bed.id, code: c.bed.code, name: c.bed.name } : null,
    doctor: c.doctorId ? { id: c.doctorId, name: names.get(c.doctorId) ?? null } : null,
    seenAt: c.seenAt?.toISOString() ?? null,
    waitingMinutes,
    targetMinutes: target,
    /** Not yet seen by a doctor and past the target time for its acuity. */
    overdue: !c.seenAt && c.status !== 'DISPOSED' && target !== null && waitingMinutes >= target,
    resuscitation: c.resuscitationStartedAt
      ? { startedAt: c.resuscitationStartedAt.toISOString(), endedAt: c.resuscitationEndedAt?.toISOString() ?? null, active: !c.resuscitationEndedAt }
      : null,
    isMlc: c.isMlc,
    mlcNumber: c.mlcNumber,
    policeStation: c.policeStation,
    policeInformedAt: c.policeInformedAt?.toISOString() ?? null,
    disposition: c.disposition,
    dispositionAt: c.dispositionAt?.toISOString() ?? null,
    dispositionBy: c.dispositionById ? names.get(c.dispositionById) ?? null : null,
    dispositionNotes: c.dispositionNotes,
    referredTo: c.referredTo,
    timeOfDeath: c.timeOfDeath?.toISOString() ?? null,
    admissionId: c.admissionId,
    latestVitals: latest,
    alerts: latest || c.gcsScore != null ? vitalAlerts(latest ?? {}, c.gcsScore) : [],
  };
}
export type EmergencyCaseDto = ReturnType<typeof toDto>;

async function latestVitals(encounterIds: string[]) {
  if (!encounterIds.length) return new Map<string, Vitals & { recordedAt: string }>();
  const rows = await prisma.vitalSign.findMany({ where: { encounterId: { in: encounterIds } }, orderBy: { recordedAt: 'desc' } });
  const map = new Map<string, Vitals & { recordedAt: string }>();
  for (const r of rows) {
    if (map.has(r.encounterId)) continue;
    map.set(r.encounterId, {
      heartRate: r.heartRate,
      bloodPressureSystolic: r.bloodPressureSystolic,
      bloodPressureDiastolic: r.bloodPressureDiastolic,
      respiratoryRate: r.respiratoryRate,
      temperature: r.temperature === null ? null : Number(r.temperature),
      spo2: r.spo2,
      painScore: r.painScore,
      recordedAt: r.recordedAt.toISOString(),
    });
  }
  return map;
}

function idsOf(c: CaseRow) {
  return [c.triagedById, c.doctorId, c.dispositionById];
}

export class EmergencyService {
  private async load(id: string) {
    const c = await prisma.emergencyCase.findFirst({ where: { OR: [{ id }, { caseNumber: id }] }, include: caseInclude });
    if (!c) throw new NotFoundError('Emergency case not found');
    return c;
  }

  private async open(id: string) {
    const c = await this.load(id);
    if (c.status === 'DISPOSED') throw new ConflictError(`Case ${c.caseNumber} is closed (${c.disposition?.toLowerCase()})`);
    return c;
  }

  private async event(caseId: string, type: string, auth?: AuthContext, details?: Record<string, unknown>, tx: Prisma.TransactionClient = prisma) {
    await tx.emergencyCaseEvent.create({ data: { caseId, type, byId: auth?.userId ?? null, details: (details ?? undefined) as Prisma.InputJsonValue | undefined } });
  }

  async get(id: string) {
    const c = await this.load(id);
    const [names, vitals, events] = await Promise.all([
      userNames(idsOf(c)),
      latestVitals([c.encounterId]),
      prisma.emergencyCaseEvent.findMany({ where: { caseId: c.id }, orderBy: { at: 'asc' } }),
    ]);
    const eventNames = await userNames(events.map((e) => e.byId));
    return {
      ...toDto(c, names, vitals.get(c.encounterId) ?? null),
      timeline: events.map((e) => ({ type: e.type, at: e.at.toISOString(), by: e.byId ? eventNames.get(e.byId) ?? null : null, details: e.details })),
    };
  }

  /** Open cases for the department board: awaiting triage first, then RED → YELLOW → GREEN, oldest first. */
  async board() {
    const rows = await prisma.emergencyCase.findMany({ where: { status: { not: 'DISPOSED' } }, include: caseInclude, orderBy: { arrivalAt: 'asc' } });
    const [names, vitals] = await Promise.all([userNames(rows.flatMap(idsOf)), latestVitals(rows.map((r) => r.encounterId))]);
    const now = new Date();
    const cases = rows
      .map((c) => toDto(c, names, vitals.get(c.encounterId) ?? null, now))
      .sort((a, b) => {
        const ra = a.acuity ? RANK[a.acuity] + 1 : 0;
        const rb = b.acuity ? RANK[b.acuity] + 1 : 0;
        return ra - rb || a.arrivalAt.localeCompare(b.arrivalAt);
      });
    const since = new Date(now.getTime() - 24 * 60 * MINUTE);
    const closed = await prisma.emergencyCase.groupBy({ by: ['disposition'], where: { status: 'DISPOSED', dispositionAt: { gte: since } }, _count: true });
    return {
      cases,
      counts: {
        open: cases.length,
        awaitingTriage: cases.filter((c) => !c.acuity).length,
        red: cases.filter((c) => c.acuity === 'RED').length,
        yellow: cases.filter((c) => c.acuity === 'YELLOW').length,
        green: cases.filter((c) => c.acuity === 'GREEN').length,
        overdue: cases.filter((c) => c.overdue).length,
      },
      last24h: Object.fromEntries(closed.map((g) => [g.disposition ?? 'UNKNOWN', g._count])),
    };
  }

  /** Closed cases, newest first (for the "closed" tab and registers). */
  async list(filter: { status?: string; patientId?: string; from?: string; to?: string; mlcOnly?: boolean } = {}) {
    const where: Prisma.EmergencyCaseWhereInput = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.patientId ? { patientId: filter.patientId } : {}),
      ...(filter.mlcOnly ? { isMlc: true } : {}),
      ...(filter.from || filter.to
        ? { arrivalAt: { ...(filter.from ? { gte: new Date(filter.from) } : {}), ...(filter.to ? { lt: new Date(filter.to) } : {}) } }
        : {}),
    };
    const rows = await prisma.emergencyCase.findMany({ where, include: caseInclude, orderBy: { arrivalAt: 'desc' }, take: 200 });
    const names = await userNames(rows.flatMap(idsOf));
    return rows.map((c) => toDto(c, names, null));
  }

  /** Free trolleys in the emergency department. */
  async trolleys() {
    const beds = await prisma.bed.findMany({ where: { isActive: true, ward: { wardType: 'EMERGENCY', isActive: true } }, orderBy: { code: 'asc' } });
    const open = await prisma.emergencyCase.findMany({ where: { status: { not: 'DISPOSED' }, bedId: { not: null } }, select: { bedId: true, caseNumber: true } });
    const byBed = new Map(open.map((o) => [o.bedId, o.caseNumber]));
    return beds.map((b) => ({ id: b.id, code: b.code, name: b.name, status: b.status, caseNumber: byBed.get(b.id) ?? null }));
  }

  // ---------------------------------------------------------------- Arrival
  async register(input: ErRegisterInput, auth?: AuthContext) {
    let patientId = input.patientId ?? null;
    if (patientId) {
      const p = await prisma.patient.findFirst({ where: { id: patientId, deletedAt: null } });
      if (!p) throw new NotFoundError('Patient not found');
      if (p.deceasedAt) throw new ConflictError('Patient is recorded as deceased');
      const admitted = await prisma.admission.findFirst({ where: { patientId, status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] } } });
      if (admitted) throw new ConflictError(`Patient is admitted (${admitted.admissionNumber}); call the ward team instead`);
    } else if (input.unidentified) {
      const u = input.unidentified;
      const dob = new Date();
      dob.setFullYear(dob.getFullYear() - u.estimatedAgeYears);
      const created = await patientsService.createPatient(
        {
          firstName: 'Unknown',
          lastName: u.gender === 'MALE' ? 'Male' : u.gender === 'FEMALE' ? 'Female' : 'Person',
          gender: u.gender,
          dateOfBirth: dob.toISOString().slice(0, 10),
          isEstimatedDob: true,
          identifiers: [],
          contacts: [],
        } as any,
        auth
      );
      patientId = created.id;
    }
    if (!patientId) throw new ValidationError('Choose a registered patient or register an unknown patient');

    let caseId = '';
    try {
      caseId = await prisma.$transaction(async (tx) => {
        const encounter = await tx.encounter.create({
          data: {
            encounterNumber: await nextNumber(tx, 'encounter_number_seq', 'ENC'),
            patientId: patientId!,
            type: 'EMERGENCY',
            status: 'OPEN',
            priority: 'EMERGENCY',
            department: 'dept-emerg',
            reasonForVisit: input.chiefComplaint,
            createdById: auth?.userId,
          },
        });
        const c = await tx.emergencyCase.create({
          data: {
            caseNumber: await nextNumber(tx, 'emergency_case_number_seq', 'ER'),
            encounterId: encounter.id,
            patientId: patientId!,
            arrivalMode: input.arrivalMode,
            broughtBy: input.broughtBy ?? null,
            broughtByPhone: input.broughtByPhone ?? null,
            referredFrom: input.referredFrom ?? null,
            chiefComplaint: input.chiefComplaint,
            isUnidentified: Boolean(input.unidentified),
            isMlc: input.isMlc,
            mlcNumber: input.isMlc ? await nextNumber(tx, 'mlc_number_seq', 'MLC') : null,
            policeStation: input.isMlc ? input.policeStation ?? null : null,
            createdById: auth?.userId,
          },
        });
        await this.event(c.id, 'ARRIVED', auth, { arrivalMode: input.arrivalMode, chiefComplaint: input.chiefComplaint, unidentified: Boolean(input.unidentified), description: input.unidentified?.description ?? null }, tx);
        if (input.isMlc) await this.event(c.id, 'MLC_REGISTERED', auth, { mlcNumber: c.mlcNumber, policeStation: c.policeStation }, tx);
        return c.id;
      });
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictError('This patient already has an open emergency case');
      throw e;
    }
    const dto = await this.get(caseId);
    await auditService.logEvent({
      actor: actor(auth),
      action: 'EMERGENCY_REGISTERED',
      resource: 'EmergencyCase',
      resourceId: caseId,
      requestId: reqId(auth),
      metadata: { caseNumber: dto.caseNumber, unidentified: dto.isUnidentified, isMlc: dto.isMlc, arrivalMode: dto.arrivalMode },
    });
    return dto;
  }

  // ---------------------------------------------------------------- Triage
  async triage(id: string, input: ErTriageInput, auth?: AuthContext) {
    const c = await this.open(id);
    const v = input.vitals ?? {};
    const suggested = suggestAcuity(v, input.gcsScore, input.dangerSigns);
    const downgraded = RANK[input.acuity] > RANK[suggested];
    if (downgraded && !input.overrideReason?.trim()) {
      throw new ValidationError(`The vitals and danger signs suggest ${suggested}. Give a reason to triage as ${input.acuity}.`);
    }
    const hasVitals = Object.values(v).some((x) => x !== null && x !== undefined);
    const retriage = Boolean(c.acuity);
    await prisma.$transaction(async (tx) => {
      if (hasVitals) {
        await tx.vitalSign.create({
          data: {
            patientId: c.patientId,
            encounterId: c.encounterId,
            heartRate: v.heartRate ?? null,
            bloodPressureSystolic: v.bloodPressureSystolic ?? null,
            bloodPressureDiastolic: v.bloodPressureDiastolic ?? null,
            respiratoryRate: v.respiratoryRate ?? null,
            temperature: v.temperature ?? null,
            spo2: v.spo2 ?? null,
            painScore: v.painScore ?? null,
            notes: retriage ? 'Re-triage' : 'Triage',
            recordedById: auth?.userId || 'system',
          },
        });
      }
      const done = await tx.emergencyCase.updateMany({
        where: { id: c.id, status: { not: 'DISPOSED' } },
        data: {
          acuity: input.acuity,
          suggestedAcuity: suggested,
          acuityOverrideReason: downgraded ? input.overrideReason!.trim() : null,
          dangerSigns: input.dangerSigns,
          gcsScore: input.gcsScore ?? null,
          triageNotes: input.notes ?? null,
          triagedAt: new Date(),
          triagedById: auth?.userId ?? null,
          ...(c.status === 'WAITING' ? { status: 'TRIAGED' } : {}),
        },
      });
      if (done.count === 0) throw new ConflictError('Case was closed; reload');
      if (c.status === 'WAITING') await tx.encounter.update({ where: { id: c.encounterId }, data: { status: 'IN_PROGRESS' } });
      await this.event(c.id, retriage ? 'RETRIAGED' : 'TRIAGED', auth, { acuity: input.acuity, previous: c.acuity, suggested, overrideReason: downgraded ? input.overrideReason : null, dangerSigns: input.dangerSigns, gcs: input.gcsScore ?? null }, tx);
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: retriage ? 'EMERGENCY_RETRIAGED' : 'EMERGENCY_TRIAGED',
      resource: 'EmergencyCase',
      resourceId: c.id,
      requestId: reqId(auth),
      metadata: { acuity: input.acuity, previous: c.acuity, suggested, overridden: downgraded },
    });
    return this.get(c.id);
  }

  // -------------------------------------------------------- Doctor / trolley
  async assign(id: string, input: { doctorId?: string | null; bedId?: string | null }, auth?: AuthContext) {
    const c = await this.open(id);
    if (input.doctorId) {
      const doc = await prisma.user.findFirst({ where: { id: input.doctorId, status: 'ACTIVE', userRoles: { some: { role: { code: 'DOCTOR' } } } } });
      if (!doc) throw new ValidationError('Choose an active doctor');
    }
    if (input.bedId !== undefined && input.bedId !== c.bedId) {
      const newBed = input.bedId ? await prisma.bed.findFirst({ where: { id: input.bedId, isActive: true, ward: { wardType: 'EMERGENCY' } } }) : null;
      if (input.bedId && !newBed) throw new ValidationError('Choose a trolley in the emergency department');
      try {
        await prisma.$transaction(async (tx) => {
          if (newBed) {
            const took = await tx.bed.updateMany({ where: { id: newBed.id, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
            if (took.count === 0) throw new ConflictError(`${newBed.name} is not free`);
          }
          const moved = await tx.emergencyCase.updateMany({ where: { id: c.id, bedId: c.bedId, status: { not: 'DISPOSED' } }, data: { bedId: newBed?.id ?? null } });
          if (moved.count === 0) throw new ConflictError('Case changed; reload');
          if (c.bedId) await tx.bed.update({ where: { id: c.bedId }, data: { status: 'CLEANING' } });
          await this.event(c.id, 'TROLLEY_ASSIGNED', auth, { from: c.bed?.name ?? null, to: newBed?.name ?? null }, tx);
        });
      } catch (e: any) {
        if (e?.code === 'P2002') throw new ConflictError('That trolley already has a patient');
        throw e;
      }
    }
    if (input.doctorId !== undefined && input.doctorId !== c.doctorId) {
      await prisma.emergencyCase.update({ where: { id: c.id }, data: { doctorId: input.doctorId } });
      await prisma.encounter.update({ where: { id: c.encounterId }, data: { attendingDoctorId: input.doctorId } });
      const names = await userNames([input.doctorId]);
      await this.event(c.id, 'DOCTOR_ASSIGNED', auth, { doctor: input.doctorId ? names.get(input.doctorId) ?? null : null });
    }
    return this.get(c.id);
  }

  /** The doctor takes the patient: starts the clock for time-to-doctor and the ER consultation charge. */
  async markSeen(id: string, auth?: AuthContext) {
    const c = await this.open(id);
    const now = new Date();
    const done = await prisma.emergencyCase.updateMany({
      where: { id: c.id, seenAt: null, status: { not: 'DISPOSED' } },
      data: { seenAt: now, doctorId: auth?.userId ?? c.doctorId, status: 'IN_TREATMENT' },
    });
    if (done.count === 0) throw new ConflictError('A doctor has already seen this patient');
    await prisma.encounter.update({ where: { id: c.encounterId }, data: { status: 'IN_PROGRESS', attendingDoctorId: auth?.userId ?? c.doctorId } });
    const minutes = Math.floor((now.getTime() - c.arrivalAt.getTime()) / MINUTE);
    await this.event(c.id, 'SEEN_BY_DOCTOR', auth, { minutesFromArrival: minutes });
    await auditService.logEvent({ actor: actor(auth), action: 'EMERGENCY_SEEN', resource: 'EmergencyCase', resourceId: c.id, requestId: reqId(auth), metadata: { minutesFromArrival: minutes, acuity: c.acuity } });
    return this.get(c.id);
  }

  async resuscitation(id: string, input: { action: 'START' | 'STOP'; outcome?: string | null }, auth?: AuthContext) {
    const c = await this.open(id);
    const now = new Date();
    if (input.action === 'START') {
      if (c.resuscitationStartedAt && !c.resuscitationEndedAt) throw new ConflictError('Resuscitation is already in progress');
      // A new episode replaces the stored window; every episode stays on the timeline.
      await prisma.emergencyCase.update({
        where: { id: c.id },
        data: { resuscitationStartedAt: now, resuscitationEndedAt: null, acuity: 'RED', ...(c.status === 'WAITING' ? { status: 'TRIAGED', triagedAt: now, triagedById: auth?.userId ?? null } : {}) },
      });
      await this.event(c.id, 'RESUSCITATION_STARTED', auth);
    } else {
      if (!c.resuscitationStartedAt || c.resuscitationEndedAt) throw new ConflictError('Resuscitation is not in progress');
      await prisma.emergencyCase.update({ where: { id: c.id }, data: { resuscitationEndedAt: now } });
      const minutes = Math.round((now.getTime() - c.resuscitationStartedAt.getTime()) / MINUTE);
      await this.event(c.id, 'RESUSCITATION_STOPPED', auth, { minutes, outcome: input.outcome ?? null });
    }
    await auditService.logEvent({ actor: actor(auth), action: `EMERGENCY_RESUSCITATION_${input.action}`, resource: 'EmergencyCase', resourceId: c.id, requestId: reqId(auth), metadata: { outcome: input.outcome ?? null } });
    return this.get(c.id);
  }

  /** Medico-legal case: gets an MLC number; cannot be undone (the register is permanent). */
  async markMlc(id: string, input: { policeStation: string; policeInformedAt?: string | null }, auth?: AuthContext) {
    const c = await this.load(id);
    if (c.isMlc && c.policeInformedAt) throw new ConflictError(`Already registered as ${c.mlcNumber}`);
    const informedAt = input.policeInformedAt ? new Date(input.policeInformedAt) : new Date();
    if (informedAt.getTime() > Date.now() + MINUTE) throw new ValidationError('Police intimation time cannot be in the future');
    await prisma.$transaction(async (tx) => {
      const mlcNumber = c.mlcNumber ?? (await nextNumber(tx, 'mlc_number_seq', 'MLC'));
      await tx.emergencyCase.update({ where: { id: c.id }, data: { isMlc: true, mlcNumber, policeStation: input.policeStation, policeInformedAt: informedAt } });
      if (c.admissionId) await tx.admission.update({ where: { id: c.admissionId }, data: { isMlc: true } });
      await this.event(c.id, c.isMlc ? 'POLICE_INFORMED' : 'MLC_REGISTERED', auth, { mlcNumber, policeStation: input.policeStation, policeInformedAt: informedAt.toISOString() }, tx);
    });
    await auditService.logEvent({ actor: actor(auth), action: 'MLC_REGISTERED', resource: 'EmergencyCase', resourceId: c.id, requestId: reqId(auth), metadata: { policeStation: input.policeStation } });
    return this.get(c.id);
  }

  /** An unknown patient has been identified: their temporary record gets the real details. */
  async identify(id: string, input: { firstName: string; lastName: string; dateOfBirth?: string | null; phone?: string | null }, auth?: AuthContext) {
    const c = await this.load(id);
    if (!c.isUnidentified) throw new ConflictError('This patient is already identified');
    if (input.dateOfBirth && new Date(input.dateOfBirth) > new Date()) throw new ValidationError('Date of birth cannot be in the future');
    await prisma.$transaction(async (tx) => {
      await tx.patient.update({
        where: { id: c.patientId },
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          ...(input.dateOfBirth ? { dateOfBirth: new Date(input.dateOfBirth), isEstimatedDob: false } : {}),
          updatedById: auth?.userId ?? null,
        },
      });
      if (input.phone) {
        await tx.patientContact.create({ data: { patientId: c.patientId, type: 'PHONE', value: input.phone, isPrimary: true, isVerified: false } });
      }
      await tx.emergencyCase.update({ where: { id: c.id }, data: { isUnidentified: false } });
      await this.event(c.id, 'IDENTIFIED', auth, { name: `${input.firstName} ${input.lastName}` }, tx);
    });
    await auditService.logEvent({ actor: actor(auth), action: 'EMERGENCY_PATIENT_IDENTIFIED', resource: 'Patient', resourceId: c.patientId, requestId: reqId(auth), metadata: { caseNumber: c.caseNumber } });
    return this.get(c.id);
  }

  // ------------------------------------------------------------ Disposition
  async dispose(id: string, input: ErDispositionInput, auth?: AuthContext) {
    const c = await this.open(id);
    const doctor = hasPermission(auth, 'ENCOUNTER.CREATE') && hasPermission(auth, 'ENCOUNTER.UPDATE');
    if (['ADMITTED', 'DISCHARGED', 'REFERRED', 'DECEASED'].includes(input.disposition)) {
      if (!doctor) throw new ForbiddenError('A doctor decides admission, discharge, referral or death');
      if (input.disposition === 'ADMITTED' && !hasPermission(auth, 'IPD.ADMIT')) throw new ForbiddenError('Admitting needs IPD.ADMIT');
      if (input.disposition !== 'DECEASED' && !c.seenAt) throw new ConflictError('The patient must be seen by a doctor first');
    }
    if (c.resuscitationStartedAt && !c.resuscitationEndedAt && input.disposition !== 'DECEASED' && input.disposition !== 'ADMITTED') {
      throw new ConflictError('Stop the resuscitation record before closing the case');
    }
    let timeOfDeath: Date | null = null;
    if (input.disposition === 'DECEASED') {
      timeOfDeath = new Date(input.timeOfDeath!);
      if (timeOfDeath.getTime() > Date.now() + MINUTE || timeOfDeath < c.arrivalAt) throw new ValidationError('Time of death must be between arrival and now');
    }

    // Admission: the IPD module takes the bed and opens the inpatient stay first.
    let admissionId: string | null = null;
    let releaseTrolley = Boolean(c.bedId);
    if (input.disposition === 'ADMITTED') {
      const a = input.admit!;
      const sameBed = a.bedId === c.bedId;
      if (sameBed) {
        // Observation bed in the emergency ward: hand the trolley straight to the admission.
        await prisma.$transaction(async (tx) => {
          await tx.emergencyCase.update({ where: { id: c.id }, data: { bedId: null } });
          await tx.bed.update({ where: { id: a.bedId }, data: { status: 'AVAILABLE' } });
        });
        releaseTrolley = false;
      }
      try {
        const adm = await ipdService.admit(
          {
            patientId: c.patientId,
            bedId: a.bedId,
            admittingDoctorId: a.admittingDoctorId,
            reason: a.reason,
            provisionalDiagnosis: a.provisionalDiagnosis ?? null,
            source: 'EMERGENCY',
            sourceEncounterId: c.encounterId,
            schemeCode: a.schemeCode ?? null,
            isMlc: c.isMlc,
            attendantName: a.attendantName ?? c.broughtBy ?? null,
            attendantPhone: a.attendantPhone ?? c.broughtByPhone ?? null,
          },
          auth
        );
        admissionId = adm.id;
      } catch (e) {
        if (sameBed) {
          await prisma.bed.updateMany({ where: { id: a.bedId, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
          await prisma.emergencyCase.update({ where: { id: c.id }, data: { bedId: a.bedId } });
        }
        throw e;
      }
    }

    const now = new Date();
    try {
      await prisma.$transaction(async (tx) => {
        const done = await tx.emergencyCase.updateMany({
          where: { id: c.id, status: { not: 'DISPOSED' } },
          data: {
            status: 'DISPOSED',
            disposition: input.disposition,
            dispositionAt: now,
            dispositionById: auth?.userId ?? null,
            dispositionNotes: input.notes ?? null,
            referredTo: input.disposition === 'REFERRED' ? input.referredTo ?? null : null,
            timeOfDeath,
            admissionId,
            ...(c.resuscitationStartedAt && !c.resuscitationEndedAt ? { resuscitationEndedAt: timeOfDeath ?? now } : {}),
            ...(releaseTrolley ? {} : { bedId: null }),
          },
        });
        if (done.count === 0) throw new ConflictError('Case was closed by someone else; reload');
        if (releaseTrolley && c.bedId) await tx.bed.update({ where: { id: c.bedId }, data: { status: 'CLEANING' } });
        await tx.encounter.update({ where: { id: c.encounterId }, data: { status: 'COMPLETED', endTime: now, updatedById: auth?.userId } });
        await tx.clinicalPrescription.updateMany({ where: { encounterId: c.encounterId, status: 'ACTIVE' }, data: { status: 'COMPLETED' } });
        if (timeOfDeath) await tx.patient.update({ where: { id: c.patientId }, data: { deceasedAt: timeOfDeath } });
        await this.event(c.id, `DISPOSED_${input.disposition}`, auth, { notes: input.notes ?? null, referredTo: input.referredTo ?? null, admissionId, timeOfDeath: timeOfDeath?.toISOString() ?? null }, tx);
      });
    } catch (e) {
      if (admissionId) await ipdService.cancel(admissionId, 'Emergency disposition failed', auth).catch(() => undefined);
      throw e;
    }
    await auditService.logEvent({
      actor: actor(auth),
      action: 'EMERGENCY_DISPOSED',
      resource: 'EmergencyCase',
      resourceId: c.id,
      requestId: reqId(auth),
      metadata: { caseNumber: c.caseNumber, disposition: input.disposition, admissionId, isMlc: c.isMlc, minutesInDepartment: Math.round((now.getTime() - c.arrivalAt.getTime()) / MINUTE) },
    });
    if (input.disposition === 'DISCHARGED' || input.disposition === 'REFERRED') {
      await notify(
        { patientId: c.patientId },
        {
          kind: 'EMERGENCY_VISIT',
          title: input.disposition === 'REFERRED' ? 'Emergency visit: referred' : 'Emergency visit summary',
          body: input.disposition === 'REFERRED' ? `You have been referred to ${input.referredTo}.` : 'Your emergency visit details and medicines are in the app.',
          data: { encounterId: c.encounterId },
        }
      );
    }
    return this.get(c.id);
  }
}

export const emergencyService = new EmergencyService();
