import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useCached } from '../../../lib/useCached';
import { SyncNote } from '../../../components/offline';
import type { ImagingReport } from '../../../lib/types';
import { formatInstantDate } from '../../../lib/format';
import { Banner, Body, Card, Loading, Row, Screen, Subtitle } from '../../../components/ui';

export default function ImagingReportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useCached<ImagingReport>(id ? `/me/reports/imaging/${id}` : null);
  const { data: report, error } = q;

  if (!report) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;
  return (
    <Screen refreshing={false} onRefresh={q.refresh}>
      <SyncNote offline={q.offline} savedAt={q.savedAt} />
      <Card>
        <Row label="Study" value={report.procedureName} />
        <Row label="Order no." value={report.orderNumber} />
        <Row label="Ordered" value={formatInstantDate(report.createdAt)} />
        {report.scheduledAt && <Row label="Scheduled" value={new Date(report.scheduledAt).toLocaleString()} />}
        {report.reportedAt && <Row label="Reported" value={formatInstantDate(report.reportedAt)} />}
      </Card>
      {report.status !== 'REPORTED' ? (
        <Banner kind="info">The report is not ready yet. We will notify you when it is.</Banner>
      ) : (
        <>
          <Subtitle>Impression</Subtitle>
          <Card><Body>{report.impression}</Body></Card>
          <Subtitle>Findings</Subtitle>
          <Card><Body>{report.findings}</Body></Card>
        </>
      )}
    </Screen>
  );
}
