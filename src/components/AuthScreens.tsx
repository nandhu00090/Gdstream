import React, {useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {AccessibilityInfo, Animated, Easing, Platform, StatusBar, StyleSheet, View} from 'react-native';
import LottieView from 'lottie-react-native';
import {LaunchLockup} from './OnyxLogo';
import {HomeLogoFlight, shellRevealStart} from './HomeLogoFlight';
export {FallingPasswordLogin as LoginScreen} from './FallingPasswordLogin';

export function CinemaSplash({verificationComplete, route, onIntroDone, progress}: {
  verificationComplete: boolean; route?: 'home' | 'profiles' | 'login'; onIntroDone: () => void; progress: Animated.Value;
}) {
  const finishedIntro = useRef(false);
  const clock = useRef(new Animated.Value(0)).current;
  const [playing, setPlaying] = useState(false);
  const source = useRef<React.ComponentRef<typeof View>>(null);
  const [introComplete, setIntroComplete] = useState(false);
  const [simple, setSimple] = useState<boolean | null>(Platform.isTV ? true : null);
  // Hold the centered lockup until the actual destination can receive it.
  const fade = introComplete && (simple || route === 'login');
  const glide = introComplete && !fade && !!route;
  useEffect(() => {
    if (Platform.isTV) return;
    let pending = true;
    const resolve = (value: boolean) => { if (pending) { pending = false; setSimple(value); } };
    const deadline = setTimeout(() => resolve(true), 120);
    AccessibilityInfo.isReduceMotionEnabled().then(resolve, () => resolve(true));
    return () => { pending = false; clearTimeout(deadline); };
  }, []);
  useEffect(() => {
    if (simple === null) return;
    let live = true;
    const start = () => {
      if (!live) return;
      if (simple) { finishedIntro.current = true; setIntroComplete(true); }
      else setPlaying(true);
    };
    const deadline = setTimeout(start, 120);
    void playColdStartIntro(() => live && !finishedIntro.current).finally(() => { clearTimeout(deadline); start(); });
    return () => { live = false; clearTimeout(deadline); };
  }, [simple]);
  useEffect(() => {
    if (!playing) return;
    let live = true;
    const finish = () => {
      if (!live) return;
      live = false;
      clearTimeout(deadline);
      finishedIntro.current = true;
      clock.setValue(1220);
      setIntroComplete(true);
    };
    const deadline = setTimeout(finish, 1250);
    const intro = Animated.timing(clock, {toValue: 1220, duration: 1220, easing: Easing.linear,
      useNativeDriver: true, isInteraction: false});
    intro.start(({finished}) => { if (finished) finish(); });
    return () => { live = false; clearTimeout(deadline); intro.stop(); };
  }, [clock, playing]);
  useEffect(() => {
    if (!route || !fade) return;
    const exit = Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true, isInteraction: false});
    let live = true;
    exit.start(({finished}) => { if (live && finished) onIntroDone(); });
    return () => { live = false; exit.stop(); };
  }, [fade, route, progress, onIntroDone]);

  return <HomeLogoFlight active={glide} progress={progress} source={source}
    sourceMark={<LaunchLockup/>} finished={onIntroDone}>
    {flying => <Animated.View testID="launch-obsidian" style={[styles.center, {opacity:
      fade || (flying && route === 'home') ? progress.interpolate({
        inputRange: [fade ? 0 : shellRevealStart, 1], outputRange: [1, 0], extrapolate: 'clamp',
      }) : 1}]} accessibilityLabel={verificationComplete ? undefined : 'Verifying session'}>
      <StatusBar barStyle="light-content"/>
      <View testID="launch-logo-source" ref={source} collapsable={false} style={{opacity: flying ? 0 : 1}}>
        <LaunchLockup clock={simple ? undefined : clock} burst={playing && !introComplete &&
          <LottieView testID="onyx-burst" source={require('../../assets/onyx_burst_fx.json')}
            autoPlay loop={false} resizeMode="contain" renderMode="AUTOMATIC"
            style={{position: 'absolute', left: 18, top: -48, width: 180, height: 180}}/>}/>
      </View>
    </Animated.View>}
  </HomeLogoFlight>;
}
const styles = StyleSheet.create({center: {flex: 1, backgroundColor: '#05060A', justifyContent: 'center', alignItems: 'center'}});
