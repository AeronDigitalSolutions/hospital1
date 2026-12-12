import { prisma, Prisma } from '@chikitsaalye/database';
import type { AuthContext } from '@chikitsaalye/types';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { notify } from '../notifications/notifications.service.js';
import {
  addDays,
  dateOnly,
  dayOfWeek,
  fromMinutes,
  localDate,
  localDateTimeToInstant,
  toMinutes,
} from '../../lib/facility-time.js';

export const BOOKING_WINDOW_DAYS = 30;
const MAX_UPCOMING_PER_PATIENT = 3;
const ACTIVE: Prisma.EnumAppointmentStatusFilter['notIn'] = ['CANCELLED', 'NO_SHOW'];

export interface SlotAvailability {
  time: string;
  slotStart: string;
  capacity: number;
  booked: number;
  available: boolean;
}

const appointmentInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, middleName: true, lastName: true, gender: true, dateOfBirth: true } },
  doctor: {
    select: {
      id: true,
      specialization: true,
      opdRoomNumber: true,
      departmentId: true,
      staffProfile: { select: { displayName: true, designation: true } },
      department: { select: { name: true } },
    },
  },
  invoice: { select: { status: true, invoiceNumber: true, payableAmount: true } },
} satisfies Prisma.AppointmentInclude;

type AppointmentRow = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

export function doctorName(d: { staffProfile?: { displayName: string | null; designation: string } | null }): string {
  return d.staffProfile?.displayName || d.staffProfile?.designation || 'Doctor';
}

export function toAppointmentDto(a: AppointmentRow) {
  return {
    id: a.id,
    appointmentNumber: a.appointmentNumber,
    tokenNumber: a.tokenNumber,
    status: a.status,
    date: a.appointmentDate.toISOString().slice(0, 10),
    time: a.timeSlot,
    slotStart: a.slotStart.toISOString(),
    reason: a.reason,
    source: a.source,
    encounterId: a.encounterId,
    checkedInAt: a.checkedInAt?.toISOString() ?? null,
    consultationStartedAt: a.consultationStartedAt?.toISOString() ?? null,
    completedAt: a.completedAt?.toISOString() ?? null,
    cancelledAt: a.cancelledAt?.toISOString() ?? null,
    cancelReason: a.cancelReason,
    payment: a.invoice
      ? { status: a.invoice.status, invoiceNumber: a.invoice.invoiceNumber, amount: Number(a.invoice.payableAmount) }
      : null,
    patient: {
      id: a.patient.id,
      uhid: a.patient.uhid,
      name: [a.patient.firstName, a.patient.middleName, a.patient.lastName].filter(Boolean).join(' '),
      gender: a.patient.gender,
    },
    doctor: {
      id: a.doctor.id,
      name: doctorName(a.doctor),
      specialization: a.doctor.specialization,
      room: a.doctor.opdRoomNumber,
      departmentId: a.doctor.departmentId,
      departmentName: a.doctor.department.name,
    },
  };
}

export type AppointmentDto = ReturnType<typeof toAppointmentDto>;

function actor(auth?: AuthContext) {
  return {
    id: auth?.userId || 'system',
    type: (auth?.roles.length === 1 && auth.roles[0] === 'PATIENT' ? 'PATIENT' : auth ? 'USER' : 'SYSTEM') as
      | 'PATIENT'
      | 'USER'
      | 'SYSTEM',
    department: auth?.department || undefined,
  };
}

