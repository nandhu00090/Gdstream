import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {FadeInPoster} from '../../LoadingAnimations';
import {displayArtwork} from './imageSizing';
import {useTitleArtwork} from './tmdbArtwork';

type Source = string | null | undefined;
function thumbnail(value: Source) {
  const uri = displayArtwork(value, 'thumbnail');
  return uri && /^https?:\/\/[^/?#\s]+\/[^\s]+$/i.test(uri) ? uri : '';
}
function Thumbnail({uri, fail}: {uri: string; fail: () => void}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settled = useRef(false);
  const onFailure = useRef(fail);
  onFailure.current = fail;
  const end = (failed: boolean) => {
    if (settled.current) return;
    settled.current = true;
    clearTimeout(timer.current);
    if (failed) onFailure.current();
  };
  useEffect(() => {
    if (!settled.current) timer.current = setTimeout(() => end(true), 7000);
    return () => { clearTimeout(timer.current); };
  }, []);
  return <FadeInPoster testID="cw-thumbnail" source={{uri}} style={StyleSheet.absoluteFill} resizeMode="cover"
    fadeDuration={0} durationMs={150} onLoad={() => end(false)} onError={() => end(true)} />;
}

function ThumbnailChain({uris}: {uris: string[]}) {
  const [failed, setFailed] = useState<string[]>([]);
  const uri = uris.find(candidate => !failed.includes(candidate));
  return uri ? <Thumbnail key={uri} uri={uri} fail={() => setFailed(prev => [...prev, uri])} />
    : <View style={[StyleSheet.absoluteFill, {backgroundImage: 'linear-gradient(120deg, #3A2237, #252438)'}]} />;
}

export function ContinueWatchingArt({itemKey, target, still, landscapes, posters}: {
  itemKey: string; target: string; still?: Source; landscapes: Source[]; posters: Source[];
}) {
  const art = useTitleArtwork(target);
  const portraits = [art?.posterUrl, ...posters].map(thumbnail).filter(Boolean);
  const posterIds = new Set(portraits);
  const wide = [art?.heroBackdropUrl, ...landscapes, ...(art?.detailBackdrops || [])]
    .map(thumbnail).filter(uri => uri && !posterIds.has(uri));
  const uris = [...new Set([thumbnail(still), ...wide, ...portraits].filter(Boolean))];
  return <ThumbnailChain key={JSON.stringify([itemKey, uris[0]])} uris={uris} />;
}
