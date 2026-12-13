import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { IMAGING_CATEGORIES } from '../lab/lab.service.js';
import { queueStudyLookup, refreshImages, viewerUrl, pacsEnabled } from '../integrations/pacs/dicomweb.js';
import { careContextReady } from '../integrations/abdm/abdm.service.js';
import { IntegrationError } from '../integrations/http.js';

const MODALITY: Record<string, string> = {
  RADIOLOGY_XRAY: 'XRAY',
  RADIOLOGY_CT: 'CT',
  RADIOLOGY_MRI: 'MRI',
  ULTRASOUND: 'ULTRASOUND',
  ECG: 'ECG',
  OTHER: 'OTHER',
};

const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });

const include = {
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true } },
} satisfies Prisma.RadiologyOrderInclude;
type Row = Prisma.RadiologyOrderGetPayload<{ include: typeof include }>;

export function toRadiologyDto(r: Row, options: { patientView?: boolean } = {}) {
  const reported = r.status === 'REPORTED';
  const p = r.patient;
  return {
    id: r.id,
    orderNumber: r.orderNumber,
    encounterId: r.encounterId,
    modality: r.modality,
    procedureName: r.procedureName,
    clinicalNotes: options.patientView ? undefined : r.clinicalNotes,
    urgency: r.urgency,
    status: r.status,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    performedAt: r.performedAt?.toISOString() ?? null,
    accessionNumber: options.patientView ? undefined : r.accessionNumber,
    findings: options.patientView && !reported ? null : r.findings,
    impression: options.patientView && !reported ? null : r.impression,
    reportedAt: r.reportedAt?.toISOString() ?? null,
    images: options.patientView
      ? undefined
      : {
          studyUid: r.dicomStudyUid,
          availableAt: r.imagesAvailableAt?.toISOString() ?? null,
          seriesCount: r.pacsSeriesCount,
          instanceCount: r.pacsInstanceCount,
          viewerUrl: viewerUrl(r.dicomStudyUid),
          pacsConnected: pacsEnabled(),
        },
    createdAt: r.createdAt.toISOString(),
    patient: { id: p.id, uhid: p.uhid, name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), gender: p.gender, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10) },
  };
}
export type RadiologyDto = ReturnType<typeof toRadiologyDto>;

