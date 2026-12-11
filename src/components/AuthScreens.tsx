import React, {useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {Animated, Easing, Platform, StatusBar, StyleSheet, View} from 'react-native';
import {LaunchLockup, tween} from './OnyxLogo';
import {CinemaSpectrumBackdrop} from './CinemaSpectrumBackdrop';
import {HomeLogoFlight} from './HomeLogoFlight';
import {useReducedMotion} from './OnyxGlass';
export {FallingPasswordLogin as LoginScreen} from './FallingPasswordLogin';

export function CinemaSplash({verificationComplete, route, onIntroDone, progress}: {
  verificationComplete: boolean; route?: 'home' | 'profiles' | 'login'; onIntroDone: () => void; progress: Animated.Value;
}) {
  const formation = useRef(new Animated.Value(0)).current;
  const source = useRef<React.ComponentRef<typeof View>>(null);
  const [formed, setFormed] = useState(false);
  const [held, setHeld] = useState(false);
  const reduced = useReducedMotion();
  const fly = route === 'home' && !reduced && !Platform.isTV;
  useEffect(() => {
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
  }, [formation]);
  useEffect(() => {
    if (!formed || !fly) return;
    const hold = setTimeout(() => setHeld(true), 400);
    return () => clearTimeout(hold);
  }, [formed, fly]);
  useEffect(() => {
    if (!formed || !route || fly) return;
    const exit = Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true, isInteraction: false});
    let live = true;
    exit.start(({finished}) => { if (live && finished) onIntroDone(); });
    return () => { live = false; exit.stop(); };
  }, [formed, route, fly, progress, onIntroDone]);

  return <HomeLogoFlight active={fly && held} progress={progress} source={source} sourceScale={2.25}
    sourceMark={<LaunchLockup clock={formation} dissolve={progress}/>} finished={onIntroDone}>
    {flying => <View style={styles.center} accessibilityLabel={verificationComplete ? undefined : 'Verifying session'}>
      <StatusBar barStyle="light-content"/>
      <Animated.View style={[StyleSheet.absoluteFill, {opacity: tween(progress, [0, 0.78], [1, 0])}]}>
        <CinemaSpectrumBackdrop formation={formation}/>
      </Animated.View>
      <View testID="launch-logo-source" ref={source} collapsable={false} style={{opacity: flying ? 0 : 1}}>
        <LaunchLockup clock={formation} dissolve={progress}/>
      </View>
    </View>}
  </HomeLogoFlight>;
}
const styles = StyleSheet.create({center: {flex: 1, justifyContent: 'center', alignItems: 'center'}});
