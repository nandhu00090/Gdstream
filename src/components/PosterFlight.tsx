import React, {useLayoutEffect, useRef, useState} from 'react';
import {Animated, Dimensions, Easing, StyleSheet, View} from 'react-native';
import {artworkResizeMethod} from './imageSizing';

type Node = React.ComponentRef<typeof View>;
type Rect = {x: number; y: number; width: number; height: number};
export type CardAnchor = {node: React.RefObject<Node | null>; uri: string};
type Source = CardAnchor & {keys: string[]};
type Path = {uri: string; from: Rect; to: Rect; returning: boolean};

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

// One native measurement per endpoint per direction. The source ref belongs
// to the binding, not the recycled cell. A missing callback cannot hold Back.
export function PosterAnchor({bridge, identity, lightweight, children}: React.PropsWithChildren<{
  bridge: Bridge; identity: string; lightweight: boolean;
}>) {
  const anchor = useRef<Node>(null);
  // A PiP dismissal while reading Details cannot replay the entry.
  const skipFlight = useRef(lightweight);
  useLayoutEffect(() => {
    if (lightweight) skipFlight.current = true;
  }, [lightweight]);
  const [source] = useState(() => bridge.source?.keys.includes(identity) ? bridge.source : null);
  const alpha = useRef(new Animated.Value(source ? 0 : 1)).current;
  useLayoutEffect(() => {
    if (!source) return;
    const binding = source;
    bridge.source = null;
    let live = true;
    let request = 0;
    let deadline: ReturnType<typeof setTimeout>;
    let returning = false;
    function measure(close?: () => void) {
      if (returning) return;
      returning = !!close;
      const id = ++request;
      const card = binding.node.current;
      const target = anchor.current;
      const window = Dimensions.get('window');
      let from: Rect | undefined, to: Rect | undefined;
      const finish = (flight: boolean) => {
        if (!live || request !== id) return;
        request++;
        clearTimeout(deadline);
        if (flight && from && to) {
          bridge.paint?.({from, to, uri: binding.uri, returning});
        } else bridge.paint?.(null);
        if (close) {
          if (flight) close();
          else Animated.timing(alpha, {toValue: 0, duration: 140, useNativeDriver: true, isInteraction: false})
            .start(({finished}) => { if (live && finished) close(); });
        } else {
          Animated.timing(alpha, {toValue: 1, duration: flight ? 80 : 140, delay: flight ? 180 : 0,
            useNativeDriver: true, isInteraction: false}).start();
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
    // Wait one layout frame so Fabric has committed both native anchors.
    const frame = skipFlight.current ? undefined : requestAnimationFrame(() => measure());
    if (skipFlight.current) measure();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      live = false;
      clearTimeout(deadline);
      alpha.stopAnimation();
      bridge.dismiss = null;
      if (!returning) bridge.paint?.(null);
    };
  }, [bridge, source, alpha]);
  return <Animated.View testID="poster-anchor" ref={anchor} collapsable={false} style={[StyleSheet.absoluteFill, {opacity: alpha}]}>{children}</Animated.View>;
}

// Outside the frozen catalog and below every player surface. Only this tiny
// sibling renders when the path becomes available or the flight finishes.
export const PosterOverlay = React.memo(function PosterOverlay({bridge}: {bridge: Bridge}) {
  const [path, setPath] = useState<Path | null>(null);
  const phase = useRef(new Animated.Value(0)).current;
  useLayoutEffect(() => {
    bridge.paint = setPath;
    return () => { bridge.paint = null; };
  }, [bridge]);
  useLayoutEffect(() => {
    if (!path) return;
    phase.setValue(path.returning ? 1 : 0);
    const flight = Animated.timing(phase, {toValue: path.returning ? 0 : 1, duration: 260,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    flight.start(({finished}) => { if (finished) setPath(current => current === path ? null : current); });
    return () => flight.stop();
  }, [path, phase]);
  if (!path) return null;
  const {from, to, uri} = path;
  const tween = (a: number, b: number) => phase.interpolate({inputRange: [0, 1], outputRange: [a, b]});
  return <Animated.Image pointerEvents="none" accessible={false} testID="poster-flight" fadeDuration={0}
    resizeMethod={artworkResizeMethod(uri)} source={{uri, cache: 'only-if-cached'}} resizeMode="cover"
    style={{position: 'absolute', zIndex: 52, borderRadius: 10, top: 0, left: 0, width: from.width, height: from.height,
      transform: [
        {translateX: tween(from.x, to.x + (to.width - from.width) / 2)},
        {translateY: tween(from.y, to.y + (to.height - from.height) / 2)},
        {scale: tween(1, to.width / from.width)},
      ]}}/>;
});
