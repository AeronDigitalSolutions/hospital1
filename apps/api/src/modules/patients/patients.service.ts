import crypto from 'crypto';
import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import type {
  CreatePatientInput,
  UpdatePatientInput,
  PatientSearchQuery,
  CheckDuplicateInput,
} from '@chikitsaalye/validation';
import type {
  PatientSummaryDto,
  PatientDetailDto,
  Patient360Dto,
  PatientTimelineEventDto,
  DuplicatePatientCandidate,
  DuplicateMatchSignal,
  PaginatedResult,
  AuthContext,
} from '@chikitsaalye/types';
import { NotFoundError } from '../../middleware/errors.js';
import { matchOrCreatePerson } from '../persons/persons.service.js';
import { currentHospitalSettings } from '../../services/hospital-settings.js';
import { auditService } from '../../services/audit.service.js';

export interface IPatientsService {
  createPatient(data: CreatePatientInput, auth?: AuthContext): Promise<PatientDetailDto>;
  searchPatients(query: PatientSearchQuery, auth?: AuthContext): Promise<PaginatedResult<PatientSummaryDto>>;
  getPatientById(idOrUhid: string, auth?: AuthContext): Promise<PatientDetailDto>;
  updatePatient(id: string, data: UpdatePatientInput, auth?: AuthContext): Promise<PatientDetailDto>;
  checkDuplicates(input: CheckDuplicateInput, auth?: AuthContext): Promise<DuplicatePatientCandidate[]>;
  getPatient360(idOrUhid: string, auth?: AuthContext): Promise<Patient360Dto>;
  getPatientTimeline(idOrUhid: string, auth?: AuthContext): Promise<PatientTimelineEventDto[]>;
}

const fullInclude = {
  identifiers: true,
  contacts: true,
  addresses: true,
  emergencyContacts: true,
  insurances: true,
  allergies: true,
  conditions: true,
  medications: true,
  consents: true,
} satisfies Prisma.PatientInclude;

/**
 * Patient Master (MPI) backed exclusively by PostgreSQL.
 *
 * There is deliberately NO in-memory fallback: if the database cannot store a
 * record, the request fails with an error instead of reporting a success that
 * would be lost on the next restart.
 */
export class PatientsService implements IPatientsService {
  /** UHIDs come from a Postgres sequence: unique across restarts and concurrent requests. */
  /** The prefix is the hospital's own (e.g. UPUMS), so a UHID says where it was issued. */
  private async generateUhid(tx: Prisma.TransactionClient, prefix: string): Promise<string> {
    const rows = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('patient_uhid_seq') AS seq`;
    const seq = Number(rows[0].seq);
    const year = new Date().getFullYear();
    return `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
  }

  private actor(auth?: AuthContext) {
    return {
      id: auth?.userId || 'system',
      type: (auth ? 'USER' : 'SYSTEM') as 'USER' | 'SYSTEM',
      department: auth?.department || undefined,
    };
  }

  private calculateAge(dob: Date | string): number {
    const birthDate = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return Math.max(0, age);
  }

