import React, {useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {AccessibilityInfo, Animated, Easing, Platform, StatusBar, StyleSheet, View} from 'react-native';
import {LaunchLockup} from './OnyxLogo';
import {HomeLogoFlight} from './HomeLogoFlight';
export {FallingPasswordLogin as LoginScreen} from './FallingPasswordLogin';

export function CinemaSplash({verificationComplete, route, onIntroDone, progress}: {
  verificationComplete: boolean; route?: 'home' | 'profiles' | 'login'; onIntroDone: () => void; progress: Animated.Value;
}) {
  const formation = useRef(new Animated.Value(0)).current;
  const source = useRef<React.ComponentRef<typeof View>>(null);
  const [formed, setFormed] = useState(false);
  const [held, setHeld] = useState(false);
  const [simple, setSimple] = useState<boolean | null>(Platform.isTV ? true : null);
  useEffect(() => {
    if (Platform.isTV) return;
    let pending = true;
    const resolve = (value: boolean) => { if (pending) { pending = false; setSimple(value); } };
    const deadline = setTimeout(() => resolve(true), 120);
    AccessibilityInfo.isReduceMotionEnabled().then(resolve, () => resolve(true));
    return () => { pending = false; clearTimeout(deadline); };
  }, []);
  const fly = (route === 'home' || route === 'profiles') && simple === false;
  useEffect(() => {
    if (simple === null) return;
    let motion: Animated.CompositeAnimation | undefined;
    let revealing = true;
    let started = false;
    const startFormation = () => {
      if (!revealing || started) return;
      started = true;
      if (simple) {
        formation.setValue(800);
        revealing = false;
        setFormed(true);
        return;
      }
      motion = Animated.timing(formation, {toValue: 800, duration: 800, easing: Easing.linear,
        useNativeDriver: true, isInteraction: false});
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
    return () => { revealing = false; clearTimeout(deadline); motion?.stop(); };
  }, [formation, simple]);
  useEffect(() => {
    if (!formed || simple) return;
    const hold = setTimeout(() => setHeld(true), 325);
    return () => clearTimeout(hold);
  }, [formed, simple]);
  useEffect(() => {
    if (!formed || !route || fly) return;
    const exit = Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true, isInteraction: false});
    let live = true;
    exit.start(({finished}) => { if (live && finished) onIntroDone(); });
    return () => { live = false; exit.stop(); };
  }, [formed, route, fly, progress, onIntroDone]);

  return <HomeLogoFlight active={fly && held} progress={progress} source={source} sourceScale={2.25}
    sourceMark={<LaunchLockup clock={formation}/>} finished={onIntroDone}>
    {flying => <Animated.View testID="launch-obsidian" style={[styles.center, {opacity: fly ? 1 : progress.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]} accessibilityLabel={verificationComplete ? undefined : 'Verifying session'}>
      <StatusBar barStyle="light-content"/>
      <View testID="launch-logo-source" ref={source} collapsable={false} style={{opacity: flying ? 0 : 1}}>
        <LaunchLockup clock={formation}/>
      </View>
    </Animated.View>}
  </HomeLogoFlight>;
}
const styles = StyleSheet.create({center: {flex: 1, backgroundColor: '#05060A', justifyContent: 'center', alignItems: 'center'}});
