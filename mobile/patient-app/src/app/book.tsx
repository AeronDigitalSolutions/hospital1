import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, ApiError, newIdempotencyKey } from '../lib/api';
import type { Appointment, Department, Doctor, Slot } from '../lib/types';
import { formatDate, formatTime, upcomingDates } from '../lib/format';
import { Banner, Body, Button, Card, Chip, Field, Loading, Screen, Subtitle, colors } from '../components/ui';

export default function Book() {
  const router = useRouter();
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [doctors, setDoctors] = useState<Doctor[] | null>(null);
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<{ onLeave: boolean; slots: Slot[] } | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const dates = upcomingDates(14);

  useEffect(() => {
    api<Department[]>('/me/departments').then(setDepartments).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!departmentId) return;
    setDoctors(null);
    setDoctor(null);
    api<Doctor[]>(`/me/doctors?departmentId=${encodeURIComponent(departmentId)}`).then(setDoctors).catch((e) => setError(e.message));
  }, [departmentId]);

  useEffect(() => {
    if (!doctor || !date) return;
    setSlots(null);
    setTime(null);
    api<{ onLeave: boolean; slots: Slot[] }>(`/me/availability?doctorId=${encodeURIComponent(doctor.id)}&date=${date}`)
      .then(setSlots)
      .catch((e) => setError(e.message));
  }, [doctor, date]);

  const confirm = async () => {
    setError(null);
    if (!doctor || !date || !time) return setError('Choose a doctor, date and time');
    if (reason.trim().length < 2) return setError('Briefly describe the reason for your visit');
    setSaving(true);
    try {
      const appt = await api<Appointment>('/me/appointments', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': idempotencyKey },
        json: { doctorId: doctor.id, date, time, reason: reason.trim() },
      });
      Alert.alert('Appointment booked', `Token ${appt.tokenNumber} with ${appt.doctor.name}\n${formatDate(appt.date)} at ${formatTime(appt.time)}`);
      router.replace(`/appointment/${appt.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Booking failed');
      if (doctor && date) {
        api<{ onLeave: boolean; slots: Slot[] }>(`/me/availability?doctorId=${doctor.id}&date=${date}`).then(setSlots).catch(() => {});
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}

      <Subtitle>1. Department</Subtitle>
      {!departments && <Loading />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {departments?.map((d) => (
          <Chip key={d.id} label={d.name} selected={departmentId === d.id} onPress={() => setDepartmentId(d.id)} />
        ))}
      </View>
      {departments?.length === 0 && <Body muted>Online booking is not open yet. Please call the hospital.</Body>}

      {departmentId && (
        <>
          <Subtitle>2. Doctor</Subtitle>
          {!doctors && <Loading />}
          {doctors?.map((d) => (
            <Card
              key={d.id}
              onPress={() => setDoctor(d)}
              accessibilityLabel={`${d.name}, ${d.specialization}`}
              style={doctor?.id === d.id ? { borderColor: colors.primary, borderWidth: 2 } : undefined}
            >
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{d.name}</Text>
              <Body muted>{d.specialization}</Body>
              <Body muted>{d.qualifications}</Body>
              <Text style={{ marginTop: 6, color: colors.text }}>
                OPD fee ₹{d.consultationFee}
                {d.room ? ` · Room ${d.room}` : ''}
              </Text>
            </Card>
          ))}
        </>
      )}

      {doctor && (
        <>
          <Subtitle>3. Date</Subtitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {dates.map((d) => (
              <Chip key={d} label={formatDate(d).replace(/ \d{4}$/, '')} selected={date === d} onPress={() => setDate(d)} />
            ))}
          </ScrollView>
        </>
      )}

      {doctor && date && (
        <>
          <Subtitle>4. Time</Subtitle>
          {!slots && <Loading />}
          {slots?.onLeave && <Banner kind="warning">The doctor is not available on this day. Please choose another date.</Banner>}
          {slots && !slots.onLeave && slots.slots.length === 0 && <Body muted>No OPD on this day. Please choose another date.</Body>}
          {slots && !slots.onLeave && slots.slots.length > 0 && !slots.slots.some((s) => s.available) && (
            <Body muted>All times are booked on this day. Please choose another date.</Body>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {slots?.slots.map((s) => (
              <Chip key={s.time} label={formatTime(s.time)} selected={time === s.time} disabled={!s.available} onPress={() => setTime(s.time)} />
            ))}
          </View>
        </>
      )}

      {time && (
        <>
          <Subtitle>5. Reason for visit</Subtitle>
          <Field label="Symptoms or reason" placeholder="e.g. Fever and cough for 3 days" value={reason} onChangeText={setReason} multiline maxLength={500} style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} />
          <Card style={{ backgroundColor: colors.primarySoft, borderColor: colors.primarySoft }}>
            <Body>
              {doctor?.name} · {formatDate(date!)} at {formatTime(time)}
            </Body>
            <Body muted>Please arrive 15 minutes early and check in at the registration counter.</Body>
          </Card>
          <Button title="Confirm booking" onPress={confirm} loading={saving} />
        </>
      )}
    </Screen>
  );
}
