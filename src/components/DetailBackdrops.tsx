import {loadedBackdrops} from './artworkPrefetch';
import {distinctBackdrop} from './tmdbBackdrops';
import {ObsidianShimmer} from './ObsidianShimmer';
import {useCatalogWindow} from './CatalogWindow';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Easing, Image, Platform, StyleSheet, View} from 'react-native';
import {CachedPosterImage} from './CachedPosterImage';
import {artworkResizeMethod, displayArtwork, largeArtworkScreen} from './imageSizing';

const styles = StyleSheet.create({
  movieGradient: {...StyleSheet.absoluteFill, backgroundColor: '#08090D', backgroundImage: 'linear-gradient(180deg, #08090D 0%, #12151E 100%)'},
});

const displayMs = 5000;
const dissolveMs = 900;
const loadTimeoutMs = 7000;

function Scene({uri, slot, base, hasBase, episode, replacingEpisode, reduced, reveal, drift, active, onPromote, onFailure}: {
  uri: string; slot: number; base: boolean; hasBase: boolean; episode: boolean; replacingEpisode: boolean; reduced: boolean; reveal: boolean; drift: boolean; active: boolean;
  onPromote: (uri: string, slot: number) => void; onFailure: (uri: string) => void;
}) {
  const [decoded, setDecoded] = useState(false);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scale = useRef(new Animated.Value(1)).current;
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (decoded || !active) return;
    loadTimer.current = setTimeout(() => onFailure(uri), loadTimeoutMs);
    return () => clearTimeout(loadTimer.current);
  }, [active, decoded, onFailure, uri]);

  React.useLayoutEffect(() => {
    if (!base) { fade.setValue(0); scale.setValue(1); }
  }, [base, fade, scale]);
  useEffect(() => {
    if (base || !decoded || !reveal) return;
    if (reduced) { onPromote(uri, slot); return; }
    let live = true;
    const animation = Animated.timing(fade, {toValue: 1, duration: replacingEpisode ? 120 : hasBase ? dissolveMs : episode ? 180 : 150,
      easing: Easing.inOut(Easing.ease), isInteraction: false, useNativeDriver: true});
    animation.start(({finished}) => { if (finished && live) onPromote(uri, slot); });
    return () => { live = false; animation.stop(); };
  }, [base, decoded, fade, hasBase, episode, reduced, onPromote, reveal, replacingEpisode, slot, uri]);

  useEffect(() => {
    if (!drift) return;
    const animation = Animated.timing(scale, {toValue: 1.05, duration: displayMs + dissolveMs,
      easing: Easing.linear, isInteraction: false, useNativeDriver: true});
    animation.start();
    return () => animation.stop();
  }, [drift, scale]);

  // A prefetched movie starts in the base slot. Keep the native image visible
  // too, while still listening for a failed or evicted Fresco request.
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
    zIndex: base ? 0 : 1, opacity: base ? 1 : fade, transform: [{scale}],
  }]}>
    <CachedPosterImage uri={uri} initiallyVisible={base && !episode} revealMs={0} imageTestID={base ? 'backdrop-base' : 'backdrop-incoming'}
      onLoad={() => {
        clearTimeout(loadTimer.current);
        if (!episode) loadedBackdrops.remember(uri);
        setDecoded(true);
      }}
      onError={() => { if (!decoded) onFailure(uri); }}/>
  </Animated.View>;
}

function PosterUnderlay({uri}: {uri?: string}) {
  if (!uri) return null;
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Image testID="backdrop-poster" source={{uri, cache: 'force-cache'}} accessible={false}
      resizeMode="cover" resizeMethod={artworkResizeMethod(uri)} fadeDuration={0} style={StyleSheet.absoluteFill}/>
    <View testID="backdrop-scrim" style={[StyleSheet.absoluteFill, {backgroundColor: 'rgba(7,8,12,0.55)'}]}/>
  </View>;
}

