import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import type { RecordVitalsInput, ConsultationNoteInput, OpdPrescriptionInput } from '@chikitsaalye/validation';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { appointmentsService } from '../appointments/appointments.service.js';
import { localDate } from '../../lib/facility-time.js';
import { notify } from '../notifications/notifications.service.js';
import { careContextReady } from '../integrations/abdm/abdm.service.js';

const CONSULT_NOTE_TYPE = 'OPD_CONSULTATION';

function actor(auth?: AuthContext) {
  return { id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined };
}

const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));

/**
 * OPD consultation workflow for an encounter opened at check-in:
 *   start -> vitals / notes / diagnoses / prescription -> complete.
 * Everything is attached to the encounter, so the Patient 360 and the patient app read it.
 */
export class OpdService {
  private async openEncounter(encounterId: string, { allowCompleted = false } = {}) {
    const encounter = await prisma.encounter.findFirst({ where: { id: encounterId, deletedAt: null } });
    if (!encounter) throw new NotFoundError(`Encounter '${encounterId}' not found`);
    if (!allowCompleted && (encounter.status === 'COMPLETED' || encounter.status === 'CANCELLED')) {
      throw new ConflictError(`This visit is ${encounter.status.toLowerCase()} and can no longer be edited`);
    }
    return encounter;
  }

  /** Doctor calls the next patient. Only one patient can be in consultation per doctor. */
  async start(appointmentId: string, auth?: AuthContext) {
    const appt = await appointmentsService.get(appointmentId);
    if (appt.status !== 'CHECKED_IN' || !appt.encounterId) {
      throw new ConflictError('Only checked-in patients can be called for consultation');
    }
    const busy = await prisma.appointment.findFirst({
      where: { doctorId: appt.doctor.id, status: 'IN_CONSULTATION', id: { not: appt.id } },
      select: { tokenNumber: true },
    });
    if (busy) throw new ConflictError(`Token ${busy.tokenNumber} is still in consultation. Complete it first.`);

    await prisma.$transaction(async (tx) => {
      const moved = await tx.appointment.updateMany({
        where: { id: appt.id, status: 'CHECKED_IN' },
        data: { status: 'IN_CONSULTATION', consultationStartedAt: new Date() },
      });
      if (moved.count === 0) throw new ConflictError('Appointment status changed; reload the queue');
      await tx.encounter.update({
        where: { id: appt.encounterId as string },
        data: { status: 'IN_PROGRESS', attendingDoctorId: auth?.userId ?? undefined, updatedById: auth?.userId },
      });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'CONSULTATION_STARTED',
      resource: 'Encounter',
      resourceId: appt.encounterId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { appointmentNumber: appt.appointmentNumber, tokenNumber: appt.tokenNumber },
    });
    return this.getConsultation(appt.encounterId, auth);
  }

