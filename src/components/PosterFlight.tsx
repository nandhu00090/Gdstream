import React, {useLayoutEffect, useRef, useState} from 'react';
import {Animated, Dimensions, Image, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent} from 'react-native';
import Motion, {Easing, useSharedValue, useAnimatedStyle, withTiming, type SharedValue} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {pressedArtworkRect} from '../../LoadingAnimations';
import {artworkResizeMethod} from './imageSizing';

type Node = React.ComponentRef<typeof View>;
type Rect = {x: number; y: number; width: number; height: number};
export type CardAnchor = {activeMovieId: SharedValue<string>; node: React.RefObject<Node | null>; uri: string; rect?: Rect};

export function usePosterBinding(key: string, uri?: string) {
  // Only this slot and its plane observe this value. A selection never
  // notifies every mounted FlashList cell or reads a shared value from JS.
  const activeMovieId = useSharedValue('');
  const layout = useRef<Rect | undefined>(undefined);
  // FlashList can recycle a cell without firing another same-size onLayout.
  // Retain only the geometry. Old cells lose their ref and decoded flag.
  return React.useMemo(() => {
    const node = React.createRef<Node>();
    let decoded = false;
    return {
      node, activeMovieId,
      onLayout: (event: LayoutChangeEvent) => { layout.current = event.nativeEvent.layout; },
      onLoad: () => { decoded = true; },
      capture(event?: GestureResponderEvent): CardAnchor {
        return {node, activeMovieId, uri: decoded && uri ? uri : '', rect: node.current ? pressedArtworkRect(event, layout.current) : undefined};
      },
    };
  }, [key, uri, activeMovieId]);
}
type Source = CardAnchor & {keys: string[]; handoff?: boolean};
type Path = {token: number; activeMovieId: SharedValue<string>; uri: string; from: Rect; to: Rect; returning: boolean; phase: SharedValue<number>};

export function canFlyPoster(rect: Rect, window: {width: number; height: number}, sameCard: boolean, pip: boolean, reduced: boolean) {
  return !pip && !reduced && sameCard && rect.width > 0 && rect.height > 0 &&
    rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= window.width + 1 && rect.y + rect.height <= window.height + 1;
}

export function usePosterMotion() {
  const flightTokenRef = useRef(0);
  const uiToken = useSharedValue(0);
  const exit = useSharedValue(1);
  const screen = useAnimatedStyle(() => {
    const p = exit.value;
    return {opacity: p, transform: p === 1 ? [] : [{translateY: 12 * (1 - p)}, {scale: .97 + .03 * p}]};
  });
  const [bridge] = useState(() => {
    // Invalidate synchronously on JS. Reanimated queues the matching UI writes
    // in order, without waiting for Fabric to release the UI thread.
    const nextToken = () => {
      const token = ++flightTokenRef.current;
      uiToken.value = token;
      return token;
    };
    const state = {
      flightTokenRef, uiToken, exit,
      source: null as Source | null,
      dismiss: null as null | ((close: () => void) => void),
      paint: null as null | ((path: Path | null) => void),
      owner: null as SharedValue<string> | null,
      planeVisible: null as SharedValue<boolean> | null,
      returning: false,
      begin(mask: SharedValue<string>) {
        state.owner = mask;
        return nextToken();
      },
      interrupt() {
        const mask = state.owner;
        if (!mask) return false;
        nextToken();
        state.owner = null;
        state.returning = false;
        state.dismiss = null;
        if (state.planeVisible) state.planeVisible.value = false;
        state.planeVisible = null;
        mask.value = '';
        exit.value = 1;
        state.paint?.(null);
        return true;
      },
      cancelReturn() {
        if (state.returning) state.interrupt();
      },
    };
    return state;
  });
  return {bridge, screen};
}
type Bridge = ReturnType<typeof usePosterMotion>['bridge'];

