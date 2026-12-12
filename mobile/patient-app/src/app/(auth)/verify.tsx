import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { pending } from '../../lib/pending';
import type { LoginResult, OtpVerifyResult } from '../../lib/types';
import { Banner, Body, Button, Card, Field, Screen, Subtitle, Title, colors } from '../../components/ui';

export default function Verify() {
  const router = useRouter();
  const { completeSignIn } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(30);
  const [records, setRecords] = useState<Extract<OtpVerifyResult, { status: 'REGISTRATION_REQUIRED' }> | null>(null);
  const [linkTo, setLinkTo] = useState<string | null>(null);
  const [dob, setDob] = useState('');
  const phone = pending.phone;

  useEffect(() => {
    if (!phone) router.replace('/sign-in');
  }, [phone, router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const verify = async () => {
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code');
      return;
    }
    setLoading(true);
    try {
      const result = await api<OtpVerifyResult>('/auth/patient/otp/verify', { method: 'POST', json: { phone, code } });
      if (result.status === 'SIGNED_IN') {
        await completeSignIn(result.session);
        return;
      }
      pending.registration = result;
      if (result.existingRecords.length === 0) {
        if (!result.selfRegistrationAllowed) {
          setError('No hospital record was found for this number. Please register at the hospital registration desk first.');
          return;
        }
        router.replace('/register');
        return;
      }
      setRecords(result);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      await api('/auth/patient/otp/request', { method: 'POST', json: { phone } });
      setInfo('A new code has been sent.');
      setCooldown(30);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not resend the code');
    }
  };

  const link = async () => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      setError('Enter the date of birth as YYYY-MM-DD, e.g. 1985-07-21');
      return;
    }
    setLoading(true);
    try {
      const session = await api<LoginResult>('/auth/patient/link', {
        method: 'POST',
        json: { registrationToken: records!.registrationToken, patientId: linkTo, dateOfBirth: dob },
      });
      await completeSignIn(session);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not link the record');
    } finally {
      setLoading(false);
    }
  };

  if (records) {
    return (
      <Screen>
        <Title>Is this you?</Title>
        <Body muted>We found hospital records with this mobile number. Choose yours and confirm your date of birth.</Body>
        {error && <Banner>{error}</Banner>}
        <Subtitle>Records</Subtitle>
        {records.existingRecords.map((r) => (
          <Card
            key={r.patientId}
            onPress={() => setLinkTo(r.patientId)}
            accessibilityLabel={`${r.name}, UHID ending ${r.uhidLast4}`}
            style={linkTo === r.patientId ? { borderColor: colors.primary, borderWidth: 2 } : undefined}
          >
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{r.name}</Text>
            <Body muted>UHID ending in {r.uhidLast4}</Body>
          </Card>
        ))}
        {linkTo && (
          <>
            <Field label="Date of birth (YYYY-MM-DD)" placeholder="1985-07-21" value={dob} onChangeText={setDob} keyboardType="numbers-and-punctuation" maxLength={10} />
            <Button title="Confirm and continue" onPress={link} loading={loading} />
          </>
        )}
        {records.selfRegistrationAllowed && (
          <Button title="None of these is me — create new record" variant="secondary" onPress={() => router.replace('/register')} />
        )}
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Enter code</Title>
      <Body muted>We sent a 6-digit code to +91 {phone?.slice(0, 5)} {phone?.slice(5)}.</Body>
      <Text style={{ height: 16 }} />
      {error && <Banner>{error}</Banner>}
      {info && <Banner kind="success">{info}</Banner>}
      <Field
        label="6-digit code"
        placeholder="123456"
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, ''))}
        onSubmitEditing={verify}
        autoFocus
      />
      <Button title="Verify" onPress={verify} loading={loading} />
      <Button title={cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'} variant="secondary" onPress={resend} disabled={cooldown > 0} />
    </Screen>
  );
}
