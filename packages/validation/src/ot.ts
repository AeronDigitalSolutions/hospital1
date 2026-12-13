import { z } from 'zod';

const id = z.string().trim().min(1).max(100);
const text = (max: number) => z.string().trim().max(max);
const instant = z.string().datetime({ offset: true });

export const OT_SIDES = ['LEFT', 'RIGHT', 'BILATERAL', 'NA'] as const;
export const OT_PRIORITIES = ['ELECTIVE', 'URGENT', 'EMERGENCY'] as const;
export const ANAESTHESIA_TYPES = ['GA', 'SPINAL', 'EPIDURAL', 'REGIONAL_BLOCK', 'LOCAL', 'SEDATION'] as const;
export const PAC_FITNESS = ['FIT', 'FIT_WITH_RISK', 'UNFIT'] as const;
export const OT_TIME_EVENTS = ['IN_ROOM', 'ANAESTHESIA_START', 'INCISION', 'CLOSURE', 'ANAESTHESIA_END', 'OUT_OF_ROOM'] as const;
export type OtTimeEvent = (typeof OT_TIME_EVENTS)[number];

export const otScheduleSchema = z.object({
  admissionId: id,
  theatreId: id,
  procedureId: id,
  side: z.enum(OT_SIDES).default('NA'),
  priority: z.enum(OT_PRIORITIES).default('ELECTIVE'),
  diagnosis: text(300).min(2),
  scheduledStart: instant,
  durationMinutes: z.number().int().min(10).max(16 * 60),
  surgeonId: id,
  assistants: text(200).optional().nullable(),
  anaesthetistId: id.optional().nullable(),
  plannedAnaesthesia: z.enum(ANAESTHESIA_TYPES),
  bloodUnitsRequired: z.number().int().min(0).max(20).default(0),
});
export type OtScheduleInput = z.infer<typeof otScheduleSchema>;

export const otRescheduleSchema = z.object({
  theatreId: id.optional(),
  scheduledStart: instant,
  durationMinutes: z.number().int().min(10).max(16 * 60),
  reason: text(300).min(3),
});
export type OtRescheduleInput = z.infer<typeof otRescheduleSchema>;

export const otCancelSchema = z.object({ reason: text(300).min(3) });

/** Pre-anaesthetic check by the anaesthetist. */
export const otPacSchema = z
  .object({
    asaGrade: z.number().int().min(1).max(6),
    emergency: z.boolean().default(false), // the "E" suffix
    mallampati: z.number().int().min(1).max(4).optional().nullable(),
    airwayNotes: text(300).optional().nullable(),
    comorbidities: text(500).optional().nullable(),
    plannedAnaesthesia: z.enum(ANAESTHESIA_TYPES),
    fitness: z.enum(PAC_FITNESS),
    advice: text(1000).optional().nullable(),
  })
  .refine((v) => v.fitness !== 'FIT_WITH_RISK' || Boolean(v.advice?.trim()), { message: 'Describe the risk and the advice', path: ['advice'] })
  .refine((v) => v.fitness !== 'UNFIT' || Boolean(v.advice?.trim()), { message: 'Say why the patient is unfit and what is needed', path: ['advice'] });
export type OtPacInput = z.infer<typeof otPacSchema>;

/** Ward / pre-op nurse checklist. Partial saves are allowed; the patient can go in only when it is complete. */
export const otPreOpSchema = z.object({
  consentSigned: z.boolean(),
  anaesthesiaConsentSigned: z.boolean(),
  consentWitness: text(100).optional().nullable(),
  siteMarked: z.boolean(),
  npoSince: instant.optional().nullable(),
  investigationsReviewed: z.boolean(),
  bloodArranged: z.boolean(),
  idBandChecked: z.boolean(),
  allergiesChecked: z.boolean(),
  jewelleryAndProsthesesRemoved: z.boolean(),
  preOpMedicationGiven: text(300).optional().nullable(),
  notes: text(500).optional().nullable(),
});
export type OtPreOpInput = z.infer<typeof otPreOpSchema>;

/** The items that must be ticked before the patient is wheeled in (side NA: no site marking). */
export function preOpMissing(p: Partial<OtPreOpInput> | null | undefined, opts: { side: string; bloodUnitsRequired: number }): string[] {
  const m: string[] = [];
  if (!p?.consentSigned) m.push('Surgical consent');
  if (!p?.anaesthesiaConsentSigned) m.push('Anaesthesia consent');
  if (opts.side !== 'NA' && !p?.siteMarked) m.push('Site marking');
  if (!p?.npoSince) m.push('Nil by mouth since');
  if (!p?.investigationsReviewed) m.push('Investigations reviewed');
  if (opts.bloodUnitsRequired > 0 && !p?.bloodArranged) m.push(`${opts.bloodUnitsRequired} unit(s) of blood arranged`);
  if (!p?.idBandChecked) m.push('Identity band');
  if (!p?.allergiesChecked) m.push('Allergies checked');
  if (!p?.jewelleryAndProsthesesRemoved) m.push('Jewellery / prostheses removed');
  return m;
}

const yes = z.literal(true, { errorMap: () => ({ message: 'Must be confirmed' }) });
const yesOrNa = z.enum(['YES', 'NA']);

