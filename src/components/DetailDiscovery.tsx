import React, {useEffect, useMemo, useState} from 'react';
import {Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import {StaggeredSection} from '../../LoadingAnimations';
import {parseMediaFilename} from '../../mediaClassification';
import {catalogTitle} from './CatalogArt';
import {loadTitleDetails, similarLibrary, titleMeta, type DiscoveryMeta, type TitleDetails} from './titleDiscovery';
import type {StudioEntry} from './studioCatalog';
import {playerTrackLanguage} from './playerTrackLabel';

export function DetailDiscovery({file, meta, apiKey, library, metadata, open, Button}: {
  file: any; meta: DiscoveryMeta; apiKey: string; library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>;
  open: (entry: StudioEntry) => void; Button: React.ComponentType<any>;
}) {
  const [loaded, setLoaded] = useState<{key: string; data?: TitleDetails}>();
  const type = meta.mediaType || (parseMediaFilename(file.name).seasonEpisode ? 'tv' : 'movie');
  const id = meta.tmdbId;
  const key = type + ':' + id;
  useEffect(() => {
    let active = true;
    if (id) loadTitleDetails(type, id, apiKey).then(data => { if (active) setLoaded({key, data}); });
    return () => { active = false; };
  }, [id, type, apiKey, key]);
  const data = loaded?.key === key ? loaded.data : undefined;
  const related = useMemo(() => similarLibrary(library, file, meta, data, metadata), [library, file, meta, data, metadata]);
  const creator = data?.creators.join(', ');
  const director = data?.directors.join(', ');
  const people = data?.cast.length ? data.cast : (meta.cast || '').split(',').map(n => n.trim()).filter(Boolean)
    .map((name, i) => ({name, id: i, character: '', photo: undefined}));
  const about = [
    ['Director', director], ['Genres', data?.genres.map(g => g.name).join(', ')], ['Released', data?.released || meta.year],
    ['Runtime', data?.runtimeMinutes && [Math.floor(data.runtimeMinutes / 60) > 0 && Math.floor(data.runtimeMinutes / 60) + 'h',
      data.runtimeMinutes % 60 > 0 && data.runtimeMinutes % 60 + 'm'].filter(Boolean).join(' ')],
    ['Language', data?.languageName || playerTrackLanguage({language: data?.language || meta.originalLanguage})],
  ].filter((row): row is string[] => !!row[1]);

  return <>
    {(!!people.length || !!creator || !!director) && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>CAST &amp; CREW</Text>
      {!!(creator || director) && <Text style={s.credit}>{creator ? 'Created by  ' + creator : 'Directed by  ' + director}</Text>}
      {!!people.length && <ScrollView horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}>
        {people.map((person, i) => <StaggeredSection key={person.id} delayMs={Math.min(i, 6) * 35}>
          <Button catalog touchScaleOnly focusId={'detail_cast_' + i} accessibilityRole="text" accessibilityLabel={[person.name, person.character].filter(Boolean).join(', ')}
            style={s.person}>
            <View style={s.portrait}>
              <Text style={s.initials}>{person.name.split(/\s+/).slice(0, 2).map(n => n[0]).join('')}</Text>
              {!!person.photo && <Image source={{uri: person.photo}} style={[StyleSheet.absoluteFill, {width: '100%', height: '100%'}]} />}
            </View>
            <Text numberOfLines={2} style={s.name}>{person.name}</Text>
            {!!person.character && <Text numberOfLines={2} style={s.role}>{person.character}</Text>}
          </Button>
        </StaggeredSection>)}
      </ScrollView>}
    </View>}
    {!!related.length && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>MORE LIKE THIS</Text>
      <ScrollView horizontal focusable={false} showsHorizontalScrollIndicator={false} contentContainerStyle={s.rail}>
        {related.map((entry, i) => {
          const m = titleMeta(entry.item, metadata);
          const name = catalogTitle(m.title, parseMediaFilename(entry.item.name, !!entry.item.mimeType?.includes('folder')).cleanTitle);
          const image = m.poster || m.backdrop;
          return <Button key={entry.key} catalog touchScaleOnly focusId={'detail_related_' + i} accessibilityRole="button"
            accessibilityLabel={'Details • ' + name} activeScale={0.98} onPress={() => open(entry)} style={s.recommendation}>
            <View style={s.art}>{image ? <Image source={{uri: image}} style={StyleSheet.absoluteFill} /> :
              <Text style={s.initials}>{name[0]}</Text>}</View>
            <Text numberOfLines={2} style={s.name}>{name}</Text>
          </Button>;
        })}
      </ScrollView>
    </View>}
    {!!about.length && <View style={s.section}>
      <Text accessibilityRole="header" style={s.heading}>ABOUT</Text>
      <View style={s.about}>{about.map(([label, value]) => <View key={label} style={s.cell}>
        <Text style={s.role}>{label}</Text><Text style={s.value}>{value}</Text>
      </View>)}</View>
    </View>}
  </>;
}
const s = StyleSheet.create({
  section: {marginTop: 24, gap: 9},
  heading: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.62)', fontSize: 11, letterSpacing: 1.2},
  credit: {color: '#E6E7EA', fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, alignSelf: 'flex-start', paddingHorizontal: 12,
    paddingVertical: 5, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.07)'},
  rail: {gap: 10, paddingVertical: 5, paddingHorizontal: 3},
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
