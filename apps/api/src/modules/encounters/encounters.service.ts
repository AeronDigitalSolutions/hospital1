import crypto from 'crypto';
import { prisma, Prisma } from '@chikitsaalye/database';
import type {
  CreateEncounterInput,
  UpdateEncounterInput,
  EncounterSearchQuery,
} from '@chikitsaalye/validation';
import type {
  EncounterDto,
  EncounterStatus,
  PaginatedResult,
  AuthContext,
} from '@chikitsaalye/types';
import { NotFoundError, ConflictError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { patientsService } from '../patients/patients.service.js';

export interface IEncountersService {
  createEncounter(data: CreateEncounterInput, auth?: AuthContext): Promise<EncounterDto>;
  searchEncounters(query: EncounterSearchQuery): Promise<PaginatedResult<EncounterDto>>;
  getEncounterById(id: string, auth?: AuthContext): Promise<EncounterDto>;
  updateEncounter(id: string, data: UpdateEncounterInput, auth?: AuthContext): Promise<EncounterDto>;
}

export class EncountersService implements IEncountersService {
  // Explicit allowed lifecycle state transitions
  private static readonly ALLOWED_TRANSITIONS: Record<EncounterStatus, EncounterStatus[]> = {
    PLANNED: ['OPEN', 'CANCELLED'],
    OPEN: ['IN_PROGRESS', 'CANCELLED'],
    IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
    COMPLETED: [], // Terminal state
    CANCELLED: [], // Terminal state
  };

  /** Encounter numbers come from a Postgres sequence: unique across restarts and processes. */
  private async generateEncounterNumber(tx: Prisma.TransactionClient): Promise<string> {
    const rows = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('encounter_number_seq') AS seq`;
    const year = new Date().getFullYear();
    return `ENC-${year}-${String(Number(rows[0].seq)).padStart(6, '0')}`;
  }

  private mapToDto(e: any): EncounterDto {
    return {
      id: e.id,
      encounterNumber: e.encounterNumber,
      patientId: e.patientId,
      patientUhid: e.patientUhid || e.patient?.uhid || undefined,
      patientName:
        e.patientName ||
        (e.patient ? `${e.patient.firstName} ${e.patient.lastName}`.trim() : undefined),
      type: e.type,
      status: e.status,
      priority: e.priority || 'ROUTINE',
      department: e.department,
      attendingDoctorId: e.attendingDoctorId || undefined,
      attendingDoctorName: e.attendingDoctor?.fullName || undefined,
      startTime: new Date(e.startTime).toISOString(),
      endTime: e.endTime ? new Date(e.endTime).toISOString() : undefined,
      reasonForVisit: e.reasonForVisit,
      metadata: e.metadata || undefined,
      createdAt: new Date(e.createdAt).toISOString(),
      updatedAt: new Date(e.updatedAt).toISOString(),
    };
  }

  async createEncounter(data: CreateEncounterInput, auth?: AuthContext): Promise<EncounterDto> {
    // 1. Verify that the canonical Patient exists (throws 404 otherwise)
    const patient = await patientsService.getPatientById(data.patientId, auth);

    const created = await prisma.$transaction(async (tx) => {
      const encounterNumber = await this.generateEncounterNumber(tx);
      return tx.encounter.create({
        data: {
          encounterNumber,
          patientId: patient.id,
          type: (data.type || 'OPD') as any,
          status: 'OPEN',
          priority: (data.priority || 'ROUTINE') as any,
          department: data.department,
          attendingDoctorId: data.attendingDoctorId || null,
          reasonForVisit: data.reasonForVisit,
          metadata: (data.metadata as Prisma.InputJsonValue) ?? undefined,
          createdById: auth?.userId || null,
          updatedById: auth?.userId || null,
        },
        include: { patient: true, attendingDoctor: true },
      });
    });

    await auditService.logEvent({
      actor: {
        id: auth?.userId || 'system',
        type: auth ? 'USER' : 'SYSTEM',
        department: auth?.department || created.department,
      },
      action: 'ENCOUNTER_CREATED',
      resource: 'Encounter',
      resourceId: created.id,
      requestId: auth?.requestId || `req_${Date.now()}`,
      metadata: {
        encounterNumber: created.encounterNumber,
        patientId: created.patientId,
        department: created.department,
        type: created.type,
      },
    });

    return this.mapToDto(created);
  }

  async searchEncounters(query: EncounterSearchQuery): Promise<PaginatedResult<EncounterDto>> {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));

    const where: Prisma.EncounterWhereInput = { deletedAt: null };
    if (query.patientId) where.patientId = query.patientId;
    if (query.department) where.department = { equals: query.department, mode: 'insensitive' };
    if (query.type) where.type = query.type as any;
    if (query.status) where.status = query.status as any;
    if (query.startDate || query.endDate) {
      where.startTime = {
        gte: query.startDate ? new Date(query.startDate) : undefined,
        lte: query.endDate ? new Date(query.endDate) : undefined,
      };
    }

    const [items, total] = await Promise.all([
      prisma.encounter.findMany({
        where,
        include: { patient: true, attendingDoctor: true },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { startTime: query.sortOrder === 'asc' ? 'asc' : 'desc' },
      }),
      prisma.encounter.count({ where }),
    ]);

    return {
      items: items.map((e) => this.mapToDto(e)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async getEncounterById(id: string, auth?: AuthContext): Promise<EncounterDto> {
    const encounter = await prisma.encounter.findFirst({
      where: { OR: [{ id }, { encounterNumber: id }], deletedAt: null },
      include: { patient: true, attendingDoctor: true },
    });
    if (!encounter) {
      throw new NotFoundError(`Encounter with ID '${id}' not found.`);
    }
    return this.mapToDto(encounter);
  }

  async updateEncounter(id: string, data: UpdateEncounterInput, auth?: AuthContext): Promise<EncounterDto> {
    const existing = await this.getEncounterById(id, auth);

    // Lifecycle state machine validation
    if (data.status && data.status !== existing.status) {
      const allowed = EncountersService.ALLOWED_TRANSITIONS[existing.status];
      if (!allowed || !allowed.includes(data.status)) {
        throw new ConflictError(
          `Invalid encounter status transition from '${existing.status}' to '${data.status}'. Allowed transitions: ${
            allowed && allowed.length > 0 ? allowed.join(', ') : 'none (terminal state)'
          }`
        );
      }
    }

    const endTime = data.endTime
      ? new Date(data.endTime)
      : data.status === 'COMPLETED' || data.status === 'CANCELLED'
      ? new Date()
      : undefined;

    // Optimistic concurrency: only apply if nobody changed the status since we read it.
    const result = await prisma.encounter.updateMany({
      where: { id: existing.id, status: existing.status as any, deletedAt: null },
      data: {
        status: data.status as any,
        priority: data.priority as any,
        department: data.department,
        attendingDoctorId: data.attendingDoctorId,
        reasonForVisit: data.reasonForVisit,
        endTime,
        metadata: (data.metadata as Prisma.InputJsonValue) ?? undefined,
        updatedById: auth?.userId,
      },
    });
    if (result.count === 0) {
      throw new ConflictError('Encounter was modified by another user. Reload and try again.');
    }

    await auditService.logEvent({
      actor: {
        id: auth?.userId || 'system',
        type: auth ? 'USER' : 'SYSTEM',
        department: auth?.department || existing.department,
      },
      action: data.status && data.status !== existing.status ? 'ENCOUNTER_STATUS_CHANGED' : 'ENCOUNTER_UPDATED',
      resource: 'Encounter',
      resourceId: existing.id,
      requestId: auth?.requestId || `req_${Date.now()}`,
      metadata: {
        previousStatus: existing.status,
        newStatus: data.status || existing.status,
        encounterNumber: existing.encounterNumber,
      },
    });

    return this.getEncounterById(existing.id, auth);
  }
}

export const encountersService = new EncountersService();
