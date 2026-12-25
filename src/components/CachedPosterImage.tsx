import {artworkResizeMethod} from './imageSizing';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StyleSheet} from 'react-native';
import {ObsidianShimmer, useCatalogMotion} from './ObsidianShimmer';

const loaded = new Set<string>();
function remember(uri: string) {
  loaded.delete(uri);
  loaded.add(uri);
  if (loaded.size > 1024) loaded.delete(loaded.values().next().value!);
}

interface Props {
  uri?: string;
  imageTestID?: string;
  /** Caller supplies the underlay. Zero delegates the dissolve to the parent. */
  revealMs?: number;
  reuseDecoded?: boolean;
  /** A parent with a confirmed prefetch can expose the native image from mount. */
  initiallyVisible?: boolean;
  onLoad?: () => void;
  onError?: () => void;
  onLoadEnd?: () => void;
}

function PosterRequest({uri, reuseDecoded, initiallyVisible, imageTestID, revealMs, onLoad, onError, onLoadEnd}: Props & {uri: string}) {
  const source = useMemo(() => ({uri, cache: 'force-cache' as const}), [uri]);
  const motion = useCatalogMotion();
  const [warm] = useState(() => initiallyVisible || ((reuseDecoded || revealMs === undefined) && loaded.has(uri)));
  const [visible, setVisible] = useState(warm);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const opacity = useRef(new Animated.Value(warm ? 1 : 0)).current;
  const success = useRef(false);
  useEffect(() => {
    if (status !== 'loaded' || visible) return;
    if (warm || !motion) { opacity.setValue(1); setVisible(true); return; }
    const fade = Animated.timing(opacity, {toValue: 1, duration: revealMs ?? 200, useNativeDriver: true, isInteraction: false});
    fade.start(({finished}) => { if (finished) setVisible(true); });
    return () => fade.stop();
  }, [status, visible, motion, opacity, warm, revealMs]);
  return <>
    {revealMs === undefined && !visible && <ObsidianShimmer sweep={status !== 'failed'}/>}
    <Animated.Image resizeMethod={artworkResizeMethod(uri)} pointerEvents="none" testID={imageTestID} accessible={false} resizeMode="cover" fadeDuration={0}
      source={source} style={[StyleSheet.absoluteFill, {opacity: visible ? 1 : opacity}]}
      onLoad={() => {
        success.current = true;
        if (revealMs === 0) setVisible(true);
        else if (revealMs) setStatus('loaded');
        onLoad?.();
      }}
      onError={() => { success.current = false; loaded.delete(uri); opacity.setValue(0); setVisible(false); setStatus('failed'); onError?.(); }}
      onLoadEnd={() => {
        if (success.current) { remember(uri); if (!visible && revealMs === undefined) setStatus('loaded'); }
        onLoadEnd?.();
      }}/>
  </>;
}

// Key just the bitmap request so recycled cells keep their layout and a previous URI's
// callbacks or fade cannot reveal the next poster.
export const CachedPosterImage = React.memo(function CachedPosterImage(props: Props) {
  return props.uri ? <PosterRequest key={props.uri} {...props} uri={props.uri}/> : <ObsidianShimmer/>;
}, (a, b) => a.uri === b.uri && a.initiallyVisible === b.initiallyVisible && a.reuseDecoded === b.reuseDecoded && a.revealMs === b.revealMs && a.imageTestID === b.imageTestID &&
  a.onLoad === b.onLoad && a.onError === b.onError && a.onLoadEnd === b.onLoadEnd);
