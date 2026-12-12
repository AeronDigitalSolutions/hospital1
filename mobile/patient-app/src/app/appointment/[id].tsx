import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import type { Appointment, PaymentStatus, QueueStatus } from '../../lib/types';
import * as WebBrowser from 'expo-web-browser';
import { formatDate, formatTime, STATUS_LABEL } from '../../lib/format';
import { Banner, Body, Button, Card, Loading, Row, Screen, Subtitle, colors } from '../../components/ui';

export default function AppointmentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [appt, setAppt] = useState<Appointment | null>(null);
  const [queue, setQueue] = useState<QueueStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payment, setPayment] = useState<PaymentStatus | null>(null);
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    try {
      const a = await api<Appointment>(`/me/appointments/${id}`);
      setAppt(a);
      api<PaymentStatus>(`/me/appointments/${id}/payment`).then(setPayment).catch(() => setPayment(null));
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

  /** Opens the gateway's secure page; the server learns the result from the gateway, then we re-check. */
  const pay = async () => {
    setError(null);
    setPaying(true);
    try {
      const start = await api<{ paymentUrl: string; returnUrl: string }>(`/me/appointments/${id}/payment`, { method: 'POST', json: {} });
      await WebBrowser.openAuthSessionAsync(start.paymentUrl, start.returnUrl);
      // The gateway's confirmation can take a few seconds to arrive.
      for (let i = 0; i < 6; i++) {
        const st = await api<PaymentStatus>(`/me/appointments/${id}/payment`);
        setPayment(st);
        if (st.status === 'PAID') break;
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Payment could not be started');
    } finally {
      setPaying(false);
    }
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

      {payment?.required && (
        <>
          <Subtitle>Consultation fee</Subtitle>
          <Card>
            <Row label="Amount" value={`₹${payment.amount}`} />
            <Row label="Status" value={payment.status === 'PAID' ? 'Paid' : 'Not paid'} />
            {payment.receiptNumber && <Row label="Receipt" value={payment.receiptNumber} />}
            {payment.status === 'UNPAID' && payment.onlinePaymentEnabled && (appt.status === 'SCHEDULED' || appt.status === 'CHECKED_IN') && (
              <Button title={`Pay ₹${payment.amount} online`} onPress={pay} loading={paying} />
            )}
            {payment.status === 'UNPAID' && !payment.onlinePaymentEnabled && <Body muted>Please pay at the hospital counter.</Body>}
          </Card>
        </>
      )}

      {appt.status === 'SCHEDULED' && (
        <Banner kind="info">On the day, show your UHID or this booking number at the registration counter to check in.</Banner>
      )}
      {appt.status === 'COMPLETED' && appt.encounterId && (
        <Button title="View visit summary" onPress={() => router.push(`/visit/${appt.encounterId}`)} />
      )}
      {upcoming && payment?.status !== 'PAID' && <Button title="Cancel appointment" variant="danger" onPress={cancel} loading={busy} />}
      {upcoming && payment?.status === 'PAID' && (
        <Body muted style={{ marginTop: 8 }}>To cancel a paid appointment and get a refund, please contact the hospital.</Body>
      )}
    </Screen>
  );
}
