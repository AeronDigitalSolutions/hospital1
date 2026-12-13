import { prisma, Prisma } from '@chikitsaalye/database';
import { hasPermission } from '@chikitsaalye/auth';
import type { AuthContext } from '@chikitsaalye/types';
import { ForbiddenError, NotFoundError, ValidationError } from '../../middleware/errors.js';
import { auditService } from '../../services/audit.service.js';
import { DATE_RE, addDays, localDate, localDateTimeToInstant, dateOnly } from '../../lib/facility-time.js';

/**
 * Operational registers and lists. The same datasets back the downloadable reports and the
 * command-centre drill-downs, so a number on the dashboard always matches its report.
 */

export interface Range {
  from: string; // facility-local YYYY-MM-DD, inclusive
  to: string; // inclusive
  departmentId?: string;
}

export interface Column {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'money' | 'datetime' | 'date';
}

export type Row = Record<string, string | number | null> & { _href?: string | null };

export interface DatasetResult {
  columns: Column[];
  rows: Row[];
  truncated: boolean;
  total: number;
}

type Access = 'PATIENT' | 'FINANCE' | 'STOCK';

interface DatasetDef {
  code: string;
  title: string;
  group: 'Clinical' | 'Diagnostics' | 'Pharmacy' | 'Finance' | 'Medico-legal';
  description: string;
  /** PATIENT: names identifiable patients; FINANCE: money and patients; STOCK: no patient data. */
  access: Access;
  /** Lists current state; the date range does not apply. */
  snapshot?: boolean;
  departmentFilter?: boolean;
  variants?: Record<string, string>;
  run: (range: Range, variant: string | undefined, limit: number) => Promise<DatasetResult>;
}

const MAX_RANGE_DAYS = 366;
export const PREVIEW_LIMIT = 500;
export const EXPORT_LIMIT = 20000;

const dec = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const money = (n: number) => Math.round(n * 100) / 100;
const name = (p: { firstName: string; middleName?: string | null; lastName: string }) =>
  [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ');
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const minutesBetween = (a: Date | null | undefined, b: Date | null | undefined) =>
  a && b ? Math.round((b.getTime() - a.getTime()) / 60000) : null;
const ageSex = (p: { dateOfBirth: Date; gender: string }, at = new Date()) => {
  let age = at.getFullYear() - p.dateOfBirth.getFullYear();
  const m = at.getMonth() - p.dateOfBirth.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < p.dateOfBirth.getDate())) age--;
  return `${Math.max(0, age)}y ${p.gender === 'MALE' ? 'M' : p.gender === 'FEMALE' ? 'F' : p.gender === 'OTHER' ? 'O' : '?'}`;
};
const patientSelect = { id: true, uhid: true, firstName: true, middleName: true, lastName: true, dateOfBirth: true, gender: true } as const;

/** UTC instants bounding a facility-local inclusive date range. */
export function instants(range: Range) {
  return { gte: localDateTimeToInstant(range.from, '00:00'), lt: localDateTimeToInstant(addDays(range.to, 1), '00:00') };
}

export function parseRange(q: Record<string, unknown>): Range {
  const today = localDate();
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const from = s(q.from) ?? s(q.to) ?? today;
  const to = s(q.to) ?? (s(q.from) ? from : today);
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new ValidationError('Dates are YYYY-MM-DD');
  if (from > to) throw new ValidationError('"From" date is after the "to" date');
  const days = (dateOnly(to).getTime() - dateOnly(from).getTime()) / 86400000 + 1;
  if (days > MAX_RANGE_DAYS) throw new ValidationError(`Choose a range of at most ${MAX_RANGE_DAYS} days`);
  if (to > addDays(today, 31)) throw new ValidationError('The range is too far in the future');
  const departmentId = s(q.departmentId);
  return { from, to, departmentId };
}

const result = <T>(columns: Column[], items: T[], limit: number, map: (x: T) => Row): DatasetResult => ({
  columns,
  rows: items.slice(0, limit).map(map),
  truncated: items.length > limit,
  total: items.length,
});

// ---------------------------------------------------------------------------
// Datasets
// ---------------------------------------------------------------------------