  private mapToSummary(p: any): PatientSummaryDto {
    const primaryPhone =
      p.contacts?.find((c: any) => c.type === 'PHONE' && c.isPrimary)?.value ||
      p.contacts?.find((c: any) => c.type === 'PHONE')?.value ||
      p.contacts?.[0]?.value;

    const primaryAddr = p.addresses?.find((a: any) => a.isPrimary) || p.addresses?.[0];
    const addrString = primaryAddr
      ? `${primaryAddr.city}, ${primaryAddr.district}, ${primaryAddr.state}`
      : undefined;

    return {
      id: p.id,
      uhid: p.uhid,
      firstName: p.firstName,
      middleName: p.middleName || undefined,
      lastName: p.lastName,
      fullName: [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '),
      gender: p.gender,
      dateOfBirth: new Date(p.dateOfBirth).toISOString(),
      ageYears: this.calculateAge(p.dateOfBirth),
      isEstimatedDob: p.isEstimatedDob || false,
      bloodGroup: p.bloodGroup || 'UNKNOWN',
      status: p.status || 'ACTIVE',
      primaryPhone,
      primaryAddress: addrString,
      createdAt: new Date(p.createdAt).toISOString(),
    };
  }

  private mapToDetail(p: any): PatientDetailDto {
    const summary = this.mapToSummary(p);
    return {
      ...summary,
      createdById: p.createdById || undefined,
      maritalStatus: p.maritalStatus || undefined,
      nationality: p.nationality || 'Indian',
      religion: p.religion || undefined,
      occupation: p.occupation || undefined,
      photoUrl: p.photoUrl || undefined,
      deceasedAt: p.deceasedAt ? new Date(p.deceasedAt).toISOString() : undefined,
      identifiers: (p.identifiers || []).map((i: any) => ({
        id: i.id,
        type: i.type,
        value: i.value,
        issuingAuthority: i.issuingAuthority || undefined,
        isPrimary: i.isPrimary || false,
      })),
      contacts: (p.contacts || []).map((c: any) => ({
        id: c.id,
        type: c.type,
        value: c.value,
        isPrimary: c.isPrimary || false,
        isVerified: c.isVerified || false,
      })),
      addresses: (p.addresses || []).map((a: any) => ({
        id: a.id,
        type: a.type,
        addressLine1: a.addressLine1,
        addressLine2: a.addressLine2 || undefined,
        city: a.city,
        district: a.district,
        state: a.state,
        postalCode: a.postalCode,
        country: a.country,
        isPrimary: a.isPrimary || false,
      })),
      emergencyContacts: (p.emergencyContacts || []).map((e: any) => ({
        id: e.id,
        name: e.name,
        relationship: e.relationship,
        phone: e.phone,
        alternatePhone: e.alternatePhone || undefined,
        email: e.email || undefined,
        isPrimary: e.isPrimary || false,
      })),
      insurances: (p.insurances || []).map((ins: any) => ({
        id: ins.id,
        policyNumber: ins.policyNumber,
        providerName: ins.providerName,
        policyType: ins.policyType,
        coverageDetails: ins.coverageDetails || undefined,
        validTill: ins.validTill ? new Date(ins.validTill).toISOString() : undefined,
        isActive: ins.isActive ?? true,
      })),
      allergies: (p.allergies || []).map((al: any) => ({
        id: al.id,
        allergen: al.allergen,
        allergenType: al.allergenType,
        severity: al.severity,
        reaction: al.reaction || undefined,
        status: al.status,
        recordedAt: new Date(al.recordedAt || Date.now()).toISOString(),
        recordedById: al.recordedById || undefined,
        notes: al.notes || undefined,
      })),
      conditions: (p.conditions || []).map((cond: any) => ({
        id: cond.id,
        conditionCode: cond.conditionCode || undefined,
        conditionName: cond.conditionName,
        clinicalStatus: cond.clinicalStatus,
        verificationStatus: cond.verificationStatus,
        onsetDate: cond.onsetDate ? new Date(cond.onsetDate).toISOString() : undefined,
        recordedAt: new Date(cond.recordedAt || Date.now()).toISOString(),
        recordedById: cond.recordedById || undefined,
        notes: cond.notes || undefined,
      })),
      medications: (p.medications || []).map((m: any) => ({
        id: m.id,
        drugName: m.drugName,
        dosage: m.dosage || undefined,
        frequency: m.frequency || undefined,
        route: m.route || 'ORAL',
        startDate: m.startDate ? new Date(m.startDate).toISOString() : undefined,
        endDate: m.endDate ? new Date(m.endDate).toISOString() : undefined,
        prescribedBy: m.prescribedBy || undefined,
        status: m.status,
        notes: m.notes || undefined,
      })),
      consents: (p.consents || []).map((c: any) => ({
        id: c.id,
        consentType: c.consentType,
        status: c.status,
        grantedAt: new Date(c.grantedAt || Date.now()).toISOString(),
        validUntil: c.validUntil ? new Date(c.validUntil).toISOString() : undefined,
        documentedBy: c.documentedBy || undefined,
        notes: c.notes || undefined,
      })),
    };
  }

  async createPatient(data: CreatePatientInput, auth?: AuthContext): Promise<PatientDetailDto> {
    const id = crypto.randomUUID();

    const hospital = await currentHospitalSettings();
    const created = await prisma.$transaction(async (tx) => {
      const uhid = await this.generateUhid(tx, hospital.uhidPrefix);

      // Prepare normalized identifiers (including generated canonical UHID)
      const identifiers = [
        {
          id: crypto.randomUUID(),
          type: 'UHID',
          value: uhid,
          issuingAuthority: hospital.uhidPrefix,
          isPrimary: true,
        },
        ...data.identifiers.map((ident) => ({
          id: crypto.randomUUID(),
          type: ident.type,
          value: ident.value,
          issuingAuthority: ident.issuingAuthority,
          isPrimary: ident.isPrimary,
        })),
      ];

      const contacts = data.contacts.map((c) => ({
        id: crypto.randomUUID(),
        type: c.type,
        value: c.value,
        isPrimary: c.isPrimary,
        isVerified: false,
      }));

      const addresses = (data.addresses || []).map((a) => ({
        id: crypto.randomUUID(),
        type: a.type,
        addressLine1: a.addressLine1,
        addressLine2: a.addressLine2,
        city: a.city,
        district: a.district,
        state: a.state,
        postalCode: a.postalCode,
        country: a.country,
        isPrimary: a.isPrimary,
      }));

      const emergencyContacts = (data.emergencyContacts || []).map((e) => ({
        id: crypto.randomUUID(),
        name: e.name,
        relationship: e.relationship,
        phone: e.phone,
        alternatePhone: e.alternatePhone,
        email: e.email,
        isPrimary: e.isPrimary,
      }));

      const insurances = (data.insurances || []).map((ins) => ({
        id: crypto.randomUUID(),
        policyNumber: ins.policyNumber,
        providerName: ins.providerName,
        policyType: ins.policyType,
        coverageDetails: ins.coverageDetails,
        validTill: ins.validTill ? new Date(ins.validTill) : undefined,
        isActive: ins.isActive,
      }));

      const allergies = (data.allergies || []).map((al) => ({
        id: crypto.randomUUID(),
        allergen: al.allergen,
        allergenType: al.allergenType,
        severity: al.severity,
        reaction: al.reaction,
        status: al.status,
        recordedAt: new Date(),
        recordedById: auth?.userId,
        notes: al.notes,
      }));

      const conditions = (data.conditions || []).map((cond) => ({
        id: crypto.randomUUID(),
        conditionCode: cond.conditionCode,
        conditionName: cond.conditionName,
        clinicalStatus: cond.clinicalStatus,
        verificationStatus: cond.verificationStatus,
        onsetDate: cond.onsetDate ? new Date(cond.onsetDate) : undefined,
        recordedAt: new Date(),
        recordedById: auth?.userId,
        notes: cond.notes,
      }));

      const medications = (data.medications || []).map((m) => ({
        id: crypto.randomUUID(),
        drugName: m.drugName,
        dosage: m.dosage,
        frequency: m.frequency,
        route: m.route,
        startDate: m.startDate ? new Date(m.startDate) : undefined,
        endDate: m.endDate ? new Date(m.endDate) : undefined,
        prescribedBy: m.prescribedBy,
        status: m.status,
        notes: m.notes,
      }));

      const consents = (data.consents || []).map((c) => ({
        id: crypto.randomUUID(),
        consentType: c.consentType,
        status: c.status,
        grantedAt: new Date(),
        validUntil: c.validUntil ? new Date(c.validUntil) : undefined,
        documentedBy: auth?.userId,
        notes: c.notes,
      }));


      // One Person per human across hospitals: this registration joins it (see persons.service).
      const personId = await matchOrCreatePerson(tx, {
        firstName: data.firstName,
        middleName: data.middleName || null,
        lastName: data.lastName,
        gender: data.gender,
        dateOfBirth: new Date(data.dateOfBirth),
        mobile: data.contacts.find((c) => c.type === 'PHONE' && c.isPrimary)?.value ?? data.contacts.find((c) => c.type === 'PHONE')?.value,
        abhaNumber: data.identifiers.find((i) => i.type === 'ABHA_NUMBER')?.value,
        abhaAddress: data.identifiers.find((i) => i.type === 'ABHA_ADDRESS')?.value,
      });

      return tx.patient.create({
        data: {
          id,
          personId,
          uhid,
          firstName: data.firstName,
          middleName: data.middleName || null,
          lastName: data.lastName,
          gender: data.gender as any,
          dateOfBirth: new Date(data.dateOfBirth),
          isEstimatedDob: data.isEstimatedDob,
          bloodGroup: data.bloodGroup as any,
          maritalStatus: (data.maritalStatus as any) || null,
          nationality: data.nationality || 'Indian',
          religion: data.religion || null,
          occupation: data.occupation || null,
          status: 'ACTIVE',
          createdById: auth?.userId || null,
          updatedById: auth?.userId || null,
        identifiers: {
          create: identifiers.map((i) => ({
            id: i.id,
            type: i.type as any,
            value: i.value,
            issuingAuthority: i.issuingAuthority,
            isPrimary: i.isPrimary,
          })),
        },
        contacts: {
          create: contacts.map((c) => ({
            id: c.id,
            type: c.type as any,
            value: c.value,
            isPrimary: c.isPrimary,
          })),
        },
        addresses: {
          create: addresses.map((a) => ({
            id: a.id,
            type: a.type as any,
            addressLine1: a.addressLine1,
            addressLine2: a.addressLine2,
            city: a.city,
            district: a.district,
            state: a.state,
            postalCode: a.postalCode,
            country: a.country,
            isPrimary: a.isPrimary,
          })),
        },
        emergencyContacts: {
          create: emergencyContacts.map((e) => ({
            id: e.id,
            name: e.name,
            relationship: e.relationship,
            phone: e.phone,
            alternatePhone: e.alternatePhone,
            email: e.email,
            isPrimary: e.isPrimary,
          })),
        },
        insurances: {
          create: insurances.map((ins) => ({
            id: ins.id,
            policyNumber: ins.policyNumber,
            providerName: ins.providerName,
            policyType: ins.policyType as any,
            validTill: ins.validTill,
            isActive: ins.isActive,
          })),
        },
        allergies: {
          create: allergies.map((al) => ({
            id: al.id,
            allergen: al.allergen,
            allergenType: al.allergenType as any,
            severity: al.severity as any,
            reaction: al.reaction,
            status: al.status as any,
            recordedById: al.recordedById,
            notes: al.notes,
          })),
        },
        conditions: {
          create: conditions.map((cond) => ({
            id: cond.id,
            conditionCode: cond.conditionCode,
            conditionName: cond.conditionName,
            clinicalStatus: cond.clinicalStatus as any,
            verificationStatus: cond.verificationStatus as any,
            onsetDate: cond.onsetDate,
            recordedById: cond.recordedById,
            notes: cond.notes,
          })),
        },
        medications: {
          create: medications.map((m) => ({
            id: m.id,
            drugName: m.drugName,
            dosage: m.dosage,
            frequency: m.frequency,
            route: m.route,
            startDate: m.startDate,
            endDate: m.endDate,
            prescribedBy: m.prescribedBy,
            status: m.status as any,
            notes: m.notes,
          })),
        },
        consents: {
          create: consents.map((c) => ({
            id: c.id,
            consentType: c.consentType as any,
            status: c.status as any,
            validUntil: c.validUntil,
            documentedBy: c.documentedBy,
            notes: c.notes,
          })),
        },
        },
        include: fullInclude,
      });
    });

    await auditService.logEvent({
      actor: this.actor(auth),
      action: 'PATIENT_REGISTERED',
      resource: 'Patient',
      resourceId: created.id,
      requestId: auth?.requestId || `req_${Date.now()}`,
      metadata: { uhid: created.uhid, contactsCount: created.contacts.length },
    });

    for (const ident of created.identifiers) {
      if (ident.type !== 'UHID') {
        await auditService.logEvent({
          actor: this.actor(auth),
          action: 'PATIENT_IDENTIFIER_ADDED',
          resource: 'PatientIdentifier',
          resourceId: ident.id,
          requestId: auth?.requestId || `req_${Date.now()}`,
          // The identifier value itself (ABHA / national id) is NOT copied into the audit log.
          metadata: { patientId: created.id, uhid: created.uhid, type: ident.type, issuingAuthority: ident.issuingAuthority },
        });
      }
    }

    return this.mapToDetail(created);
  }

  async searchPatients(query: PatientSearchQuery, auth?: AuthContext): Promise<PaginatedResult<PatientSummaryDto>> {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));

