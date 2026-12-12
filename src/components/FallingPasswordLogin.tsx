import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AccessibilityInfo, ActivityIndicator, Animated, Easing, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View, type LayoutChangeEvent} from 'react-native';
import {SafeAreaListener, initialWindowMetrics} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {GlassSurface} from './GlassSurface';
import {navigationHaptics} from '../utils/navigationHaptics';
import {brandType, Gemstone} from './OnyxLogo';
import {PasswordSpill, type SpillControl} from './PasswordSpill';
import {GUTTER, INSET, maskSlots, PITCH, RADIUS, type SpillBounds} from './passwordPhysics';

type Props = {username: string; setUsername: (s: string) => void; password: string; setPassword: (s: string) => void;
  onSignIn: () => void; onRetry?: () => void; busy: boolean; error?: string; attempt: number;
  success: boolean; onSuccessShown: () => void};
const motion = {useNativeDriver: true, isInteraction: false};
const ease = Easing.out(Easing.cubic);
const emptyBox = {x: 0, y: 0, width: 0, height: 0};

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', value => {
      live = false;
      setReduced(value);
    });
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (live) setReduced(value); }).catch(() => {});
    return () => { live = false; sub.remove(); };
  }, []);
  return reduced;
}

function Peek({letter}: {letter: string}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const blur = Animated.timing(phase, {...motion, delay: 430, duration: 70, toValue: 1});
    blur.start();
    return () => blur.stop();
  }, [phase]);
  return <>
    <Animated.Text numberOfLines={1} style={[s.peek, {opacity: Animated.subtract(1, phase),
      transform: [{scale: phase.interpolate({inputRange: [0, 1], outputRange: [1, 0.55]})}]}]}>{letter}</Animated.Text>
    <Animated.View style={[s.dot, {opacity: phase}]} />
  </>;
}

function PasswordCaret({left, reduced}: {left: number; reduced: boolean}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    phase.setValue(0);
    if (reduced) return;
    const blink = Animated.loop(Animated.timing(phase, {...motion, toValue: 1, duration: 1050, easing: Easing.linear}));
    blink.start();
    return () => blink.stop();
  }, [phase, reduced]);
  return <Animated.View testID="password-caret" style={[s.caret, {left, opacity: reduced ? 1 :
    phase.interpolate({inputRange: [0, .43, .53, .9, 1], outputRange: [1, 1, 0, 0, 1]})}]}/>;
}

function SubmitCaption({busy, success, reduced}: {busy: boolean; success: boolean; reduced: boolean}) {
  const index = success ? 2 : busy ? 1 : 0;
  const progress = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(index); return; }
    const change = Animated.timing(progress, {...motion, toValue: index, duration: 160, easing: ease});
    change.start();
    return () => change.stop();
  }, [index, progress, reduced]);
  return <View style={s.captionBox} pointerEvents="none" importantForAccessibility="no-hide-descendants">
    {['Sign In', 'Signing in', 'Welcome back'].map((label, i) => {
      const inputRange = [i - 1, i, i + 1];
      return <Animated.View key={label} style={[s.caption, {
        opacity: progress.interpolate({inputRange, outputRange: [0, 1, 0], extrapolate: 'clamp'}),
        transform: [{translateY: progress.interpolate({inputRange, outputRange: [9, 0, -9], extrapolate: 'clamp'})}],
      }]}>{i === 1 && busy && <ActivityIndicator size="small" color="#08080B" />}
        <Text style={[brandType.bold, s.submitText]}>{label}</Text>
      </Animated.View>;
    })}
  </View>;
}