// Forward geometry is available in the navigation commit. Only Back
// remeasures the two nodes, since either list may have moved by then.
export function PosterAnchor({bridge, identity, lightweight, destination, children}: React.PropsWithChildren<{
  bridge: Bridge; identity: string; lightweight: boolean; destination: Rect;
}>) {
  const anchor = useRef<Node>(null);
  const skipFlight = useRef(lightweight);
  useLayoutEffect(() => {
    if (lightweight) skipFlight.current = true;
  }, [lightweight]);
  const [entry] = useState(() => {
    const source = bridge.source?.keys.includes(identity) ? bridge.source : null;
    return {source, destination};
  });
  const {source} = entry;
  const phase = useSharedValue(source && !source.handoff ? 0 : 1);
  // The destination decodes behind the flight. Swap ownership in a single
  // UI frame, so a still is never drawn at two different scales at once.
  const reveal = useAnimatedStyle(() => ({opacity: Number(phase.value >= 1)}));
  const alpha = useRef(new Animated.Value(1)).current;
  useLayoutEffect(() => {
    if (!source) return;
    const binding = source;
    const {activeMovieId} = binding;
    const {flightTokenRef, uiToken} = bridge;
    const forwardToken = bridge.begin(activeMovieId);
    // The rendered card may represent several editions. Its key owns the flight.
    const movieId = binding.keys[0];
    if (bridge.source === binding) bridge.source = null;
    const from = binding.rect;
    const to = entry.destination;
    const window = Dimensions.get('window');
    // Use press-time geometry on entry and revalidate both live nodes on Back.
    if (binding.handoff && !skipFlight.current) {
      // A new selection interrupted a previous flight. Keep the new poster in
      // its slot and animate only the screen, even if the image is still cold.
      bridge.exit.value = 0;
      bridge.exit.value = withTiming(1, {duration: 125, easing: Easing.out(Easing.cubic)});
    } else if (from && bridge.paint && canFlyPoster(from, window, true, skipFlight.current, false)
        && canFlyPoster(to, window, true, false, false)) {
      activeMovieId.value = movieId;
      bridge.paint({token: forwardToken, activeMovieId, from, to, uri: binding.uri, returning: false, phase});
    } else {
      phase.value = 1;
      alpha.setValue(0);
      Animated.timing(alpha, {toValue: 1, duration: 140, useNativeDriver: true, isInteraction: false}).start();
    }
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let reverseToken: number | undefined;
    function measure(close: () => void) {
      if (reverseToken !== undefined || forwardToken !== flightTokenRef.current) return;
      const token = bridge.begin(activeMovieId);
      reverseToken = token;
      const card = binding.node.current;
      const target = anchor.current;
      const window = Dimensions.get('window');
      let from: Rect | undefined, to: Rect | undefined;
      let settled = false;
      const finishExit = () => {
        if (token !== flightTokenRef.current || bridge.dismiss !== measure) return;
        bridge.dismiss = null;
        close();
      };
      const finish = (flight: boolean) => {
        if (token !== flightTokenRef.current || settled) return;
        settled = true;
        clearTimeout(deadline);
        if (flight && from && to && bridge.paint) {
          bridge.returning = true;
          bridge.exit.value = 1;
          activeMovieId.value = movieId;
          bridge.paint({token, activeMovieId, from, to, uri: binding.uri, returning: true, phase});
          finishExit();
        } else {
          activeMovieId.value = '';
          bridge.paint?.(null);
          phase.value = 1;
          if (skipFlight.current) {
            Animated.timing(alpha, {toValue: 0, duration: 140, useNativeDriver: true, isInteraction: false})
              .start(({finished}) => { if (finished) finishExit(); });
          } else {
            bridge.exit.value = withTiming(0, {duration: 125, easing: Easing.inOut(Easing.cubic)},
              finished => {
                if (!finished || uiToken.value !== token) return;
                scheduleOnRN(finishExit);
              });
          }
        }
      };
      if (skipFlight.current || !binding.uri || !card?.measureInWindow || !target?.measureInWindow) return finish(false);
      deadline = setTimeout(() => finish(false), 64);
      function ready() {
        if (!from || !to) return;
        const current = Dimensions.get('window');
        finish(!skipFlight.current && current.width === window.width && current.height === window.height &&
          canFlyPoster(from, current, binding.node.current === card, false, false) &&
          canFlyPoster(to, current, target === anchor.current, false, false));
      }
      try {
        card.measureInWindow((x, y, width, height) => {
          if (token !== flightTokenRef.current || settled || from) return;
          from = {x, y, width, height};
          ready();
        });
        if (token !== flightTokenRef.current || settled) return;
        target.measureInWindow((x, y, width, height) => {
          if (token !== flightTokenRef.current || settled || to) return;
          to = {x, y, width, height};
          ready();
        });
      } catch {
        // Fabric can detach a recycled native ref between the two requests.
        finish(false);
      }
    }
    bridge.dismiss = measure;
    return () => {
      clearTimeout(deadline);
      alpha.stopAnimation();
      if ((reverseToken ?? forwardToken) === flightTokenRef.current && !bridge.returning) bridge.interrupt();
    };
  }, [bridge, source, alpha, entry, phase]);
  return <Animated.View testID="poster-anchor" ref={anchor} collapsable={false} style={[StyleSheet.absoluteFill, {opacity: alpha}]}>
    <Motion.View testID="poster-destination" style={[StyleSheet.absoluteFill, reveal]}>{children}</Motion.View>
  </Animated.View>;
}