/** WHO Surgical Safety Checklist. */
export const otSignInSchema = z
  .object({
    identitySiteProcedureConsentConfirmed: yes,
    siteMarkedOrNotApplicable: yes,
    anaesthesiaSafetyCheckDone: yes,
    pulseOximeterOn: yes,
    knownAllergy: z.boolean(),
    allergyDetails: text(200).optional().nullable(),
    difficultAirwayRisk: z.boolean(),
    airwayEquipmentAvailable: z.boolean().optional().nullable(),
    bloodLossRiskOver500ml: z.boolean(),
    accessAndFluidsPlanned: z.boolean().optional().nullable(),
  })
  .refine((v) => !v.knownAllergy || Boolean(v.allergyDetails?.trim()), { message: 'Name the allergy', path: ['allergyDetails'] })
  .refine((v) => !v.difficultAirwayRisk || v.airwayEquipmentAvailable === true, { message: 'Difficult airway: equipment and assistance must be available', path: ['airwayEquipmentAvailable'] })
  .refine((v) => !v.bloodLossRiskOver500ml || v.accessAndFluidsPlanned === true, { message: 'Blood loss risk: two IVs / central access and fluids must be planned', path: ['accessAndFluidsPlanned'] });

export const otTimeOutSchema = z.object({
  teamIntroduced: yes,
  patientSiteProcedureConfirmed: yes,
  antibioticProphylaxis: yesOrNa,
  surgeonCriticalStepsReviewed: yes,
  anaesthesiaConcernsReviewed: yes,
  sterilityConfirmed: yes,
  essentialImagingDisplayed: yesOrNa,
});

export const otSignOutSchema = z
  .object({
    procedureNameRecorded: yes,
    countsCorrect: z.boolean(),
    countDiscrepancyAction: text(500).optional().nullable(),
    specimensLabelled: yesOrNa,
    equipmentProblems: text(300).optional().nullable(),
    recoveryConcerns: text(500).optional().nullable(),
  })
  .refine((v) => v.countsCorrect || (v.countDiscrepancyAction?.trim().length ?? 0) >= 5, {
    message: 'Instrument / swab / needle count is not correct: record the search and action taken (e.g. X-ray)',
    path: ['countDiscrepancyAction'],
  });
export const OT_CHECKLIST_SCHEMAS = { 'sign-in': otSignInSchema, 'time-out': otTimeOutSchema, 'sign-out': otSignOutSchema } as const;

export const otTimeSchema = z
  .object({
    event: z.enum(OT_TIME_EVENTS),
    at: instant.optional().nullable(),
    anaesthesiaType: z.enum(ANAESTHESIA_TYPES).optional().nullable(),
  })
  .refine((v) => v.event !== 'ANAESTHESIA_START' || Boolean(v.anaesthesiaType), { message: 'Choose the anaesthesia given', path: ['anaesthesiaType'] });
export type OtTimeInput = z.infer<typeof otTimeSchema>;

/** Intra-operative anaesthesia chart entry. */
export const otAnaesthesiaEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('VITALS'),
    at: instant.optional().nullable(),
    heartRate: z.number().int().min(0).max(300).optional().nullable(),
    systolic: z.number().int().min(0).max(300).optional().nullable(),
    diastolic: z.number().int().min(0).max(200).optional().nullable(),
    spo2: z.number().int().min(0).max(100).optional().nullable(),
    etco2: z.number().int().min(0).max(150).optional().nullable(),
  }),
  z.object({ kind: z.literal('DRUG'), at: instant.optional().nullable(), drug: text(100).min(2), dose: text(50).min(1), route: text(30).min(1) }),
  z.object({ kind: z.literal('FLUID'), at: instant.optional().nullable(), fluid: text(100).min(2), volumeMl: z.number().int().min(1).max(10000) }),
  z.object({ kind: z.literal('BLOOD'), at: instant.optional().nullable(), product: text(100).min(2), bagNumber: text(50).min(1), volumeMl: z.number().int().min(1).max(5000) }),
  z.object({ kind: z.literal('NOTE'), at: instant.optional().nullable(), text: text(1000).min(2) }),
]);
export type OtAnaesthesiaEntryInput = z.infer<typeof otAnaesthesiaEntrySchema>;

export const otOperativeNoteSchema = z.object({
  preOpDiagnosis: text(300).min(2),
  postOpDiagnosis: text(300).min(2),
  procedurePerformed: text(300).min(2),
  findings: text(3000).min(2),
  procedureDetails: text(6000).min(5),
  implants: z.array(z.object({ name: text(150).min(2), lotNumber: text(60).min(1), quantity: z.number().int().min(1).max(100) })).max(30).default([]),
  specimens: z.array(z.object({ name: text(150).min(2), sentFor: z.enum(['HISTOPATHOLOGY', 'CULTURE', 'CYTOLOGY', 'OTHER']) })).max(20).default([]),
  estimatedBloodLossMl: z.number().int().min(0).max(20000),
  complications: text(1000).min(2),
  drains: text(300).optional().nullable(),
  postOpInstructions: text(3000).min(5),
});
export type OtOperativeNoteInput = z.infer<typeof otOperativeNoteSchema>;

/** Out of recovery: modified Aldrete score; below 9 needs the anaesthetist's reason. */
export const otRecoveryDischargeSchema = z
  .object({
    aldreteScore: z.number().int().min(0).max(10),
    notes: text(1000).optional().nullable(),
    lowScoreReason: text(300).optional().nullable(),
    destination: z.enum(['WARD', 'ICU']),
    icuBedId: id.optional().nullable(),
  })
  .refine((v) => v.aldreteScore >= 9 || (v.lowScoreReason?.trim().length ?? 0) >= 3, { message: 'Aldrete below 9: give the reason for shifting', path: ['lowScoreReason'] })
  .refine((v) => v.destination !== 'ICU' || Boolean(v.icuBedId), { message: 'Choose the ICU bed', path: ['icuBedId'] });
export type OtRecoveryDischargeInput = z.infer<typeof otRecoveryDischargeSchema>;
