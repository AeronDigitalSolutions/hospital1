'use client';

import React from 'react';
import Link from 'next/link';
import type { ApiFetch } from './api';

export interface ReportColumn {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'money' | 'datetime' | 'date';
}
export type ReportRow = Record<string, string | number | null> & { _href?: string | null };

export interface ReportResult {
  code: string;
  title: string;
  variant: string | null;
  variantLabel: string | null;
  range: { from: string; to: string } | null;
  departmentId: string | null;
  snapshot: boolean;
  generatedAt: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  truncated: boolean;
  total: number;
}

export interface ReportInfo {
  code: string;
  title: string;
  group: string;
  description: string;
  snapshot: boolean;
  departmentFilter: boolean;
  variants: { value: string; label: string }[];
  access: string;
  allowed: boolean;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat('en-IN');

export const formatInr = (v: number, exact = false) => (exact ? inr2 : inr).format(v);
export const formatNumber = (v: number) => num.format(v);

export function formatCell(v: string | number | null | undefined, type?: ReportColumn['type']) {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'money' && typeof v === 'number') return inr2.format(v);
  if (type === 'number' && typeof v === 'number') return num.format(v);
  if (type === 'datetime' && typeof v === 'string') {
    const d = new Date(v);
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  }
  if (type === 'date' && typeof v === 'string') {
    return new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  return String(v);
}

/** Query string for a report or drill-down: range is left out for current-state lists. */
export function reportQuery(p: { from?: string; to?: string; departmentId?: string; variant?: string | null; format?: string }) {
  const q = new URLSearchParams();
  if (p.from) q.set('from', p.from);
  if (p.to) q.set('to', p.to);
  if (p.departmentId) q.set('departmentId', p.departmentId);
  if (p.variant) q.set('variant', p.variant);
  if (p.format) q.set('format', p.format);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** Downloads a CSV through the authenticated fetch (a plain link would not carry the token). */
export async function downloadCsv(apiFetch: ApiFetch, code: string, params: Parameters<typeof reportQuery>[0]) {
  const res = await apiFetch(`/api/v1/reports/${code}${reportQuery({ ...params, format: 'csv' })}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error?.message || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `${code}.csv`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { name, rows: Number(res.headers.get('X-Report-Rows') || 0), truncated: res.headers.get('X-Report-Truncated') === 'true' };
}

export function ReportTable({ result, caption }: { result: ReportResult; caption?: string }) {
  if (result.rows.length === 0) {
    return <div className="p-6 text-center text-sm text-slate-500 border border-dashed border-slate-300 rounded-lg">Nothing to show for this selection.</div>;
  }
  const numeric = (c: ReportColumn) => c.type === 'number' || c.type === 'money';
  // The link to the record sits on the patient's name where there is one.
  const linkKey = result.columns.some((c) => c.key === 'patient') ? 'patient' : result.columns[0]?.key;
  return (
    <div className="border border-slate-200 rounded-lg overflow-auto max-h-[60vh]" data-testid="report-table">
      <table className="min-w-full text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="bg-slate-50 sticky top-0 z-10">
          <tr>
            {result.columns.map((c) => (
              <th key={c.key} scope="col" className={`px-3 py-2 font-semibold text-slate-600 whitespace-nowrap border-b border-slate-200 ${numeric(c) ? 'text-right' : 'text-left'}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((r, i) => (
            <tr key={i} className="odd:bg-white even:bg-slate-50/60 hover:bg-indigo-50/50">
              {result.columns.map((c) => {
                const text = formatCell(r[c.key], c.type);
                return (
                  <td key={c.key} className={`px-3 py-1.5 whitespace-nowrap text-slate-800 ${numeric(c) ? 'text-right tabular-nums' : ''}`}>
                    {c.key === linkKey && r._href && r[c.key] !== null ? (
                      <Link href={r._href} className="text-indigo-700 font-medium hover:underline">{text}</Link>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function rowCountNote(result: ReportResult) {
  return result.truncated
    ? `Showing the first ${formatNumber(result.rows.length)} rows. Download the CSV for the full list.`
    : `${formatNumber(result.total)} ${result.total === 1 ? 'row' : 'rows'}`;
}