// Outside the frozen catalog and below every player surface. Only this tiny
// sibling renders when the path becomes available or the flight finishes.
export const PosterOverlay = React.memo(function PosterOverlay({bridge}: {bridge: Bridge}) {
  const [path, setPath] = useState<Path | null>(null);
  useLayoutEffect(() => {
    bridge.paint = setPath;
    return () => { bridge.paint = null; };
  }, [bridge]);
  return path ? <Flight key={path.token} bridge={bridge} path={path} complete={setPath}/> : null;
});

function Flight({bridge, path, complete}: {bridge: Bridge; path: Path; complete: React.Dispatch<React.SetStateAction<Path | null>>}) {
  const {from, to, uri, returning, activeMovieId, token} = path;
  const {flightTokenRef, uiToken} = bridge;
  // Reanimated also evaluates initial styles on JS. Start with a fresh
  // value so mounting the plane never reads the card's just-written mask.
  const visible = useSharedValue(true);
  const reverse = useSharedValue(1);
  const phase = returning ? reverse : path.phase;
  useLayoutEffect(() => {
    if (token !== flightTokenRef.current) return;
    bridge.planeVisible = visible;
    const done = () => {
      if (token !== flightTokenRef.current || bridge.planeVisible !== visible) return;
      bridge.planeVisible = null;
      if (returning) {
        bridge.returning = false;
        bridge.owner = null;
      }
      complete(current => current === path ? null : current);
    };
    // The keyed plane owns its reverse clock. Unmount cancels it without
    // invoking a second teardown from the next flight's paint callback.
    phase.value = withTiming(returning ? 0 : 1, {duration: 190, easing: Easing.out(Easing.cubic)},
      finished => {
        if (!finished || uiToken.value !== token) return;
        visible.value = false;
        if (returning) activeMovieId.value = '';
        scheduleOnRN(done);
      });
  }, [bridge, activeMovieId, token, uiToken, flightTokenRef, path, complete, phase, returning, visible]);
  const style = useAnimatedStyle(() => {
    const p = phase.value;
    const scale = 1 + (to.width / from.width - 1) * p;
    return {
      opacity: Number(visible.value && (returning || p < 1)),
      borderRadius: (10 + 2 * p) / scale,
      transform: [
        {translateX: from.x + p * (to.x - from.x + (to.width - from.width) / 2)},
        {translateY: from.y + p * (to.y - from.y + (to.height - from.height) / 2)},
        {scaleX: scale},
        {scaleY: 1 + (to.height / from.height - 1) * p},
      ],
    };
  });
  // Preserve the image aspect ratio as the poster changes size.
  const crop = useAnimatedStyle(() => {
    const w = 1 + (to.width / from.width - 1) * phase.value;
    const h = 1 + (to.height / from.height - 1) * phase.value;
    return {transform: [{scaleY: w / h}]};
  });
  return <Motion.View testID="poster-plane" pointerEvents="none" style={[{position: 'absolute', zIndex: 52, top: 0, left: 0,
    overflow: 'hidden', width: from.width, height: from.height}, style]}>
    <Motion.View pointerEvents="none" style={[StyleSheet.absoluteFill, crop]}>
      <Image pointerEvents="none" accessible={false} testID="poster-flight" fadeDuration={0}
        resizeMethod={artworkResizeMethod(uri)} source={{uri, cache: 'only-if-cached'}} resizeMode="cover" style={StyleSheet.absoluteFill}/>
    </Motion.View>
  </Motion.View>;
}
