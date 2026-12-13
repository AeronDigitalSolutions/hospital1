import React, { useEffect, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { abhaApi, autoApprovals, errorText, formatIsoDate, HI_TYPE_LABELS, HI_TYPES, rememberAutoApproval } from '../../../lib/abha';
import { Banner, Body, Button, Card, Field, Loading, Row, Screen, StatusPill, Subtitle, colors } from '../../../components/ui';
import { Check, DateField, isDate, statusLabel, statusTone } from '../../../components/abha';
import type { SubRequest } from '../subscriptions';

interface Subscription {
  id: string;
  status: string;
  createdAt: string | null;
  grantedAt: string | null;
  purpose: string;
  requester: { id: string; name: string; type: string };
  sources: { hip: { id: string; name: string } | null; categories: string[]; hiTypes: string[]; dateFrom: string | null; dateTo: string | null; status: string | null }[];
}
interface Facility { hipId: string; hipName: string }

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const toggle = (set: Set<string>, v: string) => {
  const n = new Set(set);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
};

/**
 * One subscription request (approve with choices, or deny) or one granted subscription
 * (edit, pause/resume, and its auto-approval rule).
 */
export default function SubscriptionDetail() {
  const { id, kind, hiuId } = useLocalSearchParams<{ id: string; kind?: string; hiuId?: string }>();
  const router = useRouter();
  const isSub = kind === 'subscription';
  const [req, setReq] = useState<SubRequest | null>(null);
  const [sub, setSub] = useState<Subscription | null>(null);
  const [links, setLinks] = useState<Facility[]>([]);
  const [editing, setEditing] = useState(false);
  const [allHips, setAllHips] = useState(true);
  const [hips, setHips] = useState<Set<string>>(new Set());
  const [types, setTypes] = useState<Set<string>>(new Set(HI_TYPES));
  const [cats, setCats] = useState<Set<string>>(new Set(['LINK', 'DATA']));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [auto, setAuto] = useState(false);
  const [autoId, setAutoId] = useState<string | null>(null);
  const [autoOn, setAutoOn] = useState(true);
  const [paused, setPaused] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const fill = (s: { categories: string[]; dateFrom: string | null; dateTo: string | null; hips: string[]; hiTypes?: string[] }) => {
    setCats(new Set(s.categories.length ? s.categories : ['LINK', 'DATA']));
    setFrom(day(s.dateFrom));
    setTo(day(s.dateTo));
    setAllHips(!s.hips.length);
    setHips(new Set(s.hips));
    if (s.hiTypes?.length) setTypes(new Set(s.hiTypes));
  };

  useEffect(() => {
    abhaApi<Facility[]>('/links').then(setLinks).catch(() => setLinks([]));
    if (isSub) {
      abhaApi<Subscription>(`/subscriptions/${encodeURIComponent(id)}`)
        .then((s) => {
          setSub(s);
          setPaused(s.status === 'DISABLED' || s.status === 'INACTIVE');
          const first = s.sources[0];
          fill({
            categories: first?.categories ?? [],
            dateFrom: first?.dateFrom ?? null,
            dateTo: first?.dateTo ?? null,
            hips: s.sources.map((x) => x.hip?.id).filter((x): x is string => Boolean(x)),
            hiTypes: [...new Set(s.sources.flatMap((x) => x.hiTypes))],
          });
        })
        .catch((e) => setError(errorText(e)));
      autoApprovals().then((all) => setAutoId(all[id] ?? null));
    } else {
      abhaApi<SubRequest>(`/subscriptions/requests/${encodeURIComponent(id)}`)
        .then((r) => {
          setReq(r);
          fill({ categories: r.categories, dateFrom: r.dateFrom, dateTo: r.dateTo, hips: r.hips.map((h) => h.id) });
        })
        .catch((e) => setError(errorText(e)));
    }
  }, [id, isSub]);

  const choices = () => {
    if (!types.size) throw new Error('Choose at least one type of record');
    if (!cats.size) throw new Error('Choose new visits and/or new records');
    if (!isDate(from) || !isDate(to)) throw new Error('Enter dates as YYYY-MM-DD');
    if (!allHips && !hips.size) throw new Error('Choose the hospitals, or allow all');
    return { allHips, hipIds: allHips ? [] : [...hips], hiTypes: [...types], categories: [...cats], dateFrom: `${from}T00:00:00.000Z`, dateTo: `${to}T23:59:59.000Z` };
  };

  const act = async (fn: () => Promise<void>) => {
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

  const approve = () =>
    act(async () => {
      const out = await abhaApi<{ subscriptionId: string | null; autoApprovalId: string | null; message: string }>(`/subscriptions/requests/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        json: { ...choices(), autoApprove: auto },
      });
      if (out.subscriptionId && out.autoApprovalId) await rememberAutoApproval(out.subscriptionId, out.autoApprovalId);
      setDone(`Subscription approved.${out.autoApprovalId ? ' Matching consent requests from this app will be approved automatically.' : ''}`);
    });

  const deny = () =>
    Alert.alert('Deny this subscription?', `${req?.hiu.name} will not be told about new visits or records.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Deny',
        style: 'destructive',
        onPress: () =>
          act(async () => {
            await abhaApi(`/subscriptions/requests/${encodeURIComponent(id)}/deny`, { method: 'POST', json: { reason: reason.trim() || undefined } });
            setDone('Subscription request denied.');
          }),
      },
    ]);

  const save = () =>
    act(async () => {
      const s = await abhaApi<Subscription>(`/subscriptions/${encodeURIComponent(id)}`, { method: 'PUT', json: { ...choices(), hiuId: sub?.requester.id || hiuId } });
      setSub(s);
      setEditing(false);
    });

  const setActive = (on: boolean) =>
    act(async () => {
      await abhaApi(`/subscriptions/${encodeURIComponent(id)}/${on ? 'enable' : 'disable'}`, { method: 'POST' });
      setPaused(!on);
    });

  const setAutoActive = (on: boolean) =>
    act(async () => {
      if (autoId) {
        await abhaApi(`/auto-approvals/${encodeURIComponent(autoId)}/${on ? 'enable' : 'disable'}`, { method: 'POST' });
        setAutoOn(on);
      } else if (on) {
        const c = choices();
        const out = await abhaApi<{ autoApprovalId: string | null }>('/auto-approvals', {
          method: 'POST',
          json: { hiuId: sub?.requester.id || hiuId, allHips: c.allHips, hipIds: c.hipIds, hiTypes: c.hiTypes, dateFrom: c.dateFrom, dateTo: c.dateTo },
        });
        if (out.autoApprovalId) {
          await rememberAutoApproval(id, out.autoApprovalId);
          setAutoId(out.autoApprovalId);
          setAutoOn(true);
        }
      }
    });

  if (done) {
    return (
      <Screen>
        <Banner kind="success">{done}</Banner>
        <Button title="Back to subscriptions" onPress={() => router.back()} />
      </Screen>
    );
  }
  const loaded = isSub ? sub : req;
  if (!loaded) return <Screen>{error ? <Banner>{error}</Banner> : <Loading />}</Screen>;

  const name = isSub ? sub!.requester.name : req!.hiu.name;
  const hipChoices: Facility[] = [...links, ...(req?.hips ?? []).filter((h) => !links.some((l) => l.hipId === h.id)).map((h) => ({ hipId: h.id, hipName: h.name }))];

  const form = (
    <>
      <Subtitle>Tell {name} about</Subtitle>
      <Card>
        <Check label="New visits (LINK)" hint="When a hospital links a new visit to your ABHA" checked={cats.has('LINK')} onToggle={() => setCats((s) => toggle(s, 'LINK'))} />
        <Check label="New records (DATA)" hint="When new records are added to a linked visit" checked={cats.has('DATA')} onToggle={() => setCats((s) => toggle(s, 'DATA'))} />
      </Card>
      <Subtitle>Hospitals</Subtitle>
      <Card>
        <Check label="All hospitals, including ones I link later" checked={allHips} onToggle={() => setAllHips((v) => !v)} />
        {!allHips && hipChoices.map((h) => <Check key={h.hipId} label={h.hipName} checked={hips.has(h.hipId)} onToggle={() => setHips((s) => toggle(s, h.hipId))} />)}
        {!allHips && hipChoices.length === 0 && <Body muted>No linked hospitals yet.</Body>}
      </Card>
      <Subtitle>Types of record</Subtitle>
      <Card>
        {HI_TYPES.map((t) => (
          <Check key={t} label={HI_TYPE_LABELS[t]!} checked={types.has(t)} onToggle={() => setTypes((s) => toggle(s, t))} />
        ))}
      </Card>
      <Subtitle>Period</Subtitle>
      <DateField label="From" value={from} onChange={setFrom} />
      <DateField label="To" value={to} onChange={setTo} />
    </>
  );

  if (!isSub) {
    const r = req!;
    return (
      <Screen>
        {error && <Banner>{error}</Banner>}
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, flex: 1 }}>{r.hiu.name}</Text>
            <StatusPill label={statusLabel(r.status)} tone={statusTone(r.status)} />
          </View>
          <Row label="Type" value={r.hiu.type === 'HEALTH_LOCKER' ? 'Health locker' : 'Health information user'} />
          <Row label="Purpose" value={r.purpose} />
          <Row label="Hospitals" value={r.hips.length ? r.hips.map((h) => h.name).join(', ') : 'All'} />
          <Row label="Period" value={`${formatIsoDate(r.dateFrom)} – ${formatIsoDate(r.dateTo)}`} />
          <Row label="Asked on" value={formatIsoDate(r.createdAt)} />
        </Card>
        {r.status === 'REQUESTED' ? (
          <>
            {form}
            <Card>
              <Check
                label={`Approve ${r.hiu.name}'s consent requests automatically`}
                hint="Only for the hospitals, record types and period above. You can turn this off later."
                checked={auto}
                onToggle={() => setAuto((v) => !v)}
              />
            </Card>
            <Button title="Approve" onPress={approve} loading={busy} />
            <Field label="Reason for denying (optional)" value={reason} onChangeText={setReason} maxLength={200} />
            <Button title="Deny" variant="danger" onPress={deny} disabled={busy} />
          </>
        ) : (
          <Body muted>This request is {statusLabel(r.status).toLowerCase()}.</Body>
        )}
      </Screen>
    );
  }

  const s = sub!;
  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, flex: 1 }}>{s.requester.name}</Text>
          <StatusPill label={paused ? 'Paused' : statusLabel(s.status)} tone={paused ? 'muted' : statusTone(s.status)} />
        </View>
        <Row label="Purpose" value={s.purpose} />
        <Row label="Granted on" value={formatIsoDate(s.grantedAt)} />
      </Card>
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.text }}>Subscription active</Text>
            <Body muted style={{ fontSize: 13 }}>Pause to stop notifications for now</Body>
          </View>
          <Switch value={!paused} onValueChange={setActive} disabled={busy} accessibilityLabel="Subscription active" />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.text }}>Auto-approve consent requests</Text>
            <Body muted style={{ fontSize: 13 }}>From {s.requester.name}, within this subscription</Body>
          </View>
          <Switch value={Boolean(autoId) && autoOn} onValueChange={setAutoActive} disabled={busy} accessibilityLabel="Auto-approve consent requests" />
        </View>
      </Card>
      {!editing ? (
        <>
          <Subtitle>What is included</Subtitle>
          {s.sources.map((x, i) => (
            <Card key={i}>
              <Row label="Hospital" value={x.hip?.name ?? 'All hospitals'} />
              <Row label="Told about" value={x.categories.map((c) => (c === 'LINK' ? 'New visits' : 'New records')).join(', ')} />
              <Row label="Records" value={x.hiTypes.map((t) => HI_TYPE_LABELS[t] ?? t).join(', ')} />
              <Row label="Period" value={`${formatIsoDate(x.dateFrom)} – ${formatIsoDate(x.dateTo)}`} />
            </Card>
          ))}
          <Button title="Edit subscription" variant="secondary" onPress={() => setEditing(true)} />
        </>
      ) : (
        <>
          {form}
          <Button title="Save changes" onPress={save} loading={busy} />
          <Button title="Cancel" variant="secondary" onPress={() => setEditing(false)} />
        </>
      )}
    </Screen>
  );
}
