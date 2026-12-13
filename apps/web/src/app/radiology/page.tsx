'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson, type RadiologyRow } from '../../lib/api';
import { AlertCircle, ExternalLink, ImageIcon, RefreshCw, Search } from 'lucide-react';

export default function RadiologyWorklistPage() {
  const { apiFetch, hasPermission } = useAuth();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<RadiologyRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canWrite = hasPermission('RADIOLOGY.WRITE');

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (status) q.set('status', status);
      if (search.trim()) q.set('search', search.trim());
      setRows(await apiJson<RadiologyRow[]>(apiFetch, `/radiology/worklist?${q}`));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, status, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const call = async (r: RadiologyRow, step: string, json: unknown, msg: string) => {
    setError(null);
    setNotice(null);
    try {
      const updated = await apiJson<RadiologyRow>(apiFetch, `/radiology/orders/${r.id}/${step}`, { method: 'POST', json });
      setRows((prev) => prev?.map((x) => (x.id === r.id ? updated : x)) ?? null);
      setNotice(msg);
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <ProtectedRoute requiredPermissions={['RADIOLOGY.READ']}>
      <PageContainer
        title="Radiology Worklist"
        subtitle="Schedule studies, start them on the modality, and report."
        breadcrumbs={[{ label: 'Radiology', current: true }]}
        actions={<Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh</Button>}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input aria-label="Search imaging orders" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order no., accession no., UHID, name" className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-sm" />
            </div>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="border border-slate-200 rounded-lg text-sm px-2 py-2">
              <option value="">Open</option>
              <option value="ORDERED">Ordered</option>
              <option value="SCHEDULED">Scheduled</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="REPORTED">Reported</option>
            </select>
          </div>
          {error && <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" /> {error}</div>}
          {notice && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">{notice}</div>}
          {rows?.length === 0 && <div className="p-6 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-xl">No studies.</div>}
          {rows?.map((r) => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-xl">
              <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} className="w-full flex flex-wrap justify-between items-center gap-2 p-4 text-left">
                <div>
                  <div className="font-semibold">{r.procedureName}</div>
                  <div className="text-xs text-slate-500">
                    {r.patient.name} · <span className="font-mono">{r.patient.uhid}</span> · {r.orderNumber}
                    {r.accessionNumber ? ` · ${r.accessionNumber}` : ''}
                    {r.scheduledAt ? ` · scheduled ${new Date(r.scheduledAt).toLocaleString()}` : ''}
                  </div>
                </div>
                <div className="flex gap-2">
                  {r.urgency !== 'ROUTINE' && <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">{r.urgency}</span>}
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100">{r.modality}</span>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100">{r.status.replace('_', ' ')}</span>
                </div>
              </button>
              {open === r.id && <StudyPanel r={r} canWrite={canWrite} onStep={call} />}
            </div>
          ))}
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}

function StudyPanel({ r, canWrite, onStep }: { r: RadiologyRow; canWrite: boolean; onStep: (r: RadiologyRow, step: string, json: unknown, msg: string) => void }) {
  const [when, setWhen] = useState('');
  const [findings, setFindings] = useState(r.findings ?? '');
  const [impression, setImpression] = useState(r.impression ?? '');
  return (
    <div className="border-t border-slate-100 p-4 space-y-3 text-sm">
      {r.clinicalNotes && <p className="text-slate-600">Clinical notes: {r.clinicalNotes}</p>}
      {canWrite && (r.status === 'ORDERED' || r.status === 'SCHEDULED') && (
        <div className="flex flex-wrap gap-2 items-end">
          <label>
            <span className="block text-xs font-semibold text-slate-600">Schedule for</span>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5" />
          </label>
          <Button size="sm" variant="outline" disabled={!when} onClick={() => onStep(r, 'schedule', { scheduledAt: new Date(when).toISOString() }, 'Study scheduled')}>Schedule</Button>
          <Button size="sm" variant="primary" onClick={() => onStep(r, 'start', {}, 'Study started; use the accession number on the modality')}>Start study</Button>
        </div>
      )}
      {r.status === 'IN_PROGRESS' && canWrite && (
        <div className="space-y-2">
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600">Findings</span>
            <textarea rows={5} value={findings} onChange={(e) => setFindings(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
          </label>
          <label className="block">
            <span className="block text-xs font-semibold text-slate-600">Impression</span>
            <textarea rows={2} value={impression} onChange={(e) => setImpression(e.target.value)} className="w-full border border-slate-200 rounded-lg px-3 py-2" />
          </label>
          <Button size="sm" variant="primary" onClick={() => onStep(r, 'report', { findings, impression }, 'Report signed and released')}>Sign report</Button>
        </div>
      )}
      {r.images && r.accessionNumber && (r.status === 'IN_PROGRESS' || r.status === 'REPORTED') && <ImagesRow r={r} onStep={onStep} />}
      {r.status === 'REPORTED' && (
        <div>
          <p className="whitespace-pre-wrap"><b>Findings:</b> {r.findings}</p>
          <p className="mt-1"><b>Impression:</b> {r.impression}</p>
          <p className="text-xs text-slate-500 mt-1">Reported {r.reportedAt && new Date(r.reportedAt).toLocaleString()}</p>
        </div>
      )}
    </div>
  );
}

/** Images in the PACS for this study: found automatically by accession number, or on request. */
function ImagesRow({ r, onStep }: { r: RadiologyRow; onStep: (r: RadiologyRow, step: string, json: unknown, msg: string) => void }) {
  const img = r.images!;
  if (!img.pacsConnected && !img.studyUid) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2" data-testid="pacs-images">
      <ImageIcon className="w-4 h-4 text-slate-500" aria-hidden />
      {img.studyUid ? (
        <span className="text-slate-700">
          Images in PACS{img.seriesCount ? ` · ${img.seriesCount} series` : ''}
          {img.instanceCount ? `, ${img.instanceCount} images` : ''}
        </span>
      ) : (
        <span className="text-slate-600">Images not found in the PACS yet (accession <span className="font-mono">{r.accessionNumber}</span>). They are checked automatically.</span>
      )}
      <div className="flex gap-2 ml-auto">
        {img.viewerUrl && (
          <a href={img.viewerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">
            View images <ExternalLink className="w-3 h-3" aria-hidden />
          </a>
        )}
        {img.pacsConnected && (
          <Button size="sm" variant="outline" onClick={() => onStep(r, 'images/lookup', {}, 'PACS checked')}>
            {img.studyUid ? 'Refresh' : 'Find images now'}
          </Button>
        )}
      </div>
    </div>
  );
}
