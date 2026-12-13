import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useCached } from '../../lib/useCached';
import { SyncNote } from '../../components/offline';
import type { ImagingReport, LabReport, Prescription, Visit } from '../../lib/types';
import { formatInstantDate, titleCase } from '../../lib/format';
import { Banner, Body, Card, Chip, Loading, Screen, StatusPill, colors } from '../../components/ui';

export default function Records() {
  const router = useRouter();
  const [tab, setTab] = useState<'reports' | 'visits' | 'prescriptions'>('reports');
  // Each list is saved on the phone, so records open with no signal (e.g. at a pharmacy).
  const v = useCached<Visit[]>('/me/visits');
  const p = useCached<Prescription[]>('/me/prescriptions');
  const r = useCached<{ lab: LabReport[]; imaging: ImagingReport[] }>('/me/reports');
  const visits = v.data;
  const rx = p.data;
  const reports = r.data;
  const error = v.error ?? p.error ?? r.error;
  const offline = v.offline || p.offline || r.offline;
  const savedAt = Math.min(...[v.savedAt, p.savedAt, r.savedAt].filter((x): x is number => x != null));

  return (
    <Screen refreshing={false} onRefresh={async () => { await Promise.all([v.refresh(), p.refresh(), r.refresh()]); }}>
      <SyncNote offline={offline} savedAt={Number.isFinite(savedAt) ? savedAt : null} />
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Chip label="Reports" selected={tab === 'reports'} onPress={() => setTab('reports')} />
        <Chip label="Visits" selected={tab === 'visits'} onPress={() => setTab('visits')} />
        <Chip label="Prescriptions" selected={tab === 'prescriptions'} onPress={() => setTab('prescriptions')} />
      </View>
      {error && <Banner>{error}</Banner>}
      {!visits && !error && <Loading />}

      {tab === 'reports' && reports && reports.lab.length + reports.imaging.length === 0 && (
        <Card>
          <Body muted>No lab or imaging reports yet.</Body>
        </Card>
      )}
      {tab === 'reports' &&
        reports?.lab.map((r) => {
          const ready = r.status === 'COMPLETED';
          return (
            <Card key={r.id} onPress={() => router.push(`/report/lab/${r.id}`)} accessibilityLabel={`Lab report ${r.orderNumber}, ${ready ? 'ready' : 'in progress'}`}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{r.items.map((i) => i.testName.replace(/\s*\(.*\)/, '')).join(', ')}</Text>
              <Body muted>{formatInstantDate(r.createdAt)} · {r.orderNumber}</Body>
              <View style={{ marginTop: 8, flexDirection: 'row', gap: 6 }}>
                <StatusPill label={ready ? 'Ready' : 'In progress'} tone={ready ? 'success' : 'info'} />
                {r.hasCritical && <StatusPill label="Needs attention" tone="danger" />}
              </View>
            </Card>
          );
        })}
      {tab === 'reports' &&
        reports?.imaging.map((r) => (
          <Card key={r.id} onPress={() => router.push(`/report/imaging/${r.id}`)} accessibilityLabel={`Imaging report ${r.procedureName}`}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{r.procedureName}</Text>
            <Body muted>{formatInstantDate(r.createdAt)} · {r.orderNumber}</Body>
            <View style={{ marginTop: 8 }}>
              <StatusPill label={r.status === 'REPORTED' ? 'Ready' : r.status === 'SCHEDULED' ? 'Scheduled' : 'In progress'} tone={r.status === 'REPORTED' ? 'success' : 'info'} />
            </View>
          </Card>
        ))}

      {tab === 'visits' &&
        visits?.map((v) => (
          <Card key={v.id} onPress={() => router.push(`/visit/${v.id}`)} accessibilityLabel={`${titleCase(v.type)} visit on ${formatInstantDate(v.date)}`}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{v.department}</Text>
            <Body muted>
              {formatInstantDate(v.date)} · {titleCase(v.type)}
              {v.doctorName ? ` · ${v.doctorName}` : ''}
            </Body>
            <Body style={{ marginTop: 4 }}>{v.reasonForVisit}</Body>
            <View style={{ marginTop: 8 }}>
              <StatusPill label={titleCase(v.status)} tone={v.status === 'COMPLETED' ? 'success' : 'info'} />
            </View>
          </Card>
        ))}
      {tab === 'visits' && visits?.length === 0 && (
        <Card>
          <Body muted>No visits yet.</Body>
        </Card>
      )}

      {tab === 'prescriptions' &&
        rx?.map((p) => (
          <Card key={p.id} onPress={() => router.push(`/visit/${p.encounterId}`)} accessibilityLabel={`Prescription ${p.prescriptionNumber}`}>
            <Text style={{ fontWeight: '700', color: colors.text }}>
              {formatInstantDate(p.createdAt)} · {p.prescriptionNumber}
            </Text>
            {p.items.map((i, idx) => (
              <Body key={idx}>
                • {i.medicineName} {i.dosage} — {i.frequency} for {i.durationDays} day{i.durationDays === 1 ? '' : 's'}
              </Body>
            ))}
          </Card>
        ))}
      {tab === 'prescriptions' && rx?.length === 0 && (
        <Card>
          <Body muted>No prescriptions yet.</Body>
        </Card>
      )}
    </Screen>
  );
}
