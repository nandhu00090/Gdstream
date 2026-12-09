import React, {useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {Animated, Easing, StatusBar, StyleSheet} from 'react-native';
import {brandType, LaunchLockup, OnyxLogo, tween} from './OnyxLogo';
import {CinemaSpectrumBackdrop} from './CinemaSpectrumBackdrop';
export {FallingPasswordLogin as LoginScreen} from './FallingPasswordLogin';

export function displayName(username: string) {
  const local = username.trim().split('@')[0].split('+')[0];
  return local.split(/[._\s-]+/u).filter(Boolean).map(word =>
    word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase()).join(' ');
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

const s = StyleSheet.create({
  center: {alignItems: 'center', justifyContent: 'center'},
  welcome: {backgroundColor: '#050508', paddingHorizontal: 28, zIndex: 100},
  greeting: {color: '#C3BCC7', fontSize: 14, letterSpacing: 2.6, textAlign: 'center'},
  name: {fontSize: 53, letterSpacing: -0.5, color: '#FFFCFE', textAlign: 'center', marginTop: 5},
  horizon: {width: 112, height: 2, borderRadius: 1, overflow: 'hidden', marginTop: 16,
    backgroundImage: 'linear-gradient(90deg, transparent, #92324C, #DF4969, #92324C, transparent)'},
  glint: {height: '100%', width: 30, backgroundImage: 'linear-gradient(90deg, transparent, #FFCED8, transparent)'},
});
