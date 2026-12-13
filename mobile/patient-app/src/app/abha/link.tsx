import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { abhaApi, errorText, HI_TYPE_LABELS, waitForAnswer, type GatewayRequest, type PhrProfile } from '../../lib/abha';
import { Banner, Body, Button, Card, Chip, Field, Loading, Row, Screen, Subtitle, colors } from '../../components/ui';
import { Check, InfoNote, OtpBox } from '../../components/abha';

interface Provider { id: string; name: string; isGovt: boolean; city: string | null }
interface Group { referenceNumber: string; display: string; hiType: string; careContexts: { referenceNumber: string; display: string }[] }

// The three situations with specified wording (NHA PHR guidelines).
const UNREACHABLE = 'Couldn’t Connect: We are sorry. Unable to contact your hospital. Please try again later';
const NOT_FOUND = 'No health records found';
const NOTHING_NEW = 'No new health record to link: Records of all visits are already linked and there is nothing new to link';

/** P2: "Link my Health Records" — find a facility, discover records, link the selected ones with an OTP. */
export default function LinkRecords() {
  const router = useRouter();
  const [mode, setMode] = useState<'hospital' | 'program'>('hospital');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Provider[] | null>(null);
  const [programs, setPrograms] = useState<Provider[] | null>(null);
  const [hip, setHip] = useState<Provider | null>(null);
  const [profile, setProfile] = useState<PhrProfile | null>(null);
  const [mr, setMr] = useState('');
  const [discovery, setDiscovery] = useState<GatewayRequest | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [init, setInit] = useState<GatewayRequest | null>(null);
  const [linked, setLinked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    abhaApi<PhrProfile>('/profile').then(setProfile).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    if (mode === 'program' && !programs) abhaApi<Provider[]>('/programs').then(setPrograms).catch((e) => setError(errorText(e)));
  }, [mode, programs]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const search = () => run(async () => setResults(await abhaApi<Provider[]>(`/providers?name=${encodeURIComponent(q.trim())}`)));

  const discover = () =>
    run(async () => {
      const started = await abhaApi<GatewayRequest>('/discover', { method: 'POST', json: { hipId: hip!.id, patientId: mr.trim() || undefined } });
      const r = await waitForAnswer(started.id);
      if (r.status !== 'DONE') {
        const err = r.error ?? '';
        if (!err || err === 'UNREACHABLE' || r.status === 'PENDING') setError(UNREACHABLE);
        else if (/already linked|nothing new/i.test(err)) setInfo(NOTHING_NEW);
        else if (/no .*record|not found|no match/i.test(err)) setInfo(NOT_FOUND);
        else setError(err);
        return;
      }
      const groups: Group[] = r.result?.patient ?? [];
      if (!groups.length) {
        setInfo(NOT_FOUND);
        return;
      }
      if (!groups.some((g) => g.careContexts?.length)) {
        setInfo(NOTHING_NEW);
        return;
      }
      setDiscovery(r);
      setSelected(new Set(groups.flatMap((g) => g.careContexts.map((c) => c.referenceNumber))));
    });

  const linkSelected = () =>
    run(async () => {
      const started = await abhaApi<GatewayRequest>('/link/init', { method: 'POST', json: { discoveryId: discovery!.id, select: [...selected] } });
      const r = await waitForAnswer(started.id);
      if (r.status !== 'DONE') {
        setError(r.status === 'PENDING' ? UNREACHABLE : r.error ?? 'The hospital could not start linking');
        return;
      }
      setInit(r);
    });

  const confirm = (otp: string) =>
    run(async () => {
      const started = await abhaApi<GatewayRequest>('/link/confirm', { method: 'POST', json: { initId: init!.id, otp } });
      const r = await waitForAnswer(started.id);
      if (r.status !== 'DONE') {
        setError(r.status === 'PENDING' ? UNREACHABLE : r.error ?? 'The OTP was not accepted');
        return;
      }
      setLinked(true);
    });

  if (linked) {
    return (
      <Screen>
        <Banner kind="success">Records are successfully linked.</Banner>
        <Body>The records from {hip?.name} are now linked to your ABHA address.</Body>
        <InfoNote>Records may take up to 2 hours to arrive. You can pull them from Linked facilities.</InfoNote>
        <Button title="Go to linked facilities" onPress={() => router.replace('/abha/facilities')} />
      </Screen>
    );
  }

  if (init) {
    const meta = init.result?.link?.meta;
    return (
      <Screen>
        <Subtitle>Confirm with OTP</Subtitle>
        {error && <Banner>{error}</Banner>}
        <Card>
          <OtpBox message={meta?.communicationHint ?? `${hip?.name} sent an OTP to the mobile number registered with them.`} onVerify={confirm} busy={busy} verifyLabel="Confirm and link" />
        </Card>
      </Screen>
    );
  }

  if (discovery) {
    const groups: Group[] = discovery.result?.patient ?? [];
    return (
      <Screen>
        <Subtitle>Records found at {hip?.name}</Subtitle>
        {error && <Banner>{error}</Banner>}
        {groups.map((g, i) => (
          <Card key={`${g.hiType}-${i}`}>
            <Text style={{ fontWeight: '700', color: colors.text, marginBottom: 4 }}>{HI_TYPE_LABELS[g.hiType] ?? g.hiType}</Text>
            {g.careContexts.map((c) => (
              <Check
                key={c.referenceNumber}
                label={c.display}
                checked={selected.has(c.referenceNumber)}
                onToggle={() =>
                  setSelected((s) => {
                    const n = new Set(s);
                    if (n.has(c.referenceNumber)) n.delete(c.referenceNumber);
                    else n.add(c.referenceNumber);
                    return n;
                  })
                }
              />
            ))}
          </Card>
        ))}
        <Button title={`Link selected (${selected.size})`} onPress={linkSelected} disabled={!selected.size} loading={busy} />
      </Screen>
    );
  }

  if (hip) {
    return (
      <Screen>
        <Subtitle>{hip.name}</Subtitle>
        <Body muted>The hospital looks for your records with these details.</Body>
        {error && <Banner>{error}</Banner>}
        {info && <Banner kind="info">{info}</Banner>}
        {!profile ? (
          <Loading />
        ) : (
          <Card>
            <Row label="Name" value={profile.fullName} />
            <Row label="Verified mobile" value={profile.mobile} />
            <Row label="ABHA address" value={profile.abhaAddress} />
            <Row label="ABHA number" value={profile.abhaNumber} />
            <Row label="Year of birth" value={profile.yearOfBirth} />
            <Row label="Gender" value={profile.gender === 'M' ? 'Male' : profile.gender === 'F' ? 'Female' : profile.gender ? 'Other' : null} />
          </Card>
        )}
        <Field label={`Patient ID at ${hip.name} (optional)`} value={mr} onChangeText={setMr} autoCapitalize="characters" placeholder="As printed on your hospital card" />
        <Button title="Find my records" onPress={discover} loading={busy} />
        <Button title="Choose another hospital" variant="secondary" onPress={() => { setHip(null); setError(null); setInfo(null); }} />
      </Screen>
    );
  }

  const list = mode === 'hospital' ? results : programs;
  return (
    <Screen>
      <View style={{ flexDirection: 'row', marginBottom: 6 }}>
        <Chip label="Hospital" selected={mode === 'hospital'} onPress={() => setMode('hospital')} />
        <Chip label="Health programme" selected={mode === 'program'} onPress={() => setMode('program')} />
      </View>
      {error && <Banner>{error}</Banner>}
      {mode === 'hospital' && (
        <>
          <Field label="Search hospital by name" value={q} onChangeText={setQ} placeholder="At least 3 letters" returnKeyType="search" onSubmitEditing={search} />
          <Button title="Search" onPress={search} disabled={q.trim().length < 3} loading={busy} />
        </>
      )}
      {mode === 'program' && !programs && !error && <Loading />}
      {list?.length === 0 && <Body muted style={{ marginTop: 12 }}>No participating facility matches. Only facilities connected to ABDM are listed.</Body>}
      {list?.map((p) => (
        <Card key={p.id} onPress={() => setHip(p)} accessibilityLabel={`Choose ${p.name}`}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text }}>{p.name}</Text>
          <Body muted>{[p.city, p.isGovt ? 'Government' : null, p.id].filter(Boolean).join(' · ')}</Body>
        </Card>
      ))}
    </Screen>
  );
}
