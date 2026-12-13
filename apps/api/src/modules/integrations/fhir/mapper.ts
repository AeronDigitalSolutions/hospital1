import { createHash, randomUUID } from 'node:crypto';
import { abdmIds, currentHospitalBrief } from '../../../services/hospital-settings.js';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { ConflictError, NotFoundError } from '../../../middleware/errors.js';
import { DOC_TYPE, INTERPRETATION, LAB_ANALYTE_LOINC, LAB_PANEL_LOINC, PROFILE, SECTION, SYSTEM, UCUM, VITALS } from './terminology.js';
import { validateDocument, type FhirResource, type Issue } from './validate.js';

/**
 * Maps the hospital record to FHIR R4 documents shaped to the NRCeS (ABDM) implementation guide:
 * OPConsultation, Prescription, DiagnosticReport (lab and imaging) and DischargeSummary.
 * Resource ids are stable (derived from our ids), so the same record always maps the same way.
 */

export type HiType = 'OPConsultation' | 'Prescription' | 'DiagnosticReport' | 'DischargeSummary';

/** Deterministic RFC 4122 (version 5 style) UUID from a name. */
export function stableUuid(name: string) {
  const h = createHash('sha1').update(`chikitsaalye:${currentHospitalBrief().code}:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const narrative = (...paras: (string | null | undefined)[]) => {
  const body = paras.filter((p) => p && p.trim()).map((p) => `<p>${esc(p!.trim()).replace(/\n/g, '<br/>')}</p>`).join('');
  return { status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml">${body || '<p>No information recorded.</p>'}</div>` };
};
const cc = (system: string, code: string, display: string, text?: string) => ({ coding: [{ system, code, display }], text: text ?? display });
const textOnly = (text: string) => ({ text });
const iso = (d: Date) => d.toISOString();
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const nonEmpty = <T>(a: T[]) => (a.length ? a : undefined);
const clean = <T extends Record<string, unknown>>(o: T): T => {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || (Array.isArray(o[k]) && (o[k] as unknown[]).length === 0)) delete o[k];
  return o;
};

class DocumentBuilder {
  private entries = new Map<string, FhirResource>();
  private order: string[] = [];

  /** Adds a resource (once) under a stable key and returns its bundle reference. */
  add(key: string, build: (id: string) => Omit<FhirResource, 'id'>): { reference: string } {
    const id = stableUuid(key);
    if (!this.entries.has(id)) {
      this.entries.set(id, clean({ ...build(id), id } as FhirResource));
      this.order.push(id);
    }
    return { reference: `urn:uuid:${id}` };
  }

  bundle(composition: { reference: string }) {
    const compId = composition.reference.slice('urn:uuid:'.length);
    const ids = [compId, ...this.order.filter((i) => i !== compId)];
    const bundleId = randomUUID();
    return {
      resourceType: 'Bundle',
      id: bundleId,
      meta: {
        versionId: '1',
        lastUpdated: new Date().toISOString(),
        profile: [PROFILE.DocumentBundle],
        security: [{ system: SYSTEM.CONFIDENTIALITY, code: 'V', display: 'very restricted' }],
      },
      identifier: { system: `${env.API_URL.replace(/\/$/, '')}/fhir/document`, value: bundleId },
      type: 'document',
      timestamp: new Date().toISOString(),
      entry: ids.map((id) => ({ fullUrl: `urn:uuid:${id}`, resource: this.entries.get(id)! })),
    } as FhirResource;
  }
}

// ---------------------------------------------------------------------------
// Shared resources
// ---------------------------------------------------------------------------

const patientInclude = {
  identifiers: true,
  contacts: true,
  addresses: true,
  allergies: { where: { status: 'ACTIVE' as const } },
} satisfies Prisma.PatientInclude;
type PatientRow = Prisma.PatientGetPayload<{ include: typeof patientInclude }>;

function addPatient(b: DocumentBuilder, p: PatientRow) {
  return b.add(`Patient/${p.id}`, () => ({
    resourceType: 'Patient',
    meta: { profile: [PROFILE.Patient] },
    identifier: [
      { type: cc(SYSTEM.V2_0203, 'MR', 'Medical record number'), system: `urn:${currentHospitalBrief().code.toLowerCase()}:uhid`, value: p.uhid },
      ...p.identifiers
        .filter((i) => i.type === 'ABHA_NUMBER' || i.type === 'ABHA_ADDRESS')
        .map((i) =>
          i.type === 'ABHA_NUMBER'
            ? { type: cc(SYSTEM.V2_0203, 'NH', 'National unique individual identifier'), system: SYSTEM.ABHA_NUMBER, value: i.value }
            : { type: cc(SYSTEM.V2_0203, 'PI', 'Patient internal identifier'), system: SYSTEM.ABHA_ADDRESS, value: i.value }
        ),
    ],
    name: [{ text: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), family: p.lastName || undefined, given: [p.firstName, p.middleName].filter(Boolean) }],
    gender: { MALE: 'male', FEMALE: 'female', OTHER: 'other' }[p.gender as string] ?? 'unknown',
    birthDate: dateOnly(p.dateOfBirth),
    telecom: nonEmpty(
      p.contacts.filter((c) => c.type !== 'EMAIL' || c.value.includes('@')).map((c) => ({ system: c.type === 'EMAIL' ? 'email' : 'phone', value: c.value, use: c.type === 'LANDLINE' ? 'home' : 'mobile' }))
    ),
    address: nonEmpty(
      p.addresses.map((a) =>
        clean({ line: [a.addressLine1, a.addressLine2].filter(Boolean) as string[], city: a.city, district: a.district, state: a.state, postalCode: a.postalCode, country: a.country === 'India' ? 'IN' : a.country })
      )
    ),
    deceasedDateTime: p.deceasedAt ? iso(p.deceasedAt) : undefined,
  }));
}

