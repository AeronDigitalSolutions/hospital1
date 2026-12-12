import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import type { Appointment, QueueStatus } from '../../lib/types';
import { formatDate, formatTime, STATUS_LABEL } from '../../lib/format';
import { Banner, Body, Button, Card, Loading, Row, Screen, Subtitle, colors } from '../../components/ui';

export default function AppointmentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [appt, setAppt] = useState<Appointment | null>(null);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const a = await api<Appointment>(`/me/appointments/${id}`);
      setAppt(a);
      if (a.status === 'SCHEDULED' || a.status === 'CHECKED_IN' || a.status === 'IN_CONSULTATION') {
        setQueue(await api<QueueStatus>(`/me/appointments/${id}/queue`));
      } else {
        setQueue(null);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load the appointment');
    }
  }, [id]);

  useEffect(() => {
    load();
    // Live queue: refresh every 30 seconds while the screen is open.
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const cancel = () => {
    Alert.alert('Cancel appointment?', 'Your time slot will be released for other patients.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel appointment',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await api(`/me/appointments/${id}/cancel`, { method: 'POST', json: { reason: 'Cancelled by patient in app' } });
            await load();
          } catch (e) {
            setError(e instanceof ApiError ? e.message : 'Could not cancel');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  if (!appt) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;

  const upcoming = appt.status === 'SCHEDULED' && new Date(appt.slotStart).getTime() > Date.now();

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      <Card style={{ alignItems: 'center' }}>
        <Text style={{ color: colors.muted }}>Your token</Text>
        <Text style={{ fontSize: 56, fontWeight: '800', color: colors.primary }} accessibilityLabel={`Token ${appt.tokenNumber}`}>
          {appt.tokenNumber}
        </Text>
        <Text style={{ fontWeight: '600', color: colors.text }}>{STATUS_LABEL[appt.status]}</Text>
      </Card>

      {queue && (appt.status === 'CHECKED_IN' || appt.status === 'SCHEDULED') && (
        <Card style={{ backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }}>
          <Row label="Now serving" value={queue.nowServing ?? 'Not started'} />
          <Row label="Patients before you" value={queue.patientsAhead} />
          <Body muted style={{ marginTop: 6, fontSize: 13 }}>Updates every 30 seconds. Pull down on Home to refresh.</Body>
        </Card>
      )}
      {appt.status === 'IN_CONSULTATION' && <Banner kind="success">Please go to the doctor's room now.</Banner>}

      <Subtitle>Details</Subtitle>
      <Card>
        <Row label="Doctor" value={appt.doctor.name} />
        <Row label="Department" value={appt.doctor.departmentName} />
        <Row label="Room" value={appt.doctor.room} />
        <Row label="Date" value={formatDate(appt.date)} />
        <Row label="Time" value={formatTime(appt.time)} />
        <Row label="Booking no." value={appt.appointmentNumber} />
        <Row label="Reason" value={appt.reason} />
        {appt.cancelReason && <Row label="Cancelled" value={appt.cancelReason} />}
      </Card>

      {appt.status === 'SCHEDULED' && (
        <Banner kind="info">On the day, show your UHID or this booking number at the registration counter to check in.</Banner>
      )}
      {appt.status === 'COMPLETED' && appt.encounterId && (
        <Button title="View visit summary" onPress={() => router.push(`/visit/${appt.encounterId}`)} />
      )}
      {upcoming && <Button title="Cancel appointment" variant="danger" onPress={cancel} loading={busy} />}
    </Screen>
  );
}
