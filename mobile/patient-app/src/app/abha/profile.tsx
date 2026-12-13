import React, { useCallback, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { abhaApi, errorText, passwordChecks, useAbhaCached, type PhrProfile } from '../../lib/abha';
import { SyncNote } from '../../components/offline';
import { Banner, Body, Button, Card, Chip, Field, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../components/ui';
import { DateField, InfoNote, isDate, OtpBox } from '../../components/abha';

type Panel = null | 'edit' | 'mobile' | 'email' | 'abha' | 'password';
interface Img { contentType: string; base64: string }

const GENDER_LABEL: Record<string, string> = { M: 'Male', F: 'Female', O: 'Other', T: 'Transgender', U: 'Undisclosed' };

/** P2 profile: view, ABHA card and QR, edit, change mobile/email, link ABHA number, password. */
export default function AbhaProfile() {
  const pq = useAbhaCached<PhrProfile>('/profile');
  // The card and QR images are the biggest downloads here (tens of KB each): fetched once,
  // then re-checked with their ETag, which costs almost nothing when they have not changed.
  const card = useAbhaCached<Img>('/profile/card').data;
  const qr = useAbhaCached<Img>('/profile/qr').data;
  const [edited, setP] = useState<PhrProfile | null>(null);
  const p = edited ?? pq.data;
  const [panel, setPanel] = useState<Panel>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // edit form
  const [form, setForm] = useState<Record<string, string>>({});
  // OTP flows
  const [value, setValue] = useState('');
  const [otpSystem, setOtpSystem] = useState<'abdm' | 'aadhaar'>('aadhaar');
  const [txn, setTxn] = useState<{ txnId: string; message: string; otpSystem: string } | null>(null);
  // password
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  const load = useCallback(async () => {
    setError(null);
    setP(null);
    await pq.refresh();
  }, [pq]);

  const open = (x: Panel) => {
    setPanel(x);
    setTxn(null);
    setValue('');
    setError(null);
    setNotice(null);
    setPw('');
    setPw2('');
    if (x === 'edit' && p) {
      setForm({
        firstName: p.firstName, middleName: p.middleName, lastName: p.lastName, dateOfBirth: p.dateOfBirth ?? '', gender: p.gender,
        address: p.address ?? '', pinCode: p.pinCode ?? '',
      });
    }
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

  const saveEdit = () =>
    run(async () => {
      const body: Record<string, string> = { address: form.address ?? '', pinCode: form.pinCode ?? '' };
      if (!p!.kycVerified) {
        if (form.dateOfBirth && !isDate(form.dateOfBirth)) throw new Error('Enter the date of birth as YYYY-MM-DD');
        Object.assign(body, { firstName: form.firstName, middleName: form.middleName, lastName: form.lastName, gender: form.gender, ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}) });
      }
      setP(await abhaApi<PhrProfile>('/profile', { method: 'PATCH', json: body }));
      setPanel(null);
      setNotice('Profile updated');
    });

  const purpose = panel === 'mobile' ? 'mobile' : panel === 'email' ? 'email' : 'link-abha-number';
  const requestOtp = () =>
    run(async () => {
      const r = await abhaApi<{ txnId: string; message: string; otpSystem: string }>('/profile/otp', {
        method: 'POST',
        json: { purpose, value: value.trim(), otpSystem: panel === 'abha' ? otpSystem : 'abdm' },
      });
      setTxn(r);
    });
  const verifyOtp = (otp: string) =>
    run(async () => {
      const r = await abhaApi<{ message: string; profile: PhrProfile }>('/profile/verify', { method: 'POST', json: { purpose, otpSystem: txn!.otpSystem, txnId: txn!.txnId, otp } });
      setP(r.profile);
      setPanel(null);
      setTxn(null);
      setNotice(
        purpose === 'link-abha-number'
          ? `Congratulations! ${r.profile.fullName} Your ABHA number is now linked with your ABHA address ${r.profile.abhaAddress}.`
          : purpose === 'mobile'
            ? 'Mobile number updated'
            : 'Email updated'
      );
    });

  const savePassword = () =>
    run(async () => {
      if (pw !== pw2) throw new Error('The passwords do not match');
      const r = await abhaApi<{ message: string }>('/profile/password', { method: 'POST', json: { password: pw } });
      setPanel(null);
      setNotice(r.message);
    });

  const emailLink = () =>
    run(async () => {
      const r = await abhaApi<{ message: string }>('/profile/email-link', { method: 'POST', json: { email: p!.email } });
      setNotice(r.message);
    });

  if (!p) return <Screen>{error ?? pq.error ? <Banner>{error ?? pq.error}</Banner> : <Loading />}</Screen>;
  const checks = passwordChecks(pw);

  return (
    <Screen refreshing={false} onRefresh={load}>
      <SyncNote offline={pq.offline} savedAt={pq.savedAt} />
      {notice && <Banner kind="success">{notice}</Banner>}
      {error && <Banner>{error}</Banner>}
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, flex: 1 }}>{p.fullName}</Text>
          <StatusPill label={p.kycVerified ? 'KYC verified' : 'Self-declared'} tone={p.kycVerified ? 'success' : 'warning'} />
        </View>
        <Row label="ABHA address" value={p.abhaAddress} />
        <Row label="ABHA number" value={p.abhaNumber ?? 'Not linked'} />
        <Row label="Date of birth" value={p.dateOfBirth ?? p.yearOfBirth} />
        <Row label="Gender" value={GENDER_LABEL[p.gender] ?? p.gender} />
        <Row label="Mobile" value={p.mobile} />
        <Row label="Email" value={p.email ?? '—'} />
        <Row label="Address" value={[p.address, p.districtName, p.stateName, p.pinCode].filter(Boolean).join(', ') || '—'} />
      </Card>

      {(card || qr) && <Subtitle>ABHA card</Subtitle>}
      {card && (
        <Card>
          <Image source={{ uri: `data:${card.contentType};base64,${card.base64}` }} style={{ width: '100%', aspectRatio: 1.6 }} resizeMode="contain" accessibilityLabel="ABHA card" />
        </Card>
      )}
      {qr && (
        <Card style={{ alignItems: 'center' }}>
          <Image source={{ uri: `data:${qr.contentType};base64,${qr.base64}` }} style={{ width: 200, height: 200 }} resizeMode="contain" accessibilityLabel="ABHA QR code" />
          <Body muted>Show this QR at a hospital to share your ABHA</Body>
        </Card>
      )}

      {panel === null && (
        <>
          <Subtitle>Manage</Subtitle>
          <Button title="Edit profile" variant="secondary" onPress={() => open('edit')} />
          <Button title="Change mobile number" variant="secondary" onPress={() => open('mobile')} />
          <Button title={p.email ? 'Change email' : 'Add email'} variant="secondary" onPress={() => open('email')} />
          {p.email ? <Button title="Send email verification link" variant="secondary" onPress={emailLink} loading={busy} /> : null}
          {!p.abhaNumber && <Button title="Link ABHA number" variant="secondary" onPress={() => open('abha')} />}
          <Button title={p.authMethods.includes('PASSWORD') ? 'Reset password' : 'Set a password'} variant="secondary" onPress={() => open('password')} />
        </>
      )}

      {panel === 'edit' && (
        <Card>
          {p.kycVerified ? (
            <InfoNote>Your profile is verified with Aadhaar, so only your address can be changed here.</InfoNote>
          ) : (
            <>
              <Field label="First name" value={form.firstName} onChangeText={(v) => setForm((f) => ({ ...f, firstName: v }))} />
              <Field label="Middle name" value={form.middleName} onChangeText={(v) => setForm((f) => ({ ...f, middleName: v }))} />
              <Field label="Last name" value={form.lastName} onChangeText={(v) => setForm((f) => ({ ...f, lastName: v }))} />
              <DateField label="Date of birth" value={form.dateOfBirth ?? ''} onChange={(v) => setForm((f) => ({ ...f, dateOfBirth: v }))} />
              <Text style={{ fontWeight: '600', color: colors.text, marginBottom: 6 }}>Gender</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
                {['M', 'F', 'O'].map((g) => (
                  <Chip key={g} label={GENDER_LABEL[g]!} selected={form.gender === g} onPress={() => setForm((f) => ({ ...f, gender: g }))} />
                ))}
              </View>
            </>
          )}
          <Field label="Address" value={form.address} onChangeText={(v) => setForm((f) => ({ ...f, address: v }))} multiline />
          <Field label="PIN code" value={form.pinCode} onChangeText={(v) => setForm((f) => ({ ...f, pinCode: v.replace(/\D/g, '').slice(0, 6) }))} keyboardType="number-pad" />
          <Button title="Save" onPress={saveEdit} loading={busy} />
          <Button title="Cancel" variant="secondary" onPress={() => setPanel(null)} />
        </Card>
      )}

      {(panel === 'mobile' || panel === 'email' || panel === 'abha') && (
        <Card>
          {!txn ? (
            <>
              {panel === 'abha' && (
                <View style={{ flexDirection: 'row', marginBottom: 8 }}>
                  <Chip label="Aadhaar OTP" selected={otpSystem === 'aadhaar'} onPress={() => setOtpSystem('aadhaar')} />
                  <Chip label="ABHA mobile OTP" selected={otpSystem === 'abdm'} onPress={() => setOtpSystem('abdm')} />
                </View>
              )}
              <Field
                label={panel === 'mobile' ? 'New mobile number' : panel === 'email' ? 'Email address' : '14-digit ABHA number'}
                value={value}
                onChangeText={setValue}
                keyboardType={panel === 'email' ? 'email-address' : 'number-pad'}
                autoCapitalize="none"
                maxLength={panel === 'mobile' ? 10 : panel === 'abha' ? 17 : 80}
              />
              <Button title="Send OTP" onPress={requestOtp} disabled={!value.trim()} loading={busy} />
            </>
          ) : (
            <OtpBox message={txn.message} onVerify={verifyOtp} onResend={requestOtp} busy={busy} />
          )}
          <Button title="Cancel" variant="secondary" onPress={() => setPanel(null)} />
        </Card>
      )}

      {panel === 'password' && (
        <Card>
          <Field label="New password" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" textContentType="newPassword" />
          {checks.map((c) => (
            <Text key={c.label} style={{ color: c.ok ? colors.success : colors.muted, fontSize: 13 }}>
              {c.ok ? '✓' : '•'} {c.label}
            </Text>
          ))}
          <Field label="Confirm password" value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" />
          <Button title="Save password" onPress={savePassword} disabled={!checks.every((c) => c.ok) || !pw2} loading={busy} />
          <Button title="Cancel" variant="secondary" onPress={() => setPanel(null)} />
        </Card>
      )}
    </Screen>
  );
}
