'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, todayLocal } from '../../lib/api';
import { ReportTable, downloadCsv, formatInr, formatNumber, reportQuery, rowCountNote, type ReportResult } from '../../lib/reports';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronRight, Download, Info, OctagonAlert, RefreshCw, X } from 'lucide-react';

type Unit = 'count' | 'percent' | 'minutes' | 'days' | 'inr';
interface Kpi {
  code: string;
  label: string;
  unit: Unit;
  value: number | null;
  status: 'good' | 'warn' | 'bad' | null;
  definition: string;
  snapshot: boolean;
  departmentFilter: boolean;
  drillDown: boolean;
}
interface WardRow {
  id: string;
  name: string;
  type: string;
  beds: number;
  occupied: number;
  available: number;
  cleaning: number;
  occupancy: number | null;
}
interface Overview {
  range: { from: string; to: string };
  departmentId: string | null;
  generatedAt: string;
  computeMs: number;
  freshness: string;
  sections: { key: string; title: string; kpis: Kpi[] }[];
  breakdowns: {
    erByAcuity: Record<string, number>;
    erByDisposition: Record<string, number>;
    dischargeTypes: Record<string, number>;
    wards: WardRow[];
    finance: { byMethod: { method: string; amount: number }[]; byService: { source: string; amount: number }[] } | null;
  };
}
interface TrendDay {
  date: string;
  opdSeen: number;
  admissions: number;
  discharges: number;
  erArrivals: number;
  netCollection?: number;
}
type Drill = ReportResult & { kpi: { code: string; label: string; definition: string } };

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00`);
  x.setDate(x.getDate() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const PRESETS: { key: string; label: string; range: () => [string, string] }[] = [
  { key: 'today', label: 'Today', range: () => [todayLocal(), todayLocal()] },
  { key: 'yesterday', label: 'Yesterday', range: () => [addDays(todayLocal(), -1), addDays(todayLocal(), -1)] },
  { key: '7d', label: 'Last 7 days', range: () => [addDays(todayLocal(), -6), todayLocal()] },
  { key: '30d', label: 'Last 30 days', range: () => [addDays(todayLocal(), -29), todayLocal()] },
  { key: 'month', label: 'This month', range: () => [`${todayLocal().slice(0, 8)}01`, todayLocal()] },
];

function formatKpi(v: number | null, unit: Unit) {
  if (v === null) return '—';
  switch (unit) {
    case 'percent':
      return `${v}%`;
    case 'minutes':
      return v >= 120 ? `${Math.floor(v / 60)} h ${Math.round(v % 60)} min` : `${Math.round(v)} min`;
    case 'days':
      return `${v} ${v === 1 ? 'day' : 'days'}`;
    case 'inr':
      return formatInr(v);
    default:
      return formatNumber(v);
  }
}

const STATUS = {
  good: { label: 'On target', cls: 'text-emerald-700', bar: 'bg-emerald-500', Icon: CheckCircle2 },
  warn: { label: 'Watch', cls: 'text-amber-700', bar: 'bg-amber-500', Icon: AlertTriangle },
  bad: { label: 'Needs action', cls: 'text-rose-700', bar: 'bg-rose-600', Icon: OctagonAlert },
} as const;

const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function CommandCentrePage() {
  const { apiFetch, hasPermission } = useAuth();
  const [preset, setPreset] = useState('today');
  const [from, setFrom] = useState(todayLocal());
  const [to, setTo] = useState(todayLocal());
  const [departmentId, setDepartmentId] = useState('');
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [data, setData] = useState<Overview | null>(null);
  const [trends, setTrends] = useState<TrendDay[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [drill, setDrill] = useState<{ kpi: Kpi; result: Drill | null; error: string | null } | null>(null);

  const query = useMemo(() => reportQuery({ from, to, departmentId: departmentId || undefined }), [from, to, departmentId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [o, t] = await Promise.all([
        apiJson<Overview>(apiFetch, `/analytics/overview${query}`),
        apiJson<{ days: TrendDay[] }>(apiFetch, `/analytics/trends${query}`),
      ]);
      setData(o);
      setTrends(t.days);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, query]);

  useEffect(() => {
    if (!hasPermission('ANALYTICS.VIEW')) return;
    load();
  }, [load, hasPermission]);
  useEffect(() => {
    if (!auto || !hasPermission('ANALYTICS.VIEW')) return;
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [auto, load, hasPermission]);
  useEffect(() => {
    if (hasPermission('ANALYTICS.VIEW')) apiJson<{ id: string; name: string }[]>(apiFetch, '/analytics/departments').then(setDepartments).catch(() => undefined);
  }, [apiFetch, hasPermission]);

  const openDrill = async (kpi: Kpi) => {
    setDrill({ kpi, result: null, error: null });
    try {
      const r = await apiJson<Drill>(apiFetch, `/analytics/drilldown/${kpi.code}${query}`);
      setDrill({ kpi, result: r, error: null });
    } catch (e: any) {
      setDrill({ kpi, result: null, error: e.message });
    }
  };

  if (!hasPermission('ANALYTICS.VIEW')) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to the command centre.</div>
      </ProtectedRoute>
    );
  }

  const rangeLabel = from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`;
  const deptName = departments.find((d) => d.id === departmentId)?.name;
  return (
    <ProtectedRoute>
      <PageContainer
        title="Command centre"
        subtitle="Live hospital performance. Every number has a written definition; open one to see the patients or items behind it."
        breadcrumbs={[{ label: 'Command centre', current: true }]}
        actions={
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        }
      >
        <div className="space-y-4">
          {/* Filters: one row above everything they control */}
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Period">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="radio"
                  aria-checked={preset === p.key}
                  onClick={() => {
                    const [f, t] = p.range();
                    setPreset(p.key);
                    setFrom(f);
                    setTo(t);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg text-sm border ${preset === p.key ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label className="text-sm text-slate-700 flex flex-col gap-1">
              From
              <input type="date" value={from} max={to} onChange={(e) => { setPreset('custom'); setFrom(e.target.value); }} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
            </label>
            <label className="text-sm text-slate-700 flex flex-col gap-1">
              To
              <input type="date" value={to} min={from} onChange={(e) => { setPreset('custom'); setTo(e.target.value); }} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
            </label>
            <label className="text-sm text-slate-700 flex flex-col gap-1">
              Department
              <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white max-w-[16rem]">
                <option value="">Whole hospital</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm text-slate-600 flex items-center gap-1.5 ml-auto">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Refresh every minute
            </label>
          </div>

          <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1" data-testid="freshness" aria-live="polite">
            <span className="inline-flex items-center gap-1">
              <span className={`w-2 h-2 rounded-full ${error ? 'bg-rose-500' : 'bg-emerald-500'}`} aria-hidden />
              {data ? `Live · updated ${new Date(data.generatedAt).toLocaleTimeString('en-IN', { hour12: false })}` : 'Loading…'}
            </span>
            {data && <span>{data.freshness}</span>}
            <span>Period: {rangeLabel}</span>
            {deptName && <span>Department: {deptName} (applies to measures marked “dept”)</span>}
          </div>

          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}

          {data?.sections.map((s) => (
            <section key={s.key} aria-labelledby={`sec-${s.key}`} className="space-y-2" data-testid={`section-${s.key}`}>
              <h2 id={`sec-${s.key}`} className="font-semibold text-slate-900">{s.title}</h2>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
                {s.kpis.map((k) => (
                  <KpiTile key={k.code} k={k} deptActive={!!departmentId} onDrill={() => openDrill(k)} />
                ))}
              </div>
            </section>
          ))}

          {data && trends && (
            <section aria-labelledby="sec-trends" className="space-y-2">
              <h2 id="sec-trends" className="font-semibold text-slate-900">Daily trend</h2>
              <Trends days={trends} />
            </section>
          )}

          {data && (
            <div className="grid lg:grid-cols-2 gap-4">
              <WardTable wards={data.breakdowns.wards} />
              <div className="space-y-4">
                <BarList title="Emergency arrivals by triage" unit="count" items={['RED', 'YELLOW', 'GREEN', 'UNTRIAGED'].filter((k) => data.breakdowns.erByAcuity[k]).map((k) => ({ label: k === 'UNTRIAGED' ? 'Not yet triaged' : k.charAt(0) + k.slice(1).toLowerCase(), value: data.breakdowns.erByAcuity[k] }))} />
                {data.breakdowns.finance && (
                  <>
                    <BarList title="Billed by service line" unit="inr" items={data.breakdowns.finance.byService.map((x) => ({ label: SOURCE_LABEL[x.source] ?? x.source, value: x.amount }))} />
                    <BarList title="Net collection by payment method" unit="inr" items={data.breakdowns.finance.byMethod.map((x) => ({ label: METHOD_LABEL[x.method] ?? x.method, value: x.amount }))} />
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {drill && <DrillDialog drill={drill} onClose={() => setDrill(null)} query={{ from, to, departmentId: departmentId || undefined }} />}
      </PageContainer>
    </ProtectedRoute>
  );
}

const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI',
  ONLINE: 'Online',
  ONLINE_MOCK: 'Online (test gateway)',
  CHEQUE: 'Cheque',
  NEFT: 'Bank transfer',
};

const SOURCE_LABEL: Record<string, string> = {
  CONSULTATION: 'Consultation',
  LAB: 'Laboratory',
  RADIOLOGY: 'Imaging',
  PHARMACY: 'Pharmacy',
  SERVICE: 'Services & procedures',
  BED: 'Bed charges',
};

function KpiTile({ k, deptActive, onDrill }: { k: Kpi; deptActive: boolean; onDrill: () => void }) {
  const st = k.status ? STATUS[k.status] : null;
  const body = (
    <>
      <div className="flex items-start justify-between gap-1 pr-5">
        <span className="text-xs text-slate-600 leading-tight">{k.label}</span>
        <span className="flex gap-1 shrink-0">
          {k.snapshot && <span className="text-[10px] px-1 rounded bg-slate-100 text-slate-600">now</span>}
          {deptActive && k.departmentFilter && <span className="text-[10px] px-1 rounded bg-indigo-50 text-indigo-700">dept</span>}
        </span>
      </div>
      <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1" data-testid={`kpi-${k.code}`}>{formatKpi(k.value, k.unit)}</div>
      <div className="flex items-center justify-between mt-auto pt-1 min-h-[1.25rem]">
        {st ? (
          <span className={`text-xs inline-flex items-center gap-1 ${st.cls}`}>
            <st.Icon className="w-3.5 h-3.5" aria-hidden /> {st.label}
          </span>
        ) : (
          <span />
        )}
        {k.drillDown && <ChevronRight className="w-4 h-4 text-slate-400" aria-hidden />}
      </div>
    </>
  );
  const cls = `relative h-full flex flex-col text-left bg-white border border-slate-200 rounded-xl p-3 pl-4 overflow-hidden ${k.drillDown ? 'hover:border-indigo-300 hover:shadow-sm cursor-pointer' : ''}`;
  return (
    <div className="relative h-full">
      {st && <span className={`absolute left-0 top-0 bottom-0 w-1 rounded-l-xl ${st.bar} z-10`} aria-hidden />}
      {k.drillDown ? (
        <button type="button" className={`${cls} w-full`} onClick={onDrill} aria-label={`${k.label}: ${formatKpi(k.value, k.unit)}${st ? `, ${st.label}` : ''}. Show the list`}>
          {body}
        </button>
      ) : (
        <div className={cls}>{body}</div>
      )}
      <details className="absolute top-2 right-2 z-20">
        <summary className="list-none cursor-pointer text-slate-400 hover:text-slate-700 bg-white rounded-full" aria-label={`What is “${k.label}”?`}>
          <Info className="w-3.5 h-3.5" />
        </summary>
        <div role="note" className="absolute right-0 mt-1 w-64 p-2 bg-slate-900 text-white text-xs rounded-lg shadow-lg">{k.definition}</div>
      </details>
    </div>
  );
}

function DrillDialog({ drill, onClose, query }: { drill: { kpi: Kpi; result: Drill | null; error: string | null }; onClose: () => void; query: { from: string; to: string; departmentId?: string } }) {
  const { apiFetch, hasPermission } = useAuth();
  const ref = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const r = drill.result;
  const params = r ? { from: r.range?.from, to: r.range?.to, departmentId: r.departmentId ?? undefined, variant: r.variant } : undefined;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end" onClick={onClose}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drill-title"
        className="bg-white w-full max-w-5xl h-full shadow-xl p-4 overflow-auto outline-none space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="drill-title" className="text-lg font-semibold text-slate-900">{drill.kpi.label}: {formatKpi(drill.kpi.value, drill.kpi.unit)}</h2>
            <p className="text-sm text-slate-600">{drill.kpi.definition}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-slate-100"><X className="w-5 h-5" /></button>
        </div>
        {drill.error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{drill.error}</div>}
        {!r && !drill.error && <p className="text-sm text-slate-500">Loading…</p>}
        {r && (
          <>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <span>{r.title}{r.variantLabel ? ` · ${r.variantLabel}` : ''}</span>
              <span>{rowCountNote(r)}</span>
              {hasPermission('REPORTS.VIEW') && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={async () => {
                    try {
                      const d = await downloadCsv(apiFetch, r.code, params!);
                      setNote(`Downloaded ${d.name}`);
                    } catch (e: any) {
                      setNote(e.message);
                    }
                  }}
                >
                  <Download className="w-3 h-3 mr-1" /> Download CSV
                </Button>
              )}
              {hasPermission('REPORTS.VIEW') && (
                <a className="text-indigo-700 hover:underline" href={reportsHref(r, query)}>
                  Open in reports
                </a>
              )}
              {note && <span role="status">{note}</span>}
            </div>
            <ReportTable result={r} caption={drill.kpi.label} />
          </>
        )}
      </div>
    </div>
  );
}

function reportsHref(r: Drill, query: { from: string; to: string; departmentId?: string }) {
  const q = new URLSearchParams(reportQuery({ ...(r.range ? query : { departmentId: query.departmentId }), variant: r.variant }).slice(1));
  q.set('report', r.code);
  return `/reports?${q.toString()}`;
}

// --- Trend small multiples: one measure per chart, each on its own axis --------------------

const SERIES: { key: keyof TrendDay; label: string; unit: Unit }[] = [
  { key: 'opdSeen', label: 'OPD patients seen', unit: 'count' },
  { key: 'admissions', label: 'Admissions', unit: 'count' },
  { key: 'discharges', label: 'Discharges', unit: 'count' },
  { key: 'erArrivals', label: 'Emergency arrivals', unit: 'count' },
  { key: 'netCollection', label: 'Net collection', unit: 'inr' },
];

function Trends({ days }: { days: TrendDay[] }) {
  const [table, setTable] = useState(false);
  const series = SERIES.filter((s) => days.length && days[0][s.key] !== undefined);
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <button type="button" className="text-xs text-indigo-700 hover:underline" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Show charts' : 'Show as table'}
        </button>
      </div>
      {table ? (
        <div className="border border-slate-200 rounded-lg overflow-auto bg-white" data-testid="trend-table">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Daily trend</caption>
            <thead className="bg-slate-50">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-semibold text-slate-600">Date</th>
                {series.map((s) => (
                  <th key={s.key} scope="col" className="px-3 py-2 text-right font-semibold text-slate-600">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date} className="odd:bg-white even:bg-slate-50/60">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal text-slate-700">{shortDate(d.date)}</th>
                  {series.map((s) => (
                    <td key={s.key} className="px-3 py-1.5 text-right tabular-nums">{formatKpi(d[s.key] as number, s.unit)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-2">
          {series.map((s) => (
            <MiniBars key={s.key} label={s.label} unit={s.unit} points={days.map((d) => ({ date: d.date, value: (d[s.key] as number) ?? 0 }))} />
          ))}
        </div>
      )}
    </div>
  );
}

function MiniBars({ label, unit, points }: { label: string; unit: Unit; points: { date: string; value: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 300;
  const H = 110;
  const top = 8;
  const max = Math.max(1, ...points.map((p) => p.value));
  const slot = W / points.length;
  const barW = Math.max(2, slot - 2); // 2px surface gap between bars
  const y = (v: number) => H - (Math.max(0, v) / max) * (H - top);
  const last = points[points.length - 1];
  const bar = (x: number, v: number) => {
    const yy = y(v);
    const h = H - yy;
    if (h <= 0) return '';
    const r = Math.min(4, barW / 2, h);
    // Rounded at the data end, square on the baseline.
    return `M${x},${H} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + barW - r} Q${x + barW},${yy} ${x + barW},${yy + r} V${H} Z`;
  };
  return (
    <figure className="bg-white border border-slate-200 rounded-xl p-3 relative" data-testid={`trend-${label}`}>
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-slate-600">{label}</span>
        <span className="text-sm font-semibold text-slate-900 tabular-nums">{formatKpi(last?.value ?? 0, unit)} <span className="text-[10px] font-normal text-slate-500">latest day</span></span>
      </figcaption>
      <div className="relative mt-2">
        <svg viewBox={`0 0 ${W} ${H + 1}`} className="w-full h-28 overflow-visible" role="img" aria-label={`${label}, daily, ${shortDate(points[0].date)} to ${shortDate(last.date)}; highest ${formatKpi(max, unit)}`}>
          <line x1={0} x2={W} y1={top} y2={top} stroke="#e2e8f0" strokeDasharray="2 3" />
          <line x1={0} x2={W} y1={H + 0.5} y2={H + 0.5} stroke="#cbd5e1" />
          {points.map((p, i) => (
            <g key={p.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent" />
              <path d={bar(i * slot + 1, p.value)} fill={hover === i ? '#3730a3' : '#4f46e5'} />
            </g>
          ))}
        </svg>
        <div className="absolute -top-1 left-0 text-[10px] text-slate-400 tabular-nums">{formatKpi(max, unit)}</div>
        {hover !== null && (
          <div
            role="tooltip"
            className="absolute -top-8 px-2 py-1 text-xs bg-slate-900 text-white rounded shadow pointer-events-none whitespace-nowrap"
            style={{ left: `${((hover + 0.5) / points.length) * 100}%`, transform: 'translateX(-50%)' }}
          >
            {shortDate(points[hover].date)}: <b>{formatKpi(points[hover].value, unit)}</b>
          </div>
        )}
      </div>
      <div className="flex justify-between text-[10px] text-slate-400 mt-1">
        <span>{shortDate(points[0].date)}</span>
        <span>{shortDate(last.date)}</span>
      </div>
    </figure>
  );
}

function WardTable({ wards }: { wards: WardRow[] }) {
  return (
    <section aria-labelledby="sec-wards" className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
      <h2 id="sec-wards" className="font-semibold text-slate-900">Bed occupancy by ward <span className="text-xs font-normal text-slate-500">now</span></h2>
      <table className="w-full text-sm" data-testid="ward-table">
        <thead>
          <tr className="text-xs text-slate-500">
            <th scope="col" className="text-left font-medium py-1">Ward</th>
            <th scope="col" className="text-right font-medium pl-3">Beds</th>
            <th scope="col" className="text-right font-medium pl-3">Occupied</th>
            <th scope="col" className="text-right font-medium pl-3">Free</th>
            <th scope="col" className="text-right font-medium pl-3">Cleaning</th>
            <th scope="col" className="text-left font-medium pl-3 w-[35%]">Occupancy</th>
          </tr>
        </thead>
        <tbody>
          {wards.map((w) => (
            <tr key={w.id} className="border-t border-slate-100">
              <th scope="row" className="text-left font-normal text-slate-800 py-1.5">{w.name}</th>
              <td className="text-right tabular-nums pl-3">{w.beds}</td>
              <td className="text-right tabular-nums pl-3">{w.occupied}</td>
              <td className="text-right tabular-nums pl-3">{w.available}</td>
              <td className="text-right tabular-nums pl-3">{w.cleaning}</td>
              <td className="pl-3">
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden>
                    <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${w.occupancy ?? 0}%` }} />
                  </div>
                  <span className="text-xs tabular-nums text-slate-700 w-10 text-right">{w.occupancy === null ? '—' : `${Math.round(w.occupancy)}%`}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function BarList({ title, items, unit }: { title: string; items: { label: string; value: number }[]; unit: Unit }) {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)));
  return (
    <section aria-label={title} className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
      <h2 className="font-semibold text-slate-900 text-sm">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing in this period.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((i) => (
            <li key={i.label} className="grid grid-cols-[9rem_1fr_6rem] items-center gap-2 text-sm">
              <span className="text-slate-700 truncate">{i.label}</span>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden>
                <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${(Math.max(0, i.value) / max) * 100}%` }} />
              </div>
              <span className="text-right tabular-nums text-slate-900">{formatKpi(i.value, unit)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
