import React, {useLayoutEffect, useRef, useState} from 'react';
import {Animated, Dimensions, Image, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent} from 'react-native';
import Motion, {Easing, useSharedValue, useAnimatedStyle, withTiming, type SharedValue} from 'react-native-reanimated';
import {scheduleOnRN} from 'react-native-worklets';
import {pressedArtworkRect} from '../../LoadingAnimations';
import {artworkResizeMethod} from './imageSizing';

type Node = React.ComponentRef<typeof View>;
type Rect = {x: number; y: number; width: number; height: number};
export type CardAnchor = {node: React.RefObject<Node | null>; uri: string; rect?: Rect; opacity?: Animated.Value};

export function usePosterBinding(key: string, uri?: string) {
  const layout = useRef<Rect | undefined>(undefined);
  // FlashList can recycle a cell without firing another same-size onLayout.
  // Retain only the geometry. Old cells lose their ref and decoded flag.
  return React.useMemo(() => {
    const node = React.createRef<Node>();
    const opacity = new Animated.Value(1);
    let decoded = false;
    return {
      node, opacity,
      onLayout: (event: LayoutChangeEvent) => { layout.current = event.nativeEvent.layout; },
      onLoad: () => { decoded = true; },
      capture(event?: GestureResponderEvent): CardAnchor | undefined {
        if (!uri || !decoded) return undefined;
        return {node, uri, opacity, rect: node.current ? pressedArtworkRect(event, layout.current) : undefined};
      },
    };
  }, [key, uri]);
}
// A Series preview carries just the displayed cache key, never a flight target.
export type CatalogSelection = CardAnchor | {seriesPoster: string; uri?: never};
type Source = CatalogSelection & {keys: string[]};
type Path = {uri: string; landing?: Animated.Value; from: Rect; to: Rect; returning: boolean; series: false | 'episode'; phase: SharedValue<number>};

export function canFlyPoster(rect: Rect, window: {width: number; height: number}, sameCard: boolean, pip: boolean, reduced: boolean) {
  return !pip && !reduced && sameCard && rect.width > 0 && rect.height > 0 &&
    rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= window.width + 1 && rect.y + rect.height <= window.height + 1;
}

export function createPosterBridge() {
  return {
    source: null as Source | null,
    rows: new Map<string, ReturnType<typeof usePosterBinding>>(),
    hero: null as null | {node: React.RefObject<Node | null>; target: () => CardAnchor | undefined;
      phase: SharedValue<number>; returning: boolean},
    dismiss: null as null | ((close: () => void) => void),
    paint: null as null | ((path: Path | null) => void),
  };
}
type Bridge = ReturnType<typeof createPosterBridge>;

// A different episode can be selected without remounting its Details hero.
// Resolve the current row on Back, then validate both live native views.
export function returnHero(bridge: Bridge, current: () => boolean,
  pop: () => void, fallback: () => void) {
  const hero = bridge.hero;
  const source = hero?.target();
  const card = source?.node.current;
  const banner = hero?.node.current;
  if (!hero || !source || !card?.measureInWindow || !banner?.measureInWindow || !bridge.paint) {
    fallback();
    return;
  }
  let from: Rect | undefined, to: Rect | undefined, settled = false;
  const deadline = setTimeout(finish, 48);
  function finish() {
    if (settled) return;
    settled = true;
    clearTimeout(deadline);
    if (!current()) return;
    const window = Dimensions.get('window');
    if (!from || !to || !source || !hero || bridge.hero !== hero || !bridge.paint ||
        !canFlyPoster(from, window, hero.target()?.node.current === card, false, false) ||
        !canFlyPoster(to, window, hero.node.current === banner, false, false)) {
      fallback();
      return;
    }
    hero.returning = true;
    // Only take the hero away once both live endpoints have passed validation.
    // The returning plane runs on its own phase and survives the route pop.
    hero.phase.value = 0;
    bridge.paint({from, to, uri: source.uri, returning: true, phase: hero.phase,
      series: 'episode', landing: source.opacity});
    pop();
  }
  card.measureInWindow((x, y, width, height) => { from = {x, y, width, height}; if (to) finish(); });
  banner.measureInWindow((x, y, width, height) => { to = {x, y, width, height}; if (from) finish(); });
}

