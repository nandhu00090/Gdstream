import React, {useContext, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View, useWindowDimensions} from 'react-native';
import {OnyxWordmark, HomeLogoDestination, homeBrandHeight, homeHeaderInset, homeHeaderTop, type LogoRef} from './OnyxHeaderBrand';
import {launchSize} from './OnyxLogo';
import {nativeMotion} from './OnyxGlass';

const flightMs = 500;
// The shared clock is already eased. Map the last 170ms of the cubic flight.
export const shellRevealStart = 1 - Math.pow(170 / flightMs, 3);

export type LogoRect = {x: number; y: number; width: number; height: number};

export function HomeLogoFlight({active, source, sourceRect, progress, finished, sourceMark, children}: {
  active: boolean; source: LogoRef; sourceRect?: LogoRect; progress: Animated.Value; finished: () => void;
  sourceMark: React.ReactNode;
  children: (flying: boolean) => React.ReactNode;
}) {
  const destination = useContext(HomeLogoDestination);
  const host = useRef<React.ComponentRef<typeof View>>(null);
  const fallbackWidth = useRef(88);
  const {width, height} = useWindowDimensions();
  const [frames, setFrames] = useState<{host: LogoRect; from: LogoRect; to: LogoRect} | null>(null);
  useLayoutEffect(() => {
    if (!active) { setFrames(null); return; }
    let live = true;
    let settled = false;
    const measured: Partial<Record<'host' | 'from' | 'to', LogoRect>> = {from: sourceRect};
    function prepare() {
      if (!live || settled) return;
      settled = true;
      const root = measured.host ?? {x: 0, y: 0, width, height};
      const to = measured.to ?? {x: root.x + homeHeaderInset, y: root.y + homeHeaderTop,
        width: fallbackWidth.current, height: homeBrandHeight};
      const from = measured.from ?? {x: root.x + (root.width - launchSize.width) / 2,
        y: root.y + (root.height - launchSize.height) / 2, ...launchSize};
      setFrames({host: root, from, to});
    }
    // Native layout may still be attaching on the first Home commit.
    const deadline = setTimeout(prepare, 96);
    let frame: number;
    const measure = () => {
      if (!live || settled) return;
      for (const [key, ref] of [['host', host], ['from', source], ['to', destination?.target]] as const) {
        if (measured[key]) continue;
        ref?.current?.measureInWindow((x, y, w, h) => {
          if (!live || !Number.isFinite(x + y + w + h) || w <= 0 || h <= 0) return;
          measured[key] = {x, y, width: w, height: h};
          if (measured.host && measured.from && measured.to) prepare();
        });
      }
      if (!settled) frame = requestAnimationFrame(measure);
    };
    frame = requestAnimationFrame(measure);
    return () => { live = false; clearTimeout(deadline); cancelAnimationFrame(frame); };
  }, [active, destination?.target, source, sourceRect, width, height]);

  const prepared = frames !== null;
  useLayoutEffect(() => {
    if (!active || !prepared) return;
    const run = Animated.timing(progress, {...nativeMotion, toValue: 1, duration: flightMs,
      easing: Easing.out(Easing.cubic)});
    let live = true;
    run.start(({finished: done}) => { if (live && done) finished(); });
    return () => { live = false; run.stop(); };
  }, [active, prepared, finished, progress]);
  const flying = active && !!frames;
  const lerp = (start: number, end: number) => progress.interpolate({inputRange: [0, 1], outputRange: [start, end]});
  return <View testID="logo-flight-stage" ref={host} collapsable={false} style={StyleSheet.absoluteFill}>
    {children(flying)}
    {/* The destination may still be hydrating. Measure its actual typography in advance. */}
    <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessible={false}
      style={{position: 'absolute', left: homeHeaderInset, top: homeHeaderTop, opacity: 0}}
      onLayout={({nativeEvent: {layout}}) => { if (layout.width > 0) fallbackWidth.current = layout.width; }}>
      <OnyxWordmark/>
    </View>
    {flying && frames && <Animated.View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
      testID="home-logo-flight" style={{position: 'absolute', alignItems: 'center', justifyContent: 'center',
        width: frames.to.width, height: frames.to.height, left: frames.to.x - frames.host.x, top: frames.to.y - frames.host.y,
        transform: [
          {translateX: lerp(frames.from.x + frames.from.width / 2 - frames.to.x - frames.to.width / 2, 0)},
          {translateY: lerp(frames.from.y + frames.from.height / 2 - frames.to.y - frames.to.height / 2, 0)},
          {scale: lerp(frames.from.width / frames.to.width, 1)},
        ]}}>
        <Animated.View style={{opacity: progress.interpolate({inputRange: [0, 0.35], outputRange: [0, 1], extrapolate: 'clamp'})}}>
          <OnyxWordmark/>
        </Animated.View>
        <Animated.View style={{position: 'absolute', alignItems: 'center', justifyContent: 'center',
          width: frames.from.width, height: frames.from.height,
          transform: [{scale: frames.to.width / frames.from.width}],
          opacity: progress.interpolate({inputRange: [0, 0.35], outputRange: [1, 0], extrapolate: 'clamp'})}}>
          {sourceMark}
        </Animated.View>
      </Animated.View>}
  </View>;
}
