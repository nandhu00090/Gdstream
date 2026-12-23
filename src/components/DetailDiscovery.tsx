import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, Image, StyleSheet, Text, View} from 'react-native';
import {ShimmerBlock, useCatalogMotion} from './ObsidianShimmer';
import {type CardAnchor, usePosterBinding} from './PosterFlight';
import {CachedPosterImage} from './CachedPosterImage';
import {StaggeredSection} from '../../LoadingAnimations';
import {parseMediaFilename} from '../../mediaClassification';
import {artworkResizeMethod, displayArtwork} from './imageSizing';
import {castMembers, mergeCast, type Person} from './titleMetadata';
import {catalogTitle} from './CatalogArt';
import {similarLibrary, titleMeta, type DiscoveryMeta, type TitleDetails} from './titleDiscovery';
import type {StudioEntry} from './studioCatalog';
import {playerTrackLanguage} from './playerTrackLabel';

type DiscoveryProps = {
  children?: React.ReactNode;
  inline?: boolean; loading?: boolean; file: any; meta: DiscoveryMeta; data?: TitleDetails; library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>;
  open: (entry: StudioEntry, anchor?: CardAnchor) => void; Button: React.ComponentType<any>;
};
const railWindow = {initialNumToRender: 5, maxToRenderPerBatch: 4, windowSize: 5, removeClippedSubviews: false} as const;
const gap = () => <View style={{width: 10}} />;
const personKey = (person: Person) => String(person.id);
const relatedKey = (entry: StudioEntry) => entry.key;
const castLayout = (_: unknown, index: number) => ({length: 88, offset: 3 + index * 98, index});
const posterLayout = (_: unknown, index: number) => ({length: 104, offset: 3 + index * 114, index});

const CastCard = React.memo(function CastCard({person, index, Button, immediate}: {immediate: boolean; person: Person; index: number; Button: DiscoveryProps['Button']}) {
  const photo = displayArtwork(person.profileUrl, 'avatar');
  const [failed, setFailed] = useState<string>();
  const motion = useCatalogMotion();
  return <StaggeredSection immediate={immediate || !motion || index >= 4} delayMs={index < 4 ? index * 25 : 0}>
    <Button catalog touchScaleOnly focusId={'detail_cast_' + index} accessibilityRole="text"
      accessibilityLabel={[person.name, person.character].filter(Boolean).join(', ')} style={s.person}>
      <View style={s.portrait}>
        <Text style={s.initials}>{person.name.split(/\s+/).slice(0, 2).map(n => n[0]).join('')}</Text>
        {photo && photo !== failed && <CachedPosterImage uri={photo} reuseDecoded revealMs={140} imageTestID="cast-avatar" onError={() => setFailed(photo)}/>}
      </View>
      <Text numberOfLines={2} style={s.name}>{person.name}</Text>
      {!!person.character && <Text numberOfLines={2} style={[s.role, s.character]}>{person.character}</Text>}
    </Button>
  </StaggeredSection>;
});

const RelatedCard = React.memo(function RelatedCard({entry, index, name, image, Button, open}: {
  entry: StudioEntry; index: number; name: string; image?: string; Button: DiscoveryProps['Button']; open: DiscoveryProps['open'];
}) {
  const binding = usePosterBinding(entry.key, image);
  const select = useCallback((event?: import('react-native').GestureResponderEvent) => {
    const anchor = binding.capture(event);
    if (anchor) open(entry, anchor);
    else open(entry);
  }, [open, entry, binding]);
  return <Button catalog mediaCard focusId={'detail_related_' + index} accessibilityRole="button"
    accessibilityLabel={'Details • ' + name} activeScale={0.96} onPress={select} style={s.recommendation}>
    <View style={s.art} ref={binding.node} collapsable={false} pointerEvents="none" onLayout={binding.onLayout}>
      {image ? <Image onLoad={binding.onLoad} resizeMethod={artworkResizeMethod(image)} source={{uri: image}} style={StyleSheet.absoluteFill} fadeDuration={150} /> :
      <Text style={s.initials}>{name[0]}</Text>}</View>
    <Text pointerEvents="none" numberOfLines={2} style={s.name}>{name}</Text>
  </Button>;
});

