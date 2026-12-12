import React, { useEffect, useState } from 'react';
import { Linking, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { pending } from '../../lib/pending';
import { PRIVACY_POLICY_URL } from '../../lib/config';
import type { LoginResult } from '../../lib/types';
import { Banner, Body, Button, Chip, Field, Screen, Title, colors } from '../../components/ui';

export default function Register() {
  const router = useRouter();
  const { completeSignIn } = useAuth();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [gender, setGender] = useState<'MALE' | 'FEMALE' | 'OTHER' | null>(null);
  const [dob, setDob] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!pending.registration) router.replace('/sign-in');
  }, [router]);

  const submit = async () => {
    setError(null);
    if (!firstName.trim() || !lastName.trim()) return setError('Enter your first and last name');
    if (!gender) return setError('Select your gender');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return setError('Enter the date of birth as YYYY-MM-DD');
    if (!consent) return setError('Please give consent to create your health record');
    setLoading(true);
    try {
      const session = await api<LoginResult>('/auth/patient/register', {
        method: 'POST',
        json: {
          registrationToken: pending.registration!.registrationToken,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          gender,
          dateOfBirth: dob,
          email: email.trim() || null,
          consentToDataProcessing: true,
        },
      });
      pending.registration = null;
      await completeSignIn(session);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen>
      <Title>Create your health record</Title>
      <Body muted>You will get a UHID (hospital ID) that the hospital uses for all your visits.</Body>
      <View style={{ height: 16 }} />
      {error && <Banner>{error}</Banner>}
      <Field label="First name" value={firstName} onChangeText={setFirstName} autoComplete="given-name" textContentType="givenName" />
      <Field label="Last name" value={lastName} onChangeText={setLastName} autoComplete="family-name" textContentType="familyName" />
      <Text style={{ fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 6 }}>Gender</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
        {(['FEMALE', 'MALE', 'OTHER'] as const).map((g) => (
          <Chip key={g} label={g === 'FEMALE' ? 'Female' : g === 'MALE' ? 'Male' : 'Other'} selected={gender === g} onPress={() => setGender(g)} />
        ))}
      </View>
      <Field label="Date of birth (YYYY-MM-DD)" placeholder="1985-07-21" value={dob} onChangeText={setDob} keyboardType="numbers-and-punctuation" maxLength={10} />
      <Field label="Email (optional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
        <Switch value={consent} onValueChange={setConsent} accessibilityLabel="Consent to create and process my health record" />
        <Text style={{ flex: 1, marginLeft: 10, color: colors.text, fontSize: 14, lineHeight: 20 }}>
          I consent to the hospital creating and processing my health record as described in the{' '}
          <Text style={{ color: colors.primary, textDecorationLine: 'underline' }} onPress={() => Linking.openURL(PRIVACY_POLICY_URL)}>
            privacy policy
          </Text>
          .
        </Text>
      </View>
      <Button title="Create record" onPress={submit} loading={loading} />
    </Screen>
  );
}
