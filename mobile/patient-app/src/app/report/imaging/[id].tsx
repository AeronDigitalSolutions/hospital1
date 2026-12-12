import React, { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { api, ApiError } from '../../../lib/api';
import type { ImagingReport } from '../../../lib/types';
import { formatInstantDate } from '../../../lib/format';
import { Banner, Body, Card, Loading, Row, Screen, Subtitle } from '../../../components/ui';

export default function ImagingReportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [report, setReport] = useState<ImagingReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ImagingReport>(`/me/reports/imaging/${id}`)
      .then(setReport)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the report'));
  }, [id]);

  if (!report) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;
  return (
    <Screen>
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