  async getConsultation(encounterId: string, auth?: AuthContext, options: { audit?: boolean } = { audit: true }) {
    const encounter = await prisma.encounter.findFirst({
      where: { id: encounterId, deletedAt: null },
      include: {
        patient: {
          select: {
            id: true,
            uhid: true,
            firstName: true,
            middleName: true,
            lastName: true,
            gender: true,
            dateOfBirth: true,
            bloodGroup: true,
            allergies: { where: { status: 'ACTIVE' }, select: { allergen: true, severity: true, reaction: true } },
          },
        },
        attendingDoctor: { select: { id: true, fullName: true } },
      },
    });
    if (!encounter) throw new NotFoundError(`Encounter '${encounterId}' not found`);

    const [vitals, notes, diagnoses, prescriptions, appointment] = await Promise.all([
      prisma.vitalSign.findMany({ where: { encounterId }, orderBy: { recordedAt: 'desc' } }),
      prisma.clinicalNote.findMany({ where: { encounterId }, orderBy: { createdAt: 'asc' } }),
      prisma.clinicalDiagnosis.findMany({ where: { encounterId }, orderBy: { createdAt: 'asc' } }),
      prisma.clinicalPrescription.findMany({
        where: { encounterId, status: { not: 'CANCELLED' } },
        include: { items: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.appointment.findUnique({ where: { encounterId } }),
    ]);

    if (options.audit) {
      await auditService.logEvent({
        actor: actor(auth),
        action: 'CONSULTATION_VIEWED',
        resource: 'Encounter',
        resourceId: encounterId,
        requestId: auth?.requestId || 'req_unknown',
        metadata: { patientId: encounter.patientId },
      });
    }

    const consult = notes.find((n) => n.noteType === CONSULT_NOTE_TYPE);
    let structured: { chiefComplaint?: string | null; history?: string | null } = {};
    try {
      structured = consult ? JSON.parse(consult.title) : {};
    } catch {
      structured = {};
    }
    const meta = (encounter.metadata as Record<string, unknown>) || {};
    const p = encounter.patient;
    return {
      encounter: {
        id: encounter.id,
        encounterNumber: encounter.encounterNumber,
        type: encounter.type,
        status: encounter.status,
        department: encounter.department,
        reasonForVisit: encounter.reasonForVisit,
        startTime: encounter.startTime.toISOString(),
        endTime: encounter.endTime?.toISOString() ?? null,
        doctor: encounter.attendingDoctor ? { id: encounter.attendingDoctor.id, name: encounter.attendingDoctor.fullName } : null,
        advice: (meta.advice as string) ?? null,
        followUpDate: (meta.followUpDate as string) ?? null,
      },
      appointment: appointment
        ? { id: appointment.id, appointmentNumber: appointment.appointmentNumber, tokenNumber: appointment.tokenNumber, status: appointment.status }
        : null,
      patient: {
        id: p.id,
        uhid: p.uhid,
        name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
        gender: p.gender,
        dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10),
        bloodGroup: p.bloodGroup,
        allergies: p.allergies,
      },
      vitals: vitals.map((v) => ({
        id: v.id,
        recordedAt: v.recordedAt.toISOString(),
        heartRate: v.heartRate,
        bloodPressureSystolic: v.bloodPressureSystolic,
        bloodPressureDiastolic: v.bloodPressureDiastolic,
        respiratoryRate: v.respiratoryRate,
        temperature: num(v.temperature),
        spo2: v.spo2,
        painScore: v.painScore,
        heightCm: num(v.heightCm),
        weightKg: num(v.weightKg),
        bmi: num(v.bmi),
        notes: v.notes,
      })),
      note: consult
        ? {
            chiefComplaint: structured.chiefComplaint ?? null,
            history: structured.history ?? null,
            examination: consult.objective,
            plan: consult.plan,
            updatedAt: consult.updatedAt.toISOString(),
          }
        : null,
      diagnoses: diagnoses.map((d) => ({ id: d.id, icd10Code: d.icd10Code, name: d.name, type: d.type })),
      prescriptions: prescriptions.map((rx) => ({
        id: rx.id,
        prescriptionNumber: rx.prescriptionNumber,
        status: rx.status,
        notes: rx.notes,
        createdAt: rx.createdAt.toISOString(),
        items: rx.items.map((i) => ({
          id: i.id,
          medicineName: i.medicineName,
          dosage: i.dosage,
          frequency: i.frequency,
          durationDays: i.durationDays,
          route: i.route,
          instructions: i.instructions,
        })),
      })),
    };
  }

  async recordVitals(encounterId: string, input: RecordVitalsInput, auth?: AuthContext) {
    const encounter = await this.openEncounter(encounterId);
    const h = input.heightCm ?? null;
    const w = input.weightKg ?? null;
    const bmi = h && w ? Math.round((w / ((h / 100) * (h / 100))) * 10) / 10 : null;
    const row = await prisma.vitalSign.create({
      data: {
        patientId: encounter.patientId,
        encounterId,
        heartRate: input.heartRate ?? null,
        bloodPressureSystolic: input.bloodPressureSystolic ?? null,
        bloodPressureDiastolic: input.bloodPressureDiastolic ?? null,
        respiratoryRate: input.respiratoryRate ?? null,
        temperature: input.temperature ?? null,
        spo2: input.spo2 ?? null,
        painScore: input.painScore ?? null,
        heightCm: h,
        weightKg: w,
        bmi: bmi && bmi < 1000 ? bmi : null,
        notes: input.notes ?? null,
        recordedById: auth?.userId || 'system',
      },
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'VITALS_RECORDED',
      resource: 'VitalSign',
      resourceId: row.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { encounterId, patientId: encounter.patientId },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  /** One consultation note per visit (chief complaint, history, examination, plan), editable until completion. */
  async saveNote(encounterId: string, input: ConsultationNoteInput, auth?: AuthContext) {
    const encounter = await this.openEncounter(encounterId);
    const existing = await prisma.clinicalNote.findFirst({ where: { encounterId, noteType: CONSULT_NOTE_TYPE } });
    const data = {
      subjective: [input.chiefComplaint && `Chief complaint: ${input.chiefComplaint}`, input.history && `History: ${input.history}`]
        .filter(Boolean)
        .join('\n') || null,
      objective: input.examination ?? null,
      assessment: null,
      plan: input.plan ?? null,
    };
    // Keep chief complaint and history separately retrievable as structured fields as well.
    const structured = { chiefComplaint: input.chiefComplaint ?? null, history: input.history ?? null };

    if (existing) {
      await prisma.clinicalNote.update({ where: { id: existing.id }, data: { ...data, title: JSON.stringify(structured) } });
    } else {
      await prisma.clinicalNote.create({
        data: {
          patientId: encounter.patientId,
          encounterId,
          noteType: CONSULT_NOTE_TYPE,
          title: JSON.stringify(structured),
          ...data,
          authorId: auth?.userId || 'system',
        },
      });
    }
    await auditService.logEvent({
      actor: actor(auth),
      action: 'CONSULTATION_NOTE_SAVED',
      resource: 'Encounter',
      resourceId: encounterId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { patientId: encounter.patientId },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  async addDiagnosis(encounterId: string, input: { icd10Code: string; name: string; type: string }, auth?: AuthContext) {
    const encounter = await this.openEncounter(encounterId);
    await prisma.clinicalDiagnosis.create({
      data: {
        patientId: encounter.patientId,
        encounterId,
        icd10Code: input.icd10Code.toUpperCase(),
        name: input.name,
        type: input.type,
        recordedById: auth?.userId || 'system',
      },
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'DIAGNOSIS_ADDED',
      resource: 'Encounter',
      resourceId: encounterId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { icd10Code: input.icd10Code, type: input.type },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  async removeDiagnosis(encounterId: string, diagnosisId: string, auth?: AuthContext) {
    await this.openEncounter(encounterId);
    const res = await prisma.clinicalDiagnosis.deleteMany({ where: { id: diagnosisId, encounterId } });
    if (res.count === 0) throw new NotFoundError('Diagnosis not found on this visit');
    await auditService.logEvent({
      actor: actor(auth),
      action: 'DIAGNOSIS_REMOVED',
      resource: 'Encounter',
      resourceId: encounterId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { diagnosisId },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  async prescribe(encounterId: string, input: OpdPrescriptionInput, auth?: AuthContext) {
    const encounter = await this.openEncounter(encounterId);

    // Link items to the medicine catalogue when an id is given, and refuse unknown ids.
    const ids = input.items.map((i) => i.medicineId).filter((x): x is string => Boolean(x));
    if (ids.length) {
      const found = await prisma.medicineMaster.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true } });
      const missing = ids.filter((x) => !found.some((f) => f.id === x));
      if (missing.length) throw new ValidationError(`Unknown medicine id(s): ${missing.join(', ')}`);
    }

    // Allergy safety check: block medicines whose name matches an active allergy.
    const allergies = await prisma.patientAllergy.findMany({
      where: { patientId: encounter.patientId, status: 'ACTIVE' },
      select: { allergen: true },
    });
    const clash = input.items.find((i) =>
      allergies.some((a) => a.allergen.length > 2 && i.medicineName.toLowerCase().includes(a.allergen.toLowerCase()))
    );
    if (clash) {
      throw new ConflictError(`Patient has a recorded allergy matching "${clash.medicineName}". Review allergies before prescribing.`);
    }

    const rx = await prisma.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('prescription_number_seq') AS seq`;
      return tx.clinicalPrescription.create({
        data: {
          prescriptionNumber: `RX-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          patientId: encounter.patientId,
          encounterId,
          doctorId: auth?.userId || 'system',
          notes: input.notes ?? null,
          items: {
            create: input.items.map((i) => ({
              medicineId: i.medicineId || null,
              medicineName: i.medicineName,
              dosage: i.dosage,
              frequency: i.frequency,
              durationDays: i.durationDays,
              route: i.route || 'ORAL',
              instructions: i.instructions ?? null,
            })),
          },
        },
      });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'PRESCRIPTION_CREATED',
      resource: 'ClinicalPrescription',
      resourceId: rx.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { prescriptionNumber: rx.prescriptionNumber, encounterId, items: input.items.length },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  async cancelPrescription(encounterId: string, prescriptionId: string, auth?: AuthContext) {
    await this.openEncounter(encounterId);
    const res = await prisma.clinicalPrescription.updateMany({
      where: { id: prescriptionId, encounterId, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    if (res.count === 0) throw new NotFoundError('Active prescription not found on this visit');
    await auditService.logEvent({
      actor: actor(auth),
      action: 'PRESCRIPTION_CANCELLED',
      resource: 'ClinicalPrescription',
      resourceId: prescriptionId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { encounterId },
    });
    return this.getConsultation(encounterId, auth, { audit: false });
  }

  async complete(encounterId: string, input: { advice?: string | null; followUpDate?: string | null }, auth?: AuthContext) {
    const encounter = await this.openEncounter(encounterId);
    if (encounter.type === 'IPD') throw new ConflictError('Inpatient stays are closed through discharge');
    if (encounter.type === 'EMERGENCY') throw new ConflictError('Emergency cases are closed through disposition');
    if (input.followUpDate && input.followUpDate <= localDate()) {
      throw new ValidationError('Follow-up date must be in the future');
    }
    const diagnoses = await prisma.clinicalDiagnosis.count({ where: { encounterId } });
    if (diagnoses === 0) throw new ValidationError('Add at least one diagnosis before completing the consultation');

    const meta = { ...((encounter.metadata as Record<string, unknown>) || {}), advice: input.advice ?? null, followUpDate: input.followUpDate ?? null };
    await prisma.$transaction(async (tx) => {
      const done = await tx.encounter.updateMany({
        where: { id: encounterId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
        data: { status: 'COMPLETED', endTime: new Date(), metadata: meta as Prisma.InputJsonValue, updatedById: auth?.userId },
      });
      if (done.count === 0) throw new ConflictError('Visit was already completed');
      await tx.appointment.updateMany({
        where: { encounterId, status: { in: ['CHECKED_IN', 'IN_CONSULTATION'] } },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'CONSULTATION_COMPLETED',
      resource: 'Encounter',
      resourceId: encounterId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { followUpDate: input.followUpDate ?? null },
    });
    await notify(
      { patientId: encounter.patientId },
      { kind: 'CONSULTATION_COMPLETED', title: 'Visit summary ready', body: 'Your prescription and visit summary are in the app.', data: { encounterId } }
    );
    // ABDM: the visit and its prescriptions become linkable records on the patient's ABHA.
    await careContextReady('consultation', encounterId, encounter.patientId, `OPD consultation ${encounter.encounterNumber} — ${encounter.department}`, auth?.userId);
    const rxs = await prisma.clinicalPrescription.findMany({ where: { encounterId, status: { not: 'CANCELLED' } }, select: { id: true, prescriptionNumber: true } });
    for (const rx of rxs) await careContextReady('prescription', rx.id, encounter.patientId, `Prescription ${rx.prescriptionNumber}`, auth?.userId);
    return this.getConsultation(encounterId, auth, { audit: false });
  }
}

export const opdService = new OpdService();