export class AppointmentsService {
  // ------------------------------------------------------------------ Doctors
  async listBookableDoctors(departmentId?: string) {
    const doctors = await prisma.doctorProfile.findMany({
      where: {
        isActive: true,
        departmentId: departmentId || undefined,
        schedules: { some: { isActive: true } },
      },
      include: {
        staffProfile: { select: { displayName: true, designation: true } },
        department: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return doctors.map((d) => ({
      id: d.id,
      name: doctorName(d),
      specialization: d.specialization,
      qualifications: d.qualifications,
      room: d.opdRoomNumber,
      consultationFee: Number(d.consultationFee),
      departmentId: d.department.id,
      departmentName: d.department.name,
    }));
  }

  async doctorProfileForUser(userId: string) {
    const d = await prisma.doctorProfile.findFirst({
      where: { isActive: true, staffProfile: { userId } },
      include: { staffProfile: { select: { displayName: true, designation: true } }, department: { select: { id: true, name: true } } },
    });
    if (!d) return null;
    return { id: d.id, name: doctorName(d), specialization: d.specialization, room: d.opdRoomNumber, departmentId: d.department.id, departmentName: d.department.name };
  }

  async listDepartmentsWithDoctors() {
    const depts = await prisma.department.findMany({
      where: { isActive: true, doctorProfiles: { some: { isActive: true, schedules: { some: { isActive: true } } } } },
      select: { id: true, name: true, code: true, description: true },
      orderBy: { name: 'asc' },
    });
    return depts;
  }

  // ---------------------------------------------------------------- Schedules
  async getSchedule(doctorId: string) {
    const doctor = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
    if (!doctor) throw new NotFoundError(`Doctor '${doctorId}' not found`);
    const [sessions, leaves] = await Promise.all([
      prisma.doctorSchedule.findMany({
        where: { doctorProfileId: doctorId, isActive: true },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      }),
      prisma.doctorLeave.findMany({
        where: { doctorProfileId: doctorId, date: { gte: dateOnly(localDate()) } },
        orderBy: { date: 'asc' },
      }),
    ]);
    return {
      doctorId,
      sessions: sessions.map((s) => ({
        id: s.id,
        dayOfWeek: s.dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        slotMinutes: s.slotMinutes,
        patientsPerSlot: s.patientsPerSlot,
      })),
      leaves: leaves.map((l) => ({ id: l.id, date: l.date.toISOString().slice(0, 10), reason: l.reason })),
    };
  }

  async setSchedule(
    doctorId: string,
    sessions: Array<{ dayOfWeek: number; startTime: string; endTime: string; slotMinutes: number; patientsPerSlot: number }>,
    auth?: AuthContext
  ) {
    const doctor = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
    if (!doctor) throw new NotFoundError(`Doctor '${doctorId}' not found`);

    // Sessions on the same day must not overlap.
    for (let i = 0; i < sessions.length; i++) {
      for (let j = i + 1; j < sessions.length; j++) {
        const a = sessions[i];
        const b = sessions[j];
        if (a.dayOfWeek === b.dayOfWeek && a.startTime < b.endTime && b.startTime < a.endTime) {
          throw new ValidationError(`Sessions overlap on day ${a.dayOfWeek} (${a.startTime}-${a.endTime} and ${b.startTime}-${b.endTime})`);
        }
      }
    }

    await prisma.$transaction([
      prisma.doctorSchedule.deleteMany({ where: { doctorProfileId: doctorId } }),
      prisma.doctorSchedule.createMany({ data: sessions.map((s) => ({ ...s, doctorProfileId: doctorId })) }),
    ]);
    await auditService.logEvent({
      actor: actor(auth),
      action: 'DOCTOR_SCHEDULE_CHANGED',
      resource: 'DoctorSchedule',
      resourceId: doctorId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { sessions: sessions.length },
    });
    return this.getSchedule(doctorId);
  }

  async addLeave(doctorId: string, date: string, reason: string | undefined, auth?: AuthContext) {
    const doctor = await prisma.doctorProfile.findUnique({ where: { id: doctorId } });
    if (!doctor) throw new NotFoundError(`Doctor '${doctorId}' not found`);
    await prisma.doctorLeave.upsert({
      where: { doctorProfileId_date: { doctorProfileId: doctorId, date: dateOnly(date) } },
      update: { reason },
      create: { doctorProfileId: doctorId, date: dateOnly(date), reason, createdById: auth?.userId },
    });
    const affected = await prisma.appointment.count({
      where: { doctorId, appointmentDate: dateOnly(date), status: 'SCHEDULED' },
    });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'DOCTOR_LEAVE_ADDED',
      resource: 'DoctorLeave',
      resourceId: doctorId,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { date, affectedAppointments: affected },
    });
    // Existing bookings are NOT cancelled automatically; the desk must contact those patients.
    return { ...(await this.getSchedule(doctorId)), affectedAppointments: affected };
  }

  // ------------------------------------------------------------- Availability
  async getAvailability(doctorId: string, date: string): Promise<{
    doctorId: string;
    date: string;
    onLeave: boolean;
    slots: SlotAvailability[];
  }> {
    const doctor = await prisma.doctorProfile.findFirst({ where: { id: doctorId, isActive: true } });
    if (!doctor) throw new NotFoundError(`Doctor '${doctorId}' not found`);

    const leave = await prisma.doctorLeave.findUnique({
      where: { doctorProfileId_date: { doctorProfileId: doctorId, date: dateOnly(date) } },
    });
    if (leave) return { doctorId, date, onLeave: true, slots: [] };

    const sessions = await prisma.doctorSchedule.findMany({
      where: { doctorProfileId: doctorId, dayOfWeek: dayOfWeek(date), isActive: true },
      orderBy: { startTime: 'asc' },
    });

    const booked = await prisma.appointment.groupBy({
      by: ['timeSlot'],
      where: { doctorId, appointmentDate: dateOnly(date), status: { notIn: ACTIVE } },
      _count: { _all: true },
    });
    const bookedBySlot = new Map(booked.map((b) => [b.timeSlot, b._count._all]));
    const now = Date.now();

    const slots: SlotAvailability[] = [];
    for (const s of sessions) {
      for (let m = toMinutes(s.startTime); m + s.slotMinutes <= toMinutes(s.endTime); m += s.slotMinutes) {
        const time = fromMinutes(m);
        const start = localDateTimeToInstant(date, time);
        const count = bookedBySlot.get(time) || 0;
        slots.push({
          time,
          slotStart: start.toISOString(),
          capacity: s.patientsPerSlot,
          booked: count,
          available: count < s.patientsPerSlot && start.getTime() > now,
        });
      }
    }
    return { doctorId, date, onLeave: false, slots };
  }

  // ------------------------------------------------------------------ Booking
  private assertBookableDate(date: string) {
    const today = localDate();
    if (date < today) throw new ValidationError('Appointments cannot be booked in the past');
    if (date > addDays(today, BOOKING_WINDOW_DAYS)) {
      throw new ValidationError(`Appointments can be booked up to ${BOOKING_WINDOW_DAYS} days ahead`);
    }
  }

  async book(
    input: { patientId: string; doctorId: string; date: string; time: string; reason: string },
    options: { source: 'DESK' | 'APP'; auth?: AuthContext }
  ): Promise<AppointmentDto> {
    this.assertBookableDate(input.date);

    const patient = await prisma.patient.findFirst({
      where: { OR: [{ id: input.patientId }, { uhid: input.patientId }], deletedAt: null },
    });
    if (!patient) throw new NotFoundError(`Patient '${input.patientId}' not found`);
    if (patient.status !== 'ACTIVE') throw new ValidationError(`Patient record is ${patient.status.toLowerCase()}`);

    const availability = await this.getAvailability(input.doctorId, input.date);
    if (availability.onLeave) throw new ConflictError('The doctor is not available on this date');
    const slot = availability.slots.find((s) => s.time === input.time);
    if (!slot) throw new ValidationError(`No OPD session at ${input.time} on ${input.date} for this doctor`);
    if (new Date(slot.slotStart).getTime() <= Date.now()) throw new ValidationError('This time slot has already passed');

    if (options.source === 'APP') {
      const upcoming = await prisma.appointment.count({
        where: { patientId: patient.id, status: 'SCHEDULED', appointmentDate: { gte: dateOnly(localDate()) } },
      });
      if (upcoming >= MAX_UPCOMING_PER_PATIENT) {
        throw new ConflictError(`You already have ${upcoming} upcoming appointments. Cancel one before booking another.`);
      }
    }

    const doctor = await prisma.doctorProfile.findUniqueOrThrow({ where: { id: input.doctorId } });

    const created = await prisma.$transaction(async (tx) => {
      // Serialise bookings per doctor per day so capacity and token numbers cannot race.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`appt:${input.doctorId}:${input.date}`}))`;

      const inSlot = await tx.appointment.count({
        where: { doctorId: input.doctorId, appointmentDate: dateOnly(input.date), timeSlot: input.time, status: { notIn: ACTIVE } },
      });
      if (inSlot >= slot.capacity) throw new ConflictError('This time slot has just been taken. Please choose another.');

      const duplicate = await tx.appointment.findFirst({
        where: { patientId: patient.id, doctorId: input.doctorId, appointmentDate: dateOnly(input.date), status: { notIn: ACTIVE } },
      });
      if (duplicate) throw new ConflictError('This patient already has an appointment with this doctor on that day');

      const last = await tx.appointment.aggregate({
        where: { doctorId: input.doctorId, appointmentDate: dateOnly(input.date) },
        _max: { tokenNumber: true },
      });
      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('appointment_number_seq') AS seq`;
      const year = input.date.slice(0, 4);

      return tx.appointment.create({
        data: {
          appointmentNumber: `APT-${year}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          patientId: patient.id,
          doctorId: input.doctorId,
          departmentId: doctor.departmentId,
          appointmentDate: dateOnly(input.date),
          slotStart: new Date(slot.slotStart),
          timeSlot: input.time,
          tokenNumber: (last._max.tokenNumber || 0) + 1,
          reason: input.reason,
          source: options.source,
          bookedById: options.auth?.userId,
        },
        include: appointmentInclude,
      });
    });

    await auditService.logEvent({
      actor: actor(options.auth),
      action: 'APPOINTMENT_BOOKED',
      resource: 'Appointment',
      resourceId: created.id,
      requestId: options.auth?.requestId || 'req_unknown',
      metadata: { appointmentNumber: created.appointmentNumber, patientId: patient.id, doctorId: input.doctorId, date: input.date, source: options.source },
    });
    const dto = toAppointmentDto(created);
    await notify(
      { patientId: patient.id },
      {
        kind: 'APPOINTMENT_BOOKED',
        title: 'Appointment confirmed',
        body: `Token ${dto.tokenNumber} with ${dto.doctor.name} on ${dto.date} at ${dto.time}.`,
        data: { appointmentId: dto.id },
      }
    );
    return dto;
  }

  async get(idOrNumber: string): Promise<AppointmentDto> {
    const a = await prisma.appointment.findFirst({
      where: { OR: [{ id: idOrNumber }, { appointmentNumber: idOrNumber }] },
      include: appointmentInclude,
    });
    if (!a) throw new NotFoundError(`Appointment '${idOrNumber}' not found`);
    return toAppointmentDto(a);
  }

  async list(filter: {
    date?: string;
    doctorId?: string;
    patientId?: string;
    status?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.AppointmentWhereInput = {
      appointmentDate: filter.date ? dateOnly(filter.date) : undefined,
      doctorId: filter.doctorId,
      patientId: filter.patientId,
      status: filter.status as any,
    };
    const [rows, total] = await Promise.all([
      prisma.appointment.findMany({
        where,
        include: appointmentInclude,
        orderBy: [{ appointmentDate: 'desc' }, { slotStart: 'asc' }, { tokenNumber: 'asc' }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      prisma.appointment.count({ where }),
    ]);
    return { items: rows.map(toAppointmentDto), total, page: filter.page, pageSize: filter.pageSize, totalPages: Math.ceil(total / filter.pageSize) };
  }

  /** Atomically moves an appointment between statuses; fails if someone else changed it first. */
  private async transition(
    id: string,
    from: Array<'SCHEDULED' | 'CHECKED_IN' | 'IN_CONSULTATION'>,
    data: Prisma.AppointmentUpdateManyMutationInput
  ) {
    const res = await prisma.appointment.updateMany({ where: { id, status: { in: from } }, data });
    if (res.count === 0) {
      const current = await prisma.appointment.findUnique({ where: { id } });
      if (!current) throw new NotFoundError(`Appointment '${id}' not found`);
      throw new ConflictError(`Appointment is ${current.status.toLowerCase().replace('_', ' ')}; this action is not allowed now`);
    }
  }

  async cancel(id: string, reason: string, auth?: AuthContext, options: { patientId?: string } = {}) {
    const appt = await this.get(id);
    if (options.patientId && appt.patient.id !== options.patientId) throw new NotFoundError(`Appointment '${id}' not found`);
    if (options.patientId && new Date(appt.slotStart).getTime() <= Date.now()) {
      throw new ConflictError('This appointment has already started. Please contact the hospital.');
    }
    const paid = appt.payment?.status === 'PAID';
    if (options.patientId && paid) {
      throw new ConflictError('This appointment has been paid for. Please contact the hospital to cancel it and arrange a refund.');
    }
    await this.transition(appt.id, ['SCHEDULED'], { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'APPOINTMENT_CANCELLED',
      resource: 'Appointment',
      resourceId: appt.id,
      requestId: auth?.requestId || 'req_unknown',
      // Refunds are handled by the billing counter until the billing module is built.
      metadata: { appointmentNumber: appt.appointmentNumber, reason, ...(paid ? { refundDue: true, invoiceNumber: appt.payment!.invoiceNumber } : {}) },
    });
    if (!options.patientId) {
      await notify(
        { patientId: appt.patient.id },
        {
          kind: 'APPOINTMENT_CANCELLED',
          title: 'Appointment cancelled',
          body: `Your appointment with ${appt.doctor.name} on ${appt.date} at ${appt.time} was cancelled by the hospital.`,
          data: { appointmentId: appt.id },
        }
      );
    }
    return this.get(appt.id);
  }

  async reschedule(id: string, date: string, time: string, auth?: AuthContext, options: { patientId?: string } = {}) {
    const appt = await this.get(id);
    if (options.patientId && appt.patient.id !== options.patientId) throw new NotFoundError(`Appointment '${id}' not found`);
    if (appt.status !== 'SCHEDULED') throw new ConflictError('Only scheduled appointments can be rescheduled');

    // Release the old slot, try the new one, and put the old booking back if the new slot fails,
    // so the patient never ends up with no appointment.
    await this.transition(appt.id, ['SCHEDULED'], { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Rescheduled' });
    try {
      let fresh = await this.book(
        { patientId: appt.patient.id, doctorId: appt.doctor.id, date, time, reason: appt.reason },
        { source: appt.source === 'APP' ? 'APP' : 'DESK', auth }
      );
      // A payment (or pending invoice) follows the booking to its new slot.
      const moved = await prisma.invoice.updateMany({ where: { appointmentId: appt.id }, data: { appointmentId: fresh.id } });
      if (moved.count) fresh = await this.get(fresh.id);
      await auditService.logEvent({
        actor: actor(auth),
        action: 'APPOINTMENT_RESCHEDULED',
        resource: 'Appointment',
        resourceId: fresh.id,
        requestId: auth?.requestId || 'req_unknown',
        metadata: { from: appt.appointmentNumber, to: fresh.appointmentNumber, date, time },
      });
      return fresh;
    } catch (err) {
      // Restore the original booking if the new slot could not be taken.
      await prisma.appointment.update({
        where: { id: appt.id },
        data: { status: 'SCHEDULED', cancelledAt: null, cancelReason: null },
      });
      throw err;
    }
  }

  /** Registration desk marks the patient as arrived; an OPD encounter is opened. */
  async checkIn(id: string, auth?: AuthContext) {
    const appt = await this.get(id);
    if (appt.date !== localDate()) throw new ConflictError('Patients can only be checked in on the day of the appointment');

    await prisma.$transaction(async (tx) => {
      const moved = await tx.appointment.updateMany({
        where: { id: appt.id, status: 'SCHEDULED' },
        data: { status: 'CHECKED_IN', checkedInAt: new Date() },
      });
      if (moved.count === 0) throw new ConflictError(`Appointment is ${appt.status.toLowerCase()}; cannot check in`);

      const seq = await tx.$queryRaw<{ seq: bigint }[]>`SELECT nextval('encounter_number_seq') AS seq`;
      const doctor = await tx.doctorProfile.findUniqueOrThrow({
        where: { id: appt.doctor.id },
        include: { staffProfile: true },
      });
      const encounter = await tx.encounter.create({
        data: {
          encounterNumber: `ENC-${new Date().getFullYear()}-${String(Number(seq[0].seq)).padStart(6, '0')}`,
          patientId: appt.patient.id,
          type: 'OPD',
          status: 'OPEN',
          priority: 'ROUTINE',
          department: appt.doctor.departmentName,
          // attendingDoctorId references users; link only when the doctor has a login.
          attendingDoctorId: (await tx.user.findUnique({ where: { id: doctor.staffProfile.userId } }))?.id ?? null,
          reasonForVisit: appt.reason,
          metadata: { appointmentId: appt.id, appointmentNumber: appt.appointmentNumber, tokenNumber: appt.tokenNumber },
          createdById: auth?.userId,
          updatedById: auth?.userId,
        },
      });
      await tx.appointment.update({ where: { id: appt.id }, data: { encounterId: encounter.id } });
    });

    await auditService.logEvent({
      actor: actor(auth),
      action: 'APPOINTMENT_CHECKED_IN',
      resource: 'Appointment',
      resourceId: appt.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { appointmentNumber: appt.appointmentNumber, tokenNumber: appt.tokenNumber },
    });
    return this.get(appt.id);
  }

  async markNoShow(id: string, auth?: AuthContext) {
    const appt = await this.get(id);
    if (new Date(appt.slotStart).getTime() > Date.now()) throw new ConflictError('The appointment time has not passed yet');
    await this.transition(appt.id, ['SCHEDULED'], { status: 'NO_SHOW' });
    await auditService.logEvent({
      actor: actor(auth),
      action: 'APPOINTMENT_NO_SHOW',
      resource: 'Appointment',
      resourceId: appt.id,
      requestId: auth?.requestId || 'req_unknown',
      metadata: { appointmentNumber: appt.appointmentNumber },
    });
    return this.get(appt.id);
  }

  // -------------------------------------------------------------------- Queue
  async queue(doctorId: string, date = localDate()) {
    const rows = await prisma.appointment.findMany({
      where: { doctorId, appointmentDate: dateOnly(date), status: { notIn: ['CANCELLED'] } },
      include: appointmentInclude,
      orderBy: { tokenNumber: 'asc' },
    });
    const items = rows.map(toAppointmentDto);
    const inConsultation = items.find((a) => a.status === 'IN_CONSULTATION') || null;
    // Waiting = arrived patients, ordered by token (not arrival time) for fairness.
    const waiting = items.filter((a) => a.status === 'CHECKED_IN');
    return {
      doctorId,
      date,
      nowServing: inConsultation ? { tokenNumber: inConsultation.tokenNumber, appointmentId: inConsultation.id } : null,
      counts: {
        booked: items.length,
        waiting: waiting.length,
        notArrived: items.filter((a) => a.status === 'SCHEDULED').length,
        completed: items.filter((a) => a.status === 'COMPLETED').length,
        noShow: items.filter((a) => a.status === 'NO_SHOW').length,
      },
      items,
    };
  }

  /** Patient-facing position: how many checked-in patients are ahead. */
  async queuePosition(appointmentId: string, patientId: string) {
    const appt = await this.get(appointmentId);
    if (appt.patient.id !== patientId) throw new NotFoundError(`Appointment '${appointmentId}' not found`);
    const q = await this.queue(appt.doctor.id, appt.date);
    const ahead = q.items.filter(
      (a) => (a.status === 'CHECKED_IN' || a.status === 'SCHEDULED') && a.tokenNumber < appt.tokenNumber
    ).length;
    return {
      appointmentId: appt.id,
      status: appt.status,
      yourToken: appt.tokenNumber,
      nowServing: q.nowServing?.tokenNumber ?? null,
      patientsAhead: appt.status === 'SCHEDULED' || appt.status === 'CHECKED_IN' ? ahead : 0,
      doctor: appt.doctor,
      date: appt.date,
      time: appt.time,
    };
  }
}

export const appointmentsService = new AppointmentsService();
