import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import { careContextReady } from '../integrations/abdm/abdm.service.js';

export const LAB_CATEGORIES = ['PATHOLOGY', 'BIOCHEMISTRY', 'MICROBIOLOGY', 'HEMATOLOGY'];
export const IMAGING_CATEGORIES = ['RADIOLOGY_XRAY', 'RADIOLOGY_CT', 'RADIOLOGY_MRI', 'ULTRASOUND', 'ECG', 'OTHER'];

const actor = (auth?: AuthContext) => ({ id: auth?.userId || 'system', type: 'USER' as const, department: auth?.department || undefined });
const num = (v: Prisma.Decimal | null | undefined) => (v === null || v === undefined ? null : Number(v));

const orderInclude = {
  items: { include: { results: { orderBy: { sortOrder: 'asc' } } }, orderBy: { testName: 'asc' } },
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true } },
} satisfies Prisma.LabOrderInclude;
type OrderRow = Prisma.LabOrderGetPayload<{ include: typeof orderInclude }>;

/** Flag a result against the test's template. */
export function computeFlag(
  value: string,
  p?: { refLow: number | null; refHigh: number | null; criticalLow: number | null; criticalHigh: number | null; refText: string | null } | null
): { flag: string; numericValue: number | null } {
  const trimmed = value.trim();
  const n = /^[-+]?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : null;
  if (!p) return { flag: 'NORMAL', numericValue: n };
  if (n !== null) {
    if (p.criticalLow !== null && n < p.criticalLow) return { flag: 'CRITICAL_LOW', numericValue: n };
    if (p.criticalHigh !== null && n > p.criticalHigh) return { flag: 'CRITICAL_HIGH', numericValue: n };
    if (p.refLow !== null && n < p.refLow) return { flag: 'LOW', numericValue: n };
    if (p.refHigh !== null && n > p.refHigh) return { flag: 'HIGH', numericValue: n };
    return { flag: 'NORMAL', numericValue: n };
  }
  if (p.refText) return { flag: trimmed.toLowerCase() === p.refText.toLowerCase() ? 'NORMAL' : 'ABNORMAL', numericValue: null };
  return { flag: 'NORMAL', numericValue: null };
}

function rangeText(p: { refLow: number | null; refHigh: number | null; refText: string | null }) {
  if (p.refText) return p.refText;
  if (p.refLow !== null && p.refHigh !== null) return `${p.refLow} - ${p.refHigh}`;
  if (p.refLow !== null) return `> ${p.refLow}`;
  if (p.refHigh !== null) return `< ${p.refHigh}`;
  return null;
}

export function toLabOrderDto(o: OrderRow, options: { patientView?: boolean } = {}) {
  const items = o.items
    .filter((i) => !options.patientView || i.status !== 'CANCELLED')
    .map((i) => {
      const released = i.status === 'VERIFIED';
      return {
        id: i.id,
        testName: i.testName,
        investigationId: i.investigationId,
        specimenType: i.specimenType,
        sampleBarcode: options.patientView ? undefined : i.sampleBarcode,
        status: i.status,
        collectedAt: i.collectedAt?.toISOString() ?? null,
        resultedAt: i.resultedAt?.toISOString() ?? null,
        verifiedAt: i.verifiedAt?.toISOString() ?? null,
        comment: options.patientView && !released ? null : i.comment,
        // Patients only ever see verified results.
        results:
          options.patientView && !released
            ? []
            : i.results.map((r) => ({ parameter: r.parameter, value: r.value, unit: r.unit, referenceRange: r.referenceRange, flag: r.flag })),
      };
    });
  const p = o.patient;
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    encounterId: o.encounterId,
    urgency: o.urgency,
    status: o.status,
    notes: o.notes,
    createdAt: o.createdAt.toISOString(),
    completedAt: o.completedAt?.toISOString() ?? null,
    patient: { id: p.id, uhid: p.uhid, name: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '), gender: p.gender, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10) },
    items,
    hasCritical: items.some((i) => i.results.some((r) => r.flag.startsWith('CRITICAL'))),
  };
}
export type LabOrderDto = ReturnType<typeof toLabOrderDto>;

