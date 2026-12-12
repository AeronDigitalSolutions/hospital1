import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { api, ApiError } from '../../../lib/api';
import type { LabReport } from '../../../lib/types';
import { formatInstantDate } from '../../../lib/format';
import { Banner, Body, Card, Loading, Screen, Subtitle, colors } from '../../../components/ui';

const FLAG: Record<string, { label: string; color: string }> = {
  NORMAL: { label: '', color: colors.text },
  LOW: { label: 'Low', color: colors.warning },
  HIGH: { label: 'High', color: colors.warning },
  ABNORMAL: { label: 'Abnormal', color: colors.warning },
  CRITICAL_LOW: { label: 'Very low', color: colors.danger },
  CRITICAL_HIGH: { label: 'Very high', color: colors.danger },
};

export default function LabReportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [report, setReport] = useState<LabReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<LabReport>(`/me/reports/lab/${id}`)
      .then(setReport)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the report'));
  }, [id]);

  if (!report) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;

  return (
    <Screen>
      <Body muted>
        {report.orderNumber} · ordered {formatInstantDate(report.createdAt)}
      </Body>
      {report.hasCritical && (
        <Banner kind="error">Some results need urgent attention. Your doctor has been informed. Please contact the hospital if you have not heard from them.</Banner>
      )}
      {report.items.map((item) => (
        <View key={item.id}>
          <Subtitle>{item.testName}</Subtitle>
          <Card>
            {item.status !== 'VERIFIED' ? (
              <Body muted>Result not ready yet.</Body>
            ) : (
              item.results.map((r) => {
                const f = FLAG[r.flag] || FLAG.NORMAL;
                return (
                  <View key={r.parameter} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={{ color: colors.text, fontSize: 15, flex: 1 }}>{r.parameter}</Text>
                      <Text style={{ color: f.color, fontSize: 15, fontWeight: '700' }}>
                        {r.value} {r.unit ?? ''}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                      <Text style={{ color: colors.muted, fontSize: 12 }}>{r.referenceRange ? `Normal: ${r.referenceRange}` : ''}</Text>
                      {f.label ? <Text style={{ color: f.color, fontSize: 12, fontWeight: '600' }}>{f.label}</Text> : null}
                    </View>
                  </View>
                );
              })
            )}
            {item.comment && <Body muted style={{ marginTop: 8 }}>{item.comment}</Body>}
          </Card>
        </View>
      ))}
      <Body muted style={{ fontSize: 12 }}>Discuss your results with your doctor. Normal ranges can differ between laboratories.</Body>
    </Screen>
  );
}
