import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useProfileStore } from '../ProfileContext';
import type { Profile } from '../profileModel';
import { profileAvatar } from '../../utils/profileAvatars';
import { onyxHaptics } from '../../utils/onyxHaptics';
import { AvatarCarousel } from './AvatarCarousel';
import { Action, Toggle, s, theme } from './ProfileControls';

export type ProfileInput = { name: string; avatarId: string; lock: boolean; pin: string };
function Field({
  label,
  value,
  change,
  secret = false,
  invalid = false,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  secret?: boolean;
  invalid?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={style.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        value={value}
        accessibilityLabel={label}
        onChangeText={v => change(secret ? v.replace(/[^0-9]/g, '') : v)}
        maxLength={secret ? 4 : 20}
        secureTextEntry={secret}
        keyboardType={secret ? 'number-pad' : 'default'}
        autoComplete="off"
        autoCorrect={false}
        selectionColor="#DBA9BB"
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        style={[style.input, invalid && { borderColor: '#DA8297' }, focus && { borderColor: '#FFF' }]}
      />
    </View>
  );
}

export function ProfileEditor({
  profile,
  first,
  removable,
  save,
  remove,
  cancel,
  reduced,
}: {
  profile?: Profile;
  first: boolean;
  removable: boolean;
  save: (input: ProfileInput) => Promise<void>;
  remove: () => void;
  cancel?: () => void;
  reduced: boolean;
}) {
  const store = useProfileStore();
  const [name, setName] = useState(profile?.name ?? '');
  const [avatar, setAvatar] = useState(profileAvatar(profile?.avatarId).id);
  const [lock, setLock] = useState(!!profile?.pinHash);
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [changing, setChanging] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const mounted = useRef(true);
  const needsPin = lock && (!profile?.pinHash || changing);
  useEffect(() => {
    mounted.current = true;
    let live = true;
    if (first)
      void store
        .hasLegacyUserData()
        .then(value => {
          if (live) setLegacy(value);
        })
        .catch(() => {});
    return () => {
      live = false;
      mounted.current = false;
    };
  }, [first, store]);
  async function submit() {
    if (working.current) return;
    const clean = name.trim();
    if (!clean || Array.from(clean).length > 20) {
      setError('Enter a name between 1 and 20 characters.');
      return;
    }
    if (needsPin && (!/^\d{4}$/.test(pin) || pin !== confirm)) {
      setError(pin.length !== 4 ? 'Enter a 4-digit PIN.' : 'The PINs don’t match.');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    try {
      await save({ name: clean, avatarId: avatar, lock, pin: needsPin ? pin : '' });
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'Could not save profile. Try again.');
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={style.content}>
        <View style={style.form}>
          <Text accessibilityRole="header" style={s.heading}>
            {profile ? 'Edit profile' : 'Create profile'}
          </Text>
          <AvatarCarousel id={avatar} choose={setAvatar} reduced={reduced} />
          <Field label="Your Name" value={name} change={setName} invalid={!!error && !name.trim()} />
          <View style={style.lockCard}>
            <Toggle
              label="Lock with 4-digit PIN"
              checked={lock}
              toggle={() => {
                onyxHaptics.tick();
                setLock(!lock);
                setChanging(false);
                setPin('');
                setConfirm('');
                setError('');
              }}
            />
            {lock && profile?.pinHash && !changing && (
              <Action compact label="Change PIN" press={() => setChanging(true)} />
            )}
            {needsPin && (
              <View style={style.inputs}>
                <Field secret label="4-digit PIN" value={pin} change={setPin} />
                <Field secret label="Confirm PIN" value={confirm} change={setConfirm} />
              </View>
            )}
          </View>
          {legacy && first && (
            <View style={style.legacy}>
              <Icon name="bookmark-border" size={18} color="#DBC0C9" />
              <Text style={[s.label, { flex: 1 }]}>
                Your saved My List &amp; Continue Watching will be kept in this profile
              </Text>
            </View>
          )}
          {!!error && (
            <Text style={s.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          )}
          <Action primary label={profile ? 'Save' : 'Continue'} disabled={busy} press={submit} />
          {cancel && <Action label="Cancel" disabled={busy} press={cancel} />}
          {profile && removable && <Action destructive label="Delete profile" disabled={busy} press={remove} />}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
const style = StyleSheet.create({
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 18,
  },
  form: { width: '100%', maxWidth: 440, gap: 12 },
  field: { flexGrow: 1, minWidth: 0, gap: 5 },
  input: {
    height: 47,
    borderWidth: 1,
    borderColor: '#FFFFFF28',
    backgroundColor: '#121219',
    color: '#FFF',
    fontFamily: theme.font,
    fontSize: 16,
    borderRadius: 13,
    paddingHorizontal: 14,
  },
  inputs: { flexDirection: 'row', padding: 8, gap: 10 },
  lockCard: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: theme.glass,
    padding: 3,
  },
  legacy: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5C9D321',
    backgroundColor: '#19151C',
    padding: 12,
    gap: 9,
    borderRadius: 14,
  },
});
