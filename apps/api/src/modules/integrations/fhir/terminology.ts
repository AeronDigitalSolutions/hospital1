/**
 * Code systems and the codes this hospital's data maps to.
 *
 * Only codes that have been checked are listed; anything unmapped is sent as text, which is
 * valid FHIR and better than a wrong code. The laboratory and medical records teams should
 * review and extend these tables (and replace them with a terminology service later).
 */

export const SYSTEM = {
  LOINC: 'http://loinc.org',
  SNOMED: 'http://snomed.info/sct',
  ICD10: 'http://hl7.org/fhir/sid/icd-10',
  UCUM: 'http://unitsofmeasure.org',
  V2_0203: 'http://terminology.hl7.org/CodeSystem/v2-0203',
  V2_0074: 'http://terminology.hl7.org/CodeSystem/v2-0074',
  INTERPRETATION: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation',
  OBS_CATEGORY: 'http://terminology.hl7.org/CodeSystem/observation-category',
  CONDITION_CLINICAL: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
  CONDITION_CATEGORY: 'http://terminology.hl7.org/CodeSystem/condition-category',
  ALLERGY_CLINICAL: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical',
  ACT_CODE: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
  CONFIDENTIALITY: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality',
  ABHA_NUMBER: 'https://healthid.abdm.gov.in',
  ABHA_ADDRESS: 'https://phr.abdm.gov.in',
  HFR: 'https://facility.abdm.gov.in',
  MEDICAL_COUNCIL: 'https://doctor.ndhm.gov.in',
} as const;

/** National (NRCeS) FHIR implementation guide profiles for ABDM. */
const NRCES = 'https://nrces.in/ndhm/fhir/r4/StructureDefinition';
export const PROFILE = {
  DocumentBundle: `${NRCES}/DocumentBundle`,
  OPConsultRecord: `${NRCES}/OPConsultRecord`,
  PrescriptionRecord: `${NRCES}/PrescriptionRecord`,
  DiagnosticReportRecord: `${NRCES}/DiagnosticReportRecord`,
  DischargeSummaryRecord: `${NRCES}/DischargeSummaryRecord`,
  Patient: `${NRCES}/Patient`,
  Practitioner: `${NRCES}/Practitioner`,
  Organization: `${NRCES}/Organization`,
  Encounter: `${NRCES}/Encounter`,
  Condition: `${NRCES}/Condition`,
  AllergyIntolerance: `${NRCES}/AllergyIntolerance`,
  MedicationRequest: `${NRCES}/MedicationRequest`,
  Observation: `${NRCES}/Observation`,
  ObservationVitalSigns: `${NRCES}/ObservationVitalSigns`,
  DiagnosticReportLab: `${NRCES}/DiagnosticReportLab`,
  DiagnosticReportImaging: `${NRCES}/DiagnosticReportImaging`,
  ImagingStudy: `${NRCES}/ImagingStudy`,
  ServiceRequest: `${NRCES}/ServiceRequest`,
  Procedure: `${NRCES}/Procedure`,
  CarePlan: `${NRCES}/CarePlan`,
} as const;

/** Composition (document) and section types, SNOMED CT, as used by the NRCeS guide. */
export const DOC_TYPE = {
  OPConsultation: { code: '371530004', display: 'Clinical consultation report' },
  Prescription: { code: '440545006', display: 'Prescription record' },
  DiagnosticReport: { code: '721981007', display: 'Diagnostic studies report' },
  DischargeSummary: { code: '373942005', display: 'Discharge summary' },
} as const;

export const SECTION = {
  chiefComplaints: { code: '422843007', display: 'Chief complaint section' },
  allergies: { code: '722446000', display: 'Allergy record' },
  medicalHistory: { code: '371529009', display: 'History and physical report' },
  investigationAdvice: { code: '721963009', display: 'Order document' },
  medications: { code: '721912009', display: 'Medication summary document' },
  followUp: { code: '736271009', display: 'Outpatient care plan' },
  procedures: { code: '371525003', display: 'Clinical procedure report' },
  otherObservations: { code: '404684003', display: 'Clinical finding' },
  prescription: { code: '440545006', display: 'Prescription record' },
  diagnosticReports: { code: '721981007', display: 'Diagnostic studies report' },
  dischargeMedications: { code: '1003606003', display: 'Medication history section' },
  dischargeProcedures: { code: '1003640003', display: 'History of past procedures section' },
  carePlan: { code: '734163000', display: 'Care plan' },
} as const;

