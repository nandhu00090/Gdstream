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
type Path = {uri: string; from: Rect; to: Rect; returning: boolean; phase: SharedValue<number>};

export function canFlyPoster(rect: Rect, window: {width: number; height: number}, sameCard: boolean, pip: boolean, reduced: boolean) {
  return !pip && !reduced && sameCard && rect.width > 0 && rect.height > 0 &&
    rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= window.width + 1 && rect.y + rect.height <= window.height + 1;
}

export function createPosterBridge() {
  return {
    source: null as Source | null,
    dismiss: null as null | ((close: () => void) => void),
    paint: null as null | ((path: Path | null) => void),
  };
}
type Bridge = ReturnType<typeof createPosterBridge>;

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
    if (bridge.source === binding) bridge.source = null;
    const from = binding.rect;
    const to = entry.destination;
    const window = Dimensions.get('window');
    // The outgoing recommendation can already be unmounted here. Its rect
    // was validated at press time. Require a live binding again only on Back.
    if (from && bridge.paint && canFlyPoster(from, window, true, skipFlight.current, false)
        && canFlyPoster(to, window, true, false, false)) {
      bridge.paint({from, to, uri: binding.uri, returning: false, phase});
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
          bridge.paint?.({from, to, uri: binding.uri, returning: true, phase});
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
  return path ? <Flight path={path} complete={setPath}/> : null;
});

function Flight({path, complete}: {path: Path; complete: React.Dispatch<React.SetStateAction<Path | null>>}) {
  const {from, to, uri, returning} = path;
  const reverse = useSharedValue(1);
  const phase = returning ? reverse : path.phase;
  useLayoutEffect(() => {
    const done = () => complete(current => current === path ? null : current);
    phase.value = withTiming(returning ? 0 : 1, {duration: 230, easing: Easing.out(Easing.cubic)},
      finished => { if (finished) scheduleOnRN(done); });
  }, [path, complete, phase, returning]);
  const style = useAnimatedStyle(() => {
    const p = phase.value;
    const scale = 1 + (to.width / from.width - 1) * p;
    return {
      opacity: Number(returning || p < 1),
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