const DATASETS: DatasetDef[] = [
  {
    code: 'patients-registered',
    title: 'New registrations',
    group: 'Clinical',
    description: 'Patients registered (new UHIDs) in the period.',
    access: 'PATIENT',
    async run(range, _v, limit) {
      const rows = await prisma.patient.findMany({
        where: { createdAt: instants(range), deletedAt: null },
        orderBy: { createdAt: 'asc' },
        take: limit + 1,
        select: { ...patientSelect, createdAt: true },
      });
      return result(
        [
          { key: 'registeredAt', label: 'Registered', type: 'datetime' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'ageSex', label: 'Age / sex' },
        ],
        rows,
        limit,
        (p) => ({ registeredAt: iso(p.createdAt), uhid: p.uhid, patient: name(p), ageSex: ageSex(p), _href: `/patients/${p.id}` })
      );
    },
  },
  {
    code: 'opd-register',
    title: 'OPD register',
    group: 'Clinical',
    description: 'Every OPD appointment in the period with token, doctor, status and waiting time.',
    access: 'PATIENT',
    departmentFilter: true,
    variants: { all: 'Booked (not cancelled)', seen: 'Seen', 'no-show': 'No-shows', cancelled: 'Cancelled' },
    async run(range, variant, limit) {
      const status =
        variant === 'seen' ? 'COMPLETED' : variant === 'no-show' ? 'NO_SHOW' : variant === 'cancelled' ? 'CANCELLED' : undefined;
      const rows = await prisma.appointment.findMany({
        where: {
          appointmentDate: { gte: dateOnly(range.from), lte: dateOnly(range.to) },
          status: status ? (status as never) : { not: 'CANCELLED' },
          ...(range.departmentId ? { departmentId: range.departmentId } : {}),
        },
        orderBy: [{ appointmentDate: 'asc' }, { tokenNumber: 'asc' }],
        take: limit + 1,
        include: { patient: { select: patientSelect } },
      });
      const [docs, depts] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.doctorId))] } }, select: { id: true, fullName: true } }),
        prisma.department.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.departmentId))] } }, select: { id: true, name: true } }),
      ]);
      return result(
        [
          { key: 'date', label: 'Date', type: 'date' },
          { key: 'token', label: 'Token', type: 'number' },
          { key: 'appointment', label: 'Appointment' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'ageSex', label: 'Age / sex' },
          { key: 'department', label: 'Department' },
          { key: 'doctor', label: 'Doctor' },
          { key: 'status', label: 'Status' },
          { key: 'checkedIn', label: 'Checked in', type: 'datetime' },
          { key: 'waitMinutes', label: 'Wait (min)', type: 'number' },
        ],
        rows,
        limit,
        (a) => ({
          date: a.appointmentDate.toISOString().slice(0, 10),
          token: a.tokenNumber,
          appointment: a.appointmentNumber,
          uhid: a.patient.uhid,
          patient: name(a.patient),
          ageSex: ageSex(a.patient),
          department: depts.find((d) => d.id === a.departmentId)?.name ?? a.departmentId,
          doctor: docs.find((d) => d.id === a.doctorId)?.fullName ?? a.doctorId,
          status: a.status,
          checkedIn: iso(a.checkedInAt),
          waitMinutes: minutesBetween(a.checkedInAt, a.consultationStartedAt),
          _href: `/patients/${a.patient.id}`,
        })
      );
    },
  },
  {
    code: 'admission-register',
    title: 'Admission & discharge register',
    group: 'Clinical',
    description: 'Inpatient admissions with ward, bed, doctor, scheme, MLC flag, discharge type and length of stay.',
    access: 'PATIENT',
    departmentFilter: true,
    variants: { admitted: 'Admitted in the period', discharged: 'Discharged in the period', current: 'In hospital now', deaths: 'Deaths in the period' },
    async run(range, variant, limit) {
      const r = instants(range);
      const dept = range.departmentId ? { departmentId: range.departmentId } : {};
      const where: Prisma.AdmissionWhereInput =
        variant === 'discharged'
          ? { status: 'DISCHARGED', dischargeDate: r, ...dept }
          : variant === 'deaths'
            ? { status: 'DISCHARGED', dischargeType: 'DEATH', dischargeDate: r, ...dept }
            : variant === 'current'
              ? { status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] }, ...dept }
              : { admissionDate: r, status: { not: 'CANCELLED' }, ...dept };
      const rows = await prisma.admission.findMany({
        where,
        orderBy: { admissionDate: 'asc' },
        take: limit + 1,
        include: { patient: { select: patientSelect }, ward: { select: { name: true } }, bed: { select: { name: true } } },
      });
      const [docs, depts] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((a) => a.admittingDoctorId))] } }, select: { id: true, fullName: true } }),
        prisma.department.findMany({ where: { id: { in: [...new Set(rows.map((a) => a.departmentId))] } }, select: { id: true, name: true } }),
      ]);
      const now = new Date();
      return result(
        [
          { key: 'admission', label: 'Admission' },
          { key: 'admittedAt', label: 'Admitted', type: 'datetime' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'ageSex', label: 'Age / sex' },
          { key: 'department', label: 'Department' },
          { key: 'ward', label: 'Ward / bed' },
          { key: 'doctor', label: 'Admitting doctor' },
          { key: 'scheme', label: 'Scheme' },
          { key: 'mlc', label: 'MLC' },
          { key: 'status', label: 'Status' },
          { key: 'dischargedAt', label: 'Discharged', type: 'datetime' },
          { key: 'dischargeType', label: 'Discharge type' },
          { key: 'losDays', label: 'Stay (days)', type: 'number' },
        ],
        rows,
        limit,
        (a) => ({
          admission: a.admissionNumber,
          admittedAt: iso(a.admissionDate),
          uhid: a.patient.uhid,
          patient: name(a.patient),
          ageSex: ageSex(a.patient),
          department: depts.find((d) => d.id === a.departmentId)?.name ?? a.departmentId,
          ward: `${a.ward.name} / ${a.bed.name}`,
          doctor: docs.find((d) => d.id === a.admittingDoctorId)?.fullName ?? a.admittingDoctorId,
          scheme: a.schemeCode,
          mlc: a.isMlc ? 'Yes' : 'No',
          status: a.status,
          dischargedAt: iso(a.dischargeDate),
          dischargeType: a.dischargeType,
          losDays: Math.round((((a.dischargeDate ?? now).getTime() - a.admissionDate.getTime()) / 86400000) * 10) / 10,
          _href: `/ipd/${a.id}`,
        })
      );
    },
  },
  {
    code: 'er-register',
    title: 'Emergency register',
    group: 'Clinical',
    description: 'Emergency arrivals with triage category, door-to-doctor time and outcome. Outcome lists are by the date the outcome was recorded.',
    access: 'PATIENT',
    variants: { all: 'All arrivals', red: 'Red (immediate)', lama: 'Left against advice / absconded', admitted: 'Admitted', deaths: 'Deaths' },
    async run(range, variant, limit) {
      const extra: Prisma.EmergencyCaseWhereInput =
        variant === 'red'
          ? { acuity: 'RED' }
          : variant === 'lama'
            ? { disposition: { in: ['LAMA', 'ABSCONDED'] } }
            : variant === 'admitted'
              ? { disposition: 'ADMITTED' }
              : variant === 'deaths'
                ? { disposition: 'DECEASED' }
                : {};
      const rows = await prisma.emergencyCase.findMany({
        // Outcome lists count by when the outcome was recorded, as the emergency KPIs do.
        where: { ...(variant === 'all' || variant === 'red' || !variant ? { arrivalAt: instants(range) } : { dispositionAt: instants(range) }), ...extra },
        orderBy: { arrivalAt: 'asc' },
        take: limit + 1,
        include: { patient: { select: patientSelect } },
      });
      return result(
        [
          { key: 'case', label: 'Case' },
          { key: 'arrivedAt', label: 'Arrived', type: 'datetime' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'ageSex', label: 'Age / sex' },
          { key: 'complaint', label: 'Complaint' },
          { key: 'acuity', label: 'Triage' },
          { key: 'doorToDoctor', label: 'Door to doctor (min)', type: 'number' },
          { key: 'disposition', label: 'Outcome' },
          { key: 'mlc', label: 'MLC no.' },
        ],
        rows,
        limit,
        (c) => ({
          case: c.caseNumber,
          arrivedAt: iso(c.arrivalAt),
          uhid: c.patient.uhid,
          patient: name(c.patient),
          ageSex: ageSex(c.patient),
          complaint: c.chiefComplaint,
          acuity: c.acuity,
          doorToDoctor: minutesBetween(c.arrivalAt, c.seenAt),
          disposition: c.disposition ?? 'In department',
          mlc: c.mlcNumber,
          _href: `/emergency/${c.id}`,
        })
      );
    },
  },
  {
    code: 'mlc-register',
    title: 'Medico-legal case register',
    group: 'Medico-legal',
    description: 'Medico-legal cases from emergency and inpatient admissions, with police intimation.',
    access: 'PATIENT',
    async run(range, _v, limit) {
      const r = instants(range);
      const [er, ipd] = await Promise.all([
        prisma.emergencyCase.findMany({ where: { isMlc: true, arrivalAt: r }, include: { patient: { select: patientSelect } } }),
        prisma.admission.findMany({
          where: { isMlc: true, admissionDate: r, status: { not: 'CANCELLED' } },
          include: { patient: { select: patientSelect } },
        }),
      ]);
      // Admissions from an MLC emergency case are already on the register through the case.
      const erAdmissionIds = new Set(er.map((c) => c.admissionId).filter(Boolean));
      const items = [
        ...er.map((c) => ({
          at: c.arrivalAt,
          row: {
            registeredAt: iso(c.arrivalAt),
            source: 'Emergency',
            reference: c.caseNumber,
            mlc: c.mlcNumber,
            uhid: c.patient.uhid,
            patient: name(c.patient),
            ageSex: ageSex(c.patient),
            broughtBy: c.broughtBy,
            policeStation: c.policeStation,
            policeInformedAt: iso(c.policeInformedAt),
            outcome: c.disposition ?? 'In department',
            _href: `/emergency/${c.id}`,
          } as Row,
        })),
        ...ipd
          .filter((a) => !erAdmissionIds.has(a.id))
          .map((a) => ({
            at: a.admissionDate,
            row: {
              registeredAt: iso(a.admissionDate),
              source: 'Inpatient',
              reference: a.admissionNumber,
              mlc: null,
              uhid: a.patient.uhid,
              patient: name(a.patient),
              ageSex: ageSex(a.patient),
              broughtBy: a.attendantName,
              policeStation: null,
              policeInformedAt: null,
              outcome: a.status,
              _href: `/ipd/${a.id}`,
            } as Row,
          })),
      ].sort((x, y) => x.at.getTime() - y.at.getTime());
      return result(
        [
          { key: 'registeredAt', label: 'Date / time', type: 'datetime' },
          { key: 'source', label: 'Source' },
          { key: 'reference', label: 'Case / admission' },
          { key: 'mlc', label: 'MLC no.' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'ageSex', label: 'Age / sex' },
          { key: 'broughtBy', label: 'Brought by' },
          { key: 'policeStation', label: 'Police station' },
          { key: 'policeInformedAt', label: 'Police informed', type: 'datetime' },
          { key: 'outcome', label: 'Outcome' },
        ],
        items,
        limit,
        (x) => x.row
      );
    },
  },
  {
    code: 'lab-tat',
    title: 'Laboratory turnaround',
    group: 'Diagnostics',
    description: 'Each test from order to verified report against its target turnaround time.',
    access: 'PATIENT',
    variants: { verified: 'Verified in the period', breached: 'Verified late (over target)', pending: 'Pending now', critical: 'Critical results' },
    async run(range, variant, limit) {
      const r = instants(range);
      const where: Prisma.LabOrderItemWhereInput =
        variant === 'pending'
          ? { status: { in: ['PENDING', 'COLLECTED', 'RESULTED'] }, labOrder: { status: { not: 'CANCELLED' } } }
          : variant === 'critical'
            ? { verifiedAt: r, results: { some: { flag: { startsWith: 'CRITICAL' } } } }
            : { status: 'VERIFIED', verifiedAt: r };
      const items = await prisma.labOrderItem.findMany({
        where,
        orderBy: { labOrder: { createdAt: 'asc' } },
        take: variant === 'breached' ? EXPORT_LIMIT : limit + 1,
        include: {
          labOrder: { select: { orderNumber: true, urgency: true, createdAt: true, patient: { select: patientSelect } } },
          results: variant === 'critical' ? { where: { flag: { startsWith: 'CRITICAL' } }, select: { parameter: true, value: true, unit: true } } : false,
        },
      });
      const tats = await prisma.investigationMaster.findMany({
        where: { id: { in: [...new Set(items.map((i) => i.investigationId).filter(Boolean) as string[])] } },
        select: { id: true, turnaroundHours: true },
      });
      const now = new Date();
      const mapped = items.map((i) => {
        const tat = minutesBetween(i.labOrder.createdAt, i.verifiedAt ?? (variant === 'pending' ? now : null));
        const hours = tats.find((t) => t.id === i.investigationId)?.turnaroundHours;
        const target = hours ? hours * 60 : null;
        return { i, tat, target, late: tat !== null && target !== null && tat > target };
      });
      const list = variant === 'breached' ? mapped.filter((m) => m.late) : mapped;
      return result(
        [
          { key: 'order', label: 'Order' },
          { key: 'orderedAt', label: 'Ordered', type: 'datetime' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'test', label: 'Test' },
          { key: 'urgency', label: 'Urgency' },
          { key: 'status', label: 'Status' },
          { key: 'collectedAt', label: 'Collected', type: 'datetime' },
          { key: 'verifiedAt', label: 'Verified', type: 'datetime' },
          { key: 'tatMinutes', label: variant === 'pending' ? 'Waiting (min)' : 'TAT (min)', type: 'number' },
          { key: 'targetMinutes', label: 'Target (min)', type: 'number' },
          ...(variant === 'critical' ? [{ key: 'critical', label: 'Critical values' }] : [{ key: 'late', label: 'Over target' }]),
        ],
        list,
        limit,
        ({ i, tat, target, late }) => ({
          order: i.labOrder.orderNumber,
          orderedAt: iso(i.labOrder.createdAt),
          uhid: i.labOrder.patient.uhid,
          patient: name(i.labOrder.patient),
          test: i.testName,
          urgency: i.labOrder.urgency,
          status: i.status,
          collectedAt: iso(i.collectedAt),
          verifiedAt: iso(i.verifiedAt),
          tatMinutes: tat,
          targetMinutes: target,
          ...(variant === 'critical'
            ? { critical: ((i as unknown as { results: { parameter: string; value: string; unit: string | null }[] }).results || []).map((x) => `${x.parameter} ${x.value}${x.unit ? ` ${x.unit}` : ''}`).join('; ') }
            : { late: target === null ? null : late ? 'Yes' : 'No' }),
          _href: `/lab`,
        })
      );
    },
  },
  {
    code: 'radiology-tat',
    title: 'Imaging turnaround',
    group: 'Diagnostics',
    description: 'Imaging studies from order to signed report.',
    access: 'PATIENT',
    variants: { reported: 'Reported in the period', pending: 'Awaiting report now' },
    async run(range, variant, limit) {
      const where: Prisma.RadiologyOrderWhereInput =
        variant === 'pending' ? { status: { notIn: ['REPORTED', 'CANCELLED'] } } : { status: 'REPORTED', reportedAt: instants(range) };
      const rows = await prisma.radiologyOrder.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        take: limit + 1,
        include: { patient: { select: patientSelect } },
      });
      const now = new Date();
      return result(
        [
          { key: 'order', label: 'Order' },
          { key: 'orderedAt', label: 'Ordered', type: 'datetime' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'study', label: 'Study' },
          { key: 'modality', label: 'Modality' },
          { key: 'urgency', label: 'Urgency' },
          { key: 'status', label: 'Status' },
          { key: 'reportedAt', label: 'Reported', type: 'datetime' },
          { key: 'tatMinutes', label: variant === 'pending' ? 'Waiting (min)' : 'TAT (min)', type: 'number' },
        ],
        rows,
        limit,
        (o) => ({
          order: o.orderNumber,
          orderedAt: iso(o.createdAt),
          uhid: o.patient.uhid,
          patient: name(o.patient),
          study: o.procedureName,
          modality: o.modality,
          urgency: o.urgency,
          status: o.status,
          reportedAt: iso(o.reportedAt),
          tatMinutes: minutesBetween(o.createdAt, o.reportedAt ?? (variant === 'pending' ? now : null)),
          _href: `/radiology`,
        })
      );
    },
  },
  {
    code: 'stock-status',
    title: 'Pharmacy stock: reorder and expiry',
    group: 'Pharmacy',
    description: 'Medicines below reorder level, batches expiring within 90 days, and expired stock still on the shelf.',
    access: 'STOCK',
    snapshot: true,
    variants: { reorder: 'Below reorder level', 'near-expiry': 'Expiring within 90 days', expired: 'Expired, still in stock' },
    async run(_range, variant, limit) {
      const now = new Date();
      if (variant === 'reorder' || !variant) {
        const meds = await prisma.medicineMaster.findMany({
          where: { isActive: true, reorderLevel: { gt: 0 } },
          include: { stockBatches: { where: { quantityOnHand: { gt: 0 }, expiryDate: { gt: now } }, select: { quantityOnHand: true } } },
          orderBy: { genericName: 'asc' },
        });
        const low = meds
          .map((m) => ({ m, qty: m.stockBatches.reduce((s, b) => s + b.quantityOnHand, 0) }))
          .filter((x) => x.qty < x.m.reorderLevel);
        return result(
          [
            { key: 'code', label: 'Code' },
            { key: 'medicine', label: 'Medicine' },
            { key: 'inStock', label: 'Usable stock', type: 'number' },
            { key: 'reorderLevel', label: 'Reorder level', type: 'number' },
            { key: 'shortBy', label: 'Short by', type: 'number' },
          ],
          low,
          limit,
          ({ m, qty }) => ({
            code: m.code,
            medicine: `${m.genericName}${m.brandName ? ` (${m.brandName})` : ''} ${m.strength}`,
            inStock: qty,
            reorderLevel: m.reorderLevel,
            shortBy: m.reorderLevel - qty,
            _href: '/pharmacy',
          })
        );
      }
      const in90 = new Date(now.getTime() + 90 * 86400000);
      const batches = await prisma.stockBatch.findMany({
        where: { quantityOnHand: { gt: 0 }, expiryDate: variant === 'expired' ? { lte: now } : { gt: now, lte: in90 } },
        include: { medicine: { select: { code: true, genericName: true, brandName: true, strength: true } } },
        orderBy: { expiryDate: 'asc' },
      });
      return result(
        [
          { key: 'medicine', label: 'Medicine' },
          { key: 'batch', label: 'Batch' },
          { key: 'expiry', label: 'Expiry', type: 'date' },
          { key: 'daysLeft', label: 'Days left', type: 'number' },
          { key: 'quantity', label: 'Quantity', type: 'number' },
          { key: 'value', label: 'Value at cost', type: 'money' },
        ],
        batches,
        limit,
        (b) => ({
          medicine: `${b.medicine.genericName}${b.medicine.brandName ? ` (${b.medicine.brandName})` : ''} ${b.medicine.strength}`,
          batch: b.batchNumber,
          expiry: b.expiryDate.toISOString().slice(0, 10),
          daysLeft: Math.ceil((b.expiryDate.getTime() - now.getTime()) / 86400000),
          quantity: b.quantityOnHand,
          value: money(dec(b.purchasePrice) * b.quantityOnHand),
          _href: '/pharmacy',
        })
      );
    },
  },
  {
    code: 'ot-register',
    title: 'Operation theatre register',
    group: 'Clinical',
    description: 'Operations in the period with theatre, surgeon, anaesthesia, timings and outcome.',
    access: 'PATIENT',
    variants: { done: 'Operations performed', cancelled: 'Cancelled', booked: 'Booked for the period' },
    async run(range, variant, limit) {
      const r = instants(range);
      const where: Prisma.SurgeryWhereInput =
        variant === 'cancelled' ? { status: 'CANCELLED', cancelledAt: r } : variant === 'booked' ? { scheduledStart: r } : { outOfRoomAt: r };
      const rows = await prisma.surgery.findMany({
        where,
        orderBy: { scheduledStart: 'asc' },
        take: limit + 1,
        include: { patient: { select: patientSelect }, theatre: { select: { code: true } } },
      });
      const users = await prisma.user.findMany({
        where: { id: { in: [...new Set(rows.flatMap((s) => [s.surgeonId, s.anaesthetistId].filter(Boolean) as string[]))] } },
        select: { id: true, fullName: true },
      });
      const who = (id: string | null) => (id ? users.find((u) => u.id === id)?.fullName ?? id : null);
      return result(
        [
          { key: 'surgery', label: 'Surgery' },
          { key: 'scheduled', label: 'Scheduled', type: 'datetime' },
          { key: 'theatre', label: 'Theatre' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'procedure', label: 'Procedure' },
          { key: 'priority', label: 'Priority' },
          { key: 'surgeon', label: 'Surgeon' },
          { key: 'anaesthetist', label: 'Anaesthetist' },
          { key: 'anaesthesia', label: 'Anaesthesia' },
          { key: 'inRoom', label: 'In room', type: 'datetime' },
          { key: 'lateStartMinutes', label: 'Late start (min)', type: 'number' },
          { key: 'durationMinutes', label: 'Incision to closure (min)', type: 'number' },
          { key: 'status', label: 'Status' },
          { key: 'note', label: 'Cancel reason / destination' },
        ],
        rows,
        limit,
        (s) => ({
          surgery: s.surgeryNumber,
          scheduled: iso(s.scheduledStart),
          theatre: s.theatre.code,
          uhid: s.patient.uhid,
          patient: name(s.patient),
          procedure: `${s.procedureName}${s.side !== 'NA' ? ` (${s.side.toLowerCase()})` : ''}`,
          priority: s.priority,
          surgeon: who(s.surgeonId),
          anaesthetist: who(s.anaesthetistId),
          anaesthesia: s.anaesthesiaType ?? s.plannedAnaesthesia,
          inRoom: iso(s.inRoomAt),
          lateStartMinutes: s.inRoomAt ? Math.max(0, minutesBetween(s.scheduledStart, s.inRoomAt) ?? 0) : null,
          durationMinutes: minutesBetween(s.incisionAt, s.closureAt),
          status: s.status,
          note: s.cancelReason ?? s.destination,
          _href: `/ot/${s.id}`,
        })
      );
    },
  },
  {
    code: 'collections',
    title: 'Collections register',
    group: 'Finance',
    description: 'Every receipt and refund in the period (deposits included), with method and cashier.',
    access: 'FINANCE',
    async run(range, _v, limit) {
      const r = instants(range);
      const [tx, deposits] = await Promise.all([
        prisma.paymentTransaction.findMany({
          where: { paidAt: r, paymentMethod: { not: 'DEPOSIT' } },
          include: { invoice: { select: { invoiceNumber: true, id: true, patient: { select: patientSelect } } } },
        }),
        prisma.admissionDeposit.findMany({
          where: { collectedAt: r },
          include: { admission: { select: { admissionNumber: true, id: true, patient: { select: patientSelect } } } },
        }),
      ]);
      const users = await prisma.user.findMany({
        where: { id: { in: [...new Set([...tx.map((t) => t.collectedById), ...deposits.map((d) => d.collectedById)])] } },
        select: { id: true, fullName: true },
      });
      const items = [
        ...tx.map((t) => ({
          at: t.paidAt,
          row: {
            paidAt: iso(t.paidAt),
            receipt: t.receiptNumber,
            against: t.invoice.invoiceNumber,
            uhid: t.invoice.patient.uhid,
            patient: name(t.invoice.patient),
            type: t.type === 'REFUND' ? 'Refund' : 'Payment',
            method: t.paymentMethod.replace(/^REFUND_/, ''),
            amount: t.type === 'REFUND' ? -dec(t.amount) : dec(t.amount),
            cashier: users.find((u) => u.id === t.collectedById)?.fullName ?? t.collectedById,
            _href: `/billing?invoice=${t.invoice.id}`,
          } as Row,
        })),
        ...deposits.map((d) => ({
          at: d.collectedAt,
          row: {
            paidAt: iso(d.collectedAt),
            receipt: d.receiptNumber,
            against: d.admission.admissionNumber,
            uhid: d.admission.patient.uhid,
            patient: name(d.admission.patient),
            type: 'Deposit',
            method: d.method,
            amount: dec(d.amount),
            cashier: users.find((u) => u.id === d.collectedById)?.fullName ?? d.collectedById,
            _href: `/ipd/${d.admission.id}`,
          } as Row,
        })),
      ].sort((a, b) => a.at.getTime() - b.at.getTime());
      return result(
        [
          { key: 'paidAt', label: 'Date / time', type: 'datetime' },
          { key: 'receipt', label: 'Receipt' },
          { key: 'against', label: 'Bill / admission' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'type', label: 'Type' },
          { key: 'method', label: 'Method' },
          { key: 'amount', label: 'Amount', type: 'money' },
          { key: 'cashier', label: 'Cashier' },
        ],
        items,
        limit,
        (x) => x.row
      );
    },
  },
  {
    code: 'outstanding',
    title: 'Outstanding bills',
    group: 'Finance',
    description: 'Bills with a balance still due, oldest first, with age in days.',
    access: 'FINANCE',
    snapshot: true,
    async run(_range, _v, limit) {
      const rows = await prisma.invoice.findMany({
        where: { status: { notIn: ['CANCELLED', 'PAID'] } },
        orderBy: { createdAt: 'asc' },
        include: { patient: { select: patientSelect } },
      });
      const now = new Date();
      const due = rows
        .map((i) => ({ i, balance: money(dec(i.payableAmount) - (dec(i.paidAmount) - dec(i.refundedAmount))) }))
        .filter((x) => x.balance > 0);
      return result(
        [
          { key: 'invoice', label: 'Bill' },
          { key: 'raisedAt', label: 'Raised', type: 'datetime' },
          { key: 'ageDays', label: 'Age (days)', type: 'number' },
          { key: 'uhid', label: 'UHID' },
          { key: 'patient', label: 'Patient' },
          { key: 'scheme', label: 'Scheme' },
          { key: 'payable', label: 'Payable', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' },
          { key: 'balance', label: 'Balance due', type: 'money' },
        ],
        due,
        limit,
        ({ i, balance }) => ({
          invoice: i.invoiceNumber,
          raisedAt: iso(i.createdAt),
          ageDays: Math.floor((now.getTime() - i.createdAt.getTime()) / 86400000),
          uhid: i.patient.uhid,
          patient: name(i.patient),
          scheme: i.schemeCode,
          payable: dec(i.payableAmount),
          paid: money(dec(i.paidAmount) - dec(i.refundedAmount)),
          balance,
          _href: `/billing?invoice=${i.id}`,
        })
      );
    },
  },
  {
    code: 'bed-status',
    title: 'Bed status',
    group: 'Clinical',
    description: 'Every active bed with its current status and occupant.',
    access: 'PATIENT',
    snapshot: true,
    departmentFilter: true,
    variants: { all: 'All beds', cleaning: 'Awaiting cleaning', available: 'Available', occupied: 'Occupied' },
    async run(range, variant, limit) {
      const status = variant === 'cleaning' ? 'CLEANING' : variant === 'available' ? 'AVAILABLE' : variant === 'occupied' ? 'OCCUPIED' : undefined;
      const beds = await prisma.bed.findMany({
        where: {
          isActive: true,
          ...(status ? { status: status as never } : {}),
          ward: { isActive: true, ...(range.departmentId ? { departmentId: range.departmentId } : {}) },
        },
        include: {
          ward: { select: { name: true } },
          admissions: { where: { status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] } }, select: { id: true, admissionNumber: true, patient: { select: patientSelect } } },
        },
        orderBy: [{ ward: { name: 'asc' } }, { code: 'asc' }],
      });
      return result(
        [
          { key: 'ward', label: 'Ward' },
          { key: 'bed', label: 'Bed' },
          { key: 'type', label: 'Type' },
          { key: 'status', label: 'Status' },
          { key: 'since', label: 'Status since', type: 'datetime' },
          { key: 'patient', label: 'Patient' },
          { key: 'admission', label: 'Admission' },
        ],
        beds,
        limit,
        (b) => {
          const a = b.admissions[0];
          return {
            ward: b.ward.name,
            bed: b.name,
            type: b.bedType,
            status: b.status,
            since: iso(b.updatedAt),
            patient: a ? `${name(a.patient)} (${a.patient.uhid})` : null,
            admission: a?.admissionNumber ?? null,
            _href: a ? `/ipd/${a.id}` : '/ipd',
          };
        }
      );
    },
  },
];

