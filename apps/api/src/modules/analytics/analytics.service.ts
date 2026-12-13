import { prisma, Prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { hasPermission } from '@chikitsaalye/auth';
import type { AuthContext } from '@chikitsaalye/types';
import { NotFoundError, ForbiddenError } from '../../middleware/errors.js';
import { addDays, dateOnly, localDate } from '../../lib/facility-time.js';
import { icuService } from '../icu/icu.service.js';
import { instants, reportsService, datasetAllowed, type Range } from '../reports/reports.service.js';

/**
 * Command centre: hospital KPIs computed live from the operational tables.
 *
 * Every KPI has a written definition (the KPI dictionary below) so the numbers mean the same
 * thing to everyone. Aggregates need ANALYTICS.VIEW; the finance section also needs BILLING.READ.
 * Drill-downs list patients, so they additionally need patient-record access and are audited.
 */

type Unit = 'count' | 'percent' | 'minutes' | 'days' | 'inr';
type SectionKey = 'opd' | 'ipd' | 'er' | 'diagnostics' | 'pharmacy' | 'theatre' | 'finance';

interface KpiDef {
  code: string;
  section: SectionKey;
  label: string;
  unit: Unit;
  definition: string;
  /** Current state; ignores the date range. */
  snapshot?: boolean;
  /** Honour the department filter. */
  department?: boolean;
  /** Which way is good, and the threshold beyond which it is flagged. */
  target?: { better: 'lower' | 'higher'; warn: number; bad: number };
  drill?: { dataset: string; variant?: string };
}

const SECTIONS: Record<SectionKey, { title: string; needs?: string }> = {
  opd: { title: 'Outpatients' },
  ipd: { title: 'Inpatients & beds' },
  er: { title: 'Emergency' },
  diagnostics: { title: 'Laboratory & imaging' },
  pharmacy: { title: 'Pharmacy stock' },
  theatre: { title: 'Operation theatres & ICU' },
  finance: { title: 'Finance', needs: 'BILLING.READ' },
};

export const KPIS: KpiDef[] = [
  // Outpatients
  { code: 'opd.registrations', section: 'opd', label: 'New registrations', unit: 'count', definition: 'Patients given a new UHID in the period.', drill: { dataset: 'patients-registered' } },
  { code: 'opd.appointments', section: 'opd', label: 'OPD appointments', unit: 'count', department: true, definition: 'Appointments dated in the period, excluding cancelled ones.', drill: { dataset: 'opd-register', variant: 'all' } },
  { code: 'opd.seen', section: 'opd', label: 'Patients seen in OPD', unit: 'count', department: true, definition: 'Appointments in the period whose consultation was completed.', drill: { dataset: 'opd-register', variant: 'seen' } },
  { code: 'opd.noShowRate', section: 'opd', label: 'No-show rate', unit: 'percent', department: true, target: { better: 'lower', warn: 10, bad: 20 }, definition: 'No-shows as a share of closed appointments (seen + no-show) in the period.', drill: { dataset: 'opd-register', variant: 'no-show' } },
  { code: 'opd.waitMedian', section: 'opd', label: 'Median OPD wait', unit: 'minutes', department: true, target: { better: 'lower', warn: 30, bad: 60 }, definition: 'Median minutes from check-in to the start of consultation, for patients checked in during the period.' },
  // Inpatients
  { code: 'ipd.occupancy', section: 'ipd', label: 'Bed occupancy', unit: 'percent', snapshot: true, department: true, target: { better: 'lower', warn: 85, bad: 95 }, definition: 'Occupied beds as a share of active beds not under maintenance, right now.', drill: { dataset: 'bed-status', variant: 'occupied' } },
  { code: 'ipd.inpatients', section: 'ipd', label: 'Inpatients now', unit: 'count', snapshot: true, department: true, definition: 'Admissions currently in hospital (admitted or discharge in progress).', drill: { dataset: 'admission-register', variant: 'current' } },
  { code: 'ipd.admissions', section: 'ipd', label: 'Admissions', unit: 'count', department: true, definition: 'Admissions in the period, excluding cancelled ones.', drill: { dataset: 'admission-register', variant: 'admitted' } },
  { code: 'ipd.discharges', section: 'ipd', label: 'Discharges', unit: 'count', department: true, definition: 'Discharges completed in the period (all discharge types).', drill: { dataset: 'admission-register', variant: 'discharged' } },
  { code: 'ipd.alos', section: 'ipd', label: 'Average length of stay', unit: 'days', department: true, definition: 'Mean days from admission to discharge, for patients discharged in the period.' },
  { code: 'ipd.deaths', section: 'ipd', label: 'Inpatient deaths', unit: 'count', department: true, definition: 'Discharges in the period recorded as death.', drill: { dataset: 'admission-register', variant: 'deaths' } },
  { code: 'ipd.cleaning', section: 'ipd', label: 'Beds awaiting cleaning', unit: 'count', snapshot: true, department: true, target: { better: 'lower', warn: 3, bad: 6 }, definition: 'Beds vacated and not yet released back to available, right now.', drill: { dataset: 'bed-status', variant: 'cleaning' } },
  // Emergency
  { code: 'er.arrivals', section: 'er', label: 'Emergency arrivals', unit: 'count', definition: 'Patients registered in the emergency department in the period.', drill: { dataset: 'er-register', variant: 'all' } },
  { code: 'er.red', section: 'er', label: 'Red (immediate) cases', unit: 'count', definition: 'Arrivals in the period triaged Red.', drill: { dataset: 'er-register', variant: 'red' } },
  { code: 'er.doorToDoctor', section: 'er', label: 'Median door-to-doctor', unit: 'minutes', target: { better: 'lower', warn: 15, bad: 30 }, definition: 'Median minutes from arrival to first doctor contact, for arrivals in the period.' },
  { code: 'er.admitRate', section: 'er', label: 'Admission rate', unit: 'percent', definition: 'Emergency cases admitted, as a share of cases with an outcome recorded in the period.', drill: { dataset: 'er-register', variant: 'admitted' } },
  { code: 'er.lamaRate', section: 'er', label: 'Left against advice / absconded', unit: 'percent', target: { better: 'lower', warn: 3, bad: 6 }, definition: 'LAMA and absconded cases as a share of cases with an outcome recorded in the period.', drill: { dataset: 'er-register', variant: 'lama' } },
  { code: 'er.onBoard', section: 'er', label: 'In department now', unit: 'count', snapshot: true, definition: 'Emergency cases without an outcome yet, right now.' },
  // Diagnostics
  { code: 'lab.tests', section: 'diagnostics', label: 'Lab tests ordered', unit: 'count', definition: 'Test lines on laboratory orders placed in the period, excluding cancelled tests.' },
  { code: 'lab.tatMedian', section: 'diagnostics', label: 'Median lab turnaround', unit: 'minutes', target: { better: 'lower', warn: 240, bad: 480 }, definition: 'Median minutes from order to verified result, for tests verified in the period.', drill: { dataset: 'lab-tat', variant: 'verified' } },
  { code: 'lab.tatBreach', section: 'diagnostics', label: 'Lab tests over target time', unit: 'percent', target: { better: 'lower', warn: 10, bad: 25 }, definition: "Tests verified in the period later than the test's target turnaround, as a share of those with a target.", drill: { dataset: 'lab-tat', variant: 'breached' } },
  { code: 'lab.pending', section: 'diagnostics', label: 'Lab tests pending', unit: 'count', snapshot: true, definition: 'Tests not yet verified (awaiting sample, result or verification), right now.', drill: { dataset: 'lab-tat', variant: 'pending' } },
  { code: 'lab.critical', section: 'diagnostics', label: 'Critical results', unit: 'count', definition: 'Tests verified in the period with at least one critical value.', drill: { dataset: 'lab-tat', variant: 'critical' } },
  { code: 'rad.studies', section: 'diagnostics', label: 'Imaging studies ordered', unit: 'count', definition: 'Imaging orders placed in the period, excluding cancelled ones.' },
  { code: 'rad.tatMedian', section: 'diagnostics', label: 'Median imaging turnaround', unit: 'minutes', target: { better: 'lower', warn: 360, bad: 720 }, definition: 'Median minutes from order to signed report, for studies reported in the period.', drill: { dataset: 'radiology-tat', variant: 'reported' } },
  { code: 'rad.pending', section: 'diagnostics', label: 'Imaging awaiting report', unit: 'count', snapshot: true, definition: 'Imaging orders not yet reported, right now.', drill: { dataset: 'radiology-tat', variant: 'pending' } },
  // Pharmacy
  { code: 'pharm.dispenses', section: 'pharmacy', label: 'Dispenses', unit: 'count', definition: 'Pharmacy dispenses in the period (OPD, ward and emergency).' },
  { code: 'pharm.belowReorder', section: 'pharmacy', label: 'Medicines below reorder level', unit: 'count', snapshot: true, target: { better: 'lower', warn: 1, bad: 5 }, definition: 'Active medicines whose usable (unexpired) stock is below the reorder level, right now.', drill: { dataset: 'stock-status', variant: 'reorder' } },
  { code: 'pharm.nearExpiry', section: 'pharmacy', label: 'Stock expiring in 90 days', unit: 'inr', snapshot: true, definition: 'Cost value of stock in batches expiring within 90 days, right now.', drill: { dataset: 'stock-status', variant: 'near-expiry' } },
  { code: 'pharm.expired', section: 'pharmacy', label: 'Expired stock on shelf', unit: 'count', snapshot: true, target: { better: 'lower', warn: 1, bad: 1 }, definition: 'Batches past expiry that still have quantity on hand (should be disposed of), right now.', drill: { dataset: 'stock-status', variant: 'expired' } },
  // Theatre & ICU
  { code: 'ot.done', section: 'theatre', label: 'Operations performed', unit: 'count', definition: 'Operations where the patient left theatre in the period.', drill: { dataset: 'ot-register', variant: 'done' } },
  { code: 'ot.cancelled', section: 'theatre', label: 'Operations cancelled', unit: 'count', target: { better: 'lower', warn: 1, bad: 3 }, definition: 'Booked operations cancelled in the period.', drill: { dataset: 'ot-register', variant: 'cancelled' } },
  { code: 'ot.onTime', section: 'theatre', label: 'On-time theatre starts', unit: 'percent', target: { better: 'higher', warn: 80, bad: 60 }, definition: 'Operations performed in the period where the patient entered theatre within 15 minutes of the booked start.' },
  { code: 'icu.occupancy', section: 'theatre', label: 'ICU occupancy', unit: 'percent', snapshot: true, target: { better: 'lower', warn: 85, bad: 100 }, definition: 'Occupied ICU beds as a share of ICU beds, right now.' },
  { code: 'icu.ventilated', section: 'theatre', label: 'Ventilated now', unit: 'count', snapshot: true, definition: 'ICU patients whose latest observation is on a ventilator, right now.' },
  { code: 'icu.highRisk', section: 'theatre', label: 'ICU NEWS2 high', unit: 'count', snapshot: true, definition: 'ICU patients whose latest NEWS2 score is in the high-risk band, right now.' },
  // Finance
  { code: 'fin.collected', section: 'finance', label: 'Net collection', unit: 'inr', definition: 'Payments and deposits received in the period, less refunds paid out.', drill: { dataset: 'collections' } },
  { code: 'fin.billed', section: 'finance', label: 'Gross billed', unit: 'inr', definition: 'Total of bills raised in the period before discounts, excluding cancelled bills.' },
  { code: 'fin.discounts', section: 'finance', label: 'Discounts given', unit: 'inr', definition: 'Discounts on bills raised in the period.' },
  { code: 'fin.scheme', section: 'finance', label: 'Scheme-covered amount', unit: 'inr', definition: 'Amount on bills raised in the period that a government scheme covers.' },
  { code: 'fin.outstanding', section: 'finance', label: 'Outstanding receivables', unit: 'inr', snapshot: true, definition: 'Balance still due on all open bills, right now.', drill: { dataset: 'outstanding' } },
];

const TZ = env.FACILITY_TIMEZONE;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
const money = (n: number) => Math.round(n * 100) / 100;

function status(def: KpiDef, value: number | null): 'good' | 'warn' | 'bad' | null {
  if (!def.target || value === null) return null;
  const { better, warn, bad } = def.target;
  if (better === 'lower') return value >= bad ? 'bad' : value >= warn ? 'warn' : 'good';
  return value <= bad ? 'bad' : value <= warn ? 'warn' : 'good';
}

async function median(sql: Prisma.Sql): Promise<number | null> {
  const r = await prisma.$queryRaw<{ m: number | null }[]>(sql);
  return round1(num(r[0]?.m));
}

/** Local day of a timestamp column, as YYYY-MM-DD. */
const localDay = (col: string) => Prisma.raw(`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${TZ.replace(/'/g, '')}', 'YYYY-MM-DD')`);

export class AnalyticsService {
  kpis() {
    return KPIS.map((k) => ({
      code: k.code,
      section: k.section,
      sectionTitle: SECTIONS[k.section].title,
      label: k.label,
      unit: k.unit,
      definition: k.definition,
      snapshot: !!k.snapshot,
      departmentFilter: !!k.department,
      target: k.target ?? null,
      drillDown: !!k.drill,
    }));
  }

  private sectionVisible(auth: AuthContext, key: SectionKey) {
    const needs = SECTIONS[key].needs;
    return !needs || hasPermission(auth, needs);
  }

  async overview(auth: AuthContext, range: Range) {
    const started = Date.now();
    const r = instants(range);
    const dept = range.departmentId;
    const apptWhere: Prisma.AppointmentWhereInput = {
      appointmentDate: { gte: dateOnly(range.from), lte: dateOnly(range.to) },
      ...(dept ? { departmentId: dept } : {}),
    };
    const admDept = dept ? { departmentId: dept } : {};
    const deptSql = dept ? Prisma.sql`AND "departmentId" = ${dept}` : Prisma.empty;
    const now = new Date();
    const in90 = new Date(now.getTime() + 90 * 86400000);
    const v: Record<string, number | null> = {};

    // ---- Outpatients
    const [registrations, apptGroups, wait] = await Promise.all([
      prisma.patient.count({ where: { createdAt: r, deletedAt: null } }),
      prisma.appointment.groupBy({ by: ['status'], where: apptWhere, _count: { _all: true } }),
      median(Prisma.sql`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("consultationStartedAt" - "checkedInAt")) / 60) AS m
        FROM appointments WHERE "checkedInAt" >= ${r.gte} AND "checkedInAt" < ${r.lt} AND "consultationStartedAt" IS NOT NULL ${deptSql}`),
    ]);
    const byStatus = Object.fromEntries(apptGroups.map((g) => [g.status, g._count._all])) as Record<string, number>;
    v['opd.registrations'] = registrations;
    v['opd.appointments'] = Object.entries(byStatus).filter(([s]) => s !== 'CANCELLED').reduce((a, [, n]) => a + n, 0);
    v['opd.seen'] = byStatus.COMPLETED ?? 0;
    v['opd.noShowRate'] = pct(byStatus.NO_SHOW ?? 0, (byStatus.NO_SHOW ?? 0) + (byStatus.COMPLETED ?? 0));
    v['opd.waitMedian'] = wait;

    // ---- Inpatients
    const bedWhere: Prisma.BedWhereInput = { isActive: true, ward: { isActive: true, ...(dept ? { departmentId: dept } : {}) } };
    const [bedGroups, inpatients, admissions, discharged, deaths, wards] = await Promise.all([
      prisma.bed.groupBy({ by: ['status'], where: bedWhere, _count: { _all: true } }),
      prisma.admission.count({ where: { status: { in: ['ADMITTED', 'DISCHARGE_INITIATED'] }, ...admDept } }),
      prisma.admission.count({ where: { admissionDate: r, status: { not: 'CANCELLED' }, ...admDept } }),
      prisma.admission.findMany({ where: { status: 'DISCHARGED', dischargeDate: r, ...admDept }, select: { admissionDate: true, dischargeDate: true, dischargeType: true } }),
      prisma.admission.count({ where: { status: 'DISCHARGED', dischargeType: 'DEATH', dischargeDate: r, ...admDept } }),
      prisma.ward.findMany({
        where: { isActive: true, ...(dept ? { departmentId: dept } : {}) },
        select: { id: true, name: true, wardType: true, beds: { where: { isActive: true }, select: { status: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    const beds = Object.fromEntries(bedGroups.map((g) => [g.status, g._count._all])) as Record<string, number>;
    const usableBeds = Object.entries(beds).filter(([s]) => s !== 'MAINTENANCE').reduce((a, [, n]) => a + n, 0);
    v['ipd.occupancy'] = pct(beds.OCCUPIED ?? 0, usableBeds);
    v['ipd.inpatients'] = inpatients;
    v['ipd.admissions'] = admissions;
    v['ipd.discharges'] = discharged.length;
    v['ipd.alos'] = discharged.length
      ? round1(discharged.reduce((s, a) => s + ((a.dischargeDate as Date).getTime() - a.admissionDate.getTime()) / 86400000, 0) / discharged.length)
      : null;
    v['ipd.deaths'] = deaths;
    v['ipd.cleaning'] = beds.CLEANING ?? 0;

    // ---- Emergency
    const [erArrivals, erGroups, erDispositions, d2d, onBoard] = await Promise.all([
      prisma.emergencyCase.count({ where: { arrivalAt: r } }),
      prisma.emergencyCase.groupBy({ by: ['acuity'], where: { arrivalAt: r }, _count: { _all: true } }),
      prisma.emergencyCase.groupBy({ by: ['disposition'], where: { dispositionAt: r, disposition: { not: null } }, _count: { _all: true } }),
      median(Prisma.sql`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("seenAt" - "arrivalAt")) / 60) AS m
        FROM emergency_cases WHERE "arrivalAt" >= ${r.gte} AND "arrivalAt" < ${r.lt} AND "seenAt" IS NOT NULL`),
      prisma.emergencyCase.count({ where: { disposition: null } }),
    ]);
    const acuity = Object.fromEntries(erGroups.map((g) => [g.acuity ?? 'UNTRIAGED', g._count._all])) as Record<string, number>;
    const disp = Object.fromEntries(erDispositions.map((g) => [g.disposition as string, g._count._all])) as Record<string, number>;
    const dispTotal = Object.values(disp).reduce((a, n) => a + n, 0);
    v['er.arrivals'] = erArrivals;
    v['er.red'] = acuity.RED ?? 0;
    v['er.doorToDoctor'] = d2d;
    v['er.admitRate'] = pct(disp.ADMITTED ?? 0, dispTotal);
    v['er.lamaRate'] = pct((disp.LAMA ?? 0) + (disp.ABSCONDED ?? 0), dispTotal);
    v['er.onBoard'] = onBoard;

    // ---- Diagnostics
    const [labTests, labTat, labBreach, labPending, labCritical, radStudies, radTat, radPending] = await Promise.all([
      prisma.labOrderItem.count({ where: { status: { not: 'CANCELLED' }, labOrder: { createdAt: r } } }),
      median(Prisma.sql`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (i."verifiedAt" - o."createdAt")) / 60) AS m
        FROM lab_order_items i JOIN lab_orders o ON o.id = i."labOrderId"
        WHERE i.status = 'VERIFIED' AND i."verifiedAt" >= ${r.gte} AND i."verifiedAt" < ${r.lt}`),
      prisma.$queryRaw<{ late: bigint; total: bigint }[]>(Prisma.sql`SELECT
          count(*) FILTER (WHERE i."verifiedAt" - o."createdAt" > make_interval(hours => m."turnaroundHours")) AS late,
          count(*) AS total
        FROM lab_order_items i JOIN lab_orders o ON o.id = i."labOrderId" JOIN investigations_master m ON m.id = i."investigationId"
        WHERE i.status = 'VERIFIED' AND i."verifiedAt" >= ${r.gte} AND i."verifiedAt" < ${r.lt} AND m."turnaroundHours" > 0`),
      prisma.labOrderItem.count({ where: { status: { in: ['PENDING', 'COLLECTED', 'RESULTED'] }, labOrder: { status: { not: 'CANCELLED' } } } }),
      prisma.labOrderItem.count({ where: { verifiedAt: r, results: { some: { flag: { startsWith: 'CRITICAL' } } } } }),
      prisma.radiologyOrder.count({ where: { createdAt: r, status: { not: 'CANCELLED' } } }),
      median(Prisma.sql`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("reportedAt" - "createdAt")) / 60) AS m
        FROM radiology_orders WHERE status = 'REPORTED' AND "reportedAt" >= ${r.gte} AND "reportedAt" < ${r.lt}`),
      prisma.radiologyOrder.count({ where: { status: { notIn: ['REPORTED', 'CANCELLED'] } } }),
    ]);
    v['lab.tests'] = labTests;
    v['lab.tatMedian'] = labTat;
    v['lab.tatBreach'] = pct(Number(labBreach[0]?.late ?? 0), Number(labBreach[0]?.total ?? 0));
    v['lab.pending'] = labPending;
    v['lab.critical'] = labCritical;
    v['rad.studies'] = radStudies;
    v['rad.tatMedian'] = radTat;
    v['rad.pending'] = radPending;

    // ---- Pharmacy
    const [dispenses, lowStock, nearExpiry, expired] = await Promise.all([
      prisma.pharmacyDispense.count({ where: { dispensedAt: r } }),
      prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM medicines_master m
        WHERE m."isActive" AND m."reorderLevel" > 0 AND m."reorderLevel" > COALESCE(
          (SELECT sum(b."quantityOnHand") FROM stock_batches b WHERE b."medicineId" = m.id AND b."quantityOnHand" > 0 AND b."expiryDate" > ${now}), 0)`),
      prisma.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT COALESCE(sum("purchasePrice" * "quantityOnHand"), 0) AS v FROM stock_batches
        WHERE "quantityOnHand" > 0 AND "expiryDate" > ${now} AND "expiryDate" <= ${in90}`),
      prisma.stockBatch.count({ where: { quantityOnHand: { gt: 0 }, expiryDate: { lte: now } } }),
    ]);
    v['pharm.dispenses'] = dispenses;
    v['pharm.belowReorder'] = Number(lowStock[0]?.n ?? 0);
    v['pharm.nearExpiry'] = money(Number(nearExpiry[0]?.v ?? 0));
    v['pharm.expired'] = expired;

    // ---- Theatre & ICU
    const [otDone, otCancelled, icu] = await Promise.all([
      prisma.surgery.findMany({ where: { outOfRoomAt: r }, select: { scheduledStart: true, inRoomAt: true } }),
      prisma.surgery.count({ where: { status: 'CANCELLED', cancelledAt: r } }),
      icuService.board(),
    ]);
    v['ot.done'] = otDone.length;
    v['ot.cancelled'] = otCancelled;
    v['ot.onTime'] = pct(
      otDone.filter((s) => s.inRoomAt && s.inRoomAt.getTime() <= s.scheduledStart.getTime() + 15 * 60000).length,
      otDone.length
    );
    v['icu.occupancy'] = pct(icu.counts.occupied, icu.counts.beds);
    v['icu.ventilated'] = icu.counts.ventilated;
    v['icu.highRisk'] = icu.counts.highRisk;

    // ---- Finance (only computed for those allowed to see it)
    const showFinance = this.sectionVisible(auth, 'finance');
    let finance: { byMethod: { method: string; amount: number }[]; byService: { source: string; amount: number }[] } | null = null;
    if (showFinance) {
      const [tx, deposits, inv, open, bySource] = await Promise.all([
        prisma.paymentTransaction.groupBy({ by: ['type', 'paymentMethod'], where: { paidAt: r, paymentMethod: { not: 'DEPOSIT' } }, _sum: { amount: true } }),
        prisma.admissionDeposit.groupBy({ by: ['method'], where: { collectedAt: r }, _sum: { amount: true } }),
        prisma.invoice.aggregate({ where: { createdAt: r, status: { not: 'CANCELLED' } }, _sum: { totalAmount: true, discountAmount: true, schemeCoveredAmount: true } }),
        prisma.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT COALESCE(sum(GREATEST(0, "payableAmount" - ("paidAmount" - "refundedAmount"))), 0) AS v
          FROM invoices WHERE status NOT IN ('CANCELLED', 'PAID')`),
        prisma.$queryRaw<{ source: string; amount: unknown }[]>(Prisma.sql`SELECT it.source, sum(it."totalPrice") AS amount
          FROM invoice_items it JOIN invoices i ON i.id = it."invoiceId"
          WHERE i."createdAt" >= ${r.gte} AND i."createdAt" < ${r.lt} AND i.status <> 'CANCELLED'
          GROUP BY it.source ORDER BY amount DESC`),
      ]);
      const methods: Record<string, number> = {};
      let net = 0;
      for (const t of tx) {
        const amt = Number(t._sum.amount ?? 0) * (t.type === 'REFUND' ? -1 : 1);
        const m = t.paymentMethod.replace(/^REFUND_/, '');
        methods[m] = money((methods[m] ?? 0) + amt);
        net += amt;
      }
      for (const d of deposits) {
        const amt = Number(d._sum.amount ?? 0);
        methods[d.method] = money((methods[d.method] ?? 0) + amt);
        net += amt;
      }
      v['fin.collected'] = money(net);
      v['fin.billed'] = money(Number(inv._sum.totalAmount ?? 0));
      v['fin.discounts'] = money(Number(inv._sum.discountAmount ?? 0));
      v['fin.scheme'] = money(Number(inv._sum.schemeCoveredAmount ?? 0));
      v['fin.outstanding'] = money(Number(open[0]?.v ?? 0));
      finance = {
        byMethod: Object.entries(methods).map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
        byService: bySource.map((s) => ({ source: s.source, amount: money(Number(s.amount)) })),
      };
    }

    const canDrillPatients = hasPermission(auth, 'PATIENT.READ');
    const sections = (Object.keys(SECTIONS) as SectionKey[])
      .filter((key) => this.sectionVisible(auth, key))
      .map((key) => ({
        key,
        title: SECTIONS[key].title,
        kpis: KPIS.filter((k) => k.section === key).map((k) => {
          const drillAllowed = k.drill ? datasetAllowed(auth, reportsService.definition(k.drill.dataset).access) : false;
          return {
            code: k.code,
            label: k.label,
            unit: k.unit,
            value: v[k.code] ?? null,
            status: status(k, v[k.code] ?? null),
            definition: k.definition,
            snapshot: !!k.snapshot,
            departmentFilter: !!k.department,
            drillDown: !!k.drill && drillAllowed,
          };
        }),
      }));

    return {
      range: { from: range.from, to: range.to },
      departmentId: dept ?? null,
      generatedAt: new Date().toISOString(),
      computeMs: Date.now() - started,
      freshness: 'Live: computed from the operational database when requested',
      canDrillPatients,
      sections,
      breakdowns: {
        opdByStatus: byStatus,
        erByAcuity: acuity,
        erByDisposition: disp,
        dischargeTypes: discharged.reduce<Record<string, number>>((acc, a) => ((acc[a.dischargeType ?? 'NORMAL'] = (acc[a.dischargeType ?? 'NORMAL'] ?? 0) + 1), acc), {}),
        wards: wards.map((w) => {
          const count = (s: string) => w.beds.filter((b) => b.status === s).length;
          const usable = w.beds.filter((b) => b.status !== 'MAINTENANCE').length;
          return {
            id: w.id,
            name: w.name,
            type: w.wardType,
            beds: w.beds.length,
            occupied: count('OCCUPIED'),
            available: count('AVAILABLE'),
            cleaning: count('CLEANING'),
            occupancy: pct(count('OCCUPIED'), usable),
          };
        }),
        finance,
      },
    };
  }

  /** Daily series over the range (at least the last 14 days, so a one-day view still shows a trend). */
  async trends(auth: AuthContext, range: Range) {
    let from = range.from;
    if ((dateOnly(range.to).getTime() - dateOnly(from).getTime()) / 86400000 < 13) from = addDays(range.to, -13);
    const r = instants({ from, to: range.to });
    const dept = range.departmentId;
    const deptSql = dept ? Prisma.sql`AND "departmentId" = ${dept}` : Prisma.empty;
    const daily = async (sql: Prisma.Sql) => {
      const rows = await prisma.$queryRaw<{ d: string; n: unknown }[]>(sql);
      return new Map(rows.map((x) => [x.d, Number(x.n)]));
    };
    const [seen, admissions, discharges, er, collected, refunds, deposits] = await Promise.all([
      daily(Prisma.sql`SELECT to_char("appointmentDate", 'YYYY-MM-DD') AS d, count(*) AS n FROM appointments
        WHERE status = 'COMPLETED' AND "appointmentDate" >= ${dateOnly(from)} AND "appointmentDate" <= ${dateOnly(range.to)} ${deptSql} GROUP BY 1`),
      daily(Prisma.sql`SELECT ${localDay('"admissionDate"')} AS d, count(*) AS n FROM inpatient_admissions
        WHERE status <> 'CANCELLED' AND "admissionDate" >= ${r.gte} AND "admissionDate" < ${r.lt} ${deptSql} GROUP BY 1`),
      daily(Prisma.sql`SELECT ${localDay('"dischargeDate"')} AS d, count(*) AS n FROM inpatient_admissions
        WHERE status = 'DISCHARGED' AND "dischargeDate" >= ${r.gte} AND "dischargeDate" < ${r.lt} ${deptSql} GROUP BY 1`),
      daily(Prisma.sql`SELECT ${localDay('"arrivalAt"')} AS d, count(*) AS n FROM emergency_cases
        WHERE "arrivalAt" >= ${r.gte} AND "arrivalAt" < ${r.lt} GROUP BY 1`),
      this.sectionVisible(auth, 'finance')
        ? daily(Prisma.sql`SELECT ${localDay('"paidAt"')} AS d, sum(amount) AS n FROM payment_transactions
            WHERE type <> 'REFUND' AND "paymentMethod" <> 'DEPOSIT' AND "paidAt" >= ${r.gte} AND "paidAt" < ${r.lt} GROUP BY 1`)
        : null,
      this.sectionVisible(auth, 'finance')
        ? daily(Prisma.sql`SELECT ${localDay('"paidAt"')} AS d, sum(amount) AS n FROM payment_transactions
            WHERE type = 'REFUND' AND "paidAt" >= ${r.gte} AND "paidAt" < ${r.lt} GROUP BY 1`)
        : null,
      this.sectionVisible(auth, 'finance')
        ? daily(Prisma.sql`SELECT ${localDay('"collectedAt"')} AS d, sum(amount) AS n FROM admission_deposits
            WHERE "collectedAt" >= ${r.gte} AND "collectedAt" < ${r.lt} GROUP BY 1`)
        : null,
    ]);
    const days: string[] = [];
    for (let d = from; d <= range.to; d = addDays(d, 1)) days.push(d);
    return {
      from,
      to: range.to,
      days: days.map((d) => ({
        date: d,
        opdSeen: seen.get(d) ?? 0,
        admissions: admissions.get(d) ?? 0,
        discharges: discharges.get(d) ?? 0,
        erArrivals: er.get(d) ?? 0,
        ...(collected ? { netCollection: money((collected.get(d) ?? 0) + (deposits?.get(d) ?? 0) - (refunds?.get(d) ?? 0)) } : {}),
      })),
    };
  }

  async drilldown(auth: AuthContext, code: string, range: Range, requestId?: string) {
    const k = KPIS.find((x) => x.code === code);
    if (!k || !k.drill) throw new NotFoundError('No drill-down for this measure');
    if (!this.sectionVisible(auth, k.section)) throw new ForbiddenError('You do not have access to this measure');
    const out = await reportsService.run(auth, k.drill.dataset, range, k.drill.variant, 'ANALYTICS_DRILLDOWN', requestId);
    return { kpi: { code: k.code, label: k.label, definition: k.definition }, ...out };
  }

  async departments() {
    return prisma.department.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  today() {
    return localDate();
  }
}

export const analyticsService = new AnalyticsService();
