import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { abhaApi, errorText, formatIsoDate, waitForAnswer, type GatewayRequest } from '../../lib/abha';
import { Banner, Body, Button, Card, Field, Row, Screen, Subtitle, colors } from '../../components/ui';
import { Check, InfoNote } from '../../components/abha';

interface HistoryItem { hipId: string; hipName: string; tokenNumber: string | null; createdAt: string | null; expiry: string | number | null }

/** Reads the hospital id and counter from an ABDM Scan & Share QR or our own app link. */
function readCode(raw: string): { hipId: string; counterId: string } | null {
  try {
    const u = new URL(raw.trim());
    const hipId = u.searchParams.get('hip-id') ?? u.searchParams.get('hipId') ?? '';
    const counterId = u.searchParams.get('counter-id') ?? u.searchParams.get('counterId') ?? u.searchParams.get('context') ?? '';
    return hipId ? { hipId, counterId } : null;
  } catch {
    const m = /^([A-Za-z0-9._-]{2,60})(?:[:/ ]([A-Za-z0-9._-]{1,40}))?$/.exec(raw.trim());
    return m ? { hipId: m[1]!, counterId: m[2] ?? '' } : null;
  }
}

/** Token expiry comes as seconds from now or as a date. */
function expiryText(expiry: string | number | null | undefined, from: number) {
  if (expiry == null || expiry === '') return null;
  const n = Number(expiry);
  const at = Number.isFinite(n) && n < 1e9 ? new Date(from + n * 1000) : new Date(Number.isFinite(n) ? n : String(expiry));
  return Number.isNaN(at.getTime()) ? null : at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/** P2 Scan & Share: scan the registration-desk QR, agree, share the ABHA profile, get a queue token. */
export default function ScanAndShare() {
  const params = useLocalSearchParams<{ code?: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState(params.code ?? '');
  const [target, setTarget] = useState<{ hipId: string; counterId: string } | null>(params.code ? readCode(params.code) : null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<{ number: string; expiry: string | null; hipId: string } | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    if (params.code) {
      setCode(params.code);
      setTarget(readCode(params.code));
    }
  }, [params.code]);

  const loadHistory = useCallback(() => {
    abhaApi<HistoryItem[]>('/share/history').then(setHistory).catch(() => setHistory([]));
  }, []);
  useFocusEffect(loadHistory);

  const startScan = async () => {
    setError(null);
    const p = permission?.granted ? permission : await requestPermission();
    if (!p.granted) {
      setError('Camera permission is needed to scan the QR code. You can type the code instead.');
      return;
    }
    handled.current = false;
    setScanning(true);
  };

  const onScanned = ({ data }: { data: string }) => {
    if (handled.current) return;
    handled.current = true;
    setScanning(false);
    const t = readCode(data);
    if (!t) {
      setError('This is not a hospital Scan & Share QR code');
      return;
    }
    setCode(data);
    setTarget(t);
  };

  const useTyped = () => {
    const t = readCode(code);
    if (!t) return setError('This is not a hospital Scan & Share code');
    setError(null);
    setTarget(t);
  };

  const share = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const started = await abhaApi<GatewayRequest>('/share', { method: 'POST', json: { hipId: target.hipId, counterId: target.counterId || undefined, consent: true } });
      const at = Date.now();
      const r = started.status === 'PENDING' ? await waitForAnswer(started.id) : started;
      if (r.status === 'DONE' && r.result?.tokenNumber) {
        setToken({ number: String(r.result.tokenNumber), expiry: expiryText(r.result.expiry, at), hipId: target.hipId });
        loadHistory();
      } else {
        setError(r.status === 'PENDING' || r.error === 'UNREACHABLE' ? 'Couldn’t Connect: We are sorry. Unable to contact your hospital. Please try again later' : r.error ?? 'The hospital did not return a token');
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (token) {
    return (
      <Screen>
        <Banner kind="success">Your profile was shared with the hospital.</Banner>
        <Card style={{ alignItems: 'center', paddingVertical: 24 }}>
          <Body muted>Your token number</Body>
          <Text style={{ fontSize: 56, fontWeight: '800', color: colors.primary }} accessibilityLabel={`Token number ${token.number}`}>{token.number}</Text>
          <Body muted>{token.hipId}</Body>
          {token.expiry && <Body muted>Valid until {token.expiry}</Body>}
        </Card>
        <InfoNote>Show this token at the registration counter. The staff can see your name, age, gender, mobile and ABHA, so you do not need to fill a form.</InfoNote>
        <Button title="Done" onPress={() => { setToken(null); setTarget(null); setAgreed(false); setCode(''); }} />
      </Screen>
    );
  }

  if (scanning) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScanned} />
        <View style={{ padding: 16, backgroundColor: colors.bg }}>
          <Body>Point the camera at the QR code at the registration desk.</Body>
          <Button title="Cancel" variant="secondary" onPress={() => setScanning(false)} />
        </View>
      </View>
    );
  }

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      {!target ? (
        <>
          <Body muted>Skip the registration queue: scan the hospital’s QR code to share your ABHA profile and get a token.</Body>
          <Button title="Scan QR code" onPress={startScan} />
          <Field label="Or type the code under the QR" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} placeholder="e.g. IN0910000123:OPD1" />
          <Button title="Continue" variant="secondary" onPress={useTyped} disabled={!code.trim()} />
        </>
      ) : (
        <>
          <Card>
            <Row label="Hospital" value={target.hipId} />
            <Row label="Counter" value={target.counterId || '—'} />
          </Card>
          <Card>
            <Check
              label="I agree to share my ABHA profile (name, ABHA number and address, gender, date of birth, mobile and address) with this hospital for registration."
              checked={agreed}
              onToggle={() => setAgreed((v) => !v)}
            />
          </Card>
          <Button title="Share profile" onPress={share} disabled={!agreed} loading={busy} />
          <Button title="Scan another code" variant="secondary" onPress={() => { setTarget(null); setAgreed(false); }} />
        </>
      )}
      {history && history.length > 0 && (
        <>
          <Subtitle>Shared recently</Subtitle>
          {history.map((h, i) => (
            <Card key={`${h.hipId}-${i}`}>
              <Row label={h.hipName || h.hipId} value={h.tokenNumber ? `Token ${h.tokenNumber}` : null} />
              <Body muted style={{ fontSize: 13 }}>{formatIsoDate(h.createdAt)}</Body>
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