const BY_CODE = new Map(DATASETS.map((d) => [d.code, d]));

/** Permission a dataset needs on top of REPORTS.VIEW / ANALYTICS.VIEW. */
export function datasetAllowed(auth: AuthContext, access: Access) {
  if (access === 'STOCK') return true;
  if (access === 'FINANCE') return hasPermission(auth, 'BILLING.READ') && hasPermission(auth, 'PATIENT.READ');
  return hasPermission(auth, 'PATIENT.READ');
}

const ACCESS_NOTE: Record<Access, string> = {
  PATIENT: 'Names patients; needs patient-record access.',
  FINANCE: 'Names patients and amounts; needs billing access.',
  STOCK: 'No patient data.',
};

function actor(auth: AuthContext) {
  return { id: auth.userId, type: 'USER' as const, department: auth.department || undefined };
}

export class ReportsService {
  catalogue(auth: AuthContext) {
    return DATASETS.map((d) => ({
      code: d.code,
      title: d.title,
      group: d.group,
      description: d.description,
      snapshot: !!d.snapshot,
      departmentFilter: !!d.departmentFilter,
      variants: d.variants ? Object.entries(d.variants).map(([value, label]) => ({ value, label })) : [],
      access: ACCESS_NOTE[d.access],
      allowed: datasetAllowed(auth, d.access),
    }));
  }

