import React from 'react';
import { Linking } from 'react-native';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { HOSPITAL_NAME, PRIVACY_POLICY_URL, SUPPORT_PHONE } from '../../lib/config';
import { formatDate, titleCase } from '../../lib/format';
import { Banner, Body, Button, Card, Row, Screen, Subtitle } from '../../components/ui';

export default function Profile() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  if (!profile) {
    return (
      <Screen>
        <Banner kind="warning">Your profile will appear once the phone is back online.</Banner>
        <Button title="Sign out" variant="secondary" onPress={signOut} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Card onPress={() => router.push('/hospitals')} accessibilityLabel={`Hospital: ${profile.hospital?.name ?? HOSPITAL_NAME}. Open My hospitals`}>
        <Row label="Hospital" value={profile.hospital?.name ?? HOSPITAL_NAME} />
        <Body muted style={{ fontSize: 13 }}>My hospitals: switch or register at another hospital ›</Body>
      </Card>
      <Card>
        <Row label="Name" value={profile.fullName} />
        <Row label="UHID" value={profile.uhid} />
        <Row label="Date of birth" value={formatDate(profile.dateOfBirth)} />
        <Row label="Gender" value={titleCase(profile.gender)} />
        <Row label="Blood group" value={profile.bloodGroup === 'UNKNOWN' ? null : profile.bloodGroup.replace('_POSITIVE', '+').replace('_NEGATIVE', '-')} />
        <Row label="Mobile" value={profile.phone} />
        <Row label="ABHA number" value={profile.abhaNumber} />
      </Card>
      <Body muted style={{ fontSize: 13 }}>To correct your details, please visit the registration desk with an ID proof.</Body>

      <Subtitle>Help</Subtitle>
      <Card>
        <Body>{profile.hospital?.name ?? HOSPITAL_NAME}</Body>
        {profile.hospital?.phone ? (
          <Button title={`Call ${profile.hospital.phone}`} variant="secondary" onPress={() => Linking.openURL(`tel:${profile.hospital!.phone}`)} />
        ) : SUPPORT_PHONE ? <Button title={`Call ${SUPPORT_PHONE}`} variant="secondary" onPress={() => Linking.openURL(`tel:${SUPPORT_PHONE}`)} /> : null}
        <Button title="Privacy policy" variant="secondary" onPress={() => Linking.openURL(PRIVACY_POLICY_URL)} />
      </Card>

      <Button title="Sign out" variant="secondary" onPress={signOut} />
      <Button title="Delete my account" variant="danger" onPress={() => router.push('/delete-account')} />
      <Body muted style={{ fontSize: 12, marginTop: 16, textAlign: 'center' }}>
        Version {Constants.expoConfig?.version ?? '1.0.0'}
      </Body>
    </Screen>
  );
}
