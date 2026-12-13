import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { abhaPublic, addressProblem, errorText, passwordChecks, useAbha, type AbhaSession } from '../../lib/abha';
import { Banner, Body, Button, Card, Chip, Field, Screen, Subtitle, Title, colors } from '../../components/ui';
import { Check, DateField, InfoNote, OtpBox, Steps, isDate } from '../../components/abha';

interface Existing { abhaAddress: string; name: string; kycVerified: boolean }
interface State { code: string; name: string }

const AGREEMENT =
  'I am creating an ABHA address with the National Health Authority (NHA) on my own behalf. The details I give here are self-declared and true. ' +
  'My ABHA address will be used to link and share my health records only with my consent. I can view, share, revoke consent for, and delete my records through a PHR app.';
const DATA_CONSENT =
  'I agree that this app may process my ABHA profile (name, date of birth, gender, mobile, address and ABHA address) to sign me in, to link my health records, and to fetch records I ask for or allow. ' +
  'Records are kept only for as long as each consent allows. I can withdraw this consent by signing out and deleting my profile.';

/** P1 registration: verify mobile, profile, ABHA address, password. */
export default function AbhaRegister() {
  const router = useRouter();
  const { signIn } = useAbha();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState<{ txnId: string; message: string } | null>(null);
  const [txnId, setTxnId] = useState('');
  const [existing, setExisting] = useState<Existing[]>([]);
  const [f, setF] = useState({ firstName: '', middleName: '', lastName: '', dateOfBirth: '', gender: '', email: '', address: '', pinCode: '' });
  const [states, setStates] = useState<State[]>([]);
  const [districts, setDistricts] = useState<State[]>([]);
  const [state, setState] = useState<State | null>(null);
  const [district, setDistrict] = useState<State | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [availability, setAvailability] = useState<null | boolean>(null);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [done, setDone] = useState<{ abhaAddress: string; session: AbhaSession | null } | null>(null);
  const [dataConsent, setDataConsent] = useState(false);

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
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  useEffect(() => {
    if (step === 3 && !states.length) abhaPublic<State[]>('/states').then(setStates).catch(() => undefined);
  }, [step, states.length]);
  useEffect(() => {
    setDistrict(null);
    setDistricts([]);
    if (state) abhaPublic<State[]>(`/states/${state.code}/districts`).then(setDistricts).catch(() => undefined);
  }, [state]);

  const sendOtp = () =>
    run(async () => {
      setOtp(await abhaPublic<{ txnId: string; message: string }>('/register/otp', { method: 'POST', json: { mobile } }));
    });
  const verify = (code: string) =>
    run(async () => {
      const r = await abhaPublic<{ txnId: string; existing: Existing[] }>('/register/verify', { method: 'POST', json: { txnId: otp?.txnId, otp: code } });
      setTxnId(r.txnId);
      setExisting(r.existing);
      setStep(r.existing.length ? 2 : 3);
    });
  const detailsOk =
    f.firstName.trim() && isDate(f.dateOfBirth) && f.gender && f.address.trim().length >= 3 && /^[1-9]\d{5}$/.test(f.pinCode) && state && district && agreed;
  const toAddress = () =>
    run(async () => {
      const r = await abhaPublic<{ suggestions: string[] }>('/register/suggestions', { method: 'POST', json: { txnId, firstName: f.firstName, lastName: f.lastName, dateOfBirth: f.dateOfBirth } });
      setSuggestions(r.suggestions.filter((s) => !addressProblem(s)));
      setStep(4);
    });
  const check = (v: string) =>
    run(async () => {
      setAvailability(null);
      const r = await abhaPublic<{ available: boolean }>(`/register/available?abhaAddress=${encodeURIComponent(v)}`);
      setAvailability(r.available);
    });
  const pwOk = passwordChecks(pw).every((c) => c.ok) && pw === pw2;
  const create = () =>
    run(async () => {
      const r = await abhaPublic<{ abhaAddress: string; session: AbhaSession | null }>('/register', {
        method: 'POST',
        json: { txnId, mobile, ...f, stateName: state?.name, stateCode: state?.code, districtName: district?.name, districtCode: district?.code, abhaAddress: address, password: pw, agreed },
      });
      setDone(r);
      setStep(6);
    });

  return (
    <Screen>
      <Steps step={step} total={6} />
      {error && <Banner>{error}</Banner>}

      {step === 1 && (
        <>
          <Title>Create your ABHA address</Title>
          <Body muted>An ABHA address (like name.1990@sbx) is your health ID for signing in and sharing records.</Body>
          {!otp ? (
            <>
              <Field label="Mobile number" value={mobile} onChangeText={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))} keyboardType="number-pad" placeholder="10-digit mobile" />
              <Button title="Send OTP" onPress={sendOtp} disabled={mobile.length !== 10} loading={busy} />
            </>
          ) : (
            <Card>
              <OtpBox message={otp.message} onVerify={verify} onResend={sendOtp} busy={busy} />
            </Card>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <Subtitle>ABHA addresses on this mobile</Subtitle>
          <Body muted>This mobile number already has these ABHA addresses. You can sign in with one of them.</Body>
          {existing.map((u) => (
            <Card key={u.abhaAddress}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{u.abhaAddress}</Text>
              <Body muted>{u.name}</Body>
            </Card>
          ))}
          <Button title="Sign in instead" onPress={() => router.replace({ pathname: '/abha/login', params: { mobile } })} />
          <Button title="Still want to create a new ABHA address" variant="secondary" onPress={() => setStep(3)} />
        </>
      )}

      {step === 3 && (
        <>
          <Subtitle>Your details</Subtitle>
          <Field label="First name" value={f.firstName} onChangeText={set('firstName')} autoComplete="given-name" />
          <Field label="Middle name (optional)" value={f.middleName} onChangeText={set('middleName')} />
          <Field label="Last name" value={f.lastName} onChangeText={set('lastName')} autoComplete="family-name" />
          <DateField label="Date of birth" value={f.dateOfBirth} onChange={set('dateOfBirth')} error={f.dateOfBirth.length === 10 && !isDate(f.dateOfBirth) ? 'Use YYYY-MM-DD' : null} />
          <Text style={{ fontWeight: '600', marginBottom: 6, color: colors.text }}>Gender</Text>
          <View style={{ flexDirection: 'row', marginBottom: 8 }}>
            {[['M', 'Male'], ['F', 'Female'], ['O', 'Other']].map(([v, l]) => (
              <Chip key={v} label={l!} selected={f.gender === v} onPress={() => set('gender')(v!)} />
            ))}
          </View>
          <Field label="Email (optional)" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
          <Field label="Address" value={f.address} onChangeText={set('address')} multiline />
          <Text style={{ fontWeight: '600', marginBottom: 6, color: colors.text }}>State</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
            {(state ? [state] : states).map((s) => (
              <Chip key={s.code} label={s.name} selected={state?.code === s.code} onPress={() => setState(state?.code === s.code ? null : s)} />
            ))}
          </View>
          {state && (
            <>
              <Text style={{ fontWeight: '600', marginBottom: 6, color: colors.text }}>District</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
                {(district ? [district] : districts).map((d) => (
                  <Chip key={d.code} label={d.name} selected={district?.code === d.code} onPress={() => setDistrict(district?.code === d.code ? null : d)} />
                ))}
              </View>
            </>
          )}
          <Field label="PIN code" value={f.pinCode} onChangeText={(v) => set('pinCode')(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" />
          <Card>
            <Text style={{ fontWeight: '700', marginBottom: 6, color: colors.text }}>User Information Agreement</Text>
            <Body muted style={{ fontSize: 13 }}>{AGREEMENT}</Body>
            <Check label="I have read and agree" checked={agreed} onToggle={() => setAgreed((a) => !a)} />
          </Card>
          <Button title="Next" onPress={toAddress} disabled={!detailsOk} loading={busy} />
        </>
      )}

      {step === 4 && (
        <>
          <Subtitle>Choose your ABHA address</Subtitle>
          {suggestions.length > 0 && (
            <>
              <Body muted>Suggestions</Body>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                {suggestions.map((s) => (
                  <Chip key={s} label={s} selected={address === s} onPress={() => { setAddress(s); check(s); }} />
                ))}
              </View>
            </>
          )}
          <Field
            label="ABHA address"
            value={address}
            onChangeText={(v) => {
              setAddress(v.toLowerCase().replace(/[^a-z0-9._]/g, ''));
              setAvailability(null);
            }}
            autoCapitalize="none"
            error={address && addressProblem(address) ? addressProblem(address) : availability === false ? 'This ABHA address is already taken' : null}
          />
          <Body muted style={{ fontSize: 13 }}>Your address will be {address || 'name'}@sbx. 8–18 characters; letters and numbers; one dot or underscore allowed in the middle; it cannot start with a number.</Body>
          {availability === true && <Banner kind="success">{address}@sbx is available.</Banner>}
          {availability !== true ? (
            <Button title="Check availability" onPress={() => check(address)} disabled={Boolean(addressProblem(address))} loading={busy} />
          ) : (
            <Button title="Next" onPress={() => setStep(5)} />
          )}
        </>
      )}

      {step === 5 && (
        <>
          <Subtitle>Set a password</Subtitle>
          <Body muted>You can sign in with {address}@sbx and this password.</Body>
          <Field label="Password" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" />
          {passwordChecks(pw).map((c) => (
            <Text key={c.label} style={{ color: c.ok ? colors.success : colors.muted, fontSize: 13, marginBottom: 2 }}>
              {c.ok ? '✓' : '•'} {c.label}
            </Text>
          ))}
          <View style={{ height: 10 }} />
          <Field label="Confirm password" value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" error={pw2 && pw !== pw2 ? 'The passwords do not match' : null} />
          <Button title="Create ABHA address" onPress={create} disabled={!pwOk} loading={busy} />
        </>
      )}

      {step === 6 && done && (
        <>
          <Title>Congratulations!</Title>
          <Body>Your ABHA address {done.abhaAddress} has been created.</Body>
          <InfoNote>Use it to link your records from hospitals and to share your profile at hospital counters.</InfoNote>
          <Card>
            <Text style={{ fontWeight: '700', marginBottom: 6, color: colors.text }}>Personal Data Processing Consent</Text>
            <Body muted style={{ fontSize: 13 }}>{DATA_CONSENT}</Body>
            <Check label="I agree" checked={dataConsent} onToggle={() => setDataConsent((c) => !c)} />
          </Card>
          <Button
            title="Continue"
            disabled={!dataConsent}
            loading={busy}
            onPress={() =>
              run(async () => {
                if (done.session) {
                  await signIn({ ...done.session, abhaAddress: done.abhaAddress }, [f.firstName, f.lastName].filter(Boolean).join(' '));
                  router.replace('/abha');
                } else router.replace({ pathname: '/abha/login', params: { address: done.abhaAddress } });
              })
            }
          />
        </>
      )}
    </Screen>
  );
}