  definition(code: string) {
    const d = BY_CODE.get(code);
    if (!d) throw new NotFoundError('Report not found');
    return d;
  }

  /**
   * Runs a dataset after checking the caller may see it. Every run that lists patients is
   * audited, with the purpose (report view, export, or dashboard drill-down).
   */
  async run(
    auth: AuthContext,
    code: string,
    range: Range,
    variant: string | undefined,
    purpose: 'REPORT_VIEWED' | 'REPORT_EXPORTED' | 'ANALYTICS_DRILLDOWN',
    requestId?: string
  ) {
    const d = this.definition(code);
    if (!datasetAllowed(auth, d.access)) {
      throw new ForbiddenError(d.access === 'FINANCE' ? 'This report needs billing access' : 'This report lists patients and needs patient-record access');
    }
    if (variant && d.variants && !(variant in d.variants)) throw new ValidationError('Unknown report option');
    if (variant && !d.variants) throw new ValidationError('This report has no options');
    const v = variant ?? (d.variants ? Object.keys(d.variants)[0] : undefined);
    const limit = purpose === 'REPORT_EXPORTED' ? EXPORT_LIMIT : PREVIEW_LIMIT;
    const out = await d.run(range, v, limit);
    if (d.access !== 'STOCK' || purpose === 'REPORT_EXPORTED') {
      await auditService.logEvent({
        actor: actor(auth),
        action: purpose,
        resource: 'Report',
        resourceId: code,
        requestId: requestId || 'reports',
        metadata: { variant: v ?? null, from: d.snapshot ? null : range.from, to: d.snapshot ? null : range.to, departmentId: range.departmentId ?? null, rows: out.rows.length },
      });
    }
    return {
      code: d.code,
      title: d.title,
      variant: v ?? null,
      variantLabel: v && d.variants ? d.variants[v] : null,
      range: d.snapshot ? null : { from: range.from, to: range.to },
      departmentId: d.departmentFilter ? range.departmentId ?? null : null,
      snapshot: !!d.snapshot,
      generatedAt: new Date().toISOString(),
      ...out,
    };
  }
}

/** CSV with a BOM (opens correctly in Excel) and spreadsheet-formula neutralising. */
export function toCsv(columns: Column[], rows: Row[]) {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => cell(c.label)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => cell(r[c.key])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export const reportsService = new ReportsService();
