import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import type { VisitDetail } from '../../lib/types';
import { formatDate, formatInstantDate } from '../../lib/format';
import { Banner, Body, Card, Loading, Row, Screen, Subtitle, colors } from '../../components/ui';

export default function VisitSummary() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [visit, setVisit] = useState<VisitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<VisitDetail>(`/me/visits/${id}`)
      .then(setVisit)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the visit'));
  }, [id]);

  if (!visit) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;
  const v = visit.vitals[0];

  return (
    <Screen>
      <Card>
        <Row label="Date" value={formatInstantDate(visit.encounter.startTime)} />
        <Row label="Department" value={visit.encounter.department} />
        <Row label="Doctor" value={visit.encounter.doctor?.name} />
        <Row label="Visit no." value={visit.encounter.encounterNumber} />
        {visit.chiefComplaint && <Row label="Complaint" value={visit.chiefComplaint} />}
      </Card>

      {v && (
        <>
          <Subtitle>Vitals</Subtitle>
          <Card>
            <Row label="Blood pressure" value={v.bloodPressureSystolic ? `${v.bloodPressureSystolic}/${v.bloodPressureDiastolic} mmHg` : null} />
            <Row label="Pulse" value={v.heartRate ? `${v.heartRate} /min` : null} />
            <Row label="Temperature" value={v.temperature} />
            <Row label="SpO₂" value={v.spo2 ? `${v.spo2}%` : null} />
            <Row label="Weight" value={v.weightKg ? `${v.weightKg} kg` : null} />
            <Row label="BMI" value={v.bmi} />
          </Card>
        </>
      )}

      <Subtitle>Diagnosis</Subtitle>
      <Card>
        {visit.diagnoses.length === 0 && <Body muted>Not recorded yet.</Body>}
        {visit.diagnoses.map((d) => (
          <Body key={d.id}>
            • {d.name} <Text style={{ color: colors.muted }}>({d.icd10Code})</Text>
          </Body>
        ))}
      </Card>

      <Subtitle>Medicines</Subtitle>
      {visit.prescriptions.length === 0 && (
        <Card>
          <Body muted>No medicines prescribed.</Body>
        </Card>
      )}
      {visit.prescriptions.map((p) => (
        <Card key={p.id}>
          <Text style={{ fontWeight: '700', color: colors.text, marginBottom: 6 }}>{p.prescriptionNumber}</Text>
          {p.items.map((i, idx) => (
            <Body key={idx} style={{ marginBottom: 6 }}>
              • <Text style={{ fontWeight: '600' }}>{i.medicineName}</Text> {i.dosage} — {i.frequency}, {i.durationDays} day
              {i.durationDays === 1 ? '' : 's'}
              {i.instructions ? ` (${i.instructions})` : ''}
            </Body>
          ))}
          {p.notes && <Body muted>{p.notes}</Body>}
        </Card>
      ))}

      {(visit.advice || visit.followUpDate) && (
        <>
          <Subtitle>Advice</Subtitle>
          <Card>
            {visit.advice && <Body>{visit.advice}</Body>}
            {visit.followUpDate && <Body style={{ marginTop: 6, fontWeight: '600' }}>Follow-up: {formatDate(visit.followUpDate)}</Body>}
          </Card>
        </>
      )}
      <Body muted style={{ fontSize: 12, marginTop: 8 }}>
        This summary is for your information. Always follow the instructions given by your doctor.
      </Body>
    </Screen>
  );
}
