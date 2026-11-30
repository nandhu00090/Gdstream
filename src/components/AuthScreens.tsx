import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Easing, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from 'react-native';
import {TactileSpringPressable} from '../../LoadingAnimations';

export function displayName(username: string) {
  const local = username.trim().split('@')[0].split('+')[0];
  return local.split(/[._\s-]+/u).filter(Boolean).map(word =>
    word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(' ');
}

export function CinemaWordmark({small = false}: {small?: boolean}) {
  return <View style={s.wordmark}>
    <View accessible={false} style={[s.mark, small && s.smallMark]}>
      <View style={s.markStroke} /><View style={s.markStroke} />
    </View>
    <Text style={[s.brand, small && s.smallBrand]}>GDStream</Text>
  </View>;
}

function reveal(value: Animated.Value, start: number, end: number) {
  const inputRange = [start, end];
  return {opacity: value.interpolate({inputRange, outputRange: [0, 1], extrapolate: 'clamp'}),
    transform: [{translateY: value.interpolate({inputRange, outputRange: [16, 0], extrapolate: 'clamp'})}]};
}

export function CinemaSplash() {
  const enter = useRef(new Animated.Value(0)).current;
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const word = Animated.timing(enter, {toValue: 1, duration: 440, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    const light = Animated.loop(Animated.timing(sweep, {toValue: 1, duration: 1250,
      easing: Easing.inOut(Easing.sin), useNativeDriver: true, isInteraction: false}));
    word.start(); light.start();
    return () => { word.stop(); light.stop(); };
  }, [enter, sweep]);
  return <View accessibilityLabel="Verifying session" style={[s.screen, s.center, s.ambient]}>
    <StatusBar barStyle="light-content" />
    <Animated.View style={{opacity: enter, transform: [{scale: enter.interpolate({inputRange: [0, 1], outputRange: [0.92, 1]})}]}}>
      <CinemaWordmark />
    </Animated.View>
    <View style={s.track}><Animated.View style={[s.sweep, {transform: [{translateX:
      sweep.interpolate({inputRange: [0, 1], outputRange: [-64, 148]})}]}]} /></View>
  </View>;
}

export function WelcomeOverlay({username, returning, onDone}: {username: string; returning: boolean; onDone: () => void}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const transition = Animated.timing(phase, {toValue: 1, duration: 1100, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    transition.start(({finished}) => { if (finished) onDone(); });
    return () => transition.stop();
  }, [phase, onDone]);
  return <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, s.center, s.welcome, s.ambient, {
      opacity: phase.interpolate({inputRange: [0, 0.73, 1], outputRange: [1, 1, 0]}),
      transform: [{scale: phase.interpolate({inputRange: [0, 0.73, 1], outputRange: [1, 1, 1.03]})}],
    }]}>
    <Animated.Text style={[s.greeting, reveal(phase, 0, 0.23)]}>{returning ? 'Welcome back,' : 'Welcome to GDStream,'}</Animated.Text>
    <Animated.Text numberOfLines={2} adjustsFontSizeToFit style={[s.name, reveal(phase, 0.10, 0.41)]}>{displayName(username)}</Animated.Text>
    <Animated.View style={[s.underline, {transform: [{scaleX: phase.interpolate({
      inputRange: [0.20, 0.53], outputRange: [0, 1], extrapolate: 'clamp'})}]}]} />
  </Animated.View>;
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
        <Animated.View style={reveal(entrance, 0, 0.40)}><CinemaWordmark /></Animated.View>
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
  screen: {flex: 1, backgroundColor: '#07070B'}, center: {alignItems: 'center', justifyContent: 'center'},
  ambient: {backgroundImage: 'radial-gradient(ellipse at 48% 39%, rgba(132,25,52,0.36), transparent 56%), radial-gradient(ellipse at 84% 78%, rgba(54,46,109,0.28), transparent 61%)'},
  loginWrap: {flexGrow: 1, padding: 22, alignItems: 'center', justifyContent: 'center'},
  card: {width: '100%', maxWidth: 410, backgroundColor: 'rgba(20,22,30,0.86)', borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.09)', borderRadius: 24, padding: 25},
  wordmark: {flexDirection: 'row', alignItems: 'center', gap: 9},
  brand: {color: '#F9F7FA', fontSize: 35, letterSpacing: -1.6, fontWeight: '900'},
  smallBrand: {fontSize: 24, letterSpacing: -1}, mark: {width: 29, height: 29, flexDirection: 'row', gap: 3,
    justifyContent: 'center', alignItems: 'center', transform: [{skewX: '-18deg'}]},
  smallMark: {width: 20, height: 22}, markStroke: {width: '33%', height: '92%', borderRadius: 2, backgroundColor: '#F63C60'},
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
  track: {height: 2, width: 148, overflow: 'hidden', borderRadius: 1, backgroundColor: '#30212B', marginTop: 23},
  sweep: {width: 64, height: 2, backgroundImage: 'linear-gradient(90deg, transparent, #FF6581, transparent)'},
  welcome: {backgroundColor: '#07070B', paddingHorizontal: 28, zIndex: 100},
  greeting: {color: '#D5C6CE', fontSize: 22, fontWeight: '500'}, name: {fontSize: 55, letterSpacing: -2,
    color: '#FFFCFE', fontWeight: '800', textAlign: 'center'}, underline: {width: 72, height: 3, backgroundColor: '#F63C60', borderRadius: 2, marginTop: 13},
});
