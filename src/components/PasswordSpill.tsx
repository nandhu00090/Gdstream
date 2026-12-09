import React, {forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState} from 'react';
import {Animated, Easing, PanResponder, StyleSheet, View} from 'react-native';
import {flickDots, GUTTER, RADIUS, releaseDots, stepDots, type Body, type SpillBounds} from './passwordPhysics';

export type SpillControl = {release(count: number): void; retire(count: number): void; wake(): void};
type Dot = Body & {id: number; drawnX: number; drawnY: number; position: Animated.ValueXY; life: Animated.Value; retiring: boolean};
const MAX_LOOSE = 64;
const STEP = 1 / 120;

export const PasswordSpill = forwardRef<SpillControl, {bounds: React.RefObject<SpillBounds>; reduced: boolean}>(
  function PasswordSpill({bounds, reduced}, ref) {
    const [dots, setDots] = useState<Dot[]>([]);
    const live = useRef<Dot[]>([]);
    const nextId = useRef(0);
    const waiting = useRef(0);
    const frame = useRef<number | null>(null);
    const quiet = useRef(0);
    const commit = useCallback((next: Dot[]) => { live.current = next; setDots(next); }, []);

    const wake = useCallback(() => {
      const area = bounds.current;
      if (!area.width || !area.height || !area.field.width || !area.button.width) return;
      if (waiting.current) {
        const batch = releaseDots(waiting.current, area.field).map((p, i): Dot => {
          if (reduced) { p.x = area.width - 25 - i * 10; p.y = area.height - RADIUS; }
          return {...p, id: ++nextId.current, drawnX: p.x, drawnY: p.y, position: new Animated.ValueXY({x: p.x, y: p.y}, {useNativeDriver: true}),
            life: new Animated.Value(1), retiring: false};
        });
        waiting.current = 0;
        const next = [...live.current, ...batch];
        for (const p of next.slice(0, Math.max(0, next.length - MAX_LOOSE))) p.life.stopAnimation();
        commit(next.slice(-MAX_LOOSE));
      }
      quiet.current = 0;
      if (reduced || frame.current !== null || !live.current.length) return;
      let last: number | undefined;
      let remainder = 0;
      const tick = (now: number) => {
        frame.current = null;
        const bodies = live.current.filter(p => !p.retiring);
        if (!bodies.length) return;
        const dt = last === undefined ? 1 / 60 : Math.min(0.04, Math.max(0, (now - last) / 1000));
        last = now;
        remainder += dt;
        while (remainder >= STEP) {
          stepDots(bodies, bounds.current, STEP);
          remainder -= STEP;
        }
        let calm = true;
        for (const p of bodies) {
          // A resting pile still exchanges small contact impulses. Sleep on visible movement.
          if (p.delay > 0 || Math.hypot(p.x - p.drawnX, p.y - p.drawnY) > 12 * dt) calm = false;
          p.position.setValue(p);
          p.drawnX = p.x;
          p.drawnY = p.y;
        }
        quiet.current = calm ? quiet.current + dt : 0;
        if (quiet.current < 0.34) frame.current = requestAnimationFrame(tick);
        else for (const p of bodies) { p.vx = 0; p.vy = 0; }
      };
      frame.current = requestAnimationFrame(tick);
    }, [bounds, commit, reduced]);

    useEffect(() => {
      if (reduced && live.current.length) commit([]);
      return () => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
        frame.current = null;
        for (const p of live.current) p.life.stopAnimation();
      };
    }, [commit, reduced]);

    useImperativeHandle(ref, () => ({
      wake,
      release(count) {
        waiting.current += count;
        wake();
      },
      retire(count) {
        const lowest = live.current.filter(p => !p.retiring).sort((a, b) => b.y - a.y).slice(0, count);
        waiting.current = Math.max(0, waiting.current - (count - lowest.length));
        if (!lowest.length) return;
        for (const p of lowest) p.retiring = true;
        const remove = () => commit(live.current.filter(p => !lowest.includes(p)));
        if (reduced) { remove(); return; }
        wake();
        const fade = lowest.map(p => Animated.timing(p.life, {toValue: 0, duration: 150,
          easing: Easing.out(Easing.quad), useNativeDriver: true, isInteraction: false}));
        Animated.parallel(fade, {stopTogether: false}).start(({finished}) => { if (finished) remove(); });
      },
    }), [commit, reduced, wake]);

    const pan = useMemo(() => {
      let last = {x: 0, y: 0};
      return PanResponder.create({
        onStartShouldSetPanResponder: e => {
          if (reduced) return false;
          const {locationX: x, locationY} = e.nativeEvent;
          const y = bounds.current.height - GUTTER + locationY;
          last = {x, y};
          return live.current.some(p => !p.retiring && Math.hypot(p.x - x, p.y - y) < 23);
        },
        onMoveShouldSetPanResponder: (_, g) => !reduced && Math.abs(g.dx) > 4 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (e, gesture) => {
          const {locationX: x, locationY} = e.nativeEvent;
          const point = {x, y: bounds.current.height - GUTTER + locationY};
          if (flickDots(live.current.filter(p => !p.retiring), last, point, gesture.vx)) wake();
          last = point;
        },
      });
    }, [bounds, reduced, wake]);

    return <>
      <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
        {dots.map(p => <Animated.View key={p.id} testID="fallen-password-dot" style={[s.dot, {opacity: p.life,
          transform: [...p.position.getTranslateTransform(), {scale: p.life}]}]} />)}
      </View>
      {!!dots.length && !reduced && <View collapsable={false} accessible={false} focusable={false} style={s.gutter} {...pan.panHandlers} />}
    </>;
  });

const s = StyleSheet.create({
  dot: {position: 'absolute', top: -RADIUS, left: -RADIUS, width: RADIUS * 2, height: RADIUS * 2,
    borderRadius: RADIUS, backgroundColor: '#F4F4F8'},
  gutter: {position: 'absolute', bottom: 0, left: 0, right: 0, height: GUTTER},
});
