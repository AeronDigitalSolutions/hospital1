/**
 * Structural conformance checks for the FHIR R4 documents this system produces.
 *
 * This is not a replacement for the official HL7 validator with the NRCeS package (run that
 * during ABDM certification); it catches the mistakes that break exchange: unresolved
 * references, missing required elements, malformed dates and codes, invalid narrative.
 * Every document is checked before it is returned or sent.
 */

export type FhirResource = { resourceType: string; id?: string; [k: string]: unknown };
export interface Issue {
  path: string;
  message: string;
}

const UUID_URN = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = /^[A-Za-z0-9\-.]{1,64}$/;
const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
const DATETIME = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00)))?)?)?$/;
const INSTANT = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00))$/;
const URI = /^[a-z][a-z0-9+.-]*:\S+$/i;

const REQUIRED: Record<string, string[]> = {
  Composition: ['status', 'type', 'subject', 'date', 'author', 'title'],
  Patient: ['identifier', 'name', 'gender'],
  Practitioner: ['name'],
  Organization: ['name'],
  Encounter: ['status', 'class', 'subject'],
  Condition: ['code', 'subject'],
  AllergyIntolerance: ['code', 'patient'],
  Observation: ['status', 'code', 'subject'],
  MedicationRequest: ['status', 'intent', 'subject', 'authoredOn'],
  DiagnosticReport: ['status', 'code', 'subject'],
  ImagingStudy: ['status', 'subject'],
  ServiceRequest: ['status', 'intent', 'code', 'subject'],
  Procedure: ['status', 'code', 'subject'],
  CarePlan: ['status', 'intent', 'subject'],
};

const STATUS_VALUES: Record<string, string[]> = {
  Composition: ['preliminary', 'final', 'amended', 'entered-in-error'],
  Encounter: ['planned', 'arrived', 'triaged', 'in-progress', 'onleave', 'finished', 'cancelled', 'entered-in-error', 'unknown'],
  Observation: ['registered', 'preliminary', 'final', 'amended', 'corrected', 'cancelled', 'entered-in-error', 'unknown'],
  MedicationRequest: ['active', 'on-hold', 'cancelled', 'completed', 'entered-in-error', 'stopped', 'draft', 'unknown'],
  DiagnosticReport: ['registered', 'partial', 'preliminary', 'final', 'amended', 'corrected', 'appended', 'cancelled', 'entered-in-error', 'unknown'],
  ImagingStudy: ['registered', 'available', 'cancelled', 'entered-in-error', 'unknown'],
  ServiceRequest: ['draft', 'active', 'on-hold', 'revoked', 'completed', 'entered-in-error', 'unknown'],
  Procedure: ['preparation', 'in-progress', 'not-done', 'on-hold', 'stopped', 'completed', 'entered-in-error', 'unknown'],
  CarePlan: ['draft', 'active', 'on-hold', 'revoked', 'completed', 'entered-in-error', 'unknown'],
};

/** Element names whose values are dates / dateTimes / instants in the resources we emit. */
const DATE_KEYS = new Set(['birthDate']);
const DATETIME_KEYS = new Set(['date', 'authoredOn', 'effectiveDateTime', 'issued', 'recordedDate', 'onsetDateTime', 'performedDateTime', 'started', 'start', 'end', 'occurrenceDateTime', 'authoredDate']);
const INSTANT_KEYS = new Set(['lastUpdated', 'timestamp']);

