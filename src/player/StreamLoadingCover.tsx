import React, {useLayoutEffect, useMemo, useState} from 'react';
import {Animated, Easing, Image, StyleSheet, View} from 'react-native';
import Motion, {type useAnimatedStyle} from 'react-native-reanimated';
import {parseMediaFilename} from '../../mediaClassification';
import {episodeMetadata, type episodeIdentity} from '../components/episodeMetadata';
import {artworkResizeMethod, displayArtwork} from '../components/imageSizing';
import {StudioSpinner} from '../components/StudioPlayer';
import {artworkTarget, useTitleArtwork} from '../components/tmdbArtwork';
import {distinctBackdrop} from '../components/tmdbBackdrops';
import type {DiscoveryMeta} from '../components/titleMetadata';

type Subject = {
  trailer?: boolean;
  file: {name: string; outerName?: string; stillUrl?: string};
  episode: ReturnType<typeof episodeIdentity>;
  meta: DiscoveryMeta;
  parent?: DiscoveryMeta;
};

function CoverImage({urls}: {urls: string[]}) {
  const [index, setIndex] = useState(0);
  const uri = urls[index];
  if (!uri) return null;
  return <>
    <Image resizeMethod={artworkResizeMethod(uri)} key={uri} testID="stream-artwork" source={{uri}} style={StyleSheet.absoluteFill} resizeMode="cover"
      fadeDuration={0} onError={() => setIndex(index + 1)} />
    <View testID="stream-artwork-scrim" style={styles.scrim}/>
  </>;
}

function Artwork({file, episode, meta, parent, trailer}: Subject) {
  const show = episode && episodeMetadata.series(episode.show);
  const seriesId = show?.id || episode?.show.tmdbId || meta.tmdbId || parent?.tmdbId;
  const info = useMemo(() => parseMediaFilename(file.outerName || file.name), [file]);
  const target = episode ? artworkTarget({
    mediaType: 'tv', title: episode.show.title, year: episode.show.year,
    tmdbId: seriesId,
  }, true) : artworkTarget(meta, false, info.searchTitle, info.year);
  // Subscribe to existing artwork. Playback never starts a metadata scan.
  const art = useTitleArtwork(target, false);
  const scenes = episode && episodeMetadata.backdrop(seriesId);
  const still = episode && episodeMetadata.season(episode.show, episode.season)?.episodes[episode.episode]?.stillUrl;
  const posters = [meta.poster, art?.posterUrl, parent?.poster, show?.poster_path];
  const choices = [
    trailer ? null : still, trailer ? null : episode && file.stillUrl, scenes?.neutral, art?.neutralBackdropUrl,
    art?.heroBackdropIsTextless ? art.heroBackdropUrl : null,
    scenes?.english, scenes?.regional, art?.heroBackdropUrl, show?.backdrop_path,
    meta.backdrop, parent?.backdrop, ...(art?.detailBackdrops || []), ...(meta.detailBackdrops || []),
  ];
  const urls = new Set<string>();
  for (const value of choices) {
    const uri = displayArtwork(distinctBackdrop(value, ...posters), 'hero');
    if (uri) urls.add(uri);
  }
  const candidates = [...urls];
  return <CoverImage key={JSON.stringify(candidates)} urls={candidates}/>;
}

// A fresh opaque layer on each load also interrupts a previous first-frame fade.
export function StreamLoadingCover({loading, reduced, entryStyle, ...subject}: Subject & {
  loading: boolean; reduced: boolean; entryStyle?: ReturnType<typeof useAnimatedStyle>;
}) {
  const opacity = useMemo(() => new Animated.Value(1), [loading]);
  const [visible, setVisible] = useState(loading);
  useLayoutEffect(() => {
    if (loading) { setVisible(true); return; }
    if (!visible) return;
    if (reduced) { setVisible(false); return; }
    const fade = Animated.timing(opacity, {toValue: 0, duration: 180, easing: Easing.out(Easing.cubic),
      isInteraction: false, useNativeDriver: true});
    fade.start(({finished}) => { if (finished) setVisible(false); });
    return () => fade.stop();
  }, [loading, visible, opacity, reduced]);
  if (!loading && (!visible || reduced)) return null;
  const content = <>
    <Artwork {...subject}/>
    {loading && <StudioSpinner centered caption={subject.trailer ? 'Loading trailer...' : 'Loading stream...'} />}
  </>;
  // Animate only the cover content. The opaque backing and decoder surface
  // remain stationary until the normal first-frame fade reveals playback.
  return <Animated.View testID="stream-loading-cover" pointerEvents="none"
    style={[styles.cover, entryStyle && styles.obsidian, {opacity}]}>
    {entryStyle ? <Motion.View testID="history-entry-cover" style={[styles.cover, styles.obsidian, entryStyle]}>
      {content}
    </Motion.View> : content}
  </Animated.View>;
}

const styles = StyleSheet.create({
  cover: {...StyleSheet.absoluteFill, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center'},
  obsidian: {backgroundColor: '#08090D'},
  scrim: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.48)'},
});
