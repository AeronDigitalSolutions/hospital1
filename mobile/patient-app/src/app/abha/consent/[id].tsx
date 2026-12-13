import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { abhaApi, errorText, formatIsoDate, HI_TYPE_LABELS } from '../../../lib/abha';
import { Banner, Body, Button, Card, Field, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../../components/ui';
import { Check, DateField, isDate, statusLabel, statusTone } from '../../../components/abha';
import type { ConsentItem } from '../consents';

interface Detail extends ConsentItem {
  accessMode: string;
  careContexts: { patientReference?: string; careContextReference?: string }[];
  artefacts?: ConsentItem[];
}
interface Facility { hipId: string; hipName: string; patientReference: string | null; careContexts: { referenceNumber: string; display: string; hiType: string | null }[] }

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

/** One consent request (approve after narrowing it, or deny) or one approved consent (revoke). */
export default function ConsentDetail() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const router = useRouter();
  const isArtefact = kind === 'artefact';
  const [c, setC] = useState<Detail | null>(null);
  const [links, setLinks] = useState<Facility[] | null>(null);
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [erase, setErase] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const path = isArtefact ? `/consents/artefacts/${encodeURIComponent(id)}` : `/consents/requests/${encodeURIComponent(id)}`;
    abhaApi<Detail>(path)
      .then((d) => {
        setC(d);
        setTypes(new Set(d.hiTypes));
        setFrom(day(d.dateFrom));
        setTo(day(d.dateTo));
        setErase(day(d.dataEraseAt));
      })
      .catch((e) => setError(errorText(e)));
    if (!isArtefact) {
      abhaApi<Facility[]>('/links')
        .then((l) => {
          setLinks(l);
          // Start with everything linked (or, when the requester named a hospital, that hospital's records).
          setChosen(new Set(l.flatMap((f) => f.careContexts.map((cc) => `${f.hipId}|${cc.referenceNumber}`))));
        })
        .catch(() => setLinks([]));
    }
  }, [id, isArtefact]);

  const visibleLinks = useMemo(() => (links ?? []).filter((f) => !c?.hip || f.hipId === c.hip.id), [links, c]);

  const approve = async () => {
    if (!c) return;
    if (!types.size) return setError('Choose at least one type of record');
    if (!isDate(from) || !isDate(to) || !isDate(erase)) return setError('Enter dates as YYYY-MM-DD');
    // A person can only narrow what was asked, never widen it.
    if (c.dateFrom && from < day(c.dateFrom)) return setError(`The start date cannot be before ${formatIsoDate(c.dateFrom)}`);
    if (c.dateTo && to > day(c.dateTo)) return setError(`The end date cannot be after ${formatIsoDate(c.dateTo)}`);
    if (c.dataEraseAt && erase > day(c.dataEraseAt)) return setError(`The expiry cannot be after ${formatIsoDate(c.dataEraseAt)}`);
    const sources = visibleLinks
      .map((f) => ({
        hipId: f.hipId,
        careContexts: f.careContexts
          .filter((cc) => chosen.has(`${f.hipId}|${cc.referenceNumber}`))
          .map((cc) => ({ patientReference: f.patientReference, careContextReference: cc.referenceNumber })),
      }))
      .filter((s) => s.careContexts.length);
    if (!sources.length) return setError('Choose at least one linked record to share');
    setBusy(true);
    setError(null);
    try {
      await abhaApi(`/consents/requests/${encodeURIComponent(c.id)}/approve`, {
        method: 'POST',
        json: { hiTypes: [...types], dateFrom: `${from}T00:00:00.000Z`, dateTo: `${to}T23:59:59.000Z`, dataEraseAt: `${erase}T23:59:59.000Z`, sources },
      });
      setDone(`Consent approved. ${c.hiu.name} can now see the records you chose until ${formatIsoDate(erase)}.`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const deny = () =>
    Alert.alert('Deny this request?', `${c?.hiu.name} will not see your records.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Deny',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await abhaApi(`/consents/requests/${encodeURIComponent(c!.id)}/deny`, { method: 'POST', json: { reason: reason.trim() || undefined } });
            setDone('Request denied.');
          } catch (e) {
            setError(errorText(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  const revoke = (consentId: string, name: string) =>
    Alert.alert('Revoke this consent?', `${name} will no longer be able to fetch these records.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await abhaApi('/consents/revoke', { method: 'POST', json: { consentIds: [consentId] } });
            setDone('Consent revoked.');
          } catch (e) {
            setError(errorText(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  if (done) {
    return (
      <Screen>
        <Banner kind="success">{done}</Banner>
        <Button title="Back to consents" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!c) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;

  const header = (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, flex: 1 }}>{c.hiu.name}</Text>
        <StatusPill label={statusLabel(c.status)} tone={statusTone(c.status)} />
      </View>
      <Row label="Requested by" value={c.requester} />
      <Row label="Purpose" value={c.purpose} />
      <Row label="Hospital" value={c.hip?.name ?? 'All linked hospitals'} />
      <Row label="Records from" value={formatIsoDate(c.dateFrom)} />
      <Row label="Records to" value={formatIsoDate(c.dateTo)} />
      <Row label="Access ends" value={formatIsoDate(c.dataEraseAt)} />
      <Row label="Access" value={c.accessMode === 'VIEW' ? 'View only' : c.accessMode} />
      <Row label="Asked on" value={formatIsoDate(c.createdAt)} />
    </Card>
  );

  if (isArtefact || c.status !== 'REQUESTED') {
    const artefacts = isArtefact ? [c] : c.artefacts ?? [];
    return (
      <Screen>
        {error && <Banner>{error}</Banner>}
        {header}
        <Subtitle>Types of record</Subtitle>
        <Card>
          <Body>{c.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ') || '—'}</Body>
        </Card>
        {artefacts.length > 0 && <Subtitle>Consents given</Subtitle>}
        {artefacts.map((a) => (
          <Card key={a.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontWeight: '600', color: colors.text, flex: 1 }}>{a.hip?.name ?? 'Hospital'}</Text>
              <StatusPill label={statusLabel(a.status)} tone={statusTone(a.status)} />
            </View>
            <Body muted style={{ fontSize: 13 }}>
              {a.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ')} · until {formatIsoDate(a.dataEraseAt)}
            </Body>
            {a.status === 'GRANTED' && <Button title="Revoke" variant="danger" onPress={() => revoke(a.id, c.hiu.name)} loading={busy} />}
          </Card>
        ))}
      </Screen>
    );
  }

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      {header}
      <Subtitle>Types of record to share</Subtitle>
      <Card>
        {c.hiTypes.map((t) => (
          <Check
            key={t}
            label={HI_TYPE_LABELS[t] ?? t}
            checked={types.has(t)}
            onToggle={() =>
              setTypes((s) => {
                const n = new Set(s);
                if (n.has(t)) n.delete(t);
                else n.add(t);
                return n;
              })
            }
          />
        ))}
      </Card>
      <Subtitle>Period and expiry</Subtitle>
      <Body muted>You can shorten these, but not extend them.</Body>
      <DateField label="Records from" value={from} onChange={setFrom} />
      <DateField label="Records to" value={to} onChange={setTo} />
      <DateField label="Access ends on" value={erase} onChange={setErase} />
      <Subtitle>Records to share</Subtitle>
      {!links && <Loading />}
      {links && visibleLinks.length === 0 && (
        <Banner kind="warning">No linked records{c.hip ? ` at ${c.hip.name}` : ''}. Link your records first, then approve.</Banner>
      )}
      {visibleLinks.map((f) => (
        <Card key={f.hipId}>
          <Text style={{ fontWeight: '700', color: colors.text, marginBottom: 4 }}>{f.hipName}</Text>
          {f.careContexts.map((cc) => {
            const key = `${f.hipId}|${cc.referenceNumber}`;
            return (
              <Check
                key={key}
                label={cc.display}
                hint={cc.hiType ? HI_TYPE_LABELS[cc.hiType] ?? cc.hiType : undefined}
                checked={chosen.has(key)}
                onToggle={() =>
                  setChosen((s) => {
                    const n = new Set(s);
                    if (n.has(key)) n.delete(key);
                    else n.add(key);
                    return n;
                  })
                }
              />
            );
          })}
        </Card>
      ))}
      <Button title="Approve" onPress={approve} loading={busy} disabled={!visibleLinks.length} />
      <Field label="Reason for denying (optional)" value={reason} onChangeText={setReason} maxLength={200} />
      <Button title="Deny" variant="danger" onPress={deny} disabled={busy} />
    </Screen>
  );
}