function addOrganization(b: DocumentBuilder) {
  return b.add('Organization/hospital', () => ({
    resourceType: 'Organization',
    meta: { profile: [PROFILE.Organization] },
    identifier: abdmIds().hipId ? [{ type: cc(SYSTEM.V2_0203, 'PRN', 'Provider number'), system: SYSTEM.HFR, value: abdmIds().hipId }] : undefined,
    name: currentHospitalBrief().name,
  }));
}

async function addPractitioner(b: DocumentBuilder, userId: string | null | undefined) {
  if (!userId) return undefined;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true } });
  if (!u) return undefined;
  const doc = await prisma.doctorProfile.findFirst({ where: { staffProfile: { userId } }, select: { medicalCouncilRegistrationNumber: true, qualifications: true } });
  return b.add(`Practitioner/${u.id}`, () => ({
    resourceType: 'Practitioner',
    meta: { profile: [PROFILE.Practitioner] },
    identifier: doc?.medicalCouncilRegistrationNumber ? [{ type: cc(SYSTEM.V2_0203, 'MD', 'Medical License number'), system: SYSTEM.MEDICAL_COUNCIL, value: doc.medicalCouncilRegistrationNumber }] : undefined,
    name: [{ text: u.fullName }],
  }));
}

function addEncounter(b: DocumentBuilder, e: { id: string; encounterNumber: string; type: string; status: string; startTime: Date; endTime: Date | null; department: string }, patient: { reference: string }) {
  const cls =
    e.type === 'IPD' || e.type === 'SURGERY'
      ? { code: 'IMP', display: 'inpatient encounter' }
      : e.type === 'EMERGENCY'
        ? { code: 'EMER', display: 'emergency' }
        : { code: 'AMB', display: 'ambulatory' };
  return b.add(`Encounter/${e.id}`, () => ({
    resourceType: 'Encounter',
    meta: { profile: [PROFILE.Encounter] },
    identifier: [{ system: `urn:${currentHospitalBrief().code.toLowerCase()}:encounter`, value: e.encounterNumber }],
    status: { COMPLETED: 'finished', CANCELLED: 'cancelled', PLANNED: 'planned', OPEN: 'in-progress', IN_PROGRESS: 'in-progress' }[e.status] ?? 'unknown',
    class: { system: SYSTEM.ACT_CODE, code: cls.code, display: cls.display },
    subject: patient,
    period: clean({ start: iso(e.startTime), end: e.endTime ? iso(e.endTime) : undefined }),
    serviceType: textOnly(e.department),
  }));
}

function addAllergies(b: DocumentBuilder, p: PatientRow, patient: { reference: string }) {
  return p.allergies.map((a) =>
    b.add(`AllergyIntolerance/${a.id}`, () => ({
      resourceType: 'AllergyIntolerance',
      meta: { profile: [PROFILE.AllergyIntolerance] },
      clinicalStatus: cc(SYSTEM.ALLERGY_CLINICAL, 'active', 'Active'),
      category: [{ DRUG: 'medication', FOOD: 'food', ENVIRONMENTAL: 'environment', BIOLOGICAL: 'biologic' }[a.allergenType as string] ?? 'environment'],
      criticality: a.severity === 'SEVERE' || a.severity === 'LIFE_THREATENING' ? 'high' : 'low',
      code: textOnly(a.allergen),
      patient,
      recordedDate: iso(a.recordedAt),
      reaction: a.reaction ? [{ manifestation: [textOnly(a.reaction)] }] : undefined,
      note: a.notes ? [{ text: a.notes }] : undefined,
    }))
  );
}

function medicationRequest(
  b: DocumentBuilder,
  key: string,
  m: { medicineName: string; dosage: string; frequency: string; durationDays: number; route?: string | null; instructions?: string | null; stopped?: boolean },
  ctx: { patient: { reference: string }; encounter?: { reference: string }; requester?: { reference: string }; authoredOn: Date; status?: string }
) {
  return b.add(key, () => ({
    resourceType: 'MedicationRequest',
    meta: { profile: [PROFILE.MedicationRequest] },
    status: m.stopped ? 'stopped' : ctx.status ?? 'active',
    intent: 'order',
    medicationCodeableConcept: textOnly(m.medicineName),
    subject: ctx.patient,
    encounter: ctx.encounter,
    authoredOn: iso(ctx.authoredOn),
    requester: ctx.requester,
    dosageInstruction: [
      clean({
        text: [m.dosage, m.frequency, `for ${m.durationDays} day${m.durationDays === 1 ? '' : 's'}`, m.instructions].filter(Boolean).join(', '),
        route: m.route ? textOnly(m.route) : undefined,
        additionalInstruction: m.instructions ? [textOnly(m.instructions)] : undefined,
      }),
    ],
    dispenseRequest: { expectedSupplyDuration: { value: m.durationDays, unit: 'days', system: SYSTEM.UCUM, code: 'd' } },
  }));
}

