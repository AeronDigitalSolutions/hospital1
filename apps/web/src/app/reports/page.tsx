'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, todayLocal } from '../../lib/api';
import { ReportTable, downloadCsv, reportQuery, rowCountNote, type ReportInfo, type ReportResult } from '../../lib/reports';
import { AlertCircle, Download, FileText, Lock, Play } from 'lucide-react';

interface Department {
  id: string;
  name: string;
}

function readQuery() {
  if (typeof window === 'undefined') return {} as Record<string, string>;
  return Object.fromEntries(new URLSearchParams(window.location.search).entries());
}

export default function ReportsPage() {
  const { apiFetch, hasPermission } = useAuth();
  const [catalogue, setCatalogue] = useState<ReportInfo[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [variant, setVariant] = useState<string>('');
  const [from, setFrom] = useState(todayLocal());
  const [to, setTo] = useState(todayLocal());
  const [departmentId, setDepartmentId] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!hasPermission('REPORTS.VIEW')) return;
    apiJson<ReportInfo[]>(apiFetch, '/reports')
      .then((c) => {
        setCatalogue(c);
        const q = readQuery();
        const first = c.find((r) => r.code === q.report && r.allowed) ?? c.find((r) => r.allowed);
        if (first) {
          setCode(first.code);
          setVariant(q.variant && first.variants.some((v) => v.value === q.variant) ? q.variant : first.variants[0]?.value ?? '');
        }
        if (q.from) setFrom(q.from);
        if (q.to) setTo(q.to);
        if (q.departmentId) setDepartmentId(q.departmentId);
      })
      .catch((e) => setError(e.message));
    if (hasPermission('ANALYTICS.VIEW')) apiJson<Department[]>(apiFetch, '/analytics/departments').then(setDepartments).catch(() => undefined);
  }, [apiFetch, hasPermission]);

  const report = useMemo(() => catalogue.find((r) => r.code === code) ?? null, [catalogue, code]);
  const params = useMemo(
    () => ({
      from: report?.snapshot ? undefined : from,
      to: report?.snapshot ? undefined : to,
      departmentId: report?.departmentFilter && departmentId ? departmentId : undefined,
      variant: variant || undefined,
    }),
    [report, from, to, departmentId, variant]
  );

  const run = useCallback(async () => {
    if (!report) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setResult(await apiJson<ReportResult>(apiFetch, `/reports/${report.code}${reportQuery(params)}`));
      const q = new URLSearchParams(reportQuery(params).slice(1));
      q.set('report', report.code);
      window.history.replaceState(null, '', `/reports?${q.toString()}`);
    } catch (e: any) {
      setResult(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [apiFetch, report, params]);

  // Run the first report once the catalogue is in.
  useEffect(() => {
    if (report && !result && !busy && !error) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report]);

  const download = async () => {
    if (!report) return;
    setError(null);
    try {
      const d = await downloadCsv(apiFetch, report.code, params);
      setNotice(`Downloaded ${d.name} (${d.rows} rows${d.truncated ? ', limit reached: narrow the dates for the rest' : ''}).`);
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (!hasPermission('REPORTS.VIEW')) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to reports.</div>
      </ProtectedRoute>
    );
  }

  const groups = [...new Set(catalogue.map((r) => r.group))];
  return (
    <ProtectedRoute>
      <PageContainer
        title="Reports & registers"
        subtitle="Hospital registers and operational lists from live data. Every view and download is recorded in the audit log."
        breadcrumbs={[{ label: 'Reports', current: true }]}
      >
        <div className="grid lg:grid-cols-[18rem_1fr] gap-4">
          <nav aria-label="Reports" className="bg-white border border-slate-200 rounded-xl p-2 space-y-3 self-start">
            {groups.map((g) => (
              <div key={g}>
                <div className="px-2 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{g}</div>
                <ul>
                  {catalogue
                    .filter((r) => r.group === g)
                    .map((r) => (
                      <li key={r.code}>
                        <button
                          type="button"
                          disabled={!r.allowed}
                          aria-current={r.code === code ? 'page' : undefined}
                          title={r.allowed ? r.description : r.access}
                          onClick={() => {
                            setCode(r.code);
                            setVariant(r.variants[0]?.value ?? '');
                            setResult(null);
                            setError(null);
                            setNotice(null);
                          }}
                          className={`w-full text-left px-2 py-1.5 rounded-lg text-sm flex items-center gap-2 ${
                            r.code === code ? 'bg-indigo-50 text-indigo-800 font-semibold' : r.allowed ? 'text-slate-700 hover:bg-slate-50' : 'text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          {r.allowed ? <FileText className="w-3.5 h-3.5 shrink-0" /> : <Lock className="w-3.5 h-3.5 shrink-0" aria-label="No access" />}
                          {r.title}
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </nav>

          <section aria-label={report?.title ?? 'Report'} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 min-w-0">
            {report ? (
              <>
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">{report.title}</h2>
                  <p className="text-sm text-slate-600">{report.description}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{report.access}{report.snapshot ? ' Shows the current state; dates do not apply.' : ''}</p>
                </div>
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run();
                  }}
                >
                  {report.variants.length > 0 && (
                    <label className="text-sm text-slate-700 flex flex-col gap-1">
                      Show
                      <select value={variant} onChange={(e) => setVariant(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white">
                        {report.variants.map((v) => (
                          <option key={v.value} value={v.value}>{v.label}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!report.snapshot && (
                    <>
                      <label className="text-sm text-slate-700 flex flex-col gap-1">
                        From
                        <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
                      </label>
                      <label className="text-sm text-slate-700 flex flex-col gap-1">
                        To
                        <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm" />
                      </label>
                    </>
                  )}
                  {report.departmentFilter && departments.length > 0 && (
                    <label className="text-sm text-slate-700 flex flex-col gap-1">
                      Department
                      <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white max-w-[16rem]">
                        <option value="">All departments</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <Button type="submit" size="sm" disabled={busy}>
                    <Play className="w-3.5 h-3.5 mr-1.5" /> {busy ? 'Running…' : 'Run report'}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={download}>
                    <Download className="w-3.5 h-3.5 mr-1.5" /> Download CSV
                  </Button>
                </form>
                {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
                {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}
                {result && result.code === report.code && (
                  <div className="space-y-2">
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-3" data-testid="report-meta">
                      <span>{rowCountNote(result)}</span>
                      {result.range && <span>{result.range.from === result.range.to ? result.range.from : `${result.range.from} to ${result.range.to}`}</span>}
                      <span>Generated {new Date(result.generatedAt).toLocaleTimeString('en-IN', { hour12: false })}</span>
                    </div>
                    <ReportTable result={result} caption={report.title} />
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-500">{catalogue.length ? 'You do not have access to any report.' : 'Loading reports…'}</p>
            )}
          </section>
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}