export function FallingPasswordLogin({username, setUsername, password, setPassword, onSignIn, onRetry, busy, error,
  attempt, success, onSuccessShown}: Props) {
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const spill = useRef<SpillControl>(null);
  const bounds = useRef<SpillBounds>({width: 0, height: 0, field: emptyBox, button: emptyBox});
  const submitted = useRef<number | null>(null);
  const [shown, setShown] = useState(false);
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null);
  const [focus, setFocus] = useState('');
  const [width, setWidth] = useState(0);
  const [dismissedError, setDismissedError] = useState(-1);
  const [peek, setPeek] = useState<{index: number; letter: string; serial: number}>();
  const serial = useRef(0);
  const [insets, setInsets] = useState(initialWindowMetrics?.insets);
  const reduced = useReducedMotion();
  const shake = useRef(new Animated.Value(0)).current;
  const merge = useRef(new Animated.Value(0)).current;
  const check = useRef(new Animated.Value(0)).current;
  const errorIn = useRef(new Animated.Value(1)).current;
  const entrance = useRef(new Animated.Value(0)).current;
  const shownError = !success && !busy && dismissedError !== attempt ? error : undefined;
  const locked = success || busy;
  const letters = Array.from(password);
  const count = success ? submitted.current ?? 0 : letters.length;
  const visible = Math.min(count, maskSlots(width));
  const masked = !shown || success;
  // Android reports UTF-16 offsets; the mask draws one slot per Unicode code point.
  const caretIndex = Array.from(password.slice(0, selectionEnd ?? password.length)).length;
  const firstSlot = Math.max(0, Math.min(count - visible, caretIndex - visible));
  const focusProps = (id: string) => ({onFocus: () => setFocus(id), onBlur: () => setFocus(prev => prev === id ? '' : prev)});

  useEffect(() => {
    if (reduced) { entrance.setValue(1); return; }
    const animation = Animated.timing(entrance, {...motion, toValue: 1, duration: 330, easing: ease});
    animation.start();
    return () => animation.stop();
  }, [entrance, reduced]);

  useEffect(() => {
    if (!peek) return;
    const timer = setTimeout(() => setPeek(undefined), 500);
    return () => clearTimeout(timer);
  }, [peek]);

  useLayoutEffect(() => {
    if (!shownError || submitted.current === null) return;
    spill.current?.release(submitted.current);
    submitted.current = null;
    setPassword('');
    setPeek(undefined);
    setShown(false);
    shake.setValue(0);
    errorIn.setValue(reduced ? 1 : 0);
    if (reduced) return;
    const feedback = Animated.parallel([
      Animated.timing(shake, {...motion, duration: 360, toValue: 1, easing: Easing.linear}),
      Animated.timing(errorIn, {...motion, duration: 170, toValue: 1, easing: ease}),
    ]);
    feedback.start();
    return () => { feedback.stop(); shake.setValue(0); errorIn.setValue(1); };
  }, [attempt, errorIn, reduced, setPassword, shake, shownError]);

  useEffect(() => {
    if (!success) return;
    spill.current?.retire(Infinity);
    const animation = Animated.sequence([
      Animated.timing(merge, {...motion, duration: 340, toValue: 1, easing: ease}),
      Animated.spring(check, {...motion, toValue: 1, stiffness: 320, damping: 18, mass: 0.7}),
    ]);
    if (reduced) { merge.setValue(1); check.setValue(1); }
    else animation.start();
    // The verified gate can proceed even if the platform suspends animation completion callbacks.
    const timer = setTimeout(onSuccessShown, reduced ? 180 : 760);
    return () => { clearTimeout(timer); animation.stop(); };
  }, [check, merge, reduced, success, onSuccessShown]);

  function change(text: string) {
    if (locked) return;
    const next = Array.from(text);
    // Find the inserted range, including edits in the middle, replacements, paste and autofill.
    let left = 0, oldEnd = letters.length, newEnd = next.length;
    while (left < oldEnd && left < newEnd && letters[left] === next[left]) left++;
    while (oldEnd > left && newEnd > left && letters[oldEnd - 1] === next[newEnd - 1]) { oldEnd--; newEnd--; }
    setSelectionEnd(next.slice(0, newEnd).join('').length);
    if (newEnd > left) spill.current?.retire(newEnd - left);
    setPeek(!shown && !reduced && newEnd > left ? {index: newEnd - 1, letter: next[newEnd - 1], serial: ++serial.current} : undefined);
    if (error) setDismissedError(attempt);
    setPassword(text);
  }

  function submit() {
    if (locked || submitted.current !== null) return;
    navigationHaptics.selection();
    submitted.current = letters.length;
    setPeek(undefined);
    return onSignIn();
  }

  function measure(key: 'card' | 'field' | 'button', e: LayoutChangeEvent) {
    const box = e.nativeEvent.layout;
    if (key === 'card') { bounds.current.width = box.width; bounds.current.height = box.height; }
    else {
      bounds.current[key] = box;
      if (key === 'field') setWidth(box.width);
    }
    spill.current?.wake();
  }

  return <SafeAreaListener style={s.screen} onChange={({insets: safe}) => setInsets(safe)}>
    <StatusBar barStyle="light-content" />
    <View pointerEvents="none" testID="login-aura" style={s.aura}/>
    <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.wrap, {
        paddingTop: (insets?.top ?? StatusBar.currentHeight ?? 0) + 20, paddingBottom: (insets?.bottom ?? 0) + 20,
        paddingLeft: 20 + (insets?.left ?? 0), paddingRight: 20 + (insets?.right ?? 0),
      }]}>
        <Animated.View testID="login-card" onLayout={e => measure('card', e)} style={[s.card, {opacity: entrance, transform: [
          {translateY: entrance.interpolate({inputRange: [0, 1], outputRange: [8, 0]})},
          {translateX: shake.interpolate({inputRange: [0, 0.18, 0.36, 0.54, 0.76, 1], outputRange: [0, -7, 7, -6, 6, 0]})},
        ]}]}>
          <GlassSurface radius={22}/>
          <View pointerEvents="none" style={s.highlight} />
          <View style={s.brand}>
            <View style={s.emblem}><Gemstone size={36} /></View>
            <View><Text style={[brandType.bold, s.word]}>ONYX</Text>
              <Text style={[brandType.semibold, s.tagline]}>PRIVATE 4K CINEMA</Text></View>
          </View>
          <Text style={[brandType.semibold, s.label]}>USERNAME</Text>
          <TextInput accessibilityLabel="Username" value={username} onChangeText={setUsername} editable={!locked}
            placeholder="Username or email" placeholderTextColor="#71717F" autoComplete="username" autoCapitalize="none"
            autoCorrect={false} underlineColorAndroid="transparent" {...focusProps('user')}
            returnKeyType="next" onSubmitEditing={() => input.current?.focus()} style={[s.well, s.input, focus === 'user' && s.focused]} />
          <Text style={[brandType.semibold, s.label]}>PASSWORD</Text>
          <View testID="password-well" onLayout={e => measure('field', e)} style={[s.well, s.password,
            focus === 'password' && s.focused, !!shownError && !onRetry && s.wrong, success && s.right]}>
            <TextInput accessibilityLabel="Password" ref={input} value={password} onChangeText={change} editable={!locked}
              autoComplete="current-password" autoCorrect={false} autoCapitalize="none" secureTextEntry={masked}
              caretHidden={masked} selectionColor={masked ? 'transparent' : 'rgba(255,255,255,0.35)'}
              cursorColor={masked ? 'transparent' : '#FFFFFF'} selectionHandleColor={masked ? 'transparent' : undefined}
              onSelectionChange={e => setSelectionEnd(e.nativeEvent.selection.end)}
              placeholder={success || (masked && focus === 'password') ? '' : 'Password'} placeholderTextColor="#71717F" underlineColorAndroid="transparent" returnKeyType="go"
              onSubmitEditing={submit} {...focusProps('password')} style={[s.input, s.flex, (!shown || success) && s.masked]} />
            {(!shown || success) && <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden style={s.mask}>
              {Array.from({length: visible}, (_, i) => <Animated.View key={i} style={[s.slot, {left: i * PITCH,
                opacity: merge.interpolate({inputRange: [0, 0.85, 1], outputRange: [1, 1, 0]}),
                transform: [{translateX: merge.interpolate({inputRange: [0, 1], outputRange: [0, width / 2 - INSET - RADIUS - i * PITCH]})}],
              }]}>{!reduced && peek?.index === firstSlot + i ? <Peek key={peek.serial} letter={peek.letter} /> : <View style={s.dot} />}</Animated.View>)}
              {focus === 'password' && !locked && <PasswordCaret left={(caretIndex - firstSlot) * PITCH} reduced={reduced}/>}
            </View>}
            <Pressable accessible focusable disabled={locked} accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'}
              onPress={() => { navigationHaptics.selection(); setPeek(undefined); setShown(v => !v); }} {...focusProps('eye')} style={[s.eye, focus === 'eye' && s.tvFocus]}>
              <Icon name={shown ? 'visibility-off' : 'visibility'} size={20} color="#BDBDC9" />
            </Pressable>
            {success && <View pointerEvents="none" style={s.checkSlot}><Animated.View testID="login-checkmark" style={[s.check,
              {opacity: check, transform: [{scale: check}]}]}><Icon name="check" size={18} color="#CAFAE3" /></Animated.View></View>}
          </View>
          <View style={s.message}>{!!shownError && <Animated.Text accessibilityLiveRegion="polite" style={[brandType.medium, s.error,
            {opacity: errorIn}]}>{shownError}</Animated.Text>}</View>
          <Pressable testID="login-submit" accessibilityLabel={success ? 'Welcome back' : busy ? 'Signing in' : 'Sign In'}
            accessibilityRole="button" accessibilityState={{busy, disabled: locked}} focusable disabled={locked} onPress={submit}
            onLayout={e => measure('button', e)} {...focusProps('submit')} style={[s.submit, focus === 'submit' && s.ctaFocus]}>
            <SubmitCaption busy={busy} success={success} reduced={reduced} />
          </Pressable>
          {onRetry && <Pressable focusable accessibilityRole="button" disabled={locked} onPress={onRetry}
            {...focusProps('retry')} style={[s.retry, focus === 'retry' && s.tvFocus]}><Text style={s.retryText}>Retry verification</Text></Pressable>}
          <PasswordSpill ref={spill} bounds={bounds} reduced={reduced} />
        </Animated.View>
        <Text style={[brandType.semibold, s.footer]}>4K HDR  •  DOLBY VISION  •  ATMOS</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaListener>;
}