    const and: Prisma.PatientWhereInput[] = [{ deletedAt: null }];
    if (query.uhid) and.push({ uhid: { contains: query.uhid, mode: 'insensitive' } });
    if (query.gender) and.push({ gender: query.gender as any });
    if (query.status) and.push({ status: query.status as any });
    if (query.name) {
      and.push({
        OR: [
          { firstName: { contains: query.name, mode: 'insensitive' } },
          { lastName: { contains: query.name, mode: 'insensitive' } },
        ],
      });
    }
    if (query.phone) and.push({ contacts: { some: { type: 'PHONE', value: { contains: query.phone } } } });
    if (query.identifier) and.push({ identifiers: { some: { value: { contains: query.identifier } } } });
    if (query.search) {
      const s = query.search.trim();
      and.push({
        OR: [
          { uhid: { contains: s, mode: 'insensitive' } },
          { firstName: { contains: s, mode: 'insensitive' } },
          { lastName: { contains: s, mode: 'insensitive' } },
          { contacts: { some: { value: { contains: s } } } },
          { identifiers: { some: { value: { contains: s } } } },
        ],
      });
    }
    const where: Prisma.PatientWhereInput = { AND: and };

    const [items, total] = await Promise.all([
      prisma.patient.findMany({
        where,
        include: { contacts: true, addresses: true },
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' },
      }),
      prisma.patient.count({ where }),
    ]);

