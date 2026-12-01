import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

// A TMDB title is already typeset (including intentional casing and punctuation).
export function catalogTitle(title: string | undefined, fallback: string) {
  if (title?.trim()) return title.trim();
  // Preserve short acronyms while softening untagged, all-caps release names.
  return fallback.trim().replace(/\b[A-Z]{5,}\b/g, word => word[0] + word.slice(1).toLowerCase());
}

export function canPlayFromCatalog(item: {name: string; mimeType?: string; zipCompression?: string}) {
  return !!item.name && !item.mimeType?.includes('folder') && !/\.(zip|rar)$/i.test(item.name)
    && item.zipCompression !== 'RAR_COMPRESSED';
}

export function MicroPill({label, amber = false}: {label: string; amber?: boolean}) {
  if (!label) return null;
  const text = /^(2160p|4k(?: uhd)?|uhd)$/i.test(label) ? '4K' : label;
  const premium = amber || text === '4K' || text === 'Dolby Vision';
  return <View style={[styles.pill, premium && styles.amber]}>
    <Text numberOfLines={1} style={[styles.pillText, premium && styles.amberText]}>{text}</Text>
  </View>;
}

export function ArtShade({subtle = false}: {subtle?: boolean}) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, subtle ? styles.posterShade : styles.cinemaShade]} />;
}

const styles = StyleSheet.create({
  pill: {alignSelf: 'flex-start', maxWidth: '100%', borderWidth: StyleSheet.hairlineWidth, borderRadius: 6,
    borderColor: 'rgba(218,224,239,0.32)', backgroundColor: 'rgba(22,24,33,0.78)', paddingVertical: 2, paddingHorizontal: 6},
  pillText: {color: '#E0E2EB', fontSize: 10, fontWeight: '700', letterSpacing: 0.15},
  amber: {borderColor: 'rgba(244,202,126,0.52)', backgroundColor: 'rgba(39,30,24,0.8)'},
  amberText: {color: '#F6D69C'},
  posterShade: {backgroundImage: 'linear-gradient(180deg, transparent 50%, rgba(7,7,11,0.68) 100%)'},
  cinemaShade: {backgroundImage: 'linear-gradient(180deg, rgba(7,7,11,0.02) 8%, rgba(7,7,11,0.32) 48%, rgba(7,7,11,0.96) 100%)'},
});
