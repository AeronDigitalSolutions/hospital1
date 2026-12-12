import React, { useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { api, ApiError } from '../../lib/api';
import { pending } from '../../lib/pending';
import { HOSPITAL_NAME, PRIVACY_POLICY_URL } from '../../lib/config';
import { Banner, Body, Button, Field, Screen, Title, colors } from '../../components/ui';

export default function SignIn() {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const digits = phone.replace(/\D/g, '').slice(-10);

  const submit = async () => {
    setError(null);
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setError('Enter your 10-digit mobile number');
      return;
    }
    setLoading(true);
    try {
      await api('/auth/patient/otp/request', { method: 'POST', json: { phone: digits } });
      pending.phone = digits;
      router.push('/verify');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send the code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges={['top', 'bottom']}>
        <View style={{ marginTop: 32, marginBottom: 24 }}>
          <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 15, marginBottom: 8 }}>{HOSPITAL_NAME}</Text>
          <Title>Sign in</Title>
          <Body muted>Book appointments, see your token number and view your prescriptions.</Body>
        </View>
        {error && <Banner>{error}</Banner>}
        <Field
          label="Mobile number"
          placeholder="98765 43210"
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          maxLength={14}
          value={phone}
          onChangeText={setPhone}
          onSubmitEditing={submit}
          returnKeyType="next"
        />
        <Button title="Send code" onPress={submit} loading={loading} />
        <Body muted style={{ marginTop: 16, fontSize: 13 }}>
          We will send a 6-digit code by SMS. By continuing you agree to the{' '}
          <Text style={{ color: colors.primary, textDecorationLine: 'underline' }} onPress={() => Linking.openURL(PRIVACY_POLICY_URL)}>
            privacy policy
          </Text>
          .
        </Body>
      </Screen>
    </KeyboardAvoidingView>
  );
}
