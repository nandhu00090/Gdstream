import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {FadeInPoster} from '../../LoadingAnimations';
import {useTitleArtwork} from './tmdbArtwork';

type Source = string | null | undefined;
function thumbnail(value: Source, size: 'w500' | 'w780') {
  const uri = typeof value === 'string' ? value.trim() : '';
  if (/^\/[\w.-]+$/.test(uri)) return 'https://image.tmdb.org/t/p/' + size + uri;
  if (!/^https?:\/\/[^/?#\s]+\/[^\s]+$/i.test(uri)) return '';
  return uri.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)original\//i, '$1' + size + '/');
}
const identity = (uri: string) => uri.replace(/^(https?:\/\/image\.tmdb\.org\/t\/p\/)w\d+\//i, '$1');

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
    durationMs={180} onLoad={() => end(false)} onError={() => end(true)} />;
}

function ThumbnailChain({uris}: {uris: string[]}) {
  const [failed, setFailed] = useState<string[]>([]);
  const uri = uris.find(candidate => !failed.includes(identity(candidate)));
  return uri ? <Thumbnail key={uri} uri={uri} fail={() => setFailed(prev => [...prev, identity(uri)])} />
    : <View style={[StyleSheet.absoluteFill, {backgroundImage: 'linear-gradient(120deg, #3A2237, #252438)'}]} />;
}

export function ContinueWatchingArt({itemKey, target, still, landscapes, posters}: {
  itemKey: string; target: string; still?: Source; landscapes: Source[]; posters: Source[];
}) {
  const art = useTitleArtwork(target);
  const portraits = [art?.posterUrl, ...posters].map(uri => thumbnail(uri, 'w500')).filter(Boolean);
  const posterIds = new Set(portraits.map(identity));
  const wide = [art?.heroBackdropUrl, ...landscapes, ...(art?.detailBackdrops || [])]
    .map(uri => thumbnail(uri, 'w780')).filter(uri => uri && !posterIds.has(identity(uri)));
  const uris = [...new Set([thumbnail(still, 'w780'), ...wide, ...portraits].filter(Boolean))];
  return <ThumbnailChain key={JSON.stringify([itemKey, uris[0]])} uris={uris} />;
}
