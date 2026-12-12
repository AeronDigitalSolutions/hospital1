import React, { useState } from 'react';
import { api, ApiError, clearSession } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Banner, Body, Button, Field, Screen, Title } from '../components/ui';

export default function DeleteAccount() {
  const { signOut } = useAuth();
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const remove = async () => {
    setError(null);
    setLoading(true);
    try {
      await api('/me/account', { method: 'DELETE', json: { confirm: confirm.trim() } });
      await clearSession();
      await signOut();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not delete the account');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Title>Delete your app account</Title>
      <Body>This permanently deletes your login for this app and signs you out on all devices.</Body>
      <Body style={{ marginTop: 10 }}>
        Your hospital medical record (UHID, visits, prescriptions and reports) is not deleted, because hospitals are
        required by law to keep medical records. You can still be treated at the hospital and can sign up again later
        with the same mobile number.
      </Body>
      <Body style={{ marginTop: 10, marginBottom: 16 }}>To confirm, type DELETE below.</Body>
      {error && <Banner>{error}</Banner>}
      <Field label="Type DELETE" value={confirm} onChangeText={setConfirm} autoCapitalize="characters" />
      <Button title="Delete my account" variant="danger" onPress={remove} disabled={confirm.trim() !== 'DELETE'} loading={loading} />
    </Screen>
  );
}