function vitalsObservations(
  b: DocumentBuilder,
  v: { id: string; heartRate: number | null; bloodPressureSystolic: number | null; bloodPressureDiastolic: number | null; respiratoryRate: number | null; temperature: Prisma.Decimal | null; spo2: number | null; heightCm: Prisma.Decimal | null; weightKg: Prisma.Decimal | null; bmi: Prisma.Decimal | null; recordedAt: Date },
  ctx: { patient: { reference: string }; encounter?: { reference: string }; performer?: { reference: string } }
) {
  const vitalCategory = [cc(SYSTEM.OBS_CATEGORY, 'vital-signs', 'Vital Signs')];
  const qty = (value: number, unit: string) => ({ value, unit, system: SYSTEM.UCUM, code: unit });
  const one = (k: keyof typeof VITALS, value: number | null) => {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
    const def = VITALS[k] as { loinc: string; display: string; unit: string };
    return b.add(`Observation/vital/${v.id}/${k}`, () => ({
      resourceType: 'Observation',
      meta: { profile: [PROFILE.ObservationVitalSigns] },
      status: 'final',
      category: vitalCategory,
      code: cc(SYSTEM.LOINC, def.loinc, def.display),
      subject: ctx.patient,
      encounter: ctx.encounter,
      effectiveDateTime: iso(v.recordedAt),
      performer: ctx.performer ? [ctx.performer] : undefined,
      valueQuantity: qty(Number(value), def.unit),
    }));
  };
  const refs = [
    one('heartRate', v.heartRate),
    one('respiratoryRate', v.respiratoryRate),
    one('spo2', v.spo2),
    one('temperature', v.temperature === null ? null : Number(v.temperature)),
    one('height', v.heightCm === null ? null : Number(v.heightCm)),
    one('weight', v.weightKg === null ? null : Number(v.weightKg)),
    one('bmi', v.bmi === null ? null : Number(v.bmi)),
  ];
  if (v.bloodPressureSystolic !== null && v.bloodPressureDiastolic !== null) {
    refs.push(
      b.add(`Observation/vital/${v.id}/bp`, () => ({
        resourceType: 'Observation',
        meta: { profile: [PROFILE.ObservationVitalSigns] },
        status: 'final',
        category: vitalCategory,
        code: cc(SYSTEM.LOINC, VITALS.bpPanel.loinc, VITALS.bpPanel.display),
        subject: ctx.patient,
        encounter: ctx.encounter,
        effectiveDateTime: iso(v.recordedAt),
        component: [
          { code: cc(SYSTEM.LOINC, VITALS.systolic.loinc, VITALS.systolic.display), valueQuantity: qty(v.bloodPressureSystolic!, 'mm[Hg]') },
          { code: cc(SYSTEM.LOINC, VITALS.diastolic.loinc, VITALS.diastolic.display), valueQuantity: qty(v.bloodPressureDiastolic!, 'mm[Hg]') },
        ],
      }))
    );
  }
  return refs.filter(Boolean) as { reference: string }[];
}

