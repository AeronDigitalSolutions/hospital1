import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ApiError } from '../../lib/api';
import { apiOrSaved } from '../../lib/useCached';
import { SyncNote } from '../../components/offline';
import type { Admission, DischargeSummary } from '../../lib/types';
import { Banner, Body, Button, Card, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { ADMISSION_STATUS, rupees } from '../../lib/format';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export default function AdmissionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [a, setA] = useState<Admission | null>(null);
  const [summary, setSummary] = useState<DischargeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ offline: boolean; savedAt: number | null }>({ offline: false, savedAt: null });

  const load = useCallback(async () => {
    try {
      const r = await apiOrSaved<Admission>(`/me/admissions/${id}`);
      const adm = r.data;
      setA(adm);
      setSaved({ offline: r.offline, savedAt: r.savedAt });
      if (adm.status === 'DISCHARGED') {
        setSummary(await apiOrSaved<DischargeSummary>(`/me/admissions/${id}/discharge-summary`).then((x) => x.data).catch(() => null));
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load this hospital stay');
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (!a) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;
  const st = ADMISSION_STATUS[a.status] ?? ADMISSION_STATUS.ADMITTED;
  const est = a.estimate;

  return (
    <Screen refreshing={false} onRefresh={load}>
      <SyncNote offline={saved.offline} savedAt={saved.savedAt} />
      {error && <Banner>{error}</Banner>}
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.text, flex: 1 }}>{a.ward.name}</Text>
          <StatusPill label={st.label} tone={st.tone} />
        </View>
        <Row label="Bed" value={a.bed.name} />
        <Row label="Doctor" value={a.attendingDoctor?.name ?? a.admittingDoctor.name} />
        <Row label="Admitted on" value={day(a.admissionDate)} />
        {a.dischargeDate ? <Row label="Discharged on" value={day(a.dischargeDate)} /> : <Row label="Day of stay" value={a.lengthOfStayDays} />}
        <Row label="Admission no." value={a.admissionNumber} />
        {a.schemeCode && <Row label="Scheme" value={a.schemeCode} />}
      </Card>

      {a.status === 'DISCHARGE_INITIATED' && (
        <Banner kind="info">The doctor has started your discharge. The billing counter is preparing the final bill.</Banner>
      )}

      {est && (
        <>
          <Subtitle>{est.final ? 'Final bill' : 'Bill so far (estimate)'}</Subtitle>
          <Card>
            <Row label={est.final ? 'Bill total' : 'Estimated charges'} value={rupees(est.total)} />
            <Row label="Deposits paid" value={rupees(est.deposits)} />
            {!est.final && <Body muted style={{ marginTop: 6 }}>Bed charges, tests and medicines so far. The final bill may differ.</Body>}
            {est.invoiceId && <Button title="View final bill" variant="secondary" onPress={() => router.push(`/bill/${est.invoiceId}`)} />}
          </Card>
        </>
      )}

      {a.deposits.length > 0 && (
        <>
          <Subtitle>Deposits</Subtitle>
          <Card>
            {a.deposits.map((d) => (
              <Row key={d.receiptNumber} label={`${d.receiptNumber} · ${day(d.collectedAt)}`} value={rupees(d.amount)} />
            ))}
          </Card>
        </>
      )}

      {a.status === 'DISCHARGED' && (
        <>
          <Subtitle>Discharge summary</Subtitle>
          {!summary ? (
            <Card><Body muted>The discharge summary is not available yet.</Body></Card>
          ) : (
            <Card>
              <Text style={{ fontWeight: '700', color: colors.text }}>Diagnosis</Text>
              <Body>{summary.finalDiagnosis}</Body>
              <Text style={{ fontWeight: '700', color: colors.text, marginTop: 10 }}>Treatment in hospital</Text>
              <Body>{summary.clinicalCourse}</Body>
              {summary.proceduresDone ? (
                <>
                  <Text style={{ fontWeight: '700', color: colors.text, marginTop: 10 }}>Procedures</Text>
                  <Body>{summary.proceduresDone}</Body>
                </>
              ) : null}
              {summary.dischargeMedications.length > 0 && (
                <>
                  <Text style={{ fontWeight: '700', color: colors.text, marginTop: 10 }}>Medicines to take at home</Text>
                  {summary.dischargeMedications.map((m, i) => (
                    <View key={i} style={{ paddingVertical: 4 }}>
                      <Text style={{ color: colors.text, fontWeight: '600' }}>{m.medicineName} {m.dosage}</Text>
                      <Text style={{ color: colors.muted }}>
                        {m.frequency} for {m.durationDays} day{m.durationDays === 1 ? '' : 's'}{m.instructions ? ` · ${m.instructions}` : ''}
                      </Text>
                    </View>
                  ))}
                </>
              )}
              {(summary.followUpDate || summary.followUpAdvice) && (
                <>
                  <Text style={{ fontWeight: '700', color: colors.text, marginTop: 10 }}>Follow-up</Text>
                  {summary.followUpDate && <Body>{`Come back on ${day(summary.followUpDate)}`}</Body>}
                  {summary.followUpAdvice && <Body>{summary.followUpAdvice}</Body>}
                </>
              )}
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>
                {summary.summaryNumber}{summary.doctor ? ` · Dr ${summary.doctor}` : ''}
              </Text>
            </Card>
          )}
          {summary?.followUpDate && <Button title="Book follow-up visit" onPress={() => router.push('/book')} />}
        </>
      )}
    </Screen>
  );
}