    const hasSearchQuery = Boolean(
      query.search || query.uhid || query.name || query.phone || query.identifier || query.gender || query.status
    );
    if (hasSearchQuery) {
      await auditService.logEvent({
        actor: this.actor(auth),
        action: 'PATIENT_SEARCHED',
        resource: 'Patient',
        resourceId: 'search_directory',
        requestId: auth?.requestId || `req_${Date.now()}`,
        // Record which fields were searched, not the (identifying) values.
        metadata: {
          fields: Object.entries({
            search: query.search,
            uhid: query.uhid,
            name: query.name,
            phone: query.phone,
            identifier: query.identifier,
          })
            .filter(([, v]) => Boolean(v))
            .map(([k]) => k),
          resultCount: total,
        },
      });
    }

    return {
      items: items.map((p) => this.mapToSummary(p)),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  private async findPatientRow(idOrUhid: string) {
    return prisma.patient.findFirst({
      where: { OR: [{ id: idOrUhid }, { uhid: idOrUhid }], deletedAt: null },
      include: fullInclude,
    });
  }

  async getPatientById(idOrUhid: string, auth?: AuthContext): Promise<PatientDetailDto> {
    const patient = await this.findPatientRow(idOrUhid);
    if (!patient) {
      throw new NotFoundError(`Patient with ID or UHID '${idOrUhid}' not found in canonical master.`);
    }

    await auditService.logEvent({
      actor: this.actor(auth),
      action: 'PATIENT_VIEWED',
      resource: 'Patient',
      resourceId: patient.id,
      requestId: auth?.requestId || `req_${Date.now()}`,
      metadata: { uhid: patient.uhid },
    });

    return this.mapToDetail(patient);
  }

  async updatePatient(id: string, data: UpdatePatientInput, auth?: AuthContext): Promise<PatientDetailDto> {
    const patient = await this.findPatientRow(id);
    if (!patient) throw new NotFoundError(`Patient with ID or UHID '${id}' not found in canonical master.`);

    // Demographics and contact lists are replaced in one transaction so a partial failure
    // never leaves the record half-updated.
    await prisma.$transaction(async (tx) => {
      await tx.patient.update({
        where: { id: patient.id },
        data: {
          firstName: data.firstName,
          middleName: data.middleName,
          lastName: data.lastName,
          gender: data.gender as any,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined,
          isEstimatedDob: data.isEstimatedDob,
          bloodGroup: data.bloodGroup as any,
          maritalStatus: data.maritalStatus as any,
          nationality: data.nationality,
          religion: data.religion,
          occupation: data.occupation,
          status: data.status as any,
          updatedById: auth?.userId,
        },
      });

      if (data.contacts) {
        await tx.patientContact.deleteMany({ where: { patientId: patient.id } });
        await tx.patientContact.createMany({
          data: data.contacts.map((c) => ({
            patientId: patient.id,
            type: c.type as any,
            value: c.value,
            isPrimary: c.isPrimary,
          })),
        });
      }

      if (data.addresses) {
        await tx.patientAddress.deleteMany({ where: { patientId: patient.id } });
        await tx.patientAddress.createMany({
          data: data.addresses.map((a) => ({
            patientId: patient.id,
            type: a.type as any,
            addressLine1: a.addressLine1,
            addressLine2: a.addressLine2,
            city: a.city,
            district: a.district,
            state: a.state,
            postalCode: a.postalCode,
            country: a.country,
            isPrimary: a.isPrimary,
          })),
        });
      }

      if (data.emergencyContacts) {
        await tx.emergencyContact.deleteMany({ where: { patientId: patient.id } });
        await tx.emergencyContact.createMany({
          data: data.emergencyContacts.map((e) => ({
            patientId: patient.id,
            name: e.name,
            relationship: e.relationship,
            phone: e.phone,
            alternatePhone: e.alternatePhone,
            email: e.email,
            isPrimary: e.isPrimary,
          })),
        });
      }
    });

    if (data.emergencyContacts) {
      await auditService.logEvent({
        actor: this.actor(auth),
        action: 'EMERGENCY_CONTACT_UPDATED',
        resource: 'EmergencyContact',
        resourceId: patient.id,
        requestId: auth?.requestId || `req_${Date.now()}`,
        metadata: { patientId: patient.id, uhid: patient.uhid, emergencyContactsCount: data.emergencyContacts.length },
      });
    }

    await auditService.logEvent({
      actor: this.actor(auth),
      action: 'PATIENT_UPDATED',
      resource: 'Patient',
      resourceId: patient.id,
      requestId: auth?.requestId || `req_${Date.now()}`,
      metadata: { changes: Object.keys(data) },
    });

    return this.getPatientById(patient.id, auth);
  }

  /**
   * Duplicate detection against the real patient master. Candidates are pre-filtered in
   * SQL (identifier, phone, or name+DOB) and then scored.
   */
  async checkDuplicates(input: CheckDuplicateInput, auth?: AuthContext): Promise<DuplicatePatientCandidate[]> {
    const or: Prisma.PatientWhereInput[] = [];
    if (input.identifierValue) {
      or.push({ identifiers: { some: { value: { equals: input.identifierValue, mode: 'insensitive' } } } });
    }
    const digits = input.phone?.replace(/\D/g, '');
    if (digits && digits.length >= 7) {
      or.push({ contacts: { some: { type: 'PHONE', value: { contains: digits.slice(-10) } } } });
    }
    if (input.firstName && input.lastName) {
      or.push({
        firstName: { equals: input.firstName, mode: 'insensitive' },
        lastName: { equals: input.lastName, mode: 'insensitive' },
      });
    }
    if (or.length === 0) return [];

    const all = await prisma.patient.findMany({
      where: { deletedAt: null, OR: or },
      include: { identifiers: true, contacts: true, addresses: true },
      take: 200,
    });

    const candidates: DuplicatePatientCandidate[] = [];
    for (const p of all as any[]) {
      const signals: DuplicateMatchSignal[] = [];
      let score = 0;

      // 1. Exact Identifier match (e.g., ABHA or National ID)
      if (input.identifierValue) {
        const hasIdent = (p.identifiers || []).some(
          (i: any) => i.value.toLowerCase() === input.identifierValue!.toLowerCase()
        );
        if (hasIdent) {
          signals.push({ field: 'identifier', value: input.identifierValue, weight: 100 });
          score += 100;
        }
      }

      // 2. Exact Phone match
      const pPhones = (p.contacts || [])
        .filter((c: any) => c.type === 'PHONE')
        .map((c: any) => c.value.replace(/\D/g, '').slice(-10));
      const inputPhone = input.phone?.replace(/\D/g, '').slice(-10);

      const isPhoneMatch = inputPhone && inputPhone.length >= 7 && pPhones.includes(inputPhone);

      // 3. Name & DOB match
      const pFullName = `${p.firstName} ${p.lastName}`.toLowerCase().trim();
      const inFullName = `${input.firstName || ''} ${input.lastName || ''}`.toLowerCase().trim();
      const isNameMatch = inFullName.length > 2 && pFullName === inFullName;

      const pDob = p.dateOfBirth ? new Date(p.dateOfBirth).toISOString().split('T')[0] : '';
      const inDob = input.dateOfBirth ? new Date(input.dateOfBirth).toISOString().split('T')[0] : '';
      const isDobMatch = inDob && pDob && inDob === pDob;

      if (isPhoneMatch && isDobMatch) {
        signals.push({ field: 'phone', value: input.phone!, weight: 50 });
        signals.push({ field: 'name_dob', value: inDob!, weight: 40 });
        score += 90;
      } else if (isNameMatch && isDobMatch) {
        signals.push({ field: 'name_dob', value: `${inFullName} (${inDob})`, weight: 80 });
        score += 80;
      } else if (isNameMatch && isPhoneMatch) {
        signals.push({ field: 'name_phone', value: `${inFullName} (${input.phone})`, weight: 80 });
        score += 80;
      } else if (isPhoneMatch) {
        signals.push({ field: 'phone', value: input.phone!, weight: 50 });
        score += 50;
      }

      if (score >= 30) {
        let confidenceLevel: DuplicatePatientCandidate['confidenceLevel'] = 'LOW';
        if (score >= 100) confidenceLevel = 'DEFINITIVE';
        else if (score >= 90) confidenceLevel = 'VERY_HIGH';
        else if (score >= 70) confidenceLevel = 'HIGH';
        else if (score >= 50) confidenceLevel = 'MEDIUM';

        candidates.push({
          patient: this.mapToSummary(p),
          confidenceScore: Math.min(100, score),
          confidenceLevel,
          matchedSignals: signals,
        });
      }
    }

    const sorted = candidates.sort((a, b) => b.confidenceScore - a.confidenceScore);

    if (sorted.length > 0) {
      await auditService.logEvent({
        actor: this.actor(auth),
        action: 'DUPLICATE_DETECTED',
        resource: 'Patient',
        resourceId: sorted[0]?.patient?.id || 'duplicate_check',
        requestId: auth?.requestId || `req_${Date.now()}`,
        metadata: {
          candidateCount: sorted.length,
          topMatchUhid: sorted[0]?.patient?.uhid,
          topConfidence: sorted[0]?.confidenceScore,
          matchedFields: sorted[0]?.matchedSignals.map((s) => s.field),
        },
      });
    }

    return sorted;
  }

  private async loadEncounters(patientId: string) {
    return prisma.encounter.findMany({
      where: { patientId, deletedAt: null },
      orderBy: { startTime: 'desc' },
      take: 200,
    });
  }

  async getPatientTimeline(idOrUhid: string, auth?: AuthContext): Promise<PatientTimelineEventDto[]> {
    const patient = await this.getPatientById(idOrUhid, auth);
    const encounters = await this.loadEncounters(patient.id);

    const events: PatientTimelineEventDto[] = [];

    // 1. Patient Registration Event
    events.push({
      id: `timeline-reg-${patient.id}`,
      type: 'REGISTRATION',
      category: 'ADMINISTRATIVE',
      title: 'Canonical Patient Master Created',
      description: `Institutional registration completed with UHID ${patient.uhid}. Demographics and emergency contact recorded.`,
      timestamp: patient.createdAt,
      actor: patient.createdById ? `Staff (${patient.createdById})` : 'Registration Desk',
      status: 'COMPLETED',
      metadata: {
        uhid: patient.uhid,
        gender: patient.gender,
        ageYears: patient.ageYears,
        primaryPhone: patient.primaryPhone,
      },
    });

    // 2. External Identifiers Linked
    for (const ident of patient.identifiers || []) {
      if (ident.type !== 'UHID') {
        events.push({
          id: `timeline-ident-${ident.id}`,
          type: 'REGISTRATION',
          category: 'ADMINISTRATIVE',
          title: `External Identifier Linked: ${ident.type}`,
          description: `Identifier ${ident.value} (${ident.issuingAuthority || 'Institutional Authority'}) linked to Patient Master.`,
          timestamp: patient.createdAt,
          actor: 'Registration Desk',
          status: 'ACTIVE',
          metadata: { type: ident.type, value: ident.value },
        });
      }
    }

    // 3. Encounters
    for (const enc of encounters) {
      events.push({
        id: `timeline-enc-${enc.id}`,
        type: 'ENCOUNTER',
        category: 'CLINICAL',
        title: `${enc.type} Encounter Started (${enc.department || 'General'})`,
        description: enc.reasonForVisit
          ? `Reason: ${enc.reasonForVisit}. Status: ${enc.status}.`
          : `Encounter #${enc.encounterNumber} in ${enc.department || 'Hospital'}.`,
        timestamp: new Date(enc.startTime).toISOString(),
        actor: enc.attendingDoctorId ? `Doctor (${enc.attendingDoctorId})` : 'Clinical Staff',
        status: enc.status,
        metadata: {
          encounterId: enc.id,
          encounterNumber: enc.encounterNumber,
          type: enc.type,
          priority: enc.priority,
        },
      });

      if (enc.endTime) {
        events.push({
          id: `timeline-enc-close-${enc.id}`,
          type: enc.type === 'IPD' ? 'DISCHARGE' : 'ENCOUNTER',
          category: 'CLINICAL',
          title: `${enc.type} Encounter Completed`,
          description: `Encounter #${enc.encounterNumber} closed successfully.`,
          timestamp: new Date(enc.endTime).toISOString(),
          actor: 'Clinical Staff',
          status: 'COMPLETED',
          metadata: { encounterId: enc.id, encounterNumber: enc.encounterNumber },
        });
      }
    }

    // 4. Allergies
    for (const al of patient.allergies || []) {
      events.push({
        id: `timeline-alg-${al.id}`,
        type: 'DIAGNOSIS',
        category: 'CLINICAL',
        title: `Allergy Documented: ${al.allergen}`,
        description: `Severity: ${al.severity}${al.reaction ? ` | Reaction: ${al.reaction}` : ''} | Status: ${al.status}`,
        timestamp: al.recordedAt ? new Date(al.recordedAt).toISOString() : patient.createdAt,
        actor: al.recordedById ? `Staff (${al.recordedById})` : 'Clinical Staff',
        status: al.status,
        metadata: { allergen: al.allergen, severity: al.severity },
      });
    }

    // 5. Conditions
    for (const c of patient.conditions || []) {
      events.push({
        id: `timeline-cond-${c.id}`,
        type: 'DIAGNOSIS',
        category: 'CLINICAL',
        title: `Chronic Condition Documented: ${c.conditionName}`,
        description: `Clinical Status: ${c.clinicalStatus} | Verification: ${c.verificationStatus}${c.conditionCode ? ` (${c.conditionCode})` : ''}`,
        timestamp: c.recordedAt ? new Date(c.recordedAt).toISOString() : patient.createdAt,
        actor: c.recordedById ? `Staff (${c.recordedById})` : 'Clinical Staff',
        status: c.clinicalStatus,
        metadata: { conditionName: c.conditionName, code: c.conditionCode },
      });
    }

    // Sort strictly chronological descending (newest first)
    events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return events;
  }

  async getPatient360(idOrUhid: string, auth?: AuthContext): Promise<Patient360Dto> {
    const patient = await this.getPatientById(idOrUhid, auth);

    // Filter active clinical flags
    const activeAllergies = (patient.allergies || []).filter((a) => a.status === 'ACTIVE');
    const activeConditions = (patient.conditions || []).filter((c) => c.clinicalStatus === 'ACTIVE');
    const currentMedications = (patient.medications || []).filter((m) => m.status === 'ACTIVE');
    const hasHighRiskAllergy = activeAllergies.some(
      (a) => a.severity === 'SEVERE' || a.severity === 'LIFE_THREATENING'
    );

    // Encounters summary
    const encounters = await this.loadEncounters(patient.id);
    const openEncounters = encounters.filter((e: any) => e.status === 'OPEN' || e.status === 'IN_PROGRESS');

    // Generate timeline
    const timeline = await this.getPatientTimeline(patient.id, auth);

    return {
      patient,
      clinicalAlerts: {
        allergiesCount: activeAllergies.length,
        activeAllergies,
        chronicConditionsCount: activeConditions.length,
        activeConditions,
        currentMedicationsCount: currentMedications.length,
        currentMedications,
        hasHighRiskAllergy,
      },
      encountersSummary: {
        totalEncounters: encounters.length,
        openEncountersCount: openEncounters.length,
        lastVisitDate: encounters[0]?.startTime ? new Date(encounters[0].startTime).toISOString() : undefined,
        recentEncounters: encounters.slice(0, 10).map((e: any) => ({
          id: e.id,
          encounterNumber: e.encounterNumber,
          type: e.type,
          status: e.status,
          priority: e.priority,
          department: e.department,
          startTime: new Date(e.startTime).toISOString(),
          endTime: e.endTime ? new Date(e.endTime).toISOString() : undefined,
          reasonForVisit: e.reasonForVisit,
        })),
      },
      timeline,
    };
  }
}

export const patientsService = new PatientsService();