type LabItem = Prisma.LabOrderItemGetPayload<{ include: { results: true } }>;
function labReport(
  b: DocumentBuilder,
  order: { id: string; orderNumber: string; createdAt: Date; doctorId: string },
  item: LabItem,
  ctx: { patient: { reference: string }; encounter?: { reference: string }; performer: { reference: string }; interpreter?: { reference: string } }
) {
  const panel = (item.investigationId && LAB_PANEL_LOINC[item.investigationId]) || null;
  const results = [...item.results].sort((a, b) => a.sortOrder - b.sortOrder).map((r) => {
    const analyte = (item.investigationId && LAB_ANALYTE_LOINC[`${item.investigationId}|${r.parameter}`]) || null;
    const numeric = r.numericValue !== null && r.numericValue !== undefined ? Number(r.numericValue) : null;
    const interp = INTERPRETATION[r.flag];
    const ucum = r.unit ? UCUM[r.unit] : undefined;
    return b.add(`Observation/lab/${r.id}`, () => ({
      resourceType: 'Observation',
      meta: { profile: [PROFILE.Observation] },
      status: 'final',
      category: [cc(SYSTEM.OBS_CATEGORY, 'laboratory', 'Laboratory')],
      code: analyte ? cc(SYSTEM.LOINC, analyte.code, analyte.display, r.parameter) : textOnly(r.parameter),
      subject: ctx.patient,
      encounter: ctx.encounter,
      effectiveDateTime: item.collectedAt ? iso(item.collectedAt) : undefined,
      issued: item.verifiedAt ? iso(item.verifiedAt) : undefined,
      performer: [ctx.performer],
      ...(numeric !== null && Number.isFinite(numeric)
        ? { valueQuantity: clean({ value: numeric, unit: r.unit ?? undefined, system: ucum ? SYSTEM.UCUM : undefined, code: ucum }) }
        : { valueString: r.value }),
      interpretation: interp ? [cc(SYSTEM.INTERPRETATION, interp.code, interp.display)] : undefined,
      referenceRange: r.referenceRange ? [{ text: r.referenceRange }] : undefined,
    }));
  });
  return b.add(`DiagnosticReport/lab/${item.id}`, () => ({
    resourceType: 'DiagnosticReport',
    meta: { profile: [PROFILE.DiagnosticReportLab] },
    identifier: [{ system: `urn:${currentHospitalBrief().code.toLowerCase()}:lab-order`, value: `${order.orderNumber}/${item.id.slice(0, 8)}` }],
    status: item.status === 'VERIFIED' ? 'final' : 'preliminary',
    category: [cc(SYSTEM.V2_0074, 'LAB', 'Laboratory')],
    code: panel ? cc(SYSTEM.LOINC, panel.code, panel.display, item.testName) : textOnly(item.testName),
    subject: ctx.patient,
    encounter: ctx.encounter,
    effectiveDateTime: item.collectedAt ? iso(item.collectedAt) : iso(order.createdAt),
    issued: item.verifiedAt ? iso(item.verifiedAt) : undefined,
    performer: [ctx.performer],
    resultsInterpreter: ctx.interpreter ? [ctx.interpreter] : undefined,
    result: nonEmpty(results),
    conclusion: item.comment ?? undefined,
  }));
}

function imagingReport(
  b: DocumentBuilder,
  o: { id: string; orderNumber: string; procedureName: string; modality: string; status: string; findings: string | null; impression: string | null; reportedAt: Date | null; performedAt: Date | null; createdAt: Date; accessionNumber: string | null; dicomStudyUid: string | null; pacsSeriesCount: number | null; pacsInstanceCount: number | null },
  ctx: { patient: { reference: string }; encounter?: { reference: string }; performer: { reference: string }; interpreter?: { reference: string } }
) {
  const study = o.dicomStudyUid
    ? b.add(`ImagingStudy/${o.id}`, () => ({
        resourceType: 'ImagingStudy',
        meta: { profile: [PROFILE.ImagingStudy] },
        identifier: [
          { system: 'urn:dicom:uid', value: `urn:oid:${o.dicomStudyUid}` },
          ...(o.accessionNumber ? [{ type: cc(SYSTEM.V2_0203, 'ACSN', 'Accession ID'), value: o.accessionNumber }] : []),
        ],
        status: 'available',
        modality: [{ system: 'http://dicom.nema.org/resources/ontology/DCM', code: o.modality === 'XRAY' ? 'DX' : o.modality === 'ULTRASOUND' ? 'US' : o.modality === 'ECG' ? 'ECG' : o.modality, display: o.modality }],
        subject: ctx.patient,
        encounter: ctx.encounter,
        started: o.performedAt ? iso(o.performedAt) : undefined,
        numberOfSeries: o.pacsSeriesCount ?? undefined,
        numberOfInstances: o.pacsInstanceCount ?? undefined,
        description: o.procedureName,
      }))
    : undefined;
  return b.add(`DiagnosticReport/imaging/${o.id}`, () => ({
    resourceType: 'DiagnosticReport',
    meta: { profile: [PROFILE.DiagnosticReportImaging] },
    identifier: [{ system: `urn:${currentHospitalBrief().code.toLowerCase()}:imaging-order`, value: o.orderNumber }],
    status: o.status === 'REPORTED' ? 'final' : 'preliminary',
    category: [cc(SYSTEM.V2_0074, 'RAD', 'Radiology')],
    code: textOnly(o.procedureName),
    subject: ctx.patient,
    encounter: ctx.encounter,
    effectiveDateTime: iso(o.performedAt ?? o.createdAt),
    issued: o.reportedAt ? iso(o.reportedAt) : undefined,
    performer: [ctx.performer],
    resultsInterpreter: ctx.interpreter ? [ctx.interpreter] : undefined,
    imagingStudy: study ? [study] : undefined,
    conclusion: o.impression ?? undefined,
    text: narrative(o.findings ? `Findings: ${o.findings}` : null, o.impression ? `Impression: ${o.impression}` : null),
  }));
}

