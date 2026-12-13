import { Router, Request, Response, NextFunction } from 'express';
import { currentHospitalBrief } from '../../../services/hospital-settings.js';
import { prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { authenticate, requirePermission } from '../../../middleware/auth.js';
import { sendSuccess } from '../../../middleware/response-envelope.js';
import { AppError, NotFoundError, ValidationError } from '../../../middleware/errors.js';
import { auditService } from '../../../services/audit.service.js';
import { buildDocument, listDocuments, type DocumentRef } from './mapper.js';

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

const KINDS: DocumentRef['kind'][] = ['consultation', 'prescription', 'lab', 'imaging', 'discharge'];

/** Builds a document and refuses to hand out one that fails the conformance checks. */
export async function conformingDocument(kind: DocumentRef['kind'], ref: string) {
  const out = await buildDocument(kind, ref);
  if (out.issues.length) {
    console.error(`[FHIR] ${kind}/${ref} failed conformance:`, out.issues.slice(0, 5));
    throw new AppError('The document could not be produced in a valid form; the problem has been logged', 500, 'FHIR_NONCONFORMANT');
  }
  return out;
}

const fhirJson = (res: Response, body: unknown) => {
  res.setHeader('Content-Type', 'application/fhir+json; charset=utf-8');
  res.send(JSON.stringify(body));
};

export const fhirRouter = Router();
fhirRouter.use(authenticate(), requirePermission('PATIENT.READ', 'ENCOUNTER.READ'));

fhirRouter.get('/metadata', (_req, res) =>
  fhirJson(res, {
    resourceType: 'CapabilityStatement',
    status: 'active',
    date: new Date().toISOString(),
    kind: 'instance',
    software: { name: 'Chikitsaalye HMS' },
    implementation: { description: `${currentHospitalBrief().name} FHIR document export`, url: `${env.API_URL.replace(/\/$/, '')}/api/v1/fhir` },
    fhirVersion: '4.0.1',
    format: ['application/fhir+json'],
    rest: [{ mode: 'server', resource: [{ type: 'Patient', interaction: [{ code: 'read' }] }, { type: 'Bundle', interaction: [{ code: 'read' }] }] }],
  })
);

/** Documents that can be produced for a patient. */
fhirRouter.get(
  '/documents',
  wrap(async (req, res) => {
    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : '';
    if (!patientId) throw new ValidationError('patientId is required');
    const p = await prisma.patient.findUnique({ where: { id: patientId }, select: { id: true } });
    if (!p) throw new NotFoundError('Patient not found');
    sendSuccess(req, res, await listDocuments(patientId));
  })
);

fhirRouter.get(
  '/documents/:kind/:ref',
  wrap(async (req, res) => {
    const kind = req.params.kind as DocumentRef['kind'];
    if (!KINDS.includes(kind)) throw new ValidationError(`Document kind is one of ${KINDS.join(', ')}`);
    const out = await conformingDocument(kind, req.params.ref);
    await auditService.logEvent({
      actor: { id: req.auth!.userId, type: 'USER', department: req.auth!.department || undefined },
      action: 'FHIR_DOCUMENT_EXPORTED',
      resource: 'Patient',
      resourceId: out.patientId,
      requestId: req.requestId || 'fhir',
      metadata: { kind, ref: req.params.ref },
    });
    if (req.query.download === '1') res.setHeader('Content-Disposition', `attachment; filename="${kind}-${req.params.ref.slice(0, 8)}.fhir.json"`);
    fhirJson(res, out.bundle);
  })
);
