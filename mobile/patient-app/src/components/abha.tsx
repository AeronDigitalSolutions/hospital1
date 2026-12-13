import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Body, Button, Field, colors } from './ui';

/** OTP entry with the resend button locked for 60 seconds (ABDM rule), saying why it waits. */
export function OtpBox({
  message,
  onVerify,
  onResend,
  busy,
  resendAfter = 60,
  label = 'Enter the 6-digit OTP',
  verifyLabel = 'Verify',
}: {
  message?: string | null;
  onVerify: (otp: string) => void;
  onResend?: () => Promise<void> | void;
  busy?: boolean;
  resendAfter?: number;
  label?: string;
  verifyLabel?: string;
}) {
  const [otp, setOtp] = useState('');
  const [left, setLeft] = useState(resendAfter);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <View>
      {message ? <Body muted style={{ marginBottom: 10 }}>{message}</Body> : null}
      <Field
        label={label}
        value={otp}
        onChangeText={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        placeholder="••••••"
      />
      <Button title={verifyLabel} onPress={() => onVerify(otp)} disabled={otp.length !== 6} loading={busy} />
      {onResend ? (
        <Pressable
          disabled={left > 0}
          onPress={async () => {
            setLeft(resendAfter);
            setOtp('');
            await onResend();
          }}
          accessibilityRole="button"
          accessibilityState={{ disabled: left > 0 }}
          style={{ paddingVertical: 12, alignItems: 'center' }}
        >
          <Text style={{ color: left > 0 ? colors.muted : colors.primary, fontWeight: '600' }}>
            {left > 0 ? `Resend OTP in ${left}s (OTPs can be resent after a minute)` : 'Resend OTP'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Check({ label, checked, onToggle, hint, disabled }: { label: string; checked: boolean; onToggle: () => void; hint?: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8, gap: 10, opacity: disabled ? 0.5 : 1 }}
    >
      <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={checked ? colors.primary : colors.muted} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, color: colors.text }}>{label}</Text>
        {hint ? <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

/** A plain YYYY-MM-DD date field (no native picker dependency). */
export function DateField({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error?: string | null }) {
  return (
    <Field
      label={label}
      value={value}
      onChangeText={(v) => onChange(v.replace(/[^\d-]/g, '').slice(0, 10))}
      placeholder="YYYY-MM-DD"
      keyboardType="numbers-and-punctuation"
      error={error}
    />
  );
}
export const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

export function Steps({ step, total }: { step: number; total: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, marginBottom: 14 }} accessibilityLabel={`Step ${step} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < step ? colors.primary : colors.border }} />
      ))}
    </View>
  );
}

export function InfoNote({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginVertical: 8 }}>
      <Ionicons name="information-circle-outline" size={18} color={colors.primaryDark} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 19, color: colors.primaryDark }}>{children}</Text>
    </View>
  );
}

export function MenuRow({ icon, title, subtitle, onPress, badge }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; subtitle?: string; onPress: () => void; badge?: string | number | null }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name={icon} size={24} color={colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{title}</Text>
        {subtitle ? <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>{subtitle}</Text> : null}
      </View>
      {badge ? (
        <View style={{ backgroundColor: colors.danger, borderRadius: 999, minWidth: 22, paddingHorizontal: 6, paddingVertical: 2, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{badge}</Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

export const statusTone = (s: string): 'info' | 'success' | 'danger' | 'muted' | 'warning' =>
  s === 'GRANTED' ? 'success' : s === 'REQUESTED' ? 'warning' : s === 'DENIED' || s === 'REVOKED' ? 'danger' : 'muted';
export const statusLabel = (s: string) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');