function composition(
  b: DocumentBuilder,
  key: string,
  type: { code: string; display: string },
  profile: string,
  ctx: { patient: { reference: string }; encounter?: { reference: string }; author: { reference: string }[]; custodian: { reference: string }; date: Date; title: string },
  sections: { title: string; code: { code: string; display: string }; entry?: { reference: string }[]; text?: ReturnType<typeof narrative> }[]
) {
  return b.add(key, () => ({
    resourceType: 'Composition',
    meta: { versionId: '1', profile: [profile] },
    language: 'en-IN',
    identifier: { system: `urn:${currentHospitalBrief().code.toLowerCase()}:document`, value: stableUuid(key) },
    status: 'final',
    type: cc(SYSTEM.SNOMED, type.code, type.display),
    subject: ctx.patient,
    encounter: ctx.encounter,
    date: iso(ctx.date),
    author: ctx.author,
    title: ctx.title,
    custodian: ctx.custodian,
    section: sections
      .filter((s) => (s.entry && s.entry.length) || s.text)
      .map((s) => clean({ title: s.title, code: cc(SYSTEM.SNOMED, s.code.code, s.code.display), entry: s.entry && s.entry.length ? s.entry : undefined, text: s.text })),
  }));
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

async function loadPatient(id: string) {
  const p = await prisma.patient.findUnique({ where: { id }, include: patientInclude });
  if (!p) throw new NotFoundError('Patient not found');
  return p;
}

async function opConsultation(encounterId: string) {
  const e = await prisma.encounter.findUnique({ where: { id: encounterId } });
  if (!e || e.deletedAt) throw new NotFoundError('Visit not found');
  if (e.status !== 'COMPLETED') throw new ConflictError('The consultation is not complete yet');
  const [p, vitals, notes, diagnoses, rxs, labs, imaging] = await Promise.all([
    loadPatient(e.patientId),
    prisma.vitalSign.findMany({ where: { encounterId }, orderBy: { recordedAt: 'asc' } }),
    prisma.clinicalNote.findMany({ where: { encounterId }, orderBy: { createdAt: 'asc' } }),
    prisma.clinicalDiagnosis.findMany({ where: { encounterId }, orderBy: { createdAt: 'asc' } }),
    prisma.clinicalPrescription.findMany({ where: { encounterId, status: { not: 'CANCELLED' } }, include: { items: true } }),
    prisma.labOrder.findMany({ where: { encounterId, status: { not: 'CANCELLED' } }, include: { items: true } }),
    prisma.radiologyOrder.findMany({ where: { encounterId, status: { not: 'CANCELLED' } } }),
  ]);
  const b = new DocumentBuilder();
  const patient = addPatient(b, p);
  const org = addOrganization(b);
  const doctor = await addPractitioner(b, e.attendingDoctorId ?? rxs[0]?.doctorId ?? null);
  const encounter = addEncounter(b, e, patient);
  const author = doctor ? [doctor] : [org];

  const complaint = b.add(`Condition/complaint/${e.id}`, () => ({
    resourceType: 'Condition',
    meta: { profile: [PROFILE.Condition] },
    category: [cc(SYSTEM.CONDITION_CATEGORY, 'problem-list-item', 'Problem List Item')],
    code: textOnly(e.reasonForVisit),
    subject: patient,
    encounter,
    recordedDate: iso(e.startTime),
  }));
  const dx = diagnoses.map((d) =>
    b.add(`Condition/${d.id}`, () => ({
      resourceType: 'Condition',
      meta: { profile: [PROFILE.Condition] },
      clinicalStatus: cc(SYSTEM.CONDITION_CLINICAL, d.clinicalStatus === 'RESOLVED' ? 'resolved' : 'active', d.clinicalStatus === 'RESOLVED' ? 'Resolved' : 'Active'),
      category: [cc(SYSTEM.CONDITION_CATEGORY, 'encounter-diagnosis', 'Encounter Diagnosis')],
      code: d.icd10Code ? cc(SYSTEM.ICD10, d.icd10Code, d.name) : textOnly(d.name),
      subject: patient,
      encounter,
      recordedDate: iso(d.createdAt),
    }))
  );
  const obs = vitals.flatMap((v) => vitalsObservations(b, v, { patient, encounter }));
  const meds = rxs.flatMap((rx) =>
    rx.items.map((i) => medicationRequest(b, `MedicationRequest/${i.id}`, { ...i, stopped: !!i.stoppedAt }, { patient, encounter, requester: doctor, authoredOn: rx.createdAt }))
  );
  const orders = [
    ...labs.flatMap((o) =>
      o.items
        .filter((i) => i.status !== 'CANCELLED')
        .map((i) =>
          b.add(`ServiceRequest/lab/${i.id}`, () => ({
            resourceType: 'ServiceRequest',
            meta: { profile: [PROFILE.ServiceRequest] },
            status: i.status === 'VERIFIED' ? 'completed' : 'active',
            intent: 'order',
            category: [cc(SYSTEM.SNOMED, '108252007', 'Laboratory procedure')],
            priority: o.urgency === 'STAT' ? 'stat' : o.urgency === 'URGENT' ? 'urgent' : 'routine',
            code: i.investigationId && LAB_PANEL_LOINC[i.investigationId] ? cc(SYSTEM.LOINC, LAB_PANEL_LOINC[i.investigationId].code, LAB_PANEL_LOINC[i.investigationId].display, i.testName) : textOnly(i.testName),
            subject: patient,
            encounter,
            authoredOn: iso(o.createdAt),
            requester: doctor,
          }))
        )
    ),
    ...imaging.map((o) =>
      b.add(`ServiceRequest/imaging/${o.id}`, () => ({
        resourceType: 'ServiceRequest',
        meta: { profile: [PROFILE.ServiceRequest] },
        status: o.status === 'REPORTED' ? 'completed' : 'active',
        intent: 'order',
        category: [cc(SYSTEM.SNOMED, '363679005', 'Imaging')],
        priority: o.urgency === 'STAT' ? 'stat' : o.urgency === 'URGENT' ? 'urgent' : 'routine',
        code: textOnly(o.procedureName),
        subject: patient,
        encounter,
        authoredOn: iso(o.createdAt),
        requester: doctor,
        note: o.clinicalNotes ? [{ text: o.clinicalNotes }] : undefined,
      }))
    ),
  ];
  const followUp = notes.map((n) => n.plan).filter(Boolean).join('\n');
  const comp = composition(b, `Composition/op/${e.id}`, DOC_TYPE.OPConsultation, PROFILE.OPConsultRecord, {
    patient, encounter, author, custodian: org, date: e.endTime ?? e.startTime, title: 'Consultation Report',
  }, [
    { title: 'Chief complaints', code: SECTION.chiefComplaints, entry: [complaint] },
    { title: 'Allergies', code: SECTION.allergies, entry: addAllergies(b, p, patient) },
    { title: 'Diagnosis', code: SECTION.medicalHistory, entry: dx },
    {
      title: 'Clinical notes',
      code: SECTION.otherObservations,
      entry: obs,
      text: notes.length ? narrative(...notes.flatMap((n) => [n.subjective && `Subjective: ${n.subjective}`, n.objective && `Examination: ${n.objective}`, n.assessment && `Assessment: ${n.assessment}`])) : undefined,
    },
    { title: 'Investigation advice', code: SECTION.investigationAdvice, entry: orders },
    { title: 'Medications', code: SECTION.medications, entry: meds },
    { title: 'Follow up', code: SECTION.followUp, text: followUp ? narrative(followUp) : undefined },
  ]);
  return { patientId: p.id, bundle: b.bundle(comp) };
}

async function prescriptionDoc(prescriptionId: string) {
  const rx = await prisma.clinicalPrescription.findUnique({ where: { id: prescriptionId }, include: { items: true } });
  if (!rx || rx.status === 'CANCELLED') throw new NotFoundError('Prescription not found');
  const e = await prisma.encounter.findUniqueOrThrow({ where: { id: rx.encounterId } });
  const b = new DocumentBuilder();
  const patient = addPatient(b, await loadPatient(rx.patientId));
  const org = addOrganization(b);
  const doctor = await addPractitioner(b, rx.doctorId);
  const encounter = addEncounter(b, e, patient);
  const meds = rx.items.map((i) => medicationRequest(b, `MedicationRequest/${i.id}`, { ...i, stopped: !!i.stoppedAt }, { patient, encounter, requester: doctor, authoredOn: rx.createdAt }));
  const comp = composition(b, `Composition/rx/${rx.id}`, DOC_TYPE.Prescription, PROFILE.PrescriptionRecord, {
    patient, encounter, author: doctor ? [doctor] : [org], custodian: org, date: rx.createdAt, title: `Prescription ${rx.prescriptionNumber}`,
  }, [{ title: 'Prescription', code: SECTION.prescription, entry: meds, text: rx.notes ? narrative(rx.notes) : undefined }]);
  return { patientId: rx.patientId, bundle: b.bundle(comp) };
}

async function labDoc(labOrderId: string) {
  const o = await prisma.labOrder.findUnique({ where: { id: labOrderId }, include: { items: { include: { results: true } } } });
  if (!o || o.status === 'CANCELLED') throw new NotFoundError('Lab order not found');
  const verified = o.items.filter((i) => i.status === 'VERIFIED');
  if (!verified.length) throw new ConflictError('No verified results on this order yet');
  const e = await prisma.encounter.findUniqueOrThrow({ where: { id: o.encounterId } });
  const b = new DocumentBuilder();
  const patient = addPatient(b, await loadPatient(o.patientId));
  const org = addOrganization(b);
  const verifier = await addPractitioner(b, verified[0].verifiedById);
  const encounter = addEncounter(b, e, patient);
  const reports = verified.map((i) => labReport(b, o, i, { patient, encounter, performer: org, interpreter: verifier }));
  const last = verified.reduce((d, i) => (i.verifiedAt && i.verifiedAt > d ? i.verifiedAt : d), o.createdAt);
  const comp = composition(b, `Composition/lab/${o.id}`, DOC_TYPE.DiagnosticReport, PROFILE.DiagnosticReportRecord, {
    patient, encounter, author: [verifier ?? org], custodian: org, date: last, title: `Laboratory report ${o.orderNumber}`,
  }, [{ title: 'Laboratory results', code: SECTION.diagnosticReports, entry: reports }]);
  return { patientId: o.patientId, bundle: b.bundle(comp) };
}

async function imagingDoc(radiologyOrderId: string) {
  const o = await prisma.radiologyOrder.findUnique({ where: { id: radiologyOrderId } });
  if (!o || o.status === 'CANCELLED') throw new NotFoundError('Imaging order not found');
  if (o.status !== 'REPORTED') throw new ConflictError('The imaging report is not signed yet');
  const e = await prisma.encounter.findUniqueOrThrow({ where: { id: o.encounterId } });
  const b = new DocumentBuilder();
  const patient = addPatient(b, await loadPatient(o.patientId));
  const org = addOrganization(b);
  const radiologist = await addPractitioner(b, o.reportedById);
  const encounter = addEncounter(b, e, patient);
  const report = imagingReport(b, o, { patient, encounter, performer: org, interpreter: radiologist });
  const comp = composition(b, `Composition/imaging/${o.id}`, DOC_TYPE.DiagnosticReport, PROFILE.DiagnosticReportRecord, {
    patient, encounter, author: [radiologist ?? org], custodian: org, date: o.reportedAt ?? o.updatedAt, title: `Imaging report ${o.orderNumber}`,
  }, [{ title: 'Imaging', code: SECTION.diagnosticReports, entry: [report] }]);
  return { patientId: o.patientId, bundle: b.bundle(comp) };
}

async function dischargeDoc(admissionId: string) {
  const a = await prisma.admission.findUnique({ where: { id: admissionId } });
  if (!a) throw new NotFoundError('Admission not found');
  const s = await prisma.dischargeSummary.findUnique({ where: { encounterId: a.encounterId } });
  if (!s || s.status !== 'FINAL') throw new ConflictError('The discharge summary is not signed yet');
  const [e, p, surgeries] = await Promise.all([
    prisma.encounter.findUniqueOrThrow({ where: { id: a.encounterId } }),
    loadPatient(a.patientId),
    prisma.surgery.findMany({ where: { admissionId, status: { in: ['IN_RECOVERY', 'COMPLETED'] } }, orderBy: { scheduledStart: 'asc' } }),
  ]);
  const b = new DocumentBuilder();
  const patient = addPatient(b, p);
  const org = addOrganization(b);
  const doctor = await addPractitioner(b, s.attendingDoctorId);
  const encounter = addEncounter(b, { ...e, status: 'COMPLETED', startTime: a.admissionDate, endTime: a.dischargeDate ?? s.dischargeDate }, patient);
  const reason = b.add(`Condition/admission/${a.id}`, () => ({
    resourceType: 'Condition',
    meta: { profile: [PROFILE.Condition] },
    category: [cc(SYSTEM.CONDITION_CATEGORY, 'problem-list-item', 'Problem List Item')],
    code: textOnly(a.reason),
    subject: patient,
    encounter,
    recordedDate: iso(a.admissionDate),
  }));
  const finalDx = b.add(`Condition/discharge/${s.id}`, () => ({
    resourceType: 'Condition',
    meta: { profile: [PROFILE.Condition] },
    category: [cc(SYSTEM.CONDITION_CATEGORY, 'encounter-diagnosis', 'Encounter Diagnosis')],
    code: textOnly(s.finalDiagnosis),
    subject: patient,
    encounter,
    recordedDate: iso(s.dischargeDate),
  }));
  const procedures = surgeries.map((x) =>
    b.add(`Procedure/${x.id}`, () => ({
      resourceType: 'Procedure',
      meta: { profile: [PROFILE.Procedure] },
      status: 'completed',
      code: textOnly(`${x.procedureName}${x.side !== 'NA' ? ` (${x.side.toLowerCase()})` : ''}`),
      subject: patient,
      encounter,
      performedDateTime: iso(x.incisionAt ?? x.inRoomAt ?? x.scheduledStart),
      reasonCode: [textOnly(x.diagnosis)],
    }))
  );
  const meds = ((s.dischargeMedicationsJson as { medicineName: string; dosage: string; frequency: string; durationDays: number; instructions?: string | null }[]) || []).map((m, i) =>
    medicationRequest(b, `MedicationRequest/discharge/${s.id}/${i}`, m, { patient, encounter, requester: doctor, authoredOn: s.dischargeDate })
  );
  const plan =
    s.followUpAdvice || s.followUpDate
      ? b.add(`CarePlan/${s.id}`, () => ({
          resourceType: 'CarePlan',
          meta: { profile: [PROFILE.CarePlan] },
          status: 'active',
          intent: 'plan',
          title: 'Follow-up after discharge',
          description: [s.followUpAdvice, s.followUpDate ? `Review on ${dateOnly(s.followUpDate)}` : null].filter(Boolean).join('. '),
          subject: patient,
          encounter,
          period: s.followUpDate ? { start: dateOnly(s.followUpDate) } : undefined,
        }))
      : undefined;
  const comp = composition(b, `Composition/discharge/${s.id}`, DOC_TYPE.DischargeSummary, PROFILE.DischargeSummaryRecord, {
    patient, encounter, author: doctor ? [doctor] : [org], custodian: org, date: s.authorizedAt ?? s.dischargeDate, title: 'Discharge Summary',
  }, [
    { title: 'Chief complaints', code: SECTION.chiefComplaints, entry: [reason] },
    { title: 'Medical history', code: SECTION.medicalHistory, entry: [finalDx], text: narrative(`Clinical course: ${s.clinicalCourse}`, `Condition at discharge: ${s.conditionAtDischarge.toLowerCase()}`) },
    { title: 'Allergies', code: SECTION.allergies, entry: addAllergies(b, p, patient) },
    { title: 'Investigations', code: SECTION.diagnosticReports, text: s.investigationsSummary ? narrative(s.investigationsSummary) : undefined },
    { title: 'Procedures', code: SECTION.dischargeProcedures, entry: procedures, text: s.proceduresDone ? narrative(s.proceduresDone) : undefined },
    { title: 'Medications', code: SECTION.dischargeMedications, entry: meds },
    { title: 'Care plan', code: SECTION.carePlan, entry: plan ? [plan] : [] },
  ]);
  return { patientId: a.patientId, bundle: b.bundle(comp) };
}

export interface DocumentRef {
  hiType: HiType;
  kind: 'consultation' | 'prescription' | 'lab' | 'imaging' | 'discharge';
  ref: string;
}

/** Builds and checks a document; throws if it would not conform. */
export async function buildDocument(kind: DocumentRef['kind'], ref: string): Promise<{ patientId: string; bundle: FhirResource; issues: Issue[] }> {
  const out =
    kind === 'consultation'
      ? await opConsultation(ref)
      : kind === 'prescription'
        ? await prescriptionDoc(ref)
        : kind === 'lab'
          ? await labDoc(ref)
          : kind === 'imaging'
            ? await imagingDoc(ref)
            : await dischargeDoc(ref);
  return { ...out, issues: validateDocument(out.bundle) };
}

export const KIND_HI_TYPE: Record<DocumentRef['kind'], HiType> = {
  consultation: 'OPConsultation',
  prescription: 'Prescription',
  lab: 'DiagnosticReport',
  imaging: 'DiagnosticReport',
  discharge: 'DischargeSummary',
};

/** The documents available for a patient (what can be shared or linked). */
export async function listDocuments(patientId: string) {
  const [encs, rxs, labs, imaging, admissions] = await Promise.all([
    prisma.encounter.findMany({ where: { patientId, status: 'COMPLETED', type: { in: ['OPD', 'FOLLOW_UP', 'TELEMEDICINE', 'EMERGENCY'] }, deletedAt: null }, orderBy: { startTime: 'desc' }, select: { id: true, encounterNumber: true, startTime: true, department: true } }),
    // Prescriptions count once their visit is finished (that is when they are linked to ABDM).
    prisma.clinicalPrescription.findMany({
      where: { patientId, status: { not: 'CANCELLED' }, encounterId: { in: (await prisma.encounter.findMany({ where: { patientId, status: 'COMPLETED' }, select: { id: true } })).map((e) => e.id) } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, prescriptionNumber: true, createdAt: true },
    }),
    prisma.labOrder.findMany({ where: { patientId, status: { not: 'CANCELLED' }, items: { some: { status: 'VERIFIED' } } }, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, createdAt: true } }),
    prisma.radiologyOrder.findMany({ where: { patientId, status: 'REPORTED' }, orderBy: { createdAt: 'desc' }, select: { id: true, orderNumber: true, procedureName: true, reportedAt: true } }),
    prisma.admission.findMany({ where: { patientId, status: 'DISCHARGED' }, orderBy: { admissionDate: 'desc' }, select: { id: true, admissionNumber: true, dischargeDate: true, encounterId: true } }),
  ]);
  const signed = new Set(
    (await prisma.dischargeSummary.findMany({ where: { encounterId: { in: admissions.map((a) => a.encounterId) }, status: 'FINAL' }, select: { encounterId: true } })).map((s) => s.encounterId)
  );
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
  return [
    ...encs.map((e) => ({ kind: 'consultation' as const, ref: e.id, hiType: 'OPConsultation' as HiType, display: `OPD consultation ${e.encounterNumber} — ${e.department}`, date: day(e.startTime) })),
    ...rxs.map((r) => ({ kind: 'prescription' as const, ref: r.id, hiType: 'Prescription' as HiType, display: `Prescription ${r.prescriptionNumber}`, date: day(r.createdAt) })),
    ...labs.map((o) => ({ kind: 'lab' as const, ref: o.id, hiType: 'DiagnosticReport' as HiType, display: `Lab report ${o.orderNumber}`, date: day(o.createdAt) })),
    ...imaging.map((o) => ({ kind: 'imaging' as const, ref: o.id, hiType: 'DiagnosticReport' as HiType, display: `${o.procedureName} report ${o.orderNumber}`, date: day(o.reportedAt) })),
    ...admissions.filter((a) => signed.has(a.encounterId)).map((a) => ({ kind: 'discharge' as const, ref: a.id, hiType: 'DischargeSummary' as HiType, display: `Discharge summary ${a.admissionNumber}`, date: day(a.dischargeDate) })),
  ].sort((x, y) => y.date.localeCompare(x.date));
}
