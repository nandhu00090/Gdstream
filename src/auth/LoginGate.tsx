import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Session, signInWithUsernamePassword, signOut, verifyAndRefreshSession } from './firebaseAuth';

const REFRESH_MS = 45 * 60_000;
type Gate = {status: 'checking' | 'login'; error?: string; retry?: boolean} |
  {status: 'authenticated'; session: Session};

function Button({label, onPress, disabled, primary}: {label: string; onPress: () => void; disabled?: boolean; primary?: boolean}) {
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityRole="button" focusable disabled={disabled} accessibilityState={{disabled}}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}
    style={[s.button, primary && s.primary, focused && s.focused, disabled && s.disabled]}>
    <Text style={s.buttonText}>{label}</Text>
  </Pressable>;
}

export function LoginGate({children}: {children: (session: Session, logout: () => void) => ReactNode}) {
  const [gate, setGate] = useState<Gate>({status: 'checking'});
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState('');
  const passwordField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const operation = useRef(0);
  const working = useRef(false);
  const session = useRef<Session | null>(null);
  const due = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = useRef(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');

  const verify = useCallback(async function verify() {
    if (working.current) return;
    const version = ++operation.current;
    working.current = true;
    setBusy(true);
    clearTimeout(timer.current);
    if (!session.current || session.current.expiresAt <= Date.now()) setGate({status: 'checking'});
    try {
      const device = await getDeviceId();
      if (version !== operation.current) return;
      const verified = await verifyAndRefreshSession(device);
      if (version !== operation.current) return;
      session.current = verified;
      if (verified) {
        due.current = Math.min(Date.now() + REFRESH_MS, verified.expiresAt - 60_000);
        setGate({status: 'authenticated', session: verified});
        if (active.current) timer.current = setTimeout(verify, Math.max(1000, due.current - Date.now()));
      } else setGate({status: 'login'});
    } catch (error) {
      if (version === operation.current) {
        session.current = null;
        // Device identity failures can occur before refresh has reached its own cleanup.
        try { await NativeModules.SecurityVault.setAuthToken(null); } catch {}
        if (version === operation.current) setGate({status: 'login', error: message(error), retry: true});
      }
    } finally {
      if (version === operation.current) { working.current = false; setBusy(false); }
    }
  }, []);

  useEffect(() => {
    void verify();
    const sub = AppState.addEventListener('change', state => {
      active.current = state === 'active';
      clearTimeout(timer.current);
      if (active.current && session.current) {
        if (Date.now() >= due.current) void verify();
        else timer.current = setTimeout(verify, due.current - Date.now());
      }
    });
    return () => { ++operation.current; working.current = false; clearTimeout(timer.current); sub.remove(); };
  }, [verify]);

  async function login() {
    if (working.current) return;
    working.current = true;
    const version = ++operation.current;
    setBusy(true);
    setGate({status: 'login'});
    try {
      const device = await getDeviceId();
      if (operation.current !== version) return;
      const model = Platform.OS === 'android' ? Platform.constants.Model : Platform.OS;
      const verified = await signInWithUsernamePassword(name, password, device, model);
      if (operation.current !== version) return;
      session.current = verified;
      due.current = Math.min(Date.now() + REFRESH_MS, verified.expiresAt - 60_000);
      setPassword('');
      setVisible(false);
      setGate({status: 'authenticated', session: verified});
      if (active.current) timer.current = setTimeout(verify, Math.max(1000, due.current - Date.now()));
    } catch (error) {
      if (operation.current === version) setGate({status: 'login', error: message(error)});
    } finally {
      if (operation.current === version) { working.current = false; setBusy(false); }
    }
  }

  async function logout() {
    const version = ++operation.current;
    clearTimeout(timer.current);
    working.current = true;
    session.current = null;
    setGate({status: 'checking'});
    try { await signOut(); if (operation.current === version) setGate({status: 'login'}); }
    catch (error) { if (operation.current === version) setGate({status: 'login', error: message(error)}); }
    finally { if (operation.current === version) { working.current = false; setBusy(false); } }
  }

  if (gate.status === 'authenticated') return <>{children(gate.session, logout)}</>;
  return <ScrollView keyboardShouldPersistTaps="handled" style={s.background} contentContainerStyle={s.screen}>
    <View style={s.card}>
      <Text style={s.brand}>GDStream</Text>
      {gate.status === 'checking' ? <ActivityIndicator accessibilityLabel="Verifying session" color="#ff5059" /> : <>
        <Text accessibilityRole="header" style={s.title}>Sign in</Text>
        <TextInput accessibilityLabel="Username" placeholder="Username or email" placeholderTextColor="#989ba5"
          autoCapitalize="none" autoCorrect={false} autoComplete="username" value={name} onChangeText={setName}
          onFocus={() => setFocus('name')} onBlur={() => setFocus('')} style={[s.input, focus === 'name' && s.focused]}
          returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
        <View style={s.row}>
          <TextInput ref={passwordField} accessibilityLabel="Password" placeholder="Password" placeholderTextColor="#989ba5"
            autoCapitalize="none" autoCorrect={false} autoComplete="current-password" secureTextEntry={!visible}
            value={password} onChangeText={setPassword} onFocus={() => setFocus('password')} onBlur={() => setFocus('')}
            style={[s.input, s.flex, focus === 'password' && s.focused]} onSubmitEditing={login} returnKeyType="go" />
          <Button label={visible ? 'Hide' : 'Show'} onPress={() => setVisible(!visible)} />
        </View>
        {!!gate.error && <Text accessibilityLiveRegion="polite" style={s.error}>{gate.error}</Text>}
        <Button label="Sign In" primary disabled={busy} onPress={login} />
        {busy && <ActivityIndicator color="#ff5059" />}
        {gate.retry && <Button label="Retry verification" disabled={busy} onPress={verify} />}
      </>}
    </View>
  </ScrollView>;
}
async function getDeviceId(): Promise<string> {
  const id = await NativeModules.SecurityVault?.getDeviceId?.();
  if (typeof id !== 'string' || !id.trim()) throw new Error('Could not read the Android device ID. Restart GDStream and retry.');
  return id;
}
function message(error: unknown) { return error instanceof Error ? error.message : 'Could not verify this device.'; }
const s = StyleSheet.create({
  background: {backgroundColor: '#0c0e13'},
  screen: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0c0e13', padding: 16},
  card: {width: '100%', maxWidth: 400, gap: 10, padding: 20, backgroundColor: '#171a22', borderRadius: 16},
  brand: {color: '#ff5059', fontSize: 24, fontWeight: '900'}, title: {color: 'white', fontSize: 20, fontWeight: '600'},
  input: {color: 'white', backgroundColor: '#222632', borderRadius: 8, borderWidth: 2,
    borderColor: 'transparent', minHeight: 45, paddingHorizontal: 12},
  row: {flexDirection: 'row', gap: 8}, flex: {flex: 1},
  button: {paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', alignItems: 'center',
    borderRadius: 8, borderWidth: 2, borderColor: 'transparent', backgroundColor: '#333846'},
  primary: {backgroundColor: '#ba2233'}, focused: {borderColor: '#fff'}, disabled: {opacity: 0.6},
  buttonText: {color: 'white', fontSize: 16, fontWeight: '600'}, error: {color: '#ffa6ab'},
});
