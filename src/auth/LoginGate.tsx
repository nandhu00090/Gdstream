import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {ActivityIndicator, Alert, Animated, AppState, DeviceEventEmitter, NativeModules, Platform, View} from 'react-native';
import {bindTmdbSession} from './tmdbSession';
import {stopIntroSound} from '../startupSound';
import {nativeMotion, useReducedMotion} from '../components/OnyxGlass';
import {HomeLogoDestination} from '../components/OnyxHeaderBrand';
import {CinemaSplash, LoginScreen} from '../components/AuthScreens';
import { Session, signInWithUsernamePassword, signOut, verifyAndRefreshSession } from './firebaseAuth';

const REFRESH_MS = 45 * 60_000;
type Gate = {status: 'checking'} | {status: 'login'; error?: string; retry?: boolean} |
  {status: 'authenticated'; session: Session};

export function LoginGate({children}: {children: (session: Session, logout: () => void, onHomeReady: (uid: string, route?: 'home' | 'profiles') => void, homeVisible: boolean) => ReactNode}) {
  const [gate, setGate] = useState<Gate>({status: 'checking'});
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [coldIntro, setColdIntro] = useState(true);
  const finishIntro = useCallback(() => setColdIntro(false), []);
  const target = useRef<React.ComponentRef<typeof View>>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const contentOpacity = useRef(new Animated.Value(0)).current;
  const simple = useReducedMotion() || Platform.isTV;
  const [destination, setDestination] = useState<{uid: string; route: 'home' | 'profiles'} | null>(null);
  const route = gate.status === 'login' ? 'login' : gate.status === 'authenticated' && destination?.uid === gate.session.uid
    ? destination.route : undefined;
  useEffect(() => {
    if (coldIntro) return;
    if (simple || route === 'home') { contentOpacity.setValue(1); return; }
    const reveal = Animated.timing(contentOpacity, {...nativeMotion, toValue: 1, duration: 280});
    reveal.start();
    return () => reveal.stop();
  }, [coldIntro, contentOpacity, simple, route]);
  const ready = useCallback((uid: string, route: 'home' | 'profiles' = 'home') =>
    setDestination(prev => prev?.uid === uid && prev.route === route ? prev : {uid, route}), []);
  const [busy, setBusy] = useState(false);
  const [showSignInFeedback, setShowSignInFeedback] = useState(false);
  const finishSignInFeedback = useCallback(() => setShowSignInFeedback(false), []);
  const operation = useRef(0);
  const working = useRef(false);
  const session = useRef<Session | null>(null);
  const failures = useRef(0);
  const due = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = useRef(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');

  const verify = useCallback(async function verify() {
    if (working.current) return;
    const version = ++operation.current;
    working.current = true;
    setBusy(true);
    clearTimeout(timer.current);
    if (!session.current) setGate({status: 'checking'});
    try {
      const device = await getDeviceId();
      if (version !== operation.current) return;
      const verified = await verifyAndRefreshSession(device);
      if (version !== operation.current) return;
      session.current = verified;
      if (verified) {
        failures.current = verified.retryVerification ? Math.min(5, failures.current + 1) : 0;
        due.current = failures.current
          ? Date.now() + 2500 * 2 ** failures.current + Math.random() * 1000
          : Math.min(Date.now() + REFRESH_MS, verified.expiresAt - 60_000);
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
    // The Android transport checks the Worker rollout before releasing credentials.
    const unbind = Platform.OS === 'android' ? bindTmdbSession(() => session.current, verify) : undefined;
    // The Android foreground service keeps time while React timers are suspended.
    const renewal = DeviceEventEmitter.addListener('OnyxPlaybackRenewal', () => {
      if (session.current) void verify();
    });
    void verify();
    const sub = AppState.addEventListener('change', state => {
      active.current = state === 'active';
      if (!active.current) stopIntroSound();
      clearTimeout(timer.current);
      if (active.current && session.current) {
        if (Date.now() >= due.current) void verify();
        else timer.current = setTimeout(verify, due.current - Date.now());
      }
    });
    return () => { renewal.remove(); unbind?.(); ++operation.current; working.current = false; clearTimeout(timer.current); sub.remove(); };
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
      setDestination(null);
      setGate({status: 'authenticated', session: verified});
      if (active.current) timer.current = setTimeout(verify, Math.max(1000, due.current - Date.now()));
    } catch (error) {
      if (operation.current === version) { setShowSignInFeedback(false); setGate({status: 'login', error: message(error)}); }
    } finally {
      if (operation.current === version) { working.current = false; setBusy(false); }
    }
  }

  async function logout() {
    const version = ++operation.current;
    clearTimeout(timer.current);
    working.current = true;
    try {
      await signOut();
      if (operation.current === version) {
        session.current = null;
        setDestination(null);
        setGate({status:'login'});
      }
    } catch (error) {
      if (operation.current === version) {
        Alert.alert('Could not sign out', message(error));
        if (active.current) timer.current = setTimeout(verify, Math.max(1000, due.current-Date.now()));
      }
    }
    finally { if (operation.current === version) { working.current = false; setBusy(false); } }
  }

  const signedIn = gate.status === 'authenticated' && showSignInFeedback;
  if (!coldIntro && (gate.status === 'login' || signedIn)) return <LoginScreen username={name} setUsername={setName} password={password}
    setPassword={setPassword} busy={busy} attempt={operation.current} success={signedIn} onSuccessShown={finishSignInFeedback}
    error={gate.status === 'login' ? gate.error : undefined} onSignIn={() => { setShowSignInFeedback(true); return login(); }}
    onRetry={gate.status === 'login' && gate.retry ? verify : undefined} />;
  return <HomeLogoDestination.Provider value={{target, hidden: coldIntro, contentOpacity: route === 'home' ? 1 : contentOpacity}}>
    <View style={{flex: 1, backgroundColor: '#05060A'}}>
      {gate.status === 'authenticated' && <Animated.View pointerEvents={coldIntro ? 'none' : 'auto'}
        importantForAccessibility={coldIntro ? 'no-hide-descendants' : 'auto'}
        style={{flex: 1, opacity: coldIntro && route !== 'home' ? 0 : 1}}>
        {/* Prepare the real catalog during flight. The splash still owns input until landing. */}
        {children(gate.session, logout, ready, !coldIntro || route === 'home')}
      </Animated.View>}
      {!coldIntro && gate.status === 'checking' && <ActivityIndicator accessibilityLabel="Verifying session" color="#FFFFFF" style={{flex: 1}}/>}
      {coldIntro && <CinemaSplash verificationComplete={gate.status !== 'checking'} route={route}
        onIntroDone={finishIntro} progress={progress}/>}
    </View>
  </HomeLogoDestination.Provider>;
}
async function getDeviceId(): Promise<string> {
  const id = await NativeModules.SecurityVault?.getDeviceId?.();
  if (typeof id !== 'string' || !id.trim()) throw new Error('Could not read the Android device ID. Restart Onyx and retry.');
  return id;
}
function message(error: unknown) { return error instanceof Error ? error.message : 'Could not verify this device.'; }
