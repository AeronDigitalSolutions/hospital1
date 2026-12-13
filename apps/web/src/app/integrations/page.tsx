'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { useAuth } from '../../context/AuthContext';
import { PageContainer, Button } from '@chikitsaalye/ui';
import { apiJson } from '../../lib/api';
import { AbdmRegistryPanel } from '../../lib/abdm-registry';
import { IntegrationCards, MessageTable, ShareQueue, type IntegrationStatus } from '../../lib/integrations';
import { AlertTriangle, Play, RefreshCw } from 'lucide-react';

export default function IntegrationsPage() {
  const { apiFetch, hasPermission } = useAuth();
  const isAdmin = hasPermission('ADMIN.ACCESS');
  const canDesk = hasPermission('PATIENT.READ');
  const [tab, setTab] = useState<'queue' | 'console' | 'registry'>('queue');
  const [abdmOn, setAbdmOn] = useState<boolean | null>(null);
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [runNote, setRunNote] = useState<string | null>(null);

  useEffect(() => {
    apiJson<{ enabled: boolean }>(apiFetch, '/abdm/status')
      .then((s) => setAbdmOn(s.enabled))
      .catch(() => setAbdmOn(false));
  }, [apiFetch]);
  useEffect(() => {
    if (!canDesk && isAdmin) setTab('console');
  }, [canDesk, isAdmin]);

  const loadStatus = useCallback(async () => {
    if (!isAdmin) return;
    try {
      setStatus(await apiJson<IntegrationStatus>(apiFetch, '/integrations'));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [apiFetch, isAdmin]);
  useEffect(() => {
    if (tab === 'console') loadStatus();
  }, [tab, loadStatus, refreshKey]);

  const runNow = async () => {
    try {
      const r = await apiJson<{ handled: number }>(apiFetch, '/integrations/run', { method: 'POST' });
      setRunNote(r.handled ? `Sent ${r.handled} message${r.handled === 1 ? '' : 's'}` : 'Nothing was due');
      setRefreshKey((k) => k + 1);
    } catch (e: any) {
      setRunNote(e.message);
    }
  };

  if (!isAdmin && !canDesk) {
    return (
      <ProtectedRoute>
        <div role="alert" className="p-6 text-center text-sm text-slate-600">You do not have access to integrations.</div>
      </ProtectedRoute>
    );
  }

  return (
    <ProtectedRoute>
      <PageContainer
        title="ABDM & integrations"
        subtitle="ABHA Scan & Share at registration, records shared to patients' ABHA, and the PACS link."
        breadcrumbs={[{ label: 'ABDM & integrations', current: true }]}
        actions={
          tab === 'console' ? (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={runNow} title="Send whatever is due now">
                <Play className="w-3.5 h-3.5 mr-1.5" /> Send now
              </Button>
              <Button variant="outline" size="sm" onClick={() => setRefreshKey((k) => k + 1)}>
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Refresh
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-4">
          {canDesk && isAdmin && (
            <div role="tablist" aria-label="Sections" className="flex gap-1 border-b border-slate-200">
              {([['queue', 'Scan & Share queue'], ['console', 'Integration console'], ...(abdmOn ? ([['registry', 'ABDM registries']] as const) : [])] as const).map(([k, label]) => (
                <button
                  key={k}
                  role="tab"
                  type="button"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === k ? 'border-indigo-600 text-indigo-700 font-semibold' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {tab === 'queue' && canDesk && (
            abdmOn === false ? (
              <p className="p-6 text-center text-sm text-slate-600 bg-white border border-slate-200 rounded-xl">ABDM is not switched on for this hospital yet, so Scan &amp; Share is not available.</p>
            ) : (
              <ShareQueue apiFetch={apiFetch} canRegister={hasPermission('PATIENT.CREATE') && hasPermission('PATIENT.UPDATE')} />
            )
          )}

          {!canDesk && isAdmin && abdmOn && tab !== 'registry' && (
            <button type="button" onClick={() => setTab('registry')} className="text-sm text-blue-700 hover:underline">
              ABDM registries (bridge, HFR) →
            </button>
          )}

          {tab === 'registry' && isAdmin && abdmOn && <AbdmRegistryPanel apiFetch={apiFetch} />}

          {tab === 'console' && isAdmin && (
            <div className="space-y-4">
              {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
              {runNote && <p role="status" className="text-sm text-slate-700">{runNote}</p>}
              {status && !status.worker.enabled && (
                <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3 flex gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden /> The background sender is off on this server (INTEGRATION_WORKER=false). Messages are only sent with “Send now” or by another server.
                </p>
              )}
              {status && <IntegrationCards s={status} apiFetch={apiFetch} />}
              <MessageTable apiFetch={apiFetch} refreshKey={refreshKey} />
            </div>
          )}
        </div>
      </PageContainer>
    </ProtectedRoute>
  );
}