/** Vital signs (FHIR core vital-signs profile codes) and their UCUM units. */
export const VITALS = {
  heartRate: { loinc: '8867-4', display: 'Heart rate', unit: '/min' },
  respiratoryRate: { loinc: '9279-1', display: 'Respiratory rate', unit: '/min' },
  spo2: { loinc: '2708-6', display: 'Oxygen saturation in Arterial blood', unit: '%' },
  temperature: { loinc: '8310-5', display: 'Body temperature', unit: 'Cel' },
  bpPanel: { loinc: '85354-9', display: 'Blood pressure panel with all children optional' },
  systolic: { loinc: '8480-6', display: 'Systolic blood pressure', unit: 'mm[Hg]' },
  diastolic: { loinc: '8462-4', display: 'Diastolic blood pressure', unit: 'mm[Hg]' },
  height: { loinc: '8302-2', display: 'Body height', unit: 'cm' },
  weight: { loinc: '29463-7', display: 'Body weight', unit: 'kg' },
  bmi: { loinc: '39156-5', display: 'Body mass index (BMI) [Ratio]', unit: 'kg/m2' },
} as const;

/** Laboratory panels (by investigation id) and analytes (by investigation id + parameter name). */
export const LAB_PANEL_LOINC: Record<string, { code: string; display: string }> = {
  'inv-cbc': { code: '58410-2', display: 'CBC panel - Blood by Automated count' },
  'inv-lft': { code: '24325-3', display: 'Hepatic function 2000 panel - Serum or Plasma' },
  'inv-kft': { code: '24362-6', display: 'Renal function 2000 panel - Serum or Plasma' },
  'inv-urine-re': { code: '24356-8', display: 'Urinalysis complete panel - Urine' },
};
export const LAB_ANALYTE_LOINC: Record<string, { code: string; display: string }> = {
  'inv-cbc|Haemoglobin': { code: '718-7', display: 'Hemoglobin [Mass/volume] in Blood' },
  'inv-cbc|Total leucocyte count': { code: '6690-2', display: 'Leukocytes [#/volume] in Blood by Automated count' },
  'inv-cbc|Platelet count': { code: '777-3', display: 'Platelets [#/volume] in Blood by Automated count' },
  'inv-cbc|Haematocrit (PCV)': { code: '4544-3', display: 'Hematocrit [Volume Fraction] of Blood by Automated count' },
  'inv-lft|Bilirubin, total': { code: '1975-2', display: 'Bilirubin.total [Mass/volume] in Serum or Plasma' },
  'inv-lft|SGOT (AST)': { code: '1920-8', display: 'Aspartate aminotransferase [Enzymatic activity/volume] in Serum or Plasma' },
  'inv-lft|SGPT (ALT)': { code: '1742-6', display: 'Alanine aminotransferase [Enzymatic activity/volume] in Serum or Plasma' },
  'inv-lft|Alkaline phosphatase': { code: '6768-6', display: 'Alkaline phosphatase [Enzymatic activity/volume] in Serum or Plasma' },
  'inv-lft|Albumin': { code: '1751-7', display: 'Albumin [Mass/volume] in Serum or Plasma' },
  'inv-kft|Urea': { code: '3091-6', display: 'Urea [Mass/volume] in Serum or Plasma' },
  'inv-kft|Creatinine': { code: '2160-0', display: 'Creatinine [Mass/volume] in Serum or Plasma' },
  'inv-kft|Sodium': { code: '2951-2', display: 'Sodium [Moles/volume] in Serum or Plasma' },
  'inv-kft|Potassium': { code: '2823-3', display: 'Potassium [Moles/volume] in Serum or Plasma' },
  'inv-urine-re|Colour': { code: '5778-6', display: 'Color of Urine' },
  'inv-urine-re|Pus cells': { code: '5821-4', display: 'Leukocytes [#/area] in Urine sediment by Microscopy high power field' },
};

/** Lab result units written as the lab writes them -> UCUM. */
export const UCUM: Record<string, string> = {
  'g/dL': 'g/dL',
  'mg/dL': 'mg/dL',
  'U/L': 'U/L',
  'mmol/L': 'mmol/L',
  '%': '%',
  '/µL': '/uL',
  '/uL': '/uL',
  '/hpf': '/[HPF]',
};

/** Lab flag -> v3 ObservationInterpretation. */
export const INTERPRETATION: Record<string, { code: string; display: string }> = {
  HIGH: { code: 'H', display: 'High' },
  LOW: { code: 'L', display: 'Low' },
  CRITICAL_HIGH: { code: 'HH', display: 'Critical high' },
  CRITICAL_LOW: { code: 'LL', display: 'Critical low' },
  CRITICAL: { code: 'AA', display: 'Critical abnormal' },
  ABNORMAL: { code: 'A', display: 'Abnormal' },
  NORMAL: { code: 'N', display: 'Normal' },
};
