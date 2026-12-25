import React, {useLayoutEffect, useRef, useState} from 'react';
import {Animated, Dimensions, Image, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent} from 'react-native';
import Motion, {cancelAnimation, Easing, useSharedValue, useAnimatedStyle, withTiming, type SharedValue} from 'react-native-reanimated';
import {runOnUISync, scheduleOnRN} from 'react-native-worklets';
import {pressedArtworkRect} from '../../LoadingAnimations';
import {artworkResizeMethod} from './imageSizing';

type Node = React.ComponentRef<typeof View>;
type Rect = {x: number; y: number; width: number; height: number};
export type CardAnchor = {node: React.RefObject<Node | null>; uri: string; rect?: Rect};

export function usePosterBinding(key: string, uri?: string) {
  const layout = useRef<Rect | undefined>(undefined);
  // FlashList can recycle a cell without firing another same-size onLayout.
  // Retain only the geometry. Old cells lose their ref and decoded flag.
  return React.useMemo(() => {
    const node = React.createRef<Node>();
    let decoded = false;
    return {
      node,
      onLayout: (event: LayoutChangeEvent) => { layout.current = event.nativeEvent.layout; },
      onLoad: () => { decoded = true; },
      capture(event?: GestureResponderEvent): CardAnchor | undefined {
        if (!uri || !decoded) return undefined;
        return {node, uri, rect: node.current ? pressedArtworkRect(event, layout.current) : undefined};
      },
    };
  }, [key, uri]);
}
type Source = CardAnchor & {keys: string[]};
type Path = {movieId: string; uri: string; from: Rect; to: Rect; returning: boolean; phase: SharedValue<number>};

export function canFlyPoster(rect: Rect, window: {width: number; height: number}, sameCard: boolean, pip: boolean, reduced: boolean) {
  return !pip && !reduced && sameCard && rect.width > 0 && rect.height > 0 &&
    rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= window.width + 1 && rect.y + rect.height <= window.height + 1;
}

