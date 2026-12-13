import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { abhaPublic, errorText, useAbha, type AbhaSession } from '../../lib/abha';
import { Banner, Body, Button, Card, Chip, Field, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { Check, OtpBox } from '../../components/abha';

type Via = 'mobile' | 'abha-address' | 'abha-number' | 'aadhaar' | 'email';
type Method = 'password' | 'abdm' | 'aadhaar';
interface User { abhaAddress: string; name: string; abhaNumber: string | null; kycVerified: boolean }
interface VerifyResult { txnId: string | null; users: User[]; tToken: string | null; session: AbhaSession | null }

const VIAS: { id: Via; label: string }[] = [
  { id: 'mobile', label: 'Mobile' },
  { id: 'abha-address', label: 'ABHA address' },
  { id: 'abha-number', label: 'ABHA number' },
  { id: 'aadhaar', label: 'Aadhaar' },
  { id: 'email', label: 'Email' },
];

const AADHAAR_TERMS =
  'I agree to share my Aadhaar number with the National Health Authority (NHA) to verify my identity by an OTP sent to the mobile number registered with Aadhaar. My Aadhaar number is used only for this login and is not stored by this app.';

/** P1 login: mobile OTP, ABHA address (password / mobile OTP / Aadhaar OTP), ABHA number, Aadhaar, email. */
export default function AbhaLogin() {
  const router = useRouter();
  const params = useLocalSearchParams<{ address?: string; mobile?: string }>();
  const { signIn } = useAbha();
  const [via, setVia] = useState<Via>(params.address ? 'abha-address' : 'mobile');
  const [value, setValue] = useState(params.address ?? params.mobile ?? '');
  const [methods, setMethods] = useState<string[] | null>(null);
  const [method, setMethod] = useState<Method>('abdm');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [otp, setOtp] = useState<{ txnId: string; message: string; otpSystem: string } | null>(null);
  const [chooser, setChooser] = useState<VerifyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = (v: Via) => {
    setVia(v);
    setValue('');
    setMethods(null);
    setOtp(null);
    setChooser(null);
    setError(null);
    setPassword('');
    setMethod(v === 'aadhaar' ? 'aadhaar' : 'abdm');
  };

  const finish = async (s: AbhaSession, name?: string) => {
    await signIn(s, name);
    router.replace('/abha');
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const findAddress = () =>
    run(async () => {
      const r = await abhaPublic<{ authMethods: string[]; hasAbhaNumber: boolean }>('/login/search', { method: 'POST', json: { abhaAddress: value } });
      const m = [...(r.authMethods.includes('PASSWORD') ? ['password'] : []), 'abdm', ...(r.hasAbhaNumber || r.authMethods.includes('AADHAAR_OTP') ? ['aadhaar'] : [])];
      setMethods(m);
      setMethod(m.includes('password') ? 'password' : 'abdm');
    });

  const sendOtp = () =>
    run(async () => {
      const r = await abhaPublic<{ txnId: string; message: string; otpSystem: string }>('/login/otp', { method: 'POST', json: { via, value, otpSystem: method === 'aadhaar' ? 'aadhaar' : 'abdm' } });
      setOtp(r);
    });

  const afterVerify = async (r: VerifyResult) => {
    if (r.session) return finish({ ...r.session, abhaAddress: r.session.abhaAddress ?? r.users[0]?.abhaAddress ?? null }, r.users[0]?.name);
    if (r.users.length === 1 && r.txnId && r.tToken) {
      const s = await abhaPublic<AbhaSession>('/login/user', { method: 'POST', json: { abhaAddress: r.users[0]!.abhaAddress, txnId: r.txnId, tToken: r.tToken } });
      return finish(s, r.users[0]!.name);
    }
    if (!r.users.length) throw new Error('No ABHA address was found for these details. You can create one.');
    setChooser(r);
  };

  const verifyOtp = (code: string) =>
    run(async () => {
      const r = await abhaPublic<VerifyResult>('/login/verify', { method: 'POST', json: { via, otpSystem: otp?.otpSystem, txnId: otp?.txnId, otp: code } });
      await afterVerify(r);
    });

  const verifyPassword = () =>
    run(async () => {
      const r = await abhaPublic<VerifyResult>('/login/verify', { method: 'POST', json: { via: 'password', abhaAddress: value, password } });
      await afterVerify(r);
    });

  const choose = (u: User) =>
    run(async () => {
      const s = await abhaPublic<AbhaSession>('/login/user', { method: 'POST', json: { abhaAddress: u.abhaAddress, txnId: chooser?.txnId, tToken: chooser?.tToken } });
      await finish(s, u.name);
    });

  if (chooser) {
    return (
      <Screen>
        <Subtitle>Choose the ABHA address to use</Subtitle>
        <Body muted>These ABHA addresses are linked to what you verified.</Body>
        {error && <Banner>{error}</Banner>}
        {chooser.users.map((u) => (
          <Card key={u.abhaAddress} onPress={() => choose(u)} accessibilityLabel={`Sign in as ${u.abhaAddress}`}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{u.abhaAddress}</Text>
            <Body muted>{u.name}{u.abhaNumber ? ` · ABHA ${u.abhaNumber}` : ''}</Body>
            <View style={{ marginTop: 6 }}>
              <StatusPill label={u.kycVerified ? 'KYC verified' : 'Self-declared'} tone={u.kycVerified ? 'success' : 'warning'} />
            </View>
          </Card>
        ))}
      </Screen>
    );
  }

  const label =
    via === 'mobile' ? 'Mobile number' : via === 'abha-address' ? 'ABHA address' : via === 'abha-number' ? '14-digit ABHA number' : via === 'aadhaar' ? '12-digit Aadhaar number' : 'Email address';
  const canSend = value.trim().length > 3 && (via !== 'aadhaar' || terms);

  return (
    <Screen>
      <Body muted>Sign in with</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 }}>
        {VIAS.map((v) => (
          <Chip key={v.id} label={v.label} selected={via === v.id} onPress={() => reset(v.id)} />
        ))}
      </View>
      {error && <Banner>{error}</Banner>}

      {!otp && (
        <>
          <Field
            label={label}
            value={value}
            onChangeText={(t) => {
              setValue(t);
              setMethods(null);
            }}
            autoCapitalize="none"
            keyboardType={via === 'mobile' || via === 'abha-number' || via === 'aadhaar' ? 'number-pad' : via === 'email' ? 'email-address' : 'default'}
            placeholder={via === 'abha-address' ? 'name@sbx' : via === 'abha-number' ? 'XX-XXXX-XXXX-XXXX' : undefined}
            secureTextEntry={via === 'aadhaar'}
          />

          {via === 'abha-address' && !methods && <Button title="Continue" onPress={findAddress} disabled={value.trim().length < 3} loading={busy} />}
          {via === 'abha-address' && methods && (
            <>
              <Body muted>Verify with</Body>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                {methods.includes('password') && <Chip label="Password" selected={method === 'password'} onPress={() => setMethod('password')} />}
                <Chip label="Mobile OTP" selected={method === 'abdm'} onPress={() => setMethod('abdm')} />
                {methods.includes('aadhaar') && <Chip label="Aadhaar OTP" selected={method === 'aadhaar'} onPress={() => setMethod('aadhaar')} />}
              </View>
              {method === 'password' ? (
                <>
                  <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />
                  <Button title="Sign in" onPress={verifyPassword} disabled={!password} loading={busy} />
                  <Body muted style={{ fontSize: 13, marginTop: 8 }}>Forgot your password? Sign in with a mobile OTP, then set a new one under ABHA profile and settings.</Body>
                </>
              ) : (
                <Button title="Send OTP" onPress={sendOtp} loading={busy} />
              )}
            </>
          )}

          {via === 'abha-number' && (
            <>
              <Body muted>Verify with</Body>
              <View style={{ flexDirection: 'row', marginTop: 6 }}>
                <Chip label="Aadhaar OTP" selected={method === 'aadhaar'} onPress={() => setMethod('aadhaar')} />
                <Chip label="ABHA mobile OTP" selected={method === 'abdm'} onPress={() => setMethod('abdm')} />
              </View>
            </>
          )}
          {via === 'aadhaar' && (
            <Card style={{ marginTop: 4 }}>
              <Text style={{ fontWeight: '700', marginBottom: 6, color: colors.text }}>Terms and conditions</Text>
              <Body muted style={{ fontSize: 13 }}>{AADHAAR_TERMS}</Body>
              <Check label="I agree" checked={terms} onToggle={() => setTerms((t) => !t)} />
            </Card>
          )}
          {via !== 'abha-address' && <Button title="Send OTP" onPress={sendOtp} disabled={!canSend} loading={busy} />}
        </>
      )}

      {otp && (
        <Card>
          <OtpBox message={otp.message} onVerify={verifyOtp} onResend={sendOtp} busy={busy} verifyLabel="Verify and continue" />
          <Button title="Change details" variant="secondary" onPress={() => setOtp(null)} />
        </Card>
      )}

      <Button title="New to ABHA? Create an ABHA address" variant="secondary" onPress={() => router.replace('/abha/register')} />
    </Screen>
  );
}