export class RadiologyService {
  async order(encounterId: string, input: { investigationId: string; urgency: string; clinicalNotes?: string | null }, auth?: AuthContext) {
    const encounter = await prisma.encounter.findFirst({ where: { id: encounterId, deletedAt: null } });
    if (!encounter) throw new NotFoundError('Visit not found');
    if (encounter.status === 'CANCELLED') throw new ConflictError('Visit is cancelled');
    const study = await prisma.investigationMaster.findFirst({
      where: { id: input.investigationId, isActive: true, category: { in: IMAGING_CATEGORIES as any } },
    });
    if (!study) throw new ValidationError('Not an active imaging study');

    const row = await prisma.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('radiology_order_number_seq') AS seq`;
      return tx.radiologyOrder.create({
        data: {
          orderNumber: `RAD-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          patientId: encounter.patientId,
          encounterId,
          doctorId: auth?.userId || 'system',
          investigationId: study.id,
          modality: MODALITY[study.category] || 'OTHER',
          procedureName: study.name,
          clinicalNotes: input.clinicalNotes ?? null,
          urgency: input.urgency,
        },
        include,
      });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'RADIOLOGY_ORDERED',
      resource: 'RadiologyOrder',
      resourceId: row.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { orderNumber: row.orderNumber, encounterId, study: study.code, urgency: input.urgency },
    });
    return toRadiologyDto(row);
  }

  async get(id: string, options: { patientId?: string } = {}) {
    const r = await prisma.radiologyOrder.findFirst({ where: { OR: [{ id }, { orderNumber: id }, { accessionNumber: id }] }, include });
    if (!r || (options.patientId && r.patientId !== options.patientId)) throw new NotFoundError('Imaging order not found');
    return r;
  }

  async worklist(filter: { status?: string; modality?: string; search?: string; limit?: number }) {
    const where: Prisma.RadiologyOrderWhereInput = {
      status: filter.status ? filter.status : { in: ['ORDERED', 'SCHEDULED', 'IN_PROGRESS'] },
      modality: filter.modality || undefined,
    };
    if (filter.search) {
      const s = filter.search.trim();
      where.OR = [
        { orderNumber: { contains: s, mode: 'insensitive' } },
        { accessionNumber: s },
        { patient: { uhid: { contains: s, mode: 'insensitive' } } },
        { patient: { firstName: { contains: s, mode: 'insensitive' } } },
        { patient: { lastName: { contains: s, mode: 'insensitive' } } },
      ];
    }
    const rows = await prisma.radiologyOrder.findMany({
      where,
      include,
      orderBy: [{ urgency: 'desc' }, { scheduledAt: 'asc' }, { createdAt: 'asc' }],
      take: Math.min(filter.limit ?? 100, 200),
    });
    return rows.map((r) => toRadiologyDto(r));
  }

  private async move(id: string, from: string[], data: Prisma.RadiologyOrderUpdateManyMutationInput) {
    const r = await this.get(id);
    const res = await prisma.radiologyOrder.updateMany({ where: { id: r.id, status: { in: from } }, data });
    if (res.count === 0) throw new ConflictError(`Study is ${r.status.toLowerCase().replace('_', ' ')}; this step is not allowed now`);
    return r;
  }

  async schedule(id: string, scheduledAt: string, auth?: AuthContext) {
    const when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) throw new ValidationError('Invalid date/time');
    const r = await this.move(id, ['ORDERED', 'SCHEDULED'], { status: 'SCHEDULED', scheduledAt: when });
    await auditService.logEvent({ actor: actor(auth), action: 'RADIOLOGY_SCHEDULED', resource: 'RadiologyOrder', resourceId: r.id, requestId: auth?.requestId || 'req_unknown', metadata: { scheduledAt } });
    return toRadiologyDto(await this.get(r.id));
  }

  /** Patient on the table: an accession number is issued for the modality / PACS. */
  async start(id: string, auth?: AuthContext) {
    const r = await this.get(id);
    const accession = r.accessionNumber || `ACC${r.orderNumber.replace(/\D/g, '')}`;
    await this.move(r.id, ['ORDERED', 'SCHEDULED'], { status: 'IN_PROGRESS', performedAt: new Date(), accessionNumber: accession });
    await auditService.logEvent({ actor: actor(auth), action: 'RADIOLOGY_STARTED', resource: 'RadiologyOrder', resourceId: r.id, requestId: auth?.requestId || 'req_unknown', metadata: { accession } });
    await queueStudyLookup(r.id, r.patientId, auth?.userId);
    return toRadiologyDto(await this.get(r.id));
  }

  async report(id: string, input: { findings: string; impression: string }, auth?: AuthContext) {
    const r = await this.move(id, ['IN_PROGRESS'], {
      status: 'REPORTED',
      findings: input.findings,
      impression: input.impression,
      reportedById: auth?.userId,
      reportedAt: new Date(),
    });
    await auditService.logEvent({ actor: actor(auth), action: 'RADIOLOGY_REPORTED', resource: 'RadiologyOrder', resourceId: r.id, requestId: auth?.requestId || 'req_unknown', metadata: { orderNumber: r.orderNumber } });
    await notify(
      { patientId: r.patientId },
      { kind: 'RADIOLOGY_REPORT_READY', title: 'Your imaging report is ready', body: 'Open the app to view your report.', data: { radiologyOrderId: r.id } }
    );
    await careContextReady('imaging', r.id, r.patientId, `${r.procedureName} report ${r.orderNumber}`, auth?.userId);
    return toRadiologyDto(await this.get(r.id));
  }

  /** Asks the PACS now (the button on the study), instead of waiting for the background lookup. */
  async findImages(id: string, auth?: AuthContext) {
    if (!pacsEnabled()) throw new ConflictError('No PACS is connected');
    const r = await this.get(id);
    if (!r.accessionNumber) throw new ConflictError('Start the study first; the accession number is issued then');
    try {
      const out = await refreshImages(r.id);
      // Found by hand: the queued background lookup has nothing left to do.
      if (out.found) {
        await prisma.integrationMessage.updateMany({
          where: { dedupeKey: `pacs:${r.id}`, status: { in: ['PENDING', 'FAILED'] } },
          data: { status: 'SUCCEEDED', completedAt: new Date(), lastError: null, result: { studyUid: out.study.studyUid, foundBy: 'manual lookup' } },
        });
      }
      await auditService.logEvent({ actor: actor(auth), action: 'PACS_LOOKUP', resource: 'RadiologyOrder', resourceId: r.id, requestId: auth?.requestId || 'req_unknown', metadata: { found: out.found } });
    } catch (e) {
      if (e instanceof IntegrationError) throw e.retryable ? new ConflictError('The PACS could not be reached; try again shortly') : new ConflictError(e.message);
      throw e;
    }
    return toRadiologyDto(await this.get(r.id));
  }

  async cancel(id: string, reason: string, auth?: AuthContext) {
    const r = await this.move(id, ['ORDERED', 'SCHEDULED'], { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason });
    await auditService.logEvent({ actor: actor(auth), action: 'RADIOLOGY_CANCELLED', resource: 'RadiologyOrder', resourceId: r.id, requestId: auth?.requestId || 'req_unknown', metadata: { reason } });
    return toRadiologyDto(await this.get(r.id));
  }

  async forEncounter(encounterId: string) {
    const rows = await prisma.radiologyOrder.findMany({ where: { encounterId }, include, orderBy: { createdAt: 'asc' } });
    return rows.map((r) => toRadiologyDto(r));
  }

  async forPatient(patientId: string) {
    const rows = await prisma.radiologyOrder.findMany({
      where: { patientId, status: { not: 'CANCELLED' } },
      include,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => toRadiologyDto(r, { patientView: true }));
  }
}

export const radiologyService = new RadiologyService();
