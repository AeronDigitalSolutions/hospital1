import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import { hasPermission } from '@chikitsaalye/auth';
import {
  AIRWAY_DEVICES,
  gcs,
  icuAlerts,
  meanArterialPressure,
  news2,
  type DeviceInsertInput,
  type FluidEntryInput,
  type IcuObservationInput,
} from '@chikitsaalye/validation';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** ICU patients are charted at least hourly. */
export const OBS_INTERVAL_MINUTES = 60;
const ACTIVE = ['ADMITTED', 'DISCHARGE_INITIATED'];

const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const reqId = (auth?: AuthContext) => auth?.requestId || 'req_unknown';
const num = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : Number(v));

function assertClinical(auth?: AuthContext) {
  const doctor = hasPermission(auth, 'ENCOUNTER.CREATE') && hasPermission(auth, 'ENCOUNTER.UPDATE');
  if (!doctor && !hasPermission(auth, 'NURSING.ACCESS')) throw new ForbiddenError('Only nursing staff or doctors chart observations');
}

async function names(ids: Array<string | null | undefined>) {
  const list = Array.from(new Set(ids.filter((x): x is string => Boolean(x))));
  const users = await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

type ObsRow = Prisma.IcuObservationGetPayload<object>;
function obsDto(o: ObsRow, n: Map<string, string>) {
  const base = {
    heartRate: o.heartRate,
    systolic: o.systolic,
    diastolic: o.diastolic,
    respiratoryRate: o.respiratoryRate,
    spo2: o.spo2,
    temperature: num(o.temperature),
    consciousness: o.consciousness,
    gcsEye: o.gcsEye,
    gcsVerbal: o.gcsVerbal,
    gcsMotor: o.gcsMotor,
    intubated: o.gcsEye != null && o.gcsVerbal == null,
    oxygenDevice: o.oxygenDevice,
  };
  const score = news2(base);
  return {
    id: o.id,
    recordedAt: o.recordedAt.toISOString(),
    recordedBy: n.get(o.recordedById) ?? o.recordedById,
    ...base,
    meanPressure: o.meanPressure,
    cvp: o.cvp,
    gcs: gcs(base).label,
    pupils: o.pupils,
    rass: o.rass,
    painScore: o.painScore,
    bloodSugar: o.bloodSugar,
    oxygenFlow: num(o.oxygenFlow),
    fio2: o.fio2,
    ventilator: o.oxygenDevice === 'VENTILATOR' ? { mode: o.ventMode, fio2: o.fio2, peep: o.peep, tidalVolume: o.tidalVolume, setRate: o.setRate, peakPressure: o.peakPressure } : null,
    news2: o.news2,
    news2Risk: score.risk,
    news2Complete: score.complete,
    alerts: icuAlerts({ ...base, meanPressure: o.meanPressure, bloodSugar: o.bloodSugar }),
    notes: o.notes,
    voided: o.voidedAt ? { at: o.voidedAt.toISOString(), by: n.get(o.voidedById ?? '') ?? o.voidedById, reason: o.voidReason } : null,
  };
}
export type IcuObservationDto = ReturnType<typeof obsDto>;

function deviceDto(d: Prisma.PatientDeviceGetPayload<object>, n: Map<string, string>, now = new Date()) {
  const end = d.removedAt ?? now;
  return {
    id: d.id,
    type: d.type,
    site: d.site,
    details: d.details,
    insertedAt: d.insertedAt.toISOString(),
    insertedBy: n.get(d.insertedById) ?? d.insertedById,
    removedAt: d.removedAt?.toISOString() ?? null,
    removalReason: d.removalReason,
    // Device days counted as calendar days in place, day of insertion = day 1.
    days: Math.max(1, Math.ceil((end.getTime() - d.insertedAt.getTime()) / DAY)),
  };
}

function balance(rows: Array<{ direction: string; volumeMl: number; voidedAt: Date | null }>) {
  const live = rows.filter((r) => !r.voidedAt);
  const intake = live.filter((r) => r.direction === 'IN').reduce((s, r) => s + r.volumeMl, 0);
  const output = live.filter((r) => r.direction === 'OUT').reduce((s, r) => s + r.volumeMl, 0);
  return { intake, output, balance: intake - output };
}

export class IcuService {
  private async admission(id: string, mustBeActive = true) {
    const a = await prisma.admission.findFirst({
      where: { OR: [{ id }, { admissionNumber: id }] },
      include: {
        patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true } },
        bed: { select: { id: true, name: true, code: true } },
        ward: { select: { id: true, name: true, wardType: true } },
      },
    });
    if (!a) throw new NotFoundError('Admission not found');
    if (mustBeActive && !ACTIVE.includes(a.status)) throw new ConflictError(`This admission is ${a.status.toLowerCase()}`);
    return a;
  }

  /** Every ICU bed: the patient in it, latest observation with NEWS2 and alerts, devices and today's fluid balance. */
  async board() {
    const wards = await prisma.ward.findMany({
      where: { wardType: 'ICU', isActive: true },
      include: { beds: { where: { isActive: true }, orderBy: { code: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const bedIds = wards.flatMap((w) => w.beds.map((b) => b.id));
    const admissions = await prisma.admission.findMany({
      where: { bedId: { in: bedIds }, status: { in: ACTIVE } },
      include: {
        patient: { select: { id: true, uhid: true, firstName: true, lastName: true, gender: true, dateOfBirth: true } },
        stays: { where: { endAt: null }, select: { startAt: true } },
      },
    });
    const ids = admissions.map((a) => a.id);
    const now = new Date();
    const [obs, devices, fluids] = await Promise.all([
      prisma.icuObservation.findMany({ where: { admissionId: { in: ids }, voidedAt: null }, orderBy: { recordedAt: 'desc' }, distinct: ['admissionId'] }),
      prisma.patientDevice.findMany({ where: { admissionId: { in: ids }, removedAt: null } }),
      prisma.fluidBalanceEntry.findMany({ where: { admissionId: { in: ids }, at: { gte: new Date(now.getTime() - DAY) } } }),
    ]);
    const n = await names([...obs.map((o) => o.recordedById), ...devices.map((d) => d.insertedById), ...admissions.flatMap((a) => [a.attendingDoctorId, a.admittingDoctorId])]);
    const byAdm = new Map(admissions.map((a) => [a.bedId, a]));
    const patients = admissions.map((a) => {
      const last = obs.find((o) => o.admissionId === a.id);
      const since = a.stays[0]?.startAt ?? a.admissionDate;
      const lastAt = last?.recordedAt ?? since;
      const minutesSince = Math.floor((now.getTime() - lastAt.getTime()) / MIN);
      const devs = devices.filter((d) => d.admissionId === a.id).map((d) => deviceDto(d, n, now));
      const latest = last ? obsDto(last, n) : null;
      return {
        admissionId: a.id,
        admissionNumber: a.admissionNumber,
        bedId: a.bedId,
        patient: { id: a.patient.id, uhid: a.patient.uhid, name: [a.patient.firstName, a.patient.lastName].filter(Boolean).join(' '), gender: a.patient.gender },
        doctor: n.get(a.attendingDoctorId ?? a.admittingDoctorId) ?? null,
        diagnosis: a.provisionalDiagnosis ?? a.reason,
        inIcuSince: since.toISOString(),
        latest,
        minutesSinceObservation: minutesSince,
        observationOverdue: minutesSince >= OBS_INTERVAL_MINUTES,
        ventilated: devs.some((d) => (AIRWAY_DEVICES as readonly string[]).includes(d.type)) && latest?.oxygenDevice === 'VENTILATOR',
        devices: devs,
        fluid24h: balance(fluids.filter((f) => f.admissionId === a.id)),
      };
    });
    const riskOrder = { HIGH: 0, MEDIUM: 1, LOW_MEDIUM: 2, LOW: 3 } as Record<string, number>;
    return {
      wards: wards.map((w) => ({
        id: w.id,
        name: w.name,
        beds: w.beds.map((b) => ({ id: b.id, code: b.code, name: b.name, bedType: b.bedType, status: b.status, patient: patients.find((p) => p.bedId === b.id) ?? null })),
      })),
      // Worst first: high NEWS2, then overdue charting.
      patients: [...patients].sort(
        (x, y) =>
          (riskOrder[x.latest?.news2Risk ?? 'LOW'] ?? 3) - (riskOrder[y.latest?.news2Risk ?? 'LOW'] ?? 3) ||
          Number(y.observationOverdue) - Number(x.observationOverdue)
      ),
      counts: {
        beds: bedIds.length,
        occupied: byAdm.size,
        free: wards.flatMap((w) => w.beds).filter((b) => b.status === 'AVAILABLE').length,
        ventilated: patients.filter((p) => p.ventilated).length,
        highRisk: patients.filter((p) => p.latest?.news2Risk === 'HIGH').length,
        overdue: patients.filter((p) => p.observationOverdue).length,
      },
    };
  }

  /** Flowsheet for one admission: observations, intake/output and devices over the last `hours`. */
  async chart(admissionId: string, hours = 24) {
    const a = await this.admission(admissionId, false);
    const from = new Date(Date.now() - Math.min(Math.max(hours, 1), 24 * 14) * HOUR);
    const [obs, fluids, devices] = await Promise.all([
      prisma.icuObservation.findMany({ where: { admissionId: a.id, recordedAt: { gte: from } }, orderBy: { recordedAt: 'desc' } }),
      prisma.fluidBalanceEntry.findMany({ where: { admissionId: a.id, at: { gte: from } }, orderBy: { at: 'desc' } }),
      prisma.patientDevice.findMany({ where: { admissionId: a.id }, orderBy: [{ removedAt: { sort: 'desc', nulls: 'first' } }, { insertedAt: 'desc' }] }),
    ]);
    const n = await names([...obs.flatMap((o) => [o.recordedById, o.voidedById]), ...fluids.flatMap((f) => [f.recordedById, f.voidedById]), ...devices.map((d) => d.insertedById)]);
    const latest = obs.find((o) => !o.voidedAt);
    return {
      admission: {
        id: a.id,
        admissionNumber: a.admissionNumber,
        status: a.status,
        patient: { id: a.patient.id, uhid: a.patient.uhid, name: [a.patient.firstName, a.patient.middleName, a.patient.lastName].filter(Boolean).join(' '), gender: a.patient.gender },
        bed: a.bed.name,
        ward: a.ward.name,
        inIcu: a.ward.wardType === 'ICU',
      },
      hours,
      latest: latest ? obsDto(latest, n) : null,
      observations: obs.map((o) => obsDto(o, n)),
      fluids: fluids.map((f) => ({
        id: f.id,
        at: f.at.toISOString(),
        direction: f.direction,
        route: f.route,
        volumeMl: f.volumeMl,
        notes: f.notes,
        recordedBy: n.get(f.recordedById) ?? f.recordedById,
        voided: f.voidedAt ? { at: f.voidedAt.toISOString(), reason: f.voidReason } : null,
      })),
      fluidTotals: balance(fluids),
      devices: devices.map((d) => deviceDto(d, n)),
    };
  }

  private when(at: string | null | undefined, admittedAt: Date) {
    const t = at ? new Date(at) : new Date();
    if (t.getTime() > Date.now() + 5 * MIN) throw new ValidationError('The time cannot be in the future');
    if (t < admittedAt) throw new ValidationError('The time is before the admission');
    return t;
  }

  async recordObservation(admissionId: string, input: IcuObservationInput, auth?: AuthContext) {
    assertClinical(auth);
    const a = await this.admission(admissionId);
    const recordedAt = this.when(input.recordedAt, a.admissionDate);
    if (input.oxygenDevice === 'VENTILATOR') {
      const airway = await prisma.patientDevice.findFirst({ where: { admissionId: a.id, removedAt: null, type: { in: [...AIRWAY_DEVICES] } } });
      if (!airway) throw new ValidationError('Invasive ventilation needs an endotracheal tube or tracheostomy recorded under Lines & tubes (use NIV for mask ventilation)');
    }
    const intubated = input.intubated;
    const base = { ...input, gcsVerbal: intubated ? null : input.gcsVerbal, intubated };
    const score = news2(base);
    const meanPressure = meanArterialPressure(input.systolic, input.diastolic);
    const prev = await prisma.icuObservation.findFirst({ where: { admissionId: a.id, voidedAt: null }, orderBy: { recordedAt: 'desc' } });
    const row = await prisma.icuObservation.create({
      data: {
        admissionId: a.id,
        patientId: a.patientId,
        recordedAt,
        recordedById: auth?.userId || 'system',
        heartRate: input.heartRate ?? null,
        systolic: input.systolic ?? null,
        diastolic: input.diastolic ?? null,
        meanPressure,
        respiratoryRate: input.respiratoryRate ?? null,
        spo2: input.spo2 ?? null,
        temperature: input.temperature ?? null,
        cvp: input.cvp ?? null,
        gcsEye: input.gcsEye ?? null,
        gcsVerbal: intubated ? null : input.gcsVerbal ?? null,
        gcsMotor: input.gcsMotor ?? null,
        consciousness: input.consciousness ?? null,
        pupils: input.pupils ?? null,
        rass: input.rass ?? null,
        painScore: input.painScore ?? null,
        bloodSugar: input.bloodSugar ?? null,
        oxygenDevice: input.oxygenDevice ?? null,
        oxygenFlow: input.oxygenFlow ?? null,
        fio2: input.fio2 ?? null,
        ventMode: input.oxygenDevice === 'VENTILATOR' ? input.ventMode ?? null : null,
        peep: input.peep ?? null,
        tidalVolume: input.tidalVolume ?? null,
        setRate: input.setRate ?? null,
        peakPressure: input.peakPressure ?? null,
        news2: score.score,
        notes: input.notes ?? null,
      },
    });
    const n = await names([row.recordedById]);
    const dto = obsDto(row, n);

    // Escalate to the treating doctor when the patient becomes high-risk (not on every hourly entry).
    const severe = (o: { news2Risk: string; alerts: { level: string }[] }) => o.news2Risk === 'HIGH' || o.alerts.some((x) => x.level === 'RED');
    const prevSevere = prev ? severe(obsDto(prev, n)) : false;
    if (severe(dto) && !prevSevere) {
      const doctorId = a.attendingDoctorId ?? a.admittingDoctorId;
      await notify(
        { userId: doctorId },
        {
          kind: 'ICU_ALERT',
          title: `Deteriorating patient — ${a.bed.name}`,
          body: `NEWS2 ${dto.news2}${dto.alerts.length ? `; ${dto.alerts.map((x) => x.label).join(', ')}` : ''}`,
          data: { admissionId: a.id },
        }
      );
      await auditService.logEvent({ actor: actor(auth), action: 'ICU_ESCALATION_SENT', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { news2: dto.news2, alerts: dto.alerts.map((x) => x.label), doctorId } });
    }
    return { observation: dto, escalated: severe(dto) && !prevSevere };
  }

  async voidObservation(id: string, reason: string, auth?: AuthContext) {
    assertClinical(auth);
    const done = await prisma.icuObservation.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: auth?.userId, voidReason: reason } });
    if (done.count === 0) throw new ConflictError('Observation not found or already marked as entered in error');
    const o = await prisma.icuObservation.findUniqueOrThrow({ where: { id } });
    await auditService.logEvent({ actor: actor(auth), action: 'ICU_OBSERVATION_VOIDED', resource: 'Admission', resourceId: o.admissionId, requestId: reqId(auth), metadata: { observationId: id, reason } });
    return { id, voided: true };
  }

  async addFluid(admissionId: string, input: FluidEntryInput, auth?: AuthContext) {
    assertClinical(auth);
    const a = await this.admission(admissionId);
    const at = this.when(input.at, a.admissionDate);
    const f = await prisma.fluidBalanceEntry.create({
      data: { admissionId: a.id, patientId: a.patientId, at, direction: input.direction, route: input.route, volumeMl: input.volumeMl, notes: input.notes ?? null, recordedById: auth?.userId || 'system' },
    });
    return { id: f.id };
  }

  async voidFluid(id: string, reason: string, auth?: AuthContext) {
    assertClinical(auth);
    const done = await prisma.fluidBalanceEntry.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: auth?.userId, voidReason: reason } });
    if (done.count === 0) throw new ConflictError('Entry not found or already marked as entered in error');
    const f = await prisma.fluidBalanceEntry.findUniqueOrThrow({ where: { id } });
    await auditService.logEvent({ actor: actor(auth), action: 'FLUID_ENTRY_VOIDED', resource: 'Admission', resourceId: f.admissionId, requestId: reqId(auth), metadata: { entryId: id, reason } });
    return { id, voided: true };
  }

  async insertDevice(admissionId: string, input: DeviceInsertInput, auth?: AuthContext) {
    assertClinical(auth);
    const a = await this.admission(admissionId);
    const at = this.when(input.insertedAt, a.admissionDate);
    if ((AIRWAY_DEVICES as readonly string[]).includes(input.type)) {
      const airway = await prisma.patientDevice.findFirst({ where: { admissionId: a.id, removedAt: null, type: { in: [...AIRWAY_DEVICES] } } });
      if (airway) throw new ConflictError(`An airway (${airway.type.replace('_', ' ').toLowerCase()}) is already in place; record its removal first`);
    }
    try {
      const d = await prisma.patientDevice.create({
        data: { admissionId: a.id, patientId: a.patientId, type: input.type, site: input.site ?? null, details: input.details ?? null, insertedAt: at, insertedById: auth?.userId || 'system' },
      });
      await auditService.logEvent({ actor: actor(auth), action: 'DEVICE_INSERTED', resource: 'Admission', resourceId: a.id, requestId: reqId(auth), metadata: { deviceId: d.id, type: d.type, site: d.site } });
      return { id: d.id };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictError('An endotracheal tube is already in place');
      throw e;
    }
  }

  async removeDevice(id: string, input: { removedAt?: string | null; reason: string }, auth?: AuthContext) {
    assertClinical(auth);
    const d = await prisma.patientDevice.findUnique({ where: { id } });
    if (!d) throw new NotFoundError('Device not found');
    const at = input.removedAt ? new Date(input.removedAt) : new Date();
    if (at < d.insertedAt) throw new ValidationError('Removal is before insertion');
    if (at.getTime() > Date.now() + 5 * MIN) throw new ValidationError('The time cannot be in the future');
    const done = await prisma.patientDevice.updateMany({ where: { id, removedAt: null }, data: { removedAt: at, removedById: auth?.userId, removalReason: input.reason } });
    if (done.count === 0) throw new ConflictError('This device is already removed');
    await auditService.logEvent({ actor: actor(auth), action: 'DEVICE_REMOVED', resource: 'Admission', resourceId: d.admissionId, requestId: reqId(auth), metadata: { deviceId: id, type: d.type, reason: input.reason } });
    return { id, removed: true };
  }
}

export const icuService = new IcuService();
