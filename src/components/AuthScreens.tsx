import React, {useCallback, useEffect, useRef, useState} from 'react';
import {playColdStartIntro} from '../startupSound';
import {AccessibilityInfo, Animated, Platform, StatusBar, StyleSheet, View} from 'react-native';
import LottieView from 'lottie-react-native';
import {LaunchLockup} from './OnyxLogo';
import {HomeLogoFlight} from './HomeLogoFlight';
export {FallingPasswordLogin as LoginScreen} from './FallingPasswordLogin';

export function CinemaSplash({verificationComplete, route, onIntroDone, progress}: {
  verificationComplete: boolean; route?: 'home' | 'profiles' | 'login'; onIntroDone: () => void; progress: Animated.Value;
}) {
  const finishedIntro = useRef(false);
  const blend = useRef(new Animated.Value(0)).current;
  const [playing, setPlaying] = useState(false);
  const [settling, setSettling] = useState(false);
  const complete = useCallback(() => setSettling(true), []);
  const source = useRef<React.ComponentRef<typeof View>>(null);
  const [formed, setFormed] = useState(false);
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
    let live = true;
    const start = () => {
      if (!live) return;
      if (simple) { finishedIntro.current = true; setFormed(true); }
      else setPlaying(true);
    };
    const deadline = setTimeout(start, 120);
    void playColdStartIntro(() => live && !finishedIntro.current).finally(() => { clearTimeout(deadline); start(); });
    return () => { live = false; clearTimeout(deadline); };
  }, [simple]);
  useEffect(() => {
    if (!playing || settling) return;
    const timeout = setTimeout(complete, 1800);
    return () => clearTimeout(timeout);
  }, [playing, settling, complete]);
  useEffect(() => {
    if (!settling) return;
    finishedIntro.current = true;
    let live = true;
    const crossfade = Animated.timing(blend, {toValue: 1, duration: 120, useNativeDriver: true, isInteraction: false});
    crossfade.start(({finished}) => { if (live && finished) setFormed(true); });
    return () => { live = false; crossfade.stop(); };
  }, [blend, settling]);
  useEffect(() => {
    if (!formed || !route || fly) return;
    const exit = Animated.timing(progress, {toValue: 1, duration: 200, useNativeDriver: true, isInteraction: false});
    let live = true;
    exit.start(({finished}) => { if (live && finished) onIntroDone(); });
    return () => { live = false; exit.stop(); };
  }, [formed, route, fly, progress, onIntroDone]);

  return <HomeLogoFlight active={fly && formed} progress={progress} source={source} sourceScale={2.25}
    sourceMark={<LaunchLockup/>} finished={onIntroDone}>
    {flying => <Animated.View testID="launch-obsidian" style={[styles.center, {opacity: fly ? 1 : progress.interpolate({inputRange: [0, 1], outputRange: [1, 0]})}]} accessibilityLabel={verificationComplete ? undefined : 'Verifying session'}>
      <StatusBar barStyle="light-content"/>
      <View testID="launch-logo-source" ref={source} collapsable={false} style={{opacity: flying ? 0 : 1}}>
        <Animated.View style={{opacity: simple ? 1 : blend}}><LaunchLockup/></Animated.View>
        {playing && !formed && <Animated.View style={[StyleSheet.absoluteFill, {
          opacity: blend.interpolate({inputRange: [0, 1], outputRange: [1, 0]}),
        }]}>
          <LottieView testID="onyx-native-intro" source={require('../../assets/onyx_intro.json')}
            autoPlay loop={false} resizeMode="contain" renderMode="AUTOMATIC" style={StyleSheet.absoluteFill}
            onAnimationFailure={complete} onAnimationFinish={cancelled => { if (!cancelled) complete(); }}/>
        </Animated.View>}
      </View>
    </Animated.View>}
  </HomeLogoFlight>;
}
const styles = StyleSheet.create({center: {flex: 1, backgroundColor: '#05060A', justifyContent: 'center', alignItems: 'center'}});
