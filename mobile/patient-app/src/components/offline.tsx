import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ageText } from '../lib/cache';
import { useOutbox } from '../lib/outbox';
import { colors } from './ui';

/** "No signal — showing what was saved 2 h ago". Nothing when the copy is live. */
export function SyncNote({ offline, savedAt }: { offline: boolean; savedAt: number | null }) {
  if (!offline) return null;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.warningSoft, borderRadius: 10, padding: 10, marginBottom: 10 }}
      accessibilityRole="alert"
    >
      <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
      <Text style={{ color: colors.warning, fontSize: 13, flex: 1 }}>
        No internet. Showing what was saved{savedAt ? ` ${ageText(savedAt)}` : ''}. Pull down to try again.
      </Text>
    </View>
  );
}

/** Actions waiting for a signal, and ones the hospital refused when they were finally sent. */
export function OutboxNote() {
  const { pending, failures, dismissFailures } = useOutbox();
  if (!pending.length && !failures.length) return null;
  return (
    <View style={{ marginBottom: 10 }}>
      {pending.length > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.primarySoft, borderRadius: 10, padding: 10 }}>
          <Ionicons name="time-outline" size={18} color={colors.primaryDark} />
          <Text style={{ color: colors.primaryDark, fontSize: 13, flex: 1 }}>
            {pending.length === 1 ? `“${pending[0]!.label}” will be sent` : `${pending.length} actions will be sent`} when you are back online.
          </Text>
        </View>
      )}
      {failures.length > 0 && (
        <Pressable
          onPress={dismissFailures}
          accessibilityRole="button"
          accessibilityHint="Dismiss"
          style={{ backgroundColor: colors.dangerSoft, borderRadius: 10, padding: 10, marginTop: 6 }}
        >
          {failures.map((f, i) => (
            <Text key={i} style={{ color: colors.danger, fontSize: 13 }}>
              Could not {f.label.toLowerCase()}: {f.message}
            </Text>
          ))}
          <Text style={{ color: colors.danger, fontSize: 12, marginTop: 4, fontWeight: '600' }}>Tap to dismiss</Text>
        </Pressable>
      )}
    </View>
  );
}
