import React, {useLayoutEffect, useRef, useState} from 'react';
import {Animated, BackHandler, Easing, StyleSheet, View, useWindowDimensions} from 'react-native';
import {nativeMotion} from '../../components/OnyxGlass';
import {onyxHaptics} from '../../utils/onyxHaptics';
import {Portrait} from './ProfileControls';

export type AvatarRef = React.RefObject<React.ComponentRef<typeof View> | null>;
type Rect = {x: number; y: number; width: number; height: number};

function measure(ref: AvatarRef, done: (rect: Rect) => void) {
  ref.current?.measureInWindow((x, y, width, height) => {
    if (Number.isFinite(x + y + width + height) && width > 0 && height > 0) done({x, y, width, height});
  });
}

type Props = {
  avatarId: string;
  source: AvatarRef;
  destination: AvatarRef;
  dock: Animated.Value;
  prepare: () => Promise<boolean>;
  finish: () => void;
  isolate: () => void;
};

// Both endpoints are window coordinates. Subtract the overlay's own origin
// once, so system bars and a nested root cannot bias either end of the path.
export function ProfileSwitchTransition({avatarId, source, destination, dock, prepare, finish, isolate}: Props) {
  const host = useRef<React.ComponentRef<typeof View>>(null);
  const {width, height} = useWindowDimensions();
  const [start, setStart] = useState<{root: Rect; from: Rect}>();
  const [end, setEnd] = useState<{to?: Rect}>();
  const lift = useRef(new Animated.Value(0)).current;
  const callbacks = useRef({prepare, finish, isolate});
  callbacks.current = {prepare, finish, isolate};

  useLayoutEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => true);
    let live = true;
    let timedOut = false;
    let root: Rect | undefined, from: Rect | undefined;
    function ready() {
      if (!live || timedOut || !root || !from) return;
      live = false;
      setStart({root, from});
      callbacks.current.isolate();
    }
    const frame = requestAnimationFrame(() => {
      measure(host, rect => { root = rect; ready(); });
      measure(source, rect => { from = rect; ready(); });
    });
    // Some Android windows detach the source during an IME resize. In that
    // case switch directly without guessing a position.
    const deadline = setTimeout(() => {
      if (!live) return;
      timedOut = true;
      void callbacks.current.prepare().then(ok => { if (live && ok) callbacks.current.finish(); });
    }, 120);
    return () => { live = false; cancelAnimationFrame(frame); clearTimeout(deadline); back.remove(); };
  }, [source]);

  useLayoutEffect(() => {
    if (!start) return;
    let live = true;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const motion = Animated.timing(lift, {...nativeMotion, toValue: 1, duration: 280, easing: Easing.out(Easing.cubic)});
    motion.start(async () => {
      if (!live) return;
      // The authorized Home commit, not a fixed hold, makes the dock measurable.
      if (!await callbacks.current.prepare() || !live) return;
      let done = false;
      const target = () => {
        if (!live || done) return;
        measure(destination, to => {
          if (!live || done) return;
          done = true;
          clearTimeout(hold);
          setEnd({to});
        });
        if (!done) frame = requestAnimationFrame(target);
      };
      frame = requestAnimationFrame(target);
      hold = setTimeout(() => {
        if (live && !done) { done = true; setEnd({}); }
      }, 144);
    });
    return () => { live = false; cancelAnimationFrame(frame); clearTimeout(hold); motion.stop(); };
  }, [start, lift, destination]);

  useLayoutEffect(() => {
    if (!end) return;
    let live = true;
    const motion = Animated.timing(dock, {...nativeMotion, toValue: 1, duration: end.to ? 410 : 160,
      easing: Easing.inOut(Easing.cubic)});
    motion.start(() => {
      if (!live) return;
      onyxHaptics.confirm();
      callbacks.current.finish();
    });
    return () => { live = false; motion.stop(); };
  }, [end, dock]);

  const root = start?.root ?? {x: 0, y: 0, width, height};
  const from = start?.from;
  const to = end?.to;
  const centerX = root.x + root.width / 2, centerY = root.y + root.height * .24;
  const path = (a: number, mid: number, b: number) => Animated.add(
    lift.interpolate({inputRange: [0, 1], outputRange: [a, mid]}),
    dock.interpolate({inputRange: [0, 1], outputRange: [0, b - mid]}),
  );
  return <View testID="profile-switch-transition" ref={host} collapsable={false}
    style={[StyleSheet.absoluteFill, {zIndex: 100}]} onStartShouldSetResponder={() => true}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {backgroundColor: '#05060A',
      opacity: Animated.subtract(lift, dock)}]}/>
    {from && <Animated.View pointerEvents="none" testID="profile-flight-avatar" style={{
      position: 'absolute', width: from.width, height: from.width,
      left: -root.x - from.width / 2, top: -root.y - from.width / 2,
      opacity: dock.interpolate({inputRange: [0, to ? .93 : .1, 1], outputRange: [1, 1, 0]}),
      transform: [
        {translateX: path(from.x + from.width / 2, centerX, to ? to.x + to.width / 2 : centerX)},
        {translateY: path(from.y + from.height / 2, centerY, to ? to.y + to.height / 2 : centerY)},
        {scale: path(1, 1.45, to ? to.width / from.width : 1.45)},
      ],
    }}><Portrait id={avatarId} size={from.width}/></Animated.View>}
  </View>;
}