export function DetailAbout({meta, data}: Pick<DiscoveryProps, 'meta' | 'data'>) {
  const director = meta.director || data?.directors?.join(', ');
  const minutes = meta.runtimeMinutes || data?.runtimeMinutes;
  const about = [
    ['Director', director], ['Genres', (meta.genres?.length ? meta.genres : data?.genres.map(g => g.name))?.join(', ')], ['Released', data?.released || meta.year],
    ['Runtime', minutes && [Math.floor(minutes / 60) > 0 && Math.floor(minutes / 60) + 'h',
      minutes % 60 > 0 && minutes % 60 + 'm'].filter(Boolean).join(' ')],
    ['Language', data?.languageName || playerTrackLanguage({language: data?.language || meta.originalLanguage})],
  ].filter((row): row is string[] => !!row[1]);
  if (!about.length) return null;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>ABOUT</Text>
    <View style={s.about}>{about.map(([label, value]) => <View key={label} style={s.cell}>
      <Text style={s.role}>{label}</Text><Text style={s.value}>{value}</Text>
    </View>)}</View>
  </View>;
}

// Credits already in memory own their space on the first render. Only
// library ranking and the content following it can wait for the next frame.
export function DeferredDetailDiscovery({staged, ...props}: DiscoveryProps & {staged?: boolean}) {
  const [ready, setReady] = useState(!!props.inline);
  useEffect(() => {
    if (ready || props.inline) return;
    // Keep the extra frame before ranking under PiP. Playback cannot starve a RAF.
    const reveal = () => setReady(true);
    let frame = requestAnimationFrame(() => {
      if (staged) frame = requestAnimationFrame(reveal);
      else reveal();
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, staged, props.inline]);
  return <DetailDiscovery {...props} deferRelated={!ready && !props.inline}/>;
}

function CastSkeleton() {
  return <View testID="cast-loading" pointerEvents="none" style={[s.section, s.castSection]}>
    <Text accessibilityRole="header" style={s.heading}>CAST &amp; CREW</Text>
    <ShimmerBlock style={s.creditPlaceholder}/>
    <View style={[s.rail, s.placeholderRail]}>
      {[0, 1, 2, 3].map(index => <View key={index} style={s.person}>
        <View testID="cast-placeholder" style={s.portrait}><ShimmerBlock style={StyleSheet.absoluteFill}/></View>
        <ShimmerBlock style={s.namePlaceholder}/>
      </View>)}
    </View>
  </View>;
}

export const DetailDiscovery = React.memo(function DetailDiscovery({
  file, meta, data, library, metadata, open, Button, loading, inline, deferRelated, children,
}: DiscoveryProps & {deferRelated?: boolean}) {
  // The merged title object is rebuilt on unrelated Details updates. Rank
  // again only when the inputs actually consumed by similarLibrary change.
  const related = useMemo(() => deferRelated ? [] : similarLibrary(library, file, meta, data, metadata),
    [deferRelated, library, file, meta.tmdbId, meta.mediaType, meta.genreIds?.join(','), meta.originalLanguage, data, metadata]);
  const people = useMemo(() => castMembers(mergeCast(meta.cast, data?.cast)), [meta.cast, data?.cast]);
  const creator = data?.creators?.join(', ');
  const director = meta.director || data?.directors?.join(', ');
  const cachedCast = React.useRef(people.length > 0).current;
  const renderPerson = useCallback(({item, index}: {item: Person; index: number}) =>
    <CastCard person={item} index={index} Button={Button} immediate={cachedCast || !!inline} />, [Button, cachedCast, inline]);
  const renderRelated = useCallback(({item, index}: {item: StudioEntry; index: number}) => {
    const m = titleMeta(item.item, metadata);
    const name = catalogTitle(m.title, parseMediaFilename(item.item.name, !!item.item.mimeType?.includes('folder')).cleanTitle);
    return <RelatedCard entry={item} index={index} name={name} image={displayArtwork(m.poster || m.backdrop, 'poster')} Button={Button} open={open} />;
  }, [Button, metadata, open]);
  return <>
    {loading && !people.length ? <CastSkeleton/> :
      (!!people.length || (!deferRelated && (creator || director))) && <View testID="cast-loaded" style={[s.section, !!people.length && s.castSection]}>
      <Text accessibilityRole="header" style={s.heading}>CAST &amp; CREW</Text>
      {!!(creator || director) && <Text style={s.credit}>{creator ? 'Created by  ' + creator : 'Directed by  ' + director}</Text>}
      {!!people.length && <FlatList horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}
        {...railWindow} data={people} keyExtractor={personKey} renderItem={renderPerson} getItemLayout={castLayout} ItemSeparatorComponent={gap} />}
    </View>}
    {inline && loading && !related.length ? <View testID="related-loading" pointerEvents="none"
      style={[s.section, s.afterCast, s.relatedSection]}>
      <Text accessibilityRole="header" style={s.heading}>MORE LIKE THIS</Text>
      <View style={[s.rail, s.placeholderRail]}>
        {[0, 1, 2, 3].map(index => <View key={index} style={s.recommendation}>
          <ShimmerBlock style={s.art}/>
          <ShimmerBlock style={s.namePlaceholder}/>
        </View>)}
      </View>
    </View> : !!related.length && <View testID="detail-related" style={[s.section, inline && s.relatedSection, (loading || people.length > 0) && s.afterCast]}>
      <Text accessibilityRole="header" style={s.heading}>MORE LIKE THIS</Text>
      <FlatList horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}
        {...railWindow} data={related} keyExtractor={relatedKey} renderItem={renderRelated} getItemLayout={posterLayout} ItemSeparatorComponent={gap} />
    </View>}
    {/* Never paint About in the slot that credits or recommendations will occupy. */}
    {!deferRelated && (inline || !loading || (!!people.length && !!related.length)) && children}
  </>;
});
const s = StyleSheet.create({
  section: {marginTop: 24, gap: 9},
  afterCast: {marginTop: 12},
  // Allow two lines each for name and role, plus the director and heading.
  castSection: {minHeight: 214},
  relatedSection: {minHeight: 228},
  placeholderRail: {flexDirection: 'row', gap: 10, overflow: 'hidden'},
  creditPlaceholder: {width: 164, height: 26, borderRadius: 13},
  namePlaceholder: {width: 60, height: 12},
  heading: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.62)', fontSize: 11, letterSpacing: 1.2},
  credit: {color: '#E6E7EA', fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, alignSelf: 'flex-start', paddingHorizontal: 12,
    paddingVertical: 5, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.07)'},
  rail: {paddingVertical: 5, paddingHorizontal: 3},
  person: {width: 88, alignItems: 'center', gap: 3, borderRadius: 10, paddingVertical: 4},
  portrait: {width: 68, height: 68, borderRadius: 34, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: '#171920', alignItems: 'center', justifyContent: 'center', marginBottom: 3},
  initials: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 20, color: '#D6D8DD'},
  name: {lineHeight: 16, fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: 'white', textAlign: 'center'},
  character: {lineHeight: 14},
  role: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, color: 'rgba(255,255,255,0.62)', textAlign: 'center'},
  recommendation: {width: 104, gap: 6, borderRadius: 10},
  art: {width: '100%', aspectRatio: 2/3, borderRadius: 10, overflow: 'hidden', backgroundColor: '#181A22', alignItems: 'center', justifyContent: 'center'},
  about: {flexDirection: 'row', flexWrap: 'wrap', backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, padding: 8},
  cell: {width: '50%', padding: 8, alignItems: 'flex-start', gap: 3},
  value: {color: '#FFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 13, fontVariant: ['tabular-nums']},
});