const s = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#07080C'},
  aura: {...StyleSheet.absoluteFill, backgroundImage: 'radial-gradient(ellipse at 42% 41%, rgba(175,16,53,0.28), transparent 65%)'},
  flex: {flex: 1}, wrap: {flexGrow: 1, alignItems: 'center', justifyContent: 'center'},
  card: {width: '100%', maxWidth: 414, paddingHorizontal: 24, paddingTop: 28, paddingBottom: GUTTER,
    overflow: 'hidden', borderRadius: 22, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(12,13,19,0.28)'},
  highlight: {position: 'absolute', top: 0, left: 18, right: 18, height: 1, backgroundColor: 'rgba(255,255,255,0.14)'},
  brand: {flexDirection: 'row', alignItems: 'center', gap: 14, paddingBottom: 22, marginBottom: 5,
    borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)'},
  emblem: {width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 14,
    backgroundColor: '#171117', borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)',
    backgroundImage: 'radial-gradient(circle at center, rgba(225,29,72,0.32), transparent 76%)'},
  word: {color: '#FFFFFF', fontSize: 28, letterSpacing: 1.8, includeFontPadding: false},
  tagline: {color: '#8E8E9E', fontSize: 10.5, letterSpacing: 2.2, marginTop: 3},
  label: {color: '#9A9AA8', fontSize: 11, letterSpacing: 1.2, marginTop: 17, marginBottom: 7},
  well: {height: 48, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.11)', backgroundColor: '#08080C'},
  input: {...brandType.medium, color: '#F4F4F8', paddingHorizontal: INSET, paddingVertical: 0, fontSize: 16},
  focused: {borderColor: Platform.isTV ? '#FFFFFF' : 'rgba(255,255,255,0.52)', boxShadow: '0 0 0 2px rgba(255,255,255,0.05)'},
  password: {flexDirection: 'row', alignItems: 'stretch'}, masked: {color: 'transparent'},
  mask: {position: 'absolute', left: INSET, right: 46, top: 0, bottom: 0, overflow: 'hidden'},
  caret: {position: 'absolute', top: '50%', marginTop: -9, width: 1.5, height: 18, backgroundColor: '#F4F4F8'},
  slot: {position: 'absolute', top: 0, bottom: 0, width: 2 * RADIUS, alignItems: 'center', justifyContent: 'center'},
  dot: {width: 2 * RADIUS, height: 2 * RADIUS, borderRadius: RADIUS, backgroundColor: '#F4F4F8'},
  peek: {position: 'absolute', width: 24, ...brandType.medium, color: '#F4F4F8', fontSize: 16, textAlign: 'center'},
  eye: {width: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent', borderRadius: 10},
  message: {minHeight: 21, justifyContent: 'center'}, error: {color: '#FB819D', fontSize: 12, paddingVertical: 5},
  wrong: {borderColor: '#E11D48'}, right: {borderColor: '#88D9B2'},
  checkSlot: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  check: {width: 25, height: 25, borderRadius: 13, backgroundColor: '#234336', justifyContent: 'center', alignItems: 'center'},
  submit: {height: 48, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center'},
  ctaFocus: {boxShadow: '0 0 0 3px rgba(255,255,255,0.55)'}, captionBox: {height: 32, alignSelf: 'stretch', overflow: 'hidden'},
  caption: {...StyleSheet.absoluteFill, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8},
  submitText: {fontSize: 15, color: '#08080B'}, tvFocus: {borderColor: '#FFFFFF'},
  retry: {marginTop: 7, borderRadius: 10, borderWidth: 1, borderColor: 'transparent', minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  retryText: {...brandType.semibold, color: '#D4D4DC'}, footer: {fontSize: 10, letterSpacing: 1.8,
    color: 'rgba(255,255,255,0.24)', textAlign: 'center', marginTop: 18},
});
