import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, Image, StyleSheet, Text, View} from 'react-native';
import {CachedPosterImage} from './CachedPosterImage';
import {StaggeredSection} from '../../LoadingAnimations';
import {parseMediaFilename} from '../../mediaClassification';
import {displayArtwork} from './imageSizing';
import {castMembers, mergeCast, realOverview, type Person} from './titleMetadata';
import {catalogTitle} from './CatalogArt';
import {similarLibrary, titleMeta, type DiscoveryMeta, type TitleDetails} from './titleDiscovery';
import type {StudioEntry} from './studioCatalog';
import {playerTrackLanguage} from './playerTrackLabel';

type DiscoveryProps = {
  file: any; meta: DiscoveryMeta; data?: TitleDetails; library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>;
  open: (entry: StudioEntry) => void; Button: React.ComponentType<any>;
};
const railWindow = {initialNumToRender: 5, maxToRenderPerBatch: 4, windowSize: 5, removeClippedSubviews: false} as const;
const gap = () => <View style={{width: 10}} />;
const personKey = (person: Person) => String(person.id);
const relatedKey = (entry: StudioEntry) => entry.key;
const castLayout = (_: unknown, index: number) => ({length: 88, offset: 3 + index * 98, index});
const posterLayout = (_: unknown, index: number) => ({length: 104, offset: 3 + index * 114, index});

const CastCard = React.memo(function CastCard({person, index, Button}: {person: Person; index: number; Button: DiscoveryProps['Button']}) {
  const photo = displayArtwork(person.profileUrl, 'avatar');
  const [failed, setFailed] = useState<string>();
  return <StaggeredSection delayMs={Math.min(index, 6) * 35}>
    <Button catalog touchScaleOnly focusId={'detail_cast_' + index} accessibilityRole="text"
      accessibilityLabel={[person.name, person.character].filter(Boolean).join(', ')} style={s.person}>
      <View style={s.portrait}>
        {photo && photo !== failed ? <CachedPosterImage uri={photo} imageTestID="cast-avatar" onError={() => setFailed(photo)}/> :
          <Text style={s.initials}>{person.name.split(/\s+/).slice(0, 2).map(n => n[0]).join('')}</Text>}
      </View>
      <Text numberOfLines={2} style={s.name}>{person.name}</Text>
      {!!person.character && <Text numberOfLines={2} style={s.role}>{person.character}</Text>}
    </Button>
  </StaggeredSection>;
});

const RelatedCard = React.memo(function RelatedCard({entry, index, name, image, Button, open}: {
  entry: StudioEntry; index: number; name: string; image?: string; Button: DiscoveryProps['Button']; open: DiscoveryProps['open'];
}) {
  const select = useCallback(() => open(entry), [open, entry]);
  return <Button catalog mediaCard focusId={'detail_related_' + index} accessibilityRole="button"
    accessibilityLabel={'Details • ' + name} activeScale={0.98} onPress={select} style={s.recommendation}>
    <View style={s.art}>{image ? <Image source={{uri: image}} style={StyleSheet.absoluteFill} fadeDuration={150} /> :
      <Text style={s.initials}>{name[0]}</Text>}</View>
    <Text numberOfLines={2} style={s.name}>{name}</Text>
  </Button>;
});

export function DetailAbout({meta, data, children}: React.PropsWithChildren<Pick<DiscoveryProps, 'meta' | 'data'>>) {
  const overview = realOverview(meta.overview) || realOverview(data?.summary?.overview);
  const director = meta.director || data?.directors?.join(', ');
  const minutes = meta.runtimeMinutes || data?.runtimeMinutes;
  const about = [
    ['Director', director], ['Genres', (meta.genres?.length ? meta.genres : data?.genres.map(g => g.name))?.join(', ')], ['Released', data?.released || meta.year],
    ['Runtime', minutes && [Math.floor(minutes / 60) > 0 && Math.floor(minutes / 60) + 'h',
      minutes % 60 > 0 && minutes % 60 + 'm'].filter(Boolean).join(' ')],
    ['Language', data?.languageName || playerTrackLanguage({language: data?.language || meta.originalLanguage})],
  ].filter((row): row is string[] => !!row[1]);
  if (!about.length && !overview && !children) return null;
  return <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>ABOUT</Text>
    {children || (overview && <Text style={s.value}>{overview}</Text>)}
    <View style={s.about}>{about.map(([label, value]) => <View key={label} style={s.cell}>
      <Text style={s.role}>{label}</Text><Text style={s.value}>{value}</Text>
    </View>)}</View>
  </View>;
}