// Forward geometry is available in the navigation commit. Only Back
// remeasures the two nodes, since either list may have moved by then.
export function PosterAnchor({bridge, identity, lightweight, destination, series = false, children}: React.PropsWithChildren<{
  bridge: Bridge; identity: string; lightweight: boolean; destination: Rect; series?: false | 'episode';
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
  const heroReturning = useRef(false);
  useLayoutEffect(() => {
    if (!series) return;
    const hero = {node: anchor, phase, returning: false,
      target: () => bridge.rows.get(identity)?.capture()};
    bridge.hero = hero;
    return () => {
      heroReturning.current = hero.returning;
      if (bridge.hero === hero) bridge.hero = null;
    };
  }, [bridge, series, identity, phase, source]);
  // The destination decodes behind the flight. Swap ownership in a single
  // UI frame, so a still is never drawn at two different scales at once.
  const reveal = useAnimatedStyle(() => ({opacity: Number(phase.value >= 1)}));
  const alpha = useRef(new Animated.Value(1)).current;
  useLayoutEffect(() => {
    if (!source) return;
    const binding = source;
    if (bridge.source === binding) bridge.source = null;
    const from = binding.rect;
    const to = entry.destination;
    const window = Dimensions.get('window');
    // The outgoing recommendation can already be unmounted here. Its rect
    // was validated at press time. Require a live binding again only on Back.
    if (from && bridge.paint && canFlyPoster(from, window, true, skipFlight.current, false)
        && canFlyPoster(to, window, true, false, false)) {
      bridge.paint({from, to, uri: binding.uri, returning: false, phase, series});
    } else {
      phase.value = 1;
      alpha.setValue(0);
      Animated.timing(alpha, {toValue: 1, duration: 140, useNativeDriver: true, isInteraction: false}).start();
    }
    if (series) return () => { alpha.stopAnimation(); if (!heroReturning.current) bridge.paint?.(null); };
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
          bridge.paint?.({from, to, uri: binding.uri, returning: true, phase, series: false});
          close();
        } else {
          bridge.paint?.(null);
          Animated.timing(alpha, {toValue: 0, duration: 140, useNativeDriver: true, isInteraction: false})
            .start(({finished}) => { if (finished) close(); });
        }
      };
      clearTimeout(deadline);
      if (skipFlight.current || !card?.measureInWindow || !target?.measureInWindow) return finish(false);
      deadline = setTimeout(() => finish(false), 64);
      function ready() {
        if (!from || !to) return;
        finish(canFlyPoster(from, window, binding.node.current === card, false, false) &&
          canFlyPoster(to, window, target === anchor.current, false, false));
      }
      card.measureInWindow((x, y, width, height) => { from = {x, y, width, height}; ready(); });
      target.measureInWindow((x, y, width, height) => { to = {x, y, width, height}; ready(); });
    }
    bridge.dismiss = measure;
    return () => {
      live = false;
      clearTimeout(deadline);
      alpha.stopAnimation();
      bridge.dismiss = null;
      if (!returning) bridge.paint?.(null);
    };
  }, [bridge, source, alpha, entry, phase, series]);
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
  return path ? <Flight path={path} complete={setPath}/> : null;
});

function Flight({path, complete}: {path: Path; complete: React.Dispatch<React.SetStateAction<Path | null>>}) {
  const {from, to, uri, series, returning} = path;
  // The overlay survives the pop. Restore the exact bound slot on landing
  // or interruption, without affecting a recycled cell's new binding.
  useLayoutEffect(() => {
    path.landing?.setValue(0);
    return () => path.landing?.setValue(1);
  }, [path.landing]);
  const reverse = useSharedValue(1);
  const phase = returning ? reverse : path.phase;
  useLayoutEffect(() => {
    const done = () => complete(current => current === path ? null : current);
    const duration = series === 'episode' ? (returning ? 210 : 200) : 230;
    phase.value = withTiming(returning ? 0 : 1, {duration, easing: Easing.out(Easing.cubic)},
      finished => { if (finished) scheduleOnRN(done); });
  }, [path, complete, phase, returning, series]);
  const style = useAnimatedStyle(() => {
    const p = phase.value;
    const scale = 1 + (to.width / from.width - 1) * p;
    return {
      opacity: Number(returning || p < 1),
      borderRadius: (10 + (series ? -10 : 2) * p) / scale,
      transform: [
        {translateX: from.x + p * (to.x - from.x + (to.width - from.width) / 2)},
        {translateY: from.y + p * (to.y - from.y + (to.height - from.height) / 2)},
        {scaleX: scale},
        {scaleY: 1 + (to.height / from.height - 1) * p},
      ],
    };
  });
  // Crop a portrait poster into the landscape frame without stretching faces.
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