export class LabService {
  async catalogue(kind: 'LAB' | 'IMAGING') {
    const rows = await prisma.investigationMaster.findMany({
      where: { isActive: true, category: { in: (kind === 'LAB' ? LAB_CATEGORIES : IMAGING_CATEGORIES) as any } },
      include: { parameters: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      category: r.category,
      sampleType: r.sampleType,
      turnaroundHours: r.turnaroundHours,
      parameters: r.parameters.map((p) => ({
        name: p.name,
        unit: p.unit,
        referenceRange: rangeText({ refLow: num(p.refLow), refHigh: num(p.refHigh), refText: p.refText }),
      })),
    }));
  }

  async order(encounterId: string, input: { investigationIds: string[]; urgency: string; notes?: string | null }, auth?: AuthContext) {
    const encounter = await prisma.encounter.findFirst({ where: { id: encounterId, deletedAt: null } });
    if (!encounter) throw new NotFoundError('Visit not found');
    if (encounter.status === 'CANCELLED') throw new ConflictError('Visit is cancelled');
    const ids = Array.from(new Set(input.investigationIds));
    const tests = await prisma.investigationMaster.findMany({
      where: { id: { in: ids }, isActive: true, category: { in: LAB_CATEGORIES as any } },
    });
    const missing = ids.filter((id) => !tests.some((t) => t.id === id));
    if (missing.length) throw new ValidationError(`Not an active lab test: ${missing.join(', ')}`);

    const created = await prisma.$transaction(async (tx) => {
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('lab_order_number_seq') AS seq`;
      return tx.labOrder.create({
        data: {
          orderNumber: `LAB-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          patientId: encounter.patientId,
          encounterId,
          doctorId: auth?.userId || 'system',
          urgency: input.urgency,
          notes: input.notes ?? null,
          items: { create: tests.map((t) => ({ investigationId: t.id, testName: t.name, specimenType: t.sampleType })) },
        },
        include: orderInclude,
      });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'LAB_ORDERED',
      resource: 'LabOrder',
      resourceId: created.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { orderNumber: created.orderNumber, encounterId, tests: tests.map((t) => t.code), urgency: input.urgency },
    });
    return toLabOrderDto(created);
  }

  async get(id: string, options: { patientId?: string } = {}) {
    const o = await prisma.labOrder.findFirst({ where: { OR: [{ id }, { orderNumber: id }] }, include: orderInclude });
    if (!o || (options.patientId && o.patientId !== options.patientId)) throw new NotFoundError('Lab order not found');
    return o;
  }

  async worklist(filter: { status?: string; search?: string; from?: Date; limit?: number }) {
    const where: Prisma.LabOrderWhereInput = {
      status: filter.status ? filter.status : { in: ['ORDERED', 'IN_PROGRESS'] },
      createdAt: filter.from ? { gte: filter.from } : undefined,
    };
    if (filter.search) {
      const s = filter.search.trim();
      where.OR = [
        { orderNumber: { contains: s, mode: 'insensitive' } },
        { patient: { uhid: { contains: s, mode: 'insensitive' } } },
        { patient: { firstName: { contains: s, mode: 'insensitive' } } },
        { patient: { lastName: { contains: s, mode: 'insensitive' } } },
        { items: { some: { sampleBarcode: s } } },
      ];
    }
    const rows = await prisma.labOrder.findMany({
      where,
      include: orderInclude,
      // STAT first, then oldest first
      orderBy: [{ urgency: 'desc' }, { createdAt: 'asc' }],
      take: Math.min(filter.limit ?? 100, 200),
    });
    return rows.map((o) => toLabOrderDto(o));
  }

  /** Phlebotomy / sample reception: each test gets a unique barcode label. */
  async collect(orderId: string, itemIds: string[] | undefined, auth?: AuthContext) {
    const o = await this.get(orderId);
    if (o.status === 'CANCELLED' || o.status === 'COMPLETED') throw new ConflictError(`Order is ${o.status.toLowerCase()}`);
    const targets = o.items.filter((i) => i.status === 'PENDING' && (!itemIds || itemIds.includes(i.id)));
    if (targets.length === 0) throw new ConflictError('No pending samples to collect on this order');

    await prisma.$transaction(async (tx) => {
      for (const item of targets) {
        const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('lab_sample_seq') AS seq`;
        const barcode = `${String(new Date().getFullYear()).slice(2)}${String(Number(seq[0].seq)).padStart(7, '0')}`;
        const moved = await tx.labOrderItem.updateMany({
          where: { id: item.id, status: 'PENDING' },
          data: { status: 'COLLECTED', sampleBarcode: barcode, collectedAt: new Date(), collectedById: auth?.userId },
        });
        if (moved.count === 0) throw new ConflictError('Sample status changed; reload and try again');
      }
      await tx.labOrder.update({ where: { id: o.id }, data: { status: 'IN_PROGRESS' } });
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'LAB_SAMPLE_COLLECTED',
      resource: 'LabOrder',
      resourceId: o.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { orderNumber: o.orderNumber, items: targets.length },
    });
    return toLabOrderDto(await this.get(o.id));
  }

  async enterResults(
    itemId: string,
    input: { results: Array<{ parameter: string; value: string; unit?: string | null; referenceRange?: string | null }>; comment?: string | null },
    auth?: AuthContext
  ) {
    const item = await prisma.labOrderItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundError('Test not found');
    if (item.status !== 'COLLECTED' && item.status !== 'RESULTED') {
      throw new ConflictError(
        item.status === 'VERIFIED' ? 'Results are verified and released; they cannot be edited' : `Sample is ${item.status.toLowerCase()}; collect it first`
      );
    }
    const templates = item.investigationId
      ? await prisma.investigationParameter.findMany({ where: { investigationId: item.investigationId } })
      : [];

    const rows = input.results.map((r, idx) => {
      const t = templates.find((x) => x.name.toLowerCase() === r.parameter.trim().toLowerCase());
      const tpl = t
        ? { refLow: num(t.refLow), refHigh: num(t.refHigh), criticalLow: num(t.criticalLow), criticalHigh: num(t.criticalHigh), refText: t.refText }
        : null;
      const { flag, numericValue } = computeFlag(r.value, tpl);
      return {
        labOrderItemId: itemId,
        parameter: t?.name || r.parameter.trim(),
        value: r.value.trim(),
        numericValue,
        unit: r.unit ?? t?.unit ?? null,
        referenceRange: r.referenceRange ?? (tpl ? rangeText(tpl) : null),
        flag,
        sortOrder: t?.sortOrder ?? 100 + idx,
        performedById: auth?.userId,
      };
    });

    await prisma.$transaction([
      prisma.labResult.deleteMany({ where: { labOrderItemId: itemId } }),
      prisma.labResult.createMany({ data: rows }),
      prisma.labOrderItem.update({
        where: { id: itemId },
        data: { status: 'RESULTED', resultedAt: new Date(), resultedById: auth?.userId, comment: input.comment ?? null },
      }),
    ]);
    await auditService.logEvent({
      actor: actor(auth),
      action: item.status === 'RESULTED' ? 'LAB_RESULT_CORRECTED' : 'LAB_RESULT_ENTERED',
      resource: 'LabOrderItem',
      resourceId: itemId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { parameters: rows.length, flags: rows.filter((r) => r.flag !== 'NORMAL').map((r) => `${r.parameter}:${r.flag}`) },
    });
    return toLabOrderDto(await this.get(item.labOrderId));
  }

  /** Second-person verification releases the result to the doctor and the patient. */
  async verify(itemId: string, auth?: AuthContext) {
    const item = await prisma.labOrderItem.findUnique({ where: { id: itemId }, include: { results: true } });
    if (!item) throw new NotFoundError('Test not found');
    if (item.status !== 'RESULTED') throw new ConflictError(`Only resulted tests can be verified (this one is ${item.status.toLowerCase()})`);
    if (!env.LAB_ALLOW_SELF_VERIFY && item.resultedById && item.resultedById === auth?.userId) {
      throw new ForbiddenError('Results must be verified by a different person from the one who entered them');
    }
    const now = new Date();
    await prisma.$transaction([
      prisma.labOrderItem.update({ where: { id: itemId }, data: { status: 'VERIFIED', verifiedAt: now, verifiedById: auth?.userId } }),
      prisma.labResult.updateMany({ where: { labOrderItemId: itemId }, data: { verifiedAt: now, verifiedById: auth?.userId } }),
    ]);

    const order = await this.get(item.labOrderId);
    const critical = item.results.filter((r) => r.flag.startsWith('CRITICAL'));
    await auditService.logEvent({
      actor: actor(auth),
      action: 'LAB_RESULT_VERIFIED',
      resource: 'LabOrderItem',
      resourceId: itemId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { orderNumber: order.orderNumber, critical: critical.length },
    });
    if (critical.length) {
      await auditService.logEvent({
        actor: actor(auth),
        action: 'CRITICAL_LAB_RESULT',
        resource: 'LabOrderItem',
        resourceId: itemId,
        requestId: auth?.requestId || 'req_unknown',
        metadata: { orderNumber: order.orderNumber, patientId: order.patientId, parameters: critical.map((c) => c.parameter) },
      });
      // Staff notification to the ordering doctor (staff screens; not a patient push).
      await notify(
        { userId: order.doctorId },
        {
          kind: 'CRITICAL_LAB_RESULT',
          title: `Critical result: ${item.testName}`,
          body: `${order.patient.firstName} ${order.patient.lastName} (${order.patient.uhid}) — ${critical.map((c) => `${c.parameter} ${c.value}`).join(', ')}`,
          data: { labOrderId: order.id, encounterId: order.encounterId },
        }
      );
    }

    // When every test is verified (or cancelled) the report is complete and the patient is told.
    const open = order.items.filter((i) => i.status !== 'VERIFIED' && i.status !== 'CANCELLED');
    if (open.length === 0 && order.status !== 'COMPLETED') {
      await prisma.labOrder.update({ where: { id: order.id }, data: { status: 'COMPLETED', completedAt: now } });
      await notify(
        { patientId: order.patientId },
        { kind: 'LAB_REPORT_READY', title: 'Your lab report is ready', body: 'Open the app to view your report.', data: { labOrderId: order.id } }
      );
      await careContextReady('lab', order.id, order.patientId, `Lab report ${order.orderNumber}`, auth?.userId);
    }
    return toLabOrderDto(await this.get(order.id));
  }

  async cancelItem(itemId: string, reason: string, auth?: AuthContext) {
    const item = await prisma.labOrderItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundError('Test not found');
    if (item.status !== 'PENDING' && item.status !== 'COLLECTED') throw new ConflictError('Tests with results cannot be cancelled');
    await prisma.labOrderItem.update({ where: { id: itemId }, data: { status: 'CANCELLED', comment: `Cancelled: ${reason}` } });
    const order = await this.get(item.labOrderId);
    const remaining = order.items.filter((i) => i.status !== 'CANCELLED');
    if (remaining.length === 0) {
      await prisma.labOrder.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    } else if (remaining.every((i) => i.status === 'VERIFIED') && order.status !== 'COMPLETED') {
      await prisma.labOrder.update({ where: { id: order.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      await careContextReady('lab', order.id, order.patientId, `Lab report ${order.orderNumber}`, auth?.userId);
    }
    await auditService.logEvent({
      actor: actor(auth),
      action: 'LAB_TEST_CANCELLED',
      resource: 'LabOrderItem',
      resourceId: itemId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { reason },
    });
    return toLabOrderDto(await this.get(order.id));
  }

  async forEncounter(encounterId: string) {
    const rows = await prisma.labOrder.findMany({ where: { encounterId }, include: orderInclude, orderBy: { createdAt: 'asc' } });
    return rows.map((o) => toLabOrderDto(o));
  }

  async forPatient(patientId: string) {
    const rows = await prisma.labOrder.findMany({
      where: { patientId, status: { not: 'CANCELLED' } },
      include: orderInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((o) => toLabOrderDto(o, { patientView: true }));
  }
}

export const labService = new LabService();