function walk(node: unknown, path: string, issues: Issue[], refs: { path: string; ref: string }[]) {
  if (Array.isArray(node)) {
    if (node.length === 0) issues.push({ path, message: 'empty arrays are not allowed in FHIR' });
    node.forEach((n, i) => walk(n, `${path}[${i}]`, issues, refs));
    return;
  }
  if (node === null) {
    issues.push({ path, message: 'null is not allowed in FHIR JSON' });
    return;
  }
  if (typeof node === 'string') {
    if (node.trim() === '' ) issues.push({ path, message: 'empty strings are not allowed' });
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if ('resourceType' in obj && path !== '' && !path.endsWith('.resource')) {
    issues.push({ path, message: 'contained resources are not used; put the resource in the bundle' });
  }
  for (const [k, v] of Object.entries(obj)) {
    const p = path ? `${path}.${k}` : k;
    if (v === undefined) continue;
    if (k === 'reference' && typeof v === 'string') refs.push({ path: p, ref: v });
    if (k === 'coding' && Array.isArray(v)) {
      v.forEach((c: Record<string, unknown>, i) => {
        if (typeof c.system !== 'string' || !URI.test(c.system)) issues.push({ path: `${p}[${i}].system`, message: 'coding needs an absolute system URI' });
        if (typeof c.code !== 'string' || !c.code.trim()) issues.push({ path: `${p}[${i}].code`, message: 'coding needs a code' });
      });
    }
    if (k === 'div' && typeof v === 'string') {
      if (!/^<div xmlns="http:\/\/www\.w3\.org\/1999\/xhtml">[\s\S]*<\/div>$/.test(v)) issues.push({ path: p, message: 'narrative must be an XHTML div with the XHTML namespace' });
      if (/<script|on\w+=|javascript:/i.test(v)) issues.push({ path: p, message: 'narrative must not contain scripts or event handlers' });
    }
    if (typeof v === 'string') {
      if (DATE_KEYS.has(k) && !DATE.test(v)) issues.push({ path: p, message: `not a FHIR date: ${v}` });
      if (DATETIME_KEYS.has(k) && !DATETIME.test(v)) issues.push({ path: p, message: `not a FHIR dateTime: ${v}` });
      if (INSTANT_KEYS.has(k) && !INSTANT.test(v)) issues.push({ path: p, message: `not a FHIR instant: ${v}` });
    }
    if (k === 'valueQuantity' && v && typeof v === 'object') {
      const q = v as Record<string, unknown>;
      if (typeof q.value !== 'number' || !Number.isFinite(q.value)) issues.push({ path: p, message: 'quantity value must be a number' });
      if (q.code && q.system !== 'http://unitsofmeasure.org') issues.push({ path: p, message: 'quantity codes must be UCUM' });
    }
    walk(v, p, issues, refs);
  }
}

export function validateResource(r: FhirResource, path = 'resource'): Issue[] {
  const issues: Issue[] = [];
  if (!r.resourceType) issues.push({ path, message: 'missing resourceType' });
  if (!r.id || !ID.test(r.id)) issues.push({ path: `${path}.id`, message: 'missing or invalid id' });
  for (const k of REQUIRED[r.resourceType] ?? []) {
    if (r[k] === undefined) issues.push({ path: `${path}.${k}`, message: `${r.resourceType}.${k} is required` });
  }
  const allowed = STATUS_VALUES[r.resourceType];
  if (allowed && typeof r.status === 'string' && !allowed.includes(r.status)) issues.push({ path: `${path}.status`, message: `invalid status ${r.status}` });
  if (r.resourceType === 'Patient' && !['male', 'female', 'other', 'unknown'].includes(r.gender as string)) issues.push({ path: `${path}.gender`, message: 'invalid gender' });
  if (r.resourceType === 'MedicationRequest' && !r.medicationCodeableConcept && !r.medicationReference) issues.push({ path, message: 'MedicationRequest needs a medication' });
  const meta = r.meta as { profile?: string[] } | undefined;
  if (!meta?.profile?.length) issues.push({ path: `${path}.meta.profile`, message: 'each resource declares its profile' });
  return issues;
}

/** Checks a document Bundle: structure, every resource, and that every reference resolves. */
export function validateDocument(bundle: FhirResource): Issue[] {
  const issues: Issue[] = [];
  if (bundle.resourceType !== 'Bundle') return [{ path: '', message: 'not a Bundle' }];
  if (bundle.type !== 'document') issues.push({ path: 'type', message: 'must be a document bundle' });
  const ident = bundle.identifier as { system?: string; value?: string } | undefined;
  if (!ident?.value) issues.push({ path: 'identifier', message: 'a document bundle needs an identifier' });
  if (typeof bundle.timestamp !== 'string') issues.push({ path: 'timestamp', message: 'a document bundle needs a timestamp' });
  const entries = (bundle.entry as { fullUrl?: string; resource?: FhirResource }[] | undefined) ?? [];
  if (!entries.length) return [...issues, { path: 'entry', message: 'no entries' }];
  if (entries[0].resource?.resourceType !== 'Composition') issues.push({ path: 'entry[0]', message: 'the first entry must be the Composition' });
  const urls = new Set<string>();
  entries.forEach((e, i) => {
    if (!e.fullUrl || !UUID_URN.test(e.fullUrl)) issues.push({ path: `entry[${i}].fullUrl`, message: 'fullUrl must be urn:uuid:<uuid>' });
    else if (urls.has(e.fullUrl)) issues.push({ path: `entry[${i}].fullUrl`, message: 'duplicate fullUrl' });
    else urls.add(e.fullUrl);
    if (!e.resource) issues.push({ path: `entry[${i}]`, message: 'entry without a resource' });
    else issues.push(...validateResource(e.resource, `entry[${i}].resource`));
  });
  const refs: { path: string; ref: string }[] = [];
  walk(bundle, '', issues, refs);
  for (const r of refs) {
    if (!urls.has(r.ref)) issues.push({ path: r.path, message: `reference ${r.ref} does not resolve inside the bundle` });
  }
  const comp = entries[0].resource as { section?: { entry?: { reference: string }[]; title?: string }[]; author?: unknown[] } | undefined;
  if (comp && !comp.section?.length) issues.push({ path: 'entry[0].resource.section', message: 'the Composition needs at least one section' });
  // Everything in the bundle should be reachable from the Composition (no orphans).
  const reachable = new Set<string>([entries[0].fullUrl as string]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of entries) {
      if (!e.fullUrl || !reachable.has(e.fullUrl)) continue;
      const inner: { path: string; ref: string }[] = [];
      walk(e.resource, '', [], inner);
      for (const r of inner) if (!reachable.has(r.ref) && urls.has(r.ref)) {
        reachable.add(r.ref);
        grew = true;
      }
    }
  }
  entries.forEach((e, i) => {
    if (e.fullUrl && !reachable.has(e.fullUrl)) issues.push({ path: `entry[${i}]`, message: `${e.resource?.resourceType} is not referenced from the document` });
  });
  return issues;
}