// Leave the opening frame to the backdrop, version selector and Play button.
export function DeferredDetailDiscovery(props: DiscoveryProps) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return ready ? <DetailDiscovery {...props} /> : null;
}

export const DetailDiscovery = React.memo(function DetailDiscovery({file, meta, data, library, metadata, open, Button}: DiscoveryProps) {
  const related = useMemo(() => similarLibrary(library, file, meta, data, metadata), [library, file, meta, data, metadata]);
  const people = useMemo(() => castMembers(mergeCast(meta.cast, data?.cast)), [meta.cast, data?.cast]);
  const creator = data?.creators?.join(', ');
  const director = meta.director || data?.directors?.join(', ');
  const renderPerson = useCallback(({item, index}: {item: Person; index: number}) =>
    <CastCard person={item} index={index} Button={Button} />, [Button]);
  const renderRelated = useCallback(({item, index}: {item: StudioEntry; index: number}) => {
    const m = titleMeta(item.item, metadata);
    const name = catalogTitle(m.title, parseMediaFilename(item.item.name, !!item.item.mimeType?.includes('folder')).cleanTitle);
    return <RelatedCard entry={item} index={index} name={name} image={displayArtwork(m.poster || m.backdrop, 'poster')} Button={Button} open={open} />;
  }, [Button, metadata, open]);
  return <>
    {(!!people.length || !!creator || !!director) && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>CAST &amp; CREW</Text>
      {!!(creator || director) && <Text style={s.credit}>{creator ? 'Created by  ' + creator : 'Directed by  ' + director}</Text>}
      {!!people.length && <FlatList horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}
        {...railWindow} data={people} keyExtractor={personKey} renderItem={renderPerson} getItemLayout={castLayout} ItemSeparatorComponent={gap} />}
    </View>}
    {!!related.length && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>MORE LIKE THIS</Text>
      <FlatList horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}
        {...railWindow} data={related} keyExtractor={relatedKey} renderItem={renderRelated} getItemLayout={posterLayout} ItemSeparatorComponent={gap} />
    </View>}
  </>;
});
const s = StyleSheet.create({
  section: {marginTop: 24, gap: 9},
  heading: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.62)', fontSize: 11, letterSpacing: 1.2},
  credit: {color: '#E6E7EA', fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, alignSelf: 'flex-start', paddingHorizontal: 12,
    paddingVertical: 5, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.07)'},
  rail: {paddingVertical: 5, paddingHorizontal: 3},
  person: {width: 88, alignItems: 'center', gap: 3, borderRadius: 10, paddingVertical: 4},
  portrait: {width: 68, height: 68, borderRadius: 34, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: '#171920', alignItems: 'center', justifyContent: 'center', marginBottom: 3},
  initials: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 20, color: '#D6D8DD'},
  name: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: 'white', textAlign: 'center'},
  role: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 11, color: 'rgba(255,255,255,0.62)', textAlign: 'center'},
  recommendation: {width: 104, gap: 6, borderRadius: 10},
  art: {width: '100%', aspectRatio: 2/3, borderRadius: 10, overflow: 'hidden', backgroundColor: '#181A22', alignItems: 'center', justifyContent: 'center'},
  about: {flexDirection: 'row', flexWrap: 'wrap', backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, padding: 8},
  cell: {width: '50%', padding: 8, alignItems: 'flex-start', gap: 3},
  value: {color: '#FFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 13, fontVariant: ['tabular-nums']},
});
