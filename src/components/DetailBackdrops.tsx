import React, {useEffect, useRef, useState} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';

const displayMs = 5000;
const dissolveMs = 900;

function Scene({uri, opacity, drift, incoming, onReady, onError}: {
  uri: string; opacity: number | Animated.Value; drift: boolean; incoming: boolean; onReady: (uri: string) => void; onError: () => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const [decoded, setDecoded] = useState(false);
  // With two stills the old front stays mounted. Its load event only fires once.
  useEffect(() => { if (incoming && decoded) onReady(uri); }, [incoming, decoded, onReady, uri]);
  React.useLayoutEffect(() => { if (incoming) scale.setValue(1); }, [incoming, scale]);
  useEffect(() => {
    if (!drift) return;
    const animation = Animated.timing(scale, {toValue: 1.05, duration: displayMs + dissolveMs,
      easing: Easing.linear, isInteraction: false, useNativeDriver: true});
    animation.start();
    return () => animation.stop();
  }, [drift, scale]);
  return <Animated.Image accessible={false} source={{uri}} resizeMode="cover" fadeDuration={0}
    onLoad={() => setDecoded(true)} onError={onError} style={[StyleSheet.absoluteFill, {width: '100%', height: '100%', opacity, transform: [{scale}]}]} />;
}

export function DetailBackdrops({stills, fallback, active, scrollY, height, Button, children}: {
  stills?: readonly string[]; fallback?: string; active: boolean; scrollY: Animated.Value; height: number;
  Button: React.ComponentType<any>; children?: React.ReactNode;
}) {
  const [front, setFront] = useState(stills?.[0] || fallback || '');
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [ready, setReady] = useState('');
  const [advance, setAdvance] = useState(false);
  const [visible, setVisible] = useState(true);
  const onScreen = useRef(true);
  const fade = useRef(new Animated.Value(0)).current;
  const options = stills?.filter(uri => !failed.includes(uri)) || [];
  if (!options.length && fallback && !failed.includes(fallback)) options.push(fallback);
  const current = front && !failed.includes(front) ? front : options[0];
  const index = current ? options.indexOf(current) : -1;
  const next = options[index + 1] || options[0];
  const cycling = active && visible && options.length > 1;
  const replacing = index < 0 && !!next;
  const warm = active && visible && !!next && next !== current;

  useEffect(() => {
    const listener = scrollY.addListener(({value}) => {
      if (onScreen.current !== (value < height)) {
        onScreen.current = value < height;
        setVisible(onScreen.current);
      }
    });
    return () => scrollY.removeListener(listener);
  }, [scrollY, height]);

  useEffect(() => {
    if (!cycling) return;
    const timer = setTimeout(() => setAdvance(true), displayMs);
    return () => clearTimeout(timer);
  }, [cycling, current, next]);

  useEffect(() => {
    if (!warm || ready !== next || !(advance || replacing)) return;
    let live = true;
    const promote = () => { setFront(next); setReady(''); setAdvance(false); };
    if (!cycling) { promote(); return; }
    const animation = Animated.timing(fade, {toValue: 1, duration: dissolveMs, easing: Easing.inOut(Easing.ease), isInteraction: false, useNativeDriver: true});
    animation.start(({finished}) => { if (finished && live) promote(); });
    return () => { live = false; animation.stop(); };
  }, [advance, cycling, fade, next, ready, replacing, warm]);

  // The incoming native image stays mounted as the opaque front after promotion.
  React.useLayoutEffect(() => {
    fade.setValue(0);
    setReady('');
  }, [current, next, warm, fade]);
  useEffect(() => { if (!cycling) setAdvance(false); }, [cycling]);
  const reject = (uri: string) => setFailed(old => old.includes(uri) ? old : [...old, uri]);
  return <View style={StyleSheet.absoluteFill}>
    {children}
    {[current, warm ? next : undefined].map((uri, slot) => uri ? <Scene key={uri} uri={uri}
      opacity={slot === 0 ? 1 : fade} drift={slot === 0 && cycling} incoming={slot === 1} onReady={setReady}
      onError={() => reject(uri)} /> : null)}
    {cycling && <Button catalog touchScaleOnly focusScale={1} focusId="detail_next_backdrop" accessibilityRole="button"
      accessibilityLabel="Next backdrop" focusedStyle={{borderColor: '#FFFFFF', borderWidth: 1}}
      style={StyleSheet.absoluteFill} onPress={() => setAdvance(true)} />}
  </View>;
}
