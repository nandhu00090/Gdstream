import React, {useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {ActivityIndicator, Animated, Easing, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from 'react-native';
import {brandType, LaunchLockup, OnyxLogo, tween} from './OnyxLogo';
import {CinemaSpectrumBackdrop} from './CinemaSpectrumBackdrop';
import {TactileSpringPressable} from '../../LoadingAnimations';

export function displayName(username: string) {
  const local = username.trim().split('@')[0].split('+')[0];
  return local.split(/[._\s-]+/u).filter(Boolean).map(word =>
    word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(' ');
}

function reveal(value: Animated.Value, start: number, end: number) {
  const inputRange = [start, end];
  return {opacity: value.interpolate({inputRange, outputRange: [0, 1], extrapolate: 'clamp'}),
    transform: [{translateY: value.interpolate({inputRange, outputRange: [16, 0], extrapolate: 'clamp'})}]};
}

type Welcome = {username: string; returning: boolean};

export function CinemaSplash({intro, verificationComplete, homeReady, welcome, onIntroDone, onDone}: {
  intro: boolean; verificationComplete: boolean; homeReady: boolean; welcome?: Welcome; onIntroDone: () => void; onDone: () => void;
}) {
  const formation = useRef(new Animated.Value(0)).current;
  const dissolve = useRef(new Animated.Value(0)).current;
  const greeting = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const [formed, setFormed] = useState(false);
  const [greeted, setGreeted] = useState(false);
  const showGreeting = !intro && !!welcome;

  useEffect(() => {
    if (!intro) return;
    const motion = Animated.timing(formation, {toValue: 1050, duration: 1050, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    let revealing = true;
    let started = false;
    const startFormation = () => {
      if (!revealing || started) return;
      started = true;
      motion.start(({finished}) => {
        if (finished) { revealing = false; setFormed(true); }
      });
    };
    // The entry point preloads the preference. Launch both together on the fast
    // path, but let the logo proceed if storage is slow or unavailable.
    const deadline = setTimeout(startFormation, 120);
    void playColdStartIntro(() => revealing).finally(() => {
      clearTimeout(deadline);
      startFormation();
    });
    return () => { revealing = false; clearTimeout(deadline); motion.stop(); };
  }, [formation, intro]);
  useEffect(() => {
    // Slow verification holds the complete wordmark until there is somewhere to go.
    if (!intro || !formed || !verificationComplete) return;
    const motion = Animated.timing(dissolve, {toValue: 1, duration: 200, easing: Easing.inOut(Easing.quad),
      useNativeDriver: true, isInteraction: false});
    motion.start(({finished}) => { if (finished) onIntroDone(); });
    return () => motion.stop();
  }, [intro, formed, verificationComplete, dissolve, onIntroDone]);
  useEffect(() => {
    if (!showGreeting) return;
    const motion = Animated.timing(greeting, {toValue: 720, duration: 720, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    motion.start(({finished}) => { if (finished) setGreeted(true); });
    return () => motion.stop();
  }, [showGreeting, greeting]);
  useEffect(() => {
    if (!showGreeting || !greeted || !homeReady) return;
    const motion = Animated.timing(exit, {toValue: 1, duration: 230, easing: Easing.inOut(Easing.quad),
      useNativeDriver: true, isInteraction: false});
    motion.start(({finished}) => { if (finished) onDone(); });
    return () => motion.stop();
  }, [showGreeting, greeted, homeReady, exit, onDone]);

  return <Animated.View pointerEvents="none" accessibilityLabel={verificationComplete ? undefined : 'Verifying session'}
    importantForAccessibility={welcome ? 'no-hide-descendants' : 'auto'}
    style={[StyleSheet.absoluteFill, s.center, s.welcome, {
      opacity: tween(exit, [0, 1], [1, 0]), transform: [{scale: tween(exit, [0, 1], [1, 1.03])}],
    }]}>
    <StatusBar barStyle="light-content" />
    <CinemaSpectrumBackdrop formation={intro ? formation : undefined} greeting={greeting} />
    {intro ? <LaunchLockup clock={formation} dissolve={dissolve} />
      : welcome ? <WelcomeOverlay {...welcome} phase={greeting} /> : <OnyxLogo size={46} />}
  </Animated.View>;
}

export function WelcomeOverlay({username, returning, phase}: Welcome & {phase: Animated.Value}) {
  return <>
    <Animated.Text style={[s.greeting, brandType.medium, {opacity: tween(phase, [0, 190], [0, 1]),
      transform: [{translateY: tween(phase, [0, 210], [8, 0])}]}]}>
      {returning ? 'WELCOME BACK' : 'WELCOME TO ONYX'}
    </Animated.Text>
    <Animated.Text numberOfLines={2} adjustsFontSizeToFit style={[s.name, brandType.semibold, {
      opacity: tween(phase, [90, 325], [0, 1]), transform: [
        {translateY: tween(phase, [90, 355], [14, 0])}, {scale: tween(phase, [90, 355], [0.97, 1])}],
    }]}>{displayName(username)}</Animated.Text>
    <Animated.View style={[s.horizon, {transform: [{scaleX: tween(phase, [220, 455], [0, 1])}]}]}>
      <Animated.View style={[s.glint, {transform: [{translateX: tween(phase, [450, 700], [-30, 112])}]}]} />
    </Animated.View>
  </>;
}

type LoginProps = {username: string; setUsername: (s: string) => void; password: string; setPassword: (s: string) => void;
  onSignIn: () => void; onRetry?: () => void; busy: boolean; error?: string; attempt: number};

export function LoginScreen({username, setUsername, password, setPassword, onSignIn, onRetry, busy, error, attempt}: LoginProps) {
  const passwordField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [visible, setVisible] = useState(false);
  const [focus, setFocus] = useState('');
  const entrance = useRef(new Animated.Value(0)).current;
  const shake = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.timing(entrance, {toValue: 1, duration: 540, easing: Easing.out(Easing.quad),
      useNativeDriver: true, isInteraction: false});
    motion.start(); return () => motion.stop();
  }, [entrance]);
  useEffect(() => {
    if (!error || busy) return;
    shake.setValue(0);
    const motion = Animated.timing(shake, {toValue: 1, duration: 260, easing: Easing.linear, useNativeDriver: true});
    motion.start(); return () => motion.stop();
  }, [error, busy, attempt, shake]);
  const focusProps = (key: string) => ({onFocus: () => setFocus(key), onBlur: () => setFocus(prev => prev === key ? '' : prev)});
  return <View style={[s.screen, s.ambient]}>
    <StatusBar barStyle="light-content" />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.loginWrap}>
      <Animated.View style={[s.card, {transform: [{translateX: shake.interpolate({
        inputRange: [0, 0.18, 0.38, 0.62, 0.83, 1], outputRange: [0, -5, 4, -3, 2, 0]})}]}]}>
        <Animated.View style={reveal(entrance, 0, 0.40)}><OnyxLogo size={42} /></Animated.View>
        <Animated.Text style={[s.tagline, reveal(entrance, 0.13, 0.55)]}>Private 4K Cinema</Animated.Text>
        <Animated.View style={[s.fields, reveal(entrance, 0.28, 0.78)]}>
          <Text style={s.label}>Username</Text>
          <TextInput accessibilityLabel="Username" placeholder="Username or email" placeholderTextColor="#878994"
            underlineColorAndroid="transparent" autoCapitalize="none" autoCorrect={false} autoComplete="username" value={username} onChangeText={setUsername}
            {...focusProps('username')} style={[s.field, s.input, focus === 'username' && s.focused]}
            returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
          <Text style={s.label}>Password</Text>
          <View style={[s.field, s.passwordRow, focus === 'password' && s.focused]}>
            <TextInput ref={passwordField} accessibilityLabel="Password" placeholder="Password" placeholderTextColor="#878994"
              underlineColorAndroid="transparent" autoCapitalize="none" autoCorrect={false} autoComplete="current-password" secureTextEntry={!visible}
              value={password} onChangeText={setPassword} {...focusProps('password')} style={[s.input, s.flex]}
              onSubmitEditing={onSignIn} returnKeyType="go" />
            <TactileSpringPressable focusable accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'}
              {...focusProps('toggle')} style={[s.toggle, focus === 'toggle' && s.focused]} onPress={() => setVisible(!visible)}>
              <Text style={s.toggleText}>{visible ? 'Hide' : 'Show'}</Text>
            </TactileSpringPressable>
          </View>
        </Animated.View>
        <Animated.View style={reveal(entrance, 0.48, 1)}>
          {!!error && <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text>}
          <TactileSpringPressable accessibilityLabel="Sign In" accessibilityRole="button" focusable disabled={busy}
            accessibilityState={{busy, disabled: busy}} {...focusProps('submit')} onPress={onSignIn}
            style={[s.submit, focus === 'submit' && s.focused, busy && s.disabled]}>
            {busy && <ActivityIndicator size="small" color="white" />}<Text style={s.submitText}>Sign In</Text>
          </TactileSpringPressable>
          {onRetry && <TactileSpringPressable accessibilityRole="button" focusable disabled={busy} onPress={onRetry}
            {...focusProps('retry')} style={[s.retry, focus === 'retry' && s.focused]}><Text style={s.toggleText}>Retry verification</Text></TactileSpringPressable>}
        </Animated.View>
      </Animated.View>
    </ScrollView>
  </View>;
}

const s = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#090A0E'}, center: {alignItems: 'center', justifyContent: 'center'},
  ambient: {backgroundImage: 'radial-gradient(ellipse at 48% 39%, rgba(132,25,52,0.36), transparent 56%), radial-gradient(ellipse at 84% 78%, rgba(54,46,109,0.28), transparent 61%)'},
  loginWrap: {flexGrow: 1, padding: 22, alignItems: 'center', justifyContent: 'center'},
  card: {width: '100%', maxWidth: 410, backgroundColor: 'rgba(20,22,30,0.86)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)', borderRadius: 24, padding: 25},
  tagline: {color: '#C4B9C4', fontSize: 15, marginTop: 4, marginBottom: 23},
  fields: {gap: 5}, label: {color: '#D6D3DC', fontWeight: '600', marginTop: 7, fontSize: 12},
  field: {backgroundColor: '#101118', borderRadius: 10, borderWidth: 1, borderColor: '#37353F'},
  input: {minHeight: 48, paddingHorizontal: 13, color: '#FAF9FA', fontSize: 16},
  flex: {flex: 1}, passwordRow: {flexDirection: 'row', alignItems: 'center'},
  toggle: {minHeight: 42, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent'},
  toggleText: {color: '#F3D4DB', fontWeight: '700'}, focused: {borderColor: '#FFF1F4', boxShadow: '0 0 8px rgba(255,85,128,0.4)'},
  submit: {marginTop: 20, minHeight: 49, borderRadius: 11, backgroundColor: '#C52A4A', borderWidth: 1, borderColor: '#E84767',
    flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center'},
  submitText: {color: 'white', fontSize: 16, fontWeight: '800'}, disabled: {opacity: 0.65},
  error: {color: '#FFABB9', marginTop: 12}, retry: {alignItems: 'center', justifyContent: 'center', minHeight: 44,
    marginTop: 6, borderRadius: 10, borderWidth: 1, borderColor: 'transparent'},
  welcome: {backgroundColor: '#050508', paddingHorizontal: 28, zIndex: 100},
  greeting: {color: '#C3BCC7', fontSize: 14, letterSpacing: 2.6, textAlign: 'center'},
  name: {fontSize: 53, letterSpacing: -0.5, color: '#FFFCFE', textAlign: 'center', marginTop: 5},
  horizon: {width: 112, height: 2, borderRadius: 1, overflow: 'hidden', marginTop: 16,
    backgroundImage: 'linear-gradient(90deg, transparent, #92324C, #DF4969, #92324C, transparent)'},
  glint: {height: '100%', width: 30, backgroundImage: 'linear-gradient(90deg, transparent, #FFCED8, transparent)'},
});