export function DetailBackdrops({poster, episode, episodePreview, stills, fallback, reduced = false, active, scrollY, height, Button, children}: {
  poster?: string; episode?: boolean; episodePreview?: string; stills?: readonly string[]; fallback?: string; reduced?: boolean; active: boolean; scrollY: Animated.Value; height: number;
  Button: React.ComponentType<any>; children?: React.ReactNode;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [advance, setAdvance] = useState(false);
  const [visible, setVisible] = useState(true);
  const onScreen = useRef(true);
  const window = useCatalogWindow();
  const large = largeArtworkScreen(window.width, window.height, Platform.isTV);
  const landscape = (uri?: string) => displayArtwork(episode ? uri : distinctBackdrop(uri, poster), 'hero', large);
  const options = [...new Set(stills?.map(landscape))].filter(
    (uri): uri is string => !!uri && !failed.includes(uri));
  const backup = landscape(fallback);
  if (!options.length && backup && !failed.includes(backup)) options.push(backup);
  const [front, setFront] = useState(() => {
    const uri = !episode && options.find(candidate => loadedBackdrops.has(candidate));
    return uri ? {uri, slot: 0} : undefined;
  });
  const index = front ? options.indexOf(front.uri) : -1;
  const next = options[index + 1] || options[0];
  const showing = active && visible;
  const incoming = (!front || showing) && next !== front?.uri ? next : undefined;
  const cycling = showing && options.length > 1;
  const slots: (string | undefined)[] = [];
  if (front) slots[front.slot] = front.uri;
  slots[front?.slot === 0 ? 1 : 0] = incoming;

  useEffect(() => {
    onScreen.current = true;
    setVisible(true);
    const listener = scrollY.addListener(({value}) => {
      if (onScreen.current !== (value < height)) {
        onScreen.current = value < height;
        setVisible(onScreen.current);
      }
    });
    return () => scrollY.removeListener(listener);
  }, [scrollY, height]);

  useEffect(() => {
    if (!cycling || !front || reduced) return;
    const timer = setTimeout(() => setAdvance(true), displayMs);
    return () => clearTimeout(timer);
  }, [cycling, front, reduced]);
  useEffect(() => { if (!showing) setAdvance(false); }, [showing]);

  const promote = useCallback((uri: string, slot: number) => { setFront({uri, slot}); setAdvance(false); }, []);
  const reject = useCallback((uri: string) => {
    if (!episode) {
      loadedBackdrops.forget(uri);
      setFront(current => current?.uri === uri ? undefined : current);
    }
    setFailed(old => old.includes(uri) ? old : [...old, uri]);
    setAdvance(true);
  }, [episode]);

  return <View style={StyleSheet.absoluteFill}>
    {!episode && <View testID="movie-hero-gradient" pointerEvents="none" style={styles.movieGradient}/>}
    {!front && (children ?? (episode && <ObsidianShimmer hero sweep={showing && !reduced}/>))}
    {!front && episode && (episodePreview
      ? <Image testID="episode-preview" source={{uri: episodePreview, cache: 'force-cache'}} accessible={false}
          resizeMethod={artworkResizeMethod(episodePreview)} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}/>
      : <PosterUnderlay uri={poster}/>)}
    {/* Promote in place. Each native image keeps its own decode and opacity as the two slots trade roles. */}
    {slots.map((uri, slot) => {
      const base = front?.slot === slot;
      return uri ? <Scene key={uri} uri={uri} slot={slot} base={base} hasBase={!!front} episode={!!episode} replacingEpisode={!!episode && !!front && index < 0} reduced={reduced}
        reveal={advance || index < 0} active={showing} drift={base && cycling && !reduced} onPromote={promote} onFailure={reject} /> : null;
    })}
    {front && cycling && <Button catalog mediaCard focusScale={1} focusId="detail_next_backdrop" accessibilityRole="button"
      accessibilityLabel="Next backdrop" focusedStyle={{borderColor: '#FFFFFF', borderWidth: 1}}
      style={[StyleSheet.absoluteFill, {zIndex: 2}]} onPress={() => setAdvance(true)} />}
  </View>;
}