export function usePosterMotion() {
  const activeMovieId = useSharedValue('');
  const exit = useSharedValue(1);
  const screen = useAnimatedStyle(() => {
    const p = exit.value;
    return {opacity: p, transform: p === 1 ? [] : [{translateY: 12 * (1 - p)}, {scale: .97 + .03 * p}]};
  });
  const [bridge] = useState(() => ({
    activeMovieId, exit,
    cancelReturn: null as null | (() => void),
    source: null as Source | null,
    dismiss: null as null | ((close: () => void) => void),
    paint: null as null | ((path: Path | null) => void),
  }));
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
    const source = bridge.source?.uri && bridge.source.keys.includes(identity) ? bridge.source : null;
    return {source, destination};
  });
  const {source} = entry;
  const phase = useSharedValue(source ? 0 : 1);
  // The destination decodes behind the flight. Swap ownership in a single
  // UI frame, so a still is never drawn at two different scales at once.
  const reveal = useAnimatedStyle(() => ({opacity: Number(phase.value >= 1)}));
  const alpha = useRef(new Animated.Value(1)).current;
  useLayoutEffect(() => {
    if (!source) return;
    const binding = source;
    // The rendered card may represent several editions. Its key owns the flight.
    const movieId = binding.keys[0];
    if (bridge.source === binding) bridge.source = null;
    const from = binding.rect;
    const to = entry.destination;
    const window = Dimensions.get('window');
    // Use press-time geometry on entry and revalidate both live nodes on Back.
    if (from && bridge.paint && canFlyPoster(from, window, true, skipFlight.current, false)
        && canFlyPoster(to, window, true, false, false)) {
      bridge.paint({movieId, from, to, uri: binding.uri, returning: false, phase});
    } else {
      phase.value = 1;
      alpha.setValue(0);
      Animated.timing(alpha, {toValue: 1, duration: 140, useNativeDriver: true, isInteraction: false}).start();
    }
    let live = true;
    let deadline: ReturnType<typeof setTimeout>;
    let returning = false;
    function measure(close: () => void) {
      if (returning) return;
      returning = true;
      const card = binding.node.current;
      const target = anchor.current;
      const window = Dimensions.get('window');
      let from: Rect | undefined, to: Rect | undefined;
      const finish = (flight: boolean) => {
        if (!live) return;
        live = false;
        clearTimeout(deadline);
        if (flight && from && to) {
          bridge.paint?.({movieId, from, to, uri: binding.uri, returning: true, phase});
          close();
        } else {
          bridge.paint?.(null);
          phase.value = 1;
          if (skipFlight.current) {
            Animated.timing(alpha, {toValue: 0, duration: 140, useNativeDriver: true, isInteraction: false})
              .start(({finished}) => { if (finished) close(); });
          } else {
            // Fade the whole route when a recycled or clipped cell cannot receive the poster.
            const finishExit = () => { if (bridge.dismiss === measure) close(); };
            bridge.exit.value = withTiming(0, {duration: 125, easing: Easing.inOut(Easing.cubic)},
              finished => { if (finished) scheduleOnRN(finishExit); });
          }
        }
      };
      clearTimeout(deadline);
      if (skipFlight.current || !card?.measureInWindow || !target?.measureInWindow) return finish(false);
      deadline = setTimeout(() => finish(false), 64);
      function ready() {
        if (!from || !to) return;
        const current = Dimensions.get('window');
        finish(!skipFlight.current && current.width === window.width && current.height === window.height &&
          canFlyPoster(from, current, binding.node.current === card, false, false) &&
          canFlyPoster(to, current, target === anchor.current, false, false));
      }
      card.measureInWindow((x, y, width, height) => { from = {x, y, width, height}; ready(); });
      target.measureInWindow((x, y, width, height) => { to = {x, y, width, height}; ready(); });
    }
    bridge.dismiss = measure;
    return () => {
      // A completed measurement already handed the plane to the overlay
      // or cleared it for the fallback. An interrupted one still owns the mask.
      if (live) bridge.paint?.(null);
      live = false;
      clearTimeout(deadline);
      alpha.stopAnimation();
      bridge.dismiss = null;
      bridge.exit.value = 1;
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
    const {activeMovieId} = bridge;
    bridge.paint = next => {
      bridge.cancelReturn?.();
      // Commit the mask before closing Details exposes the underlying list.
      runOnUISync((id: string) => {
        'worklet';
        activeMovieId.value = id;
      }, next?.movieId ?? '');
      setPath(next);
    };
    return () => { bridge.paint = null; };
  }, [bridge]);
  return path ? <Flight bridge={bridge} path={path} complete={setPath}/> : null;
});

function Flight({bridge, path, complete}: {bridge: Bridge; path: Path; complete: React.Dispatch<React.SetStateAction<Path | null>>}) {
  const {from, to, uri, returning, movieId} = path;
  const {activeMovieId} = bridge;
  const reverse = useSharedValue(1);
  const phase = returning ? reverse : path.phase;
  useLayoutEffect(() => {
    const done = () => complete(current => current === path ? null : current);
    // This sibling outlives Details. Touch and landing both transfer the
    // pixels back to the cell on the UI thread before React removes the plane.
    const cancel = () => {
      runOnUISync(() => {
        'worklet';
        cancelAnimation(phase);
        activeMovieId.value = '';
      });
      done();
    };
    if (returning) bridge.cancelReturn = cancel;
    phase.value = withTiming(returning ? 0 : 1, {duration: 190, easing: Easing.out(Easing.cubic)},
      finished => {
        if (!finished) return;
        if (returning && activeMovieId.value === movieId) activeMovieId.value = '';
        scheduleOnRN(done);
      });
    return () => {
      if (bridge.cancelReturn === cancel) bridge.cancelReturn = null;
    };
  }, [bridge, activeMovieId, movieId, path, complete, phase, returning]);
  const style = useAnimatedStyle(() => {
    const p = phase.value;
    const scale = 1 + (to.width / from.width - 1) * p;
    return {
      opacity: Number(activeMovieId.value === movieId && (returning || p < 1)),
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
