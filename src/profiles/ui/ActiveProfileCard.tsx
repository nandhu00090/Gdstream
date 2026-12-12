import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getDeviceUsage } from '../../auth/firebaseAuth';
import { onyxHaptics } from '../../utils/onyxHaptics';
import { useProfiles } from '../ProfileContext';
import { Action, Portrait, Toggle, s, theme } from './ProfileControls';

export function ActiveProfileCard({
  uid,
  idToken,
  open, compact,
}: {
  uid: string;
  idToken?: string; compact?: boolean;
  open: (manage: boolean) => void;
}) {
  const { activeProfile, store, rememberLastProfile } = useProfiles();
  const [usage, setUsage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setUsage('');
    if (idToken && activeProfile?.id)
      void getDeviceUsage({ uid, idToken })
        .then(({ activeDeviceCount, maxDevices }) => {
          if (live) setUsage('Devices: ' + activeDeviceCount + ' / ' + maxDevices);
        })
        .catch(() => {
          if (live) setUsage('Devices unavailable');
        });
    return () => {
      live = false;
    };
  }, [uid, idToken, activeProfile?.id]);
  if (!activeProfile) return null;
  return (
    <View testID="active-profile-card" style={styles.card}>
      <View style={styles.row}>
        {!compact && <Portrait id={activeProfile.avatarId} size={46} />}
        <View style={{ flex: 1 }}>
          <Text style={s.label}>Active Profile</Text>
          <Text style={styles.name} numberOfLines={1}>
            {activeProfile.name}
          </Text>
        </View>
        {!!usage && <Text style={styles.usage}>{usage}</Text>}
      </View>
      <View style={styles.buttons}>
        <Action label="Switch Profile" compact press={() => open(false)} />
        {!compact && <Action
          label="Manage Profiles"
          compact
          press={() => {
            onyxHaptics.impact();
            open(true);
          }}
        />}
      </View>
      <Toggle
        label="Remember last profile on launch"
        checked={rememberLastProfile}
        toggle={() => {
          onyxHaptics.tick();
          setError('');
          void store
            .setRememberLastProfile(!rememberLastProfile)
            .catch(() => setError('Could not save this setting.'));
        }}
      />
      {!!error && <Text style={s.error}>{error}</Text>}
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    padding: 14,
    borderWidth: 1,
    borderColor: theme.line,
    borderRadius: 18,
    backgroundColor: theme.glass,
    gap: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 18, fontFamily: theme.bold, color: '#FFF' },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  usage: {
    backgroundColor: '#272630',
    color: '#DAD7E0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontFamily: theme.font,
    fontSize: 11,
    borderRadius: 8,
    fontVariant: ['tabular-nums'],
  },
});
