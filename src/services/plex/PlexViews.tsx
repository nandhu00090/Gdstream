import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Image, Keyboard, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet,
  Text, View, type DimensionValue, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {GlassSurface} from '../../components/GlassSurface';
import {HeroCarousel} from '../../components/StudioRails';
import {castMembers} from '../../components/titleMetadata';
import {navigationHaptics} from '../../utils/navigationHaptics';
import {PlexError, type Section} from './client';
import {Library, cardInfo, mapItem, unique, type BrowsePage, type Item, type PlexFile} from './library';
import type {PlexState} from './usePlex';

function Button({label, press, selected, children, disabled}: {
  label: string; press: () => void; selected?: boolean; children?: React.ReactNode; disabled?: boolean;
}) {
  const [focus, setFocus] = useState(false);
  return <Pressable focusable={!disabled} accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{selected, disabled}} disabled={disabled} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
    onPress={() => { navigationHaptics.selection(); press(); }}
    style={({pressed}) => [s.press, !children && s.button, selected && s.selected, Platform.isTV && focus && s.focus,
      (pressed || disabled) && {opacity: .6}]}>
    {children || <Text style={[s.text, selected && {color: '#07080C'}]}>{label}</Text>}
  </Pressable>;
}

export function PlexSheet({state}: {state: PlexState}) {
  const {account, library, sheet, busy, message, close, pin, tested} = state;
  const {top, bottom, left, right} = useSafeAreaInsets();
  const [keys, setKeys] = useState(() => library?.session.sections.map(x => x.key) || []);
  const [browserError, setBrowserError] = useState(false);
  const names = (sections: Section[]) => sections.map(x => x.title).join('  •  ');
  const sources = sheet === 'sources';
  return <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={close}>
    <View style={[s.shade, {paddingTop: top + 12, paddingLeft: left, paddingRight: right}]}>
      <Pressable accessible={false} focusable={false} style={StyleSheet.absoluteFill} onPress={close}/>
      <View style={s.sheet}>
        <GlassSurface radius={26}/>
        <ScrollView contentContainerStyle={[s.stack, {paddingBottom: 20 + bottom}]}>
          <View style={s.line}>
            <Text style={[s.heading, {flex: 1}]}>{sources ? 'Choose source' : sheet === 'libraries' ? 'Video libraries' : 'Plex Integration'}</Text>
            <Button label="Close" press={close}/>
          </View>
          {sources && <Button label="Google Drive" selected={!library} press={() => state.drive()} disabled={busy}/>}
          {account && <Text style={s.sub}>{account.username}  •  Plex</Text>}
          {sheet === 'libraries' && library ? <>
            {library.available.map(section => <Button key={section.key} label={section.title}
              selected={keys.includes(section.key)} press={() => setKeys(keys.includes(section.key)
                ? keys.filter(k => k !== section.key) : [...keys, section.key])}/>)}
            <Button label="Apply libraries" disabled={!keys.length} press={() => state.filter(keys)}/>
          </> : account?.servers.map(server => {
            const active = library?.session.server.id === server.id;
            const test = tested?.server.id === server.id ? tested : undefined;
            return <View key={server.id} style={s.group}>
              <Button label={server.name + (server.owned ? '  •  Owned' : '  •  Shared')} selected={active}
                press={() => state.select(server)} disabled={busy}/>
              {!sources && <Button label="Test Connection" disabled={busy} press={() => state.select(server, true)}/>}
              {test && !active && <Text style={s.sub}>{names(test.sections)}</Text>}
              {active && <Text style={s.sub}>Selected • {names(library.session.sections)}</Text>}
              {active && !sources && <Button label="Choose libraries" disabled={busy} press={() => state.show('libraries')}/>}
            </View>;
          })}
          {sources ? <Button label="Connect / Manage Plex" disabled={busy} press={() => state.show('manage')}/> :
            sheet === 'manage' && (account ? <>
              {!account.servers.length && <Text style={s.sub}>No video servers discovered.</Text>}
              <Button label="Refresh servers" disabled={busy} press={() => state.login(false)}/>
              <Button label="Disconnect Plex" disabled={busy} press={() => state.drive(true)}/>
            </> : pin ? <>
              {pin.code.length === 4 && <Text selectable style={s.code}>{pin.code}</Text>}
              <Button label={pin.code.length === 4 ? 'Open plex.tv/link' : 'Open Plex sign-in'}
                press={() => { void Linking.openURL(pin.url).catch(() => setBrowserError(true)); }}/>
              <Text style={s.sub}>{browserError ? 'Open plex.tv/link on another device to enter a four-character PIN.' :
                'Waiting for Plex authorization… Close to cancel.'}</Text>
            </> : <>
              <Text style={s.sub}>Link Plex to this profile. Your libraries load only when you choose a server.</Text>
              <Button label="Connect via PIN" disabled={busy} press={() => state.login(false)}/>
              <Button label="Sign in with browser" disabled={busy} press={() => state.login(true)}/>
            </>)}
          {(message || (busy && !pin)) ? <Text accessibilityLiveRegion="polite" style={s.sub}>{message || 'Connecting…'}</Text> : null}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const reason = (e: unknown) => e instanceof PlexError ? e.message : 'Could not load this Plex library.';
type Play = (file: PlexFile) => void;

function Details({library, item, state, close, play}: {
  library: Library; item: Item; state: PlexState; close: () => void; play: Play;
}) {
  const [row, setRow] = useState(item);
  const [seasons, setSeasons] = useState<Item[]>([]);
  const [season, setSeason] = useState<Item>();
  const [episodes, setEpisodes] = useState<Item[]>([]);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const job = useRef(0);
  const inset = useSafeAreaInsets();
  const origin = library.session.origin;
  useEffect(() => {
    let live = true;
    void library.detail(item.ratingKey).then(async value => {
      if (!live) return;
      setRow(value);
      setReady(true);
      if (value.type === 'show') {
        const result = await library.children(value.ratingKey);
        if (live) { setSeasons(result); setSeason(result.find(x => x.index === 1) || result[0]); }
      } else if (value.type === 'season') setSeason(value);
    }).catch(e => { if (live) setError(reason(e)); });
    return () => { live = false; job.current++; };
  }, [item, library]);
  useEffect(() => {
    if (!season) return;
    let live = true;
    setEpisodes([]);
    setError('');
    void library.children(season.ratingKey).then(values => { if (live) setEpisodes(values); })
      .catch(e => { if (live) setError(reason(e)); });
    return () => { live = false; };
  }, [season, library]);

  const playRow = async (r: Item) => {
    const current = ++job.current;
    setLoading(true);
    try {
      const file = mapItem(origin, await library.detail(r.ratingKey));
      if (current !== job.current) return;
      if (!file.link) throw new PlexError('Direct Play is unavailable for this file.');
      play(file);
    } catch (e) { if (current === job.current) setError(reason(e)); }
    finally { if (current === job.current) setLoading(false); }
  };
  const {metadata: meta, mediaInfo: info, size} = mapItem(origin, row);
  const picture = meta.backdrop || meta.poster;
  const credits = castMembers(meta.cast);
  const label = [meta.year, meta.voteAverage && '★ ' + meta.voteAverage.toFixed(1),
    meta.runtimeMinutes && meta.runtimeMinutes + ' min', info.resolution, info.hasDV && 'DV', info.hasHDR && 'HDR',
    info.videoCodec, info.audioCodec, info.audioChannels && info.audioChannels + ' ch', size && (size / 1073741824).toFixed(2) + ' GB']
    .filter(Boolean).join('  •  ');
  const saved = state.list.includes(item.ratingKey);
  const playable = row.type === 'movie' || row.type === 'episode';
  return <Modal statusBarTranslucent navigationBarTranslucent onRequestClose={close} animationType="fade">
    <ScrollView style={s.screen} contentContainerStyle={{paddingBottom: inset.bottom + 32, paddingLeft: inset.left, paddingRight: inset.right}}>
      {picture && <Image resizeMode={picture === meta.poster ? 'contain' : 'cover'} style={s.hero} source={{uri: picture}}/>}
      <View style={[s.stack, !picture && {paddingTop: inset.top + 66}]}>
        <Text style={s.heading}>{row.grandparentTitle ? row.grandparentTitle + ' • ' : ''}{meta.title}</Text>
        <Text style={s.sub}>{label}</Text>
        <View style={s.line}>
          {playable && <Button label={loading ? 'Opening…' : row.viewOffset ? 'Resume' : 'Play'} selected
            press={() => playRow(row)} disabled={!ready || loading}/>}
          <Button label={saved ? '✓ My List' : '+ My List'} press={() => state.toggle(row.ratingKey)}/>
        </View>
        {!!error && <Text style={s.sub}>{error}</Text>}
        {!!meta.overview && <Text style={s.copy}>{meta.overview}</Text>}
        {seasons.length > 0 && <ScrollView horizontal contentContainerStyle={s.line}>
          {seasons.map(x => <Button key={x.ratingKey} label={x.title} selected={season === x} disabled={loading}
            press={() => { setEpisodes([]); setSeason(x); }}/>)}
        </ScrollView>}
        {episodes.map(ep => <Button key={ep.ratingKey} label={(ep.viewOffset ? 'Resume • ' : '') + ep.index + '. ' + ep.title}
          disabled={loading} press={() => playRow(ep)}/>)}
        {!!credits.length && <><Text style={s.text}>CAST &amp; CREW</Text>
          <ScrollView horizontal contentContainerStyle={s.line}>
            {credits.map(p => <View key={p.id} style={s.person}>
              {p.profileUrl ? <Image source={{uri: p.profileUrl}} style={s.avatar}/> : <View style={s.avatar}/>}
              <Text style={s.text} numberOfLines={2}>{p.name}</Text><Text style={s.sub} numberOfLines={2}>{p.character}</Text>
            </View>)}
          </ScrollView></>}
        <Text style={s.sub}>{[meta.director, meta.genres?.join(' • ')].filter(Boolean).join('   /   ')}</Text>
      </View>
    </ScrollView>
    <View style={{position: 'absolute', top: inset.top + 10, left: inset.left + 16, backgroundColor: '#07080CCC', borderRadius: 16}}>
      <Button label="‹ Back" press={close}/>
    </View>
  </Modal>;
}

type Result = {items: Item[]; more?: boolean; browse?: BrowsePage};
const noop = () => {};
type CatalogProps = {
  state: PlexState; library: Library; query: string; columns: number; top: number; bottom: number;
  active: boolean; play: Play; Button: React.ComponentType<any>;
};
export function PlexCatalog(props: CatalogProps) {
  const {library, state, query} = props;
  const [filter, setFilter] = useState<string>();
  const kind = state.tab === 'movies' ? 'movie' : state.tab === 'series' ? 'show' : undefined;
  const sections = library.session.sections.filter(section => section.type === kind);
  const sectionKey = !query && sections.some(section => section.key === filter) ? filter : undefined;
  const key = [state.tab, query, library.session.sections.map(s => s.key).join(','), sectionKey].join('|');
  return <PlexFeed key={key} {...props} sectionKey={sectionKey}>
    {!query && sections.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.line}>
      <Button label="All" selected={!sectionKey} press={() => setFilter(undefined)}/>
      {sections.map(section => <Button key={section.key} label={section.title} selected={section.key === sectionKey}
        press={() => setFilter(section.key)}/>)}
    </ScrollView>}
  </PlexFeed>;
}

function PlexFeed({state, library, query, columns, top, bottom, active, play, Button: Control, sectionKey, children}: CatalogProps & {
  sectionKey?: string; children: React.ReactNode;
}) {
  const [selected, setSelected] = useState<Item>();
  const [result, setResult] = useState<Result>({items: []});
  const [previous, setPrevious] = useState<BrowsePage>();
  const [rails, setRails] = useState<{items: Item[]; resume: Item[]}>({items: [], resume: []});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState(false);
  const resumeId = useRef(0);
  const ref = useRef<FlatList<Item>>(null);
  const {width} = useWindowDimensions();
  const {tab} = state;
  const list = tab === 'watchlist' ? state.list.join(',') : '';
  const origin = library.session.origin;
  const home = tab === 'all' && !query;
  const cols = Platform.isTV ? 6 : columns;
  useEffect(() => { state.top.current = () => ref.current?.scrollToOffset({offset: 0}); }, [state.top]);
  useEffect(() => {
    if (!active || !home) return;
    let current = true;
    void library.home().then(value => { if (current) setRails(value); });
    return () => { current = false; };
  }, [active, home, library, retry]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setBusy(true);
    setFailure('');
    async function load(): Promise<Result> {
      if (query) return {items: await library.search(query)};
      if (tab === 'watchlist') {
        const ids = list ? list.split(',') : [];
        const items = await Promise.all(ids.slice(page * 8, page * 8 + 8).map(id => library.detail(id).catch(() => null)));
        return {items: items.filter((x): x is Item => !!x), more: ids.length > page * 8 + 8};
      }
      const browse = await library.page(home ? 'all' : tab === 'movies' ? 'movie' : 'show', previous, sectionKey);
      return {items: browse.items, more: browse.more, browse};
    }
    const timer = setTimeout(() => {
      void load().then(next => {
        if (current) setResult(prev => page ? {...next, items: unique([...prev.items, ...next.items])} : next);
      }).catch(e => { if (current) setFailure(reason(e)); }).finally(() => { if (current) setBusy(false); });
    }, query ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [library, query, tab, home, page, previous, sectionKey, retry, list, active]);

  function loadMore() {
    if (!active || selected || busy || failure || !result.more) return;
    if (result.browse) setPrevious(result.browse);
    else setPage(page + 1);
  }

  useEffect(() => {
    setOpening(false);
    return () => { resumeId.current++; };
  }, [active, library]);
  async function resume(item: Item) {
    const id = ++resumeId.current;
    setOpening(true);
    try {
      const file = mapItem(origin, await library.detail(item.ratingKey));
      if (id !== resumeId.current) return;
      if (file.link) play(file);
      else setSelected(cardInfo(item).details);
    } catch {
      if (id === resumeId.current) setSelected(cardInfo(item).details);
    } finally {
      if (id === resumeId.current) setOpening(false);
    }
  }

  const cards = useMemo(() => {
    if (!home) return [];
    const slides = [];
    const seen = new Set<string>();
    for (const source of [rails.items, result.items]) {
      for (const item of source) {
        const {title, details} = cardInfo(item);
        if (seen.has(details.ratingKey)) continue;
        const {metadata, mediaInfo} = mapItem(origin, item);
        if (!metadata.backdrop) continue;
        seen.add(details.ratingKey);
        slides.push({key: details.ratingKey, title, year: metadata.year, image: metadata.backdrop,
          alternateImage: metadata.poster, showTitle: true, rating: metadata.voteAverage,
          resolution: mediaInfo.resolution, genres: metadata.genres, details: () => setSelected(details)});
        if (slides.length === 8) return slides;
      }
    }
    return slides;
  }, [home, origin, rails.items, result.items]);
  const card = (item: Item, rail?: 'resume' | 'recent') => {
    const {title, subtitle, details} = cardInfo(item);
    const file = mapItem(origin, item);
    const picture = file.metadata.poster || file.metadata.backdrop;
    const wide = !rail && cols === 1;
    return <View key={item.ratingKey} style={{width: rail ? 146 : (width - 24) / cols, padding: 5}}>
      <Button label={[title, subtitle].filter(Boolean).join(' • ')} disabled={opening} press={() => {
        Keyboard.dismiss();
        if (rail === 'resume') void resume(item);
        else setSelected(details);
      }}>
        <View style={wide && s.line}>
          <View style={[s.poster, wide && {width: 92}]}>
            {picture && <Image style={StyleSheet.absoluteFill} source={{uri: picture}} resizeMode="cover"/>}
            {!!item.viewOffset && !!item.duration && <View style={[s.progress, {width: (Math.min(100, 100 * item.viewOffset / item.duration) + '%') as DimensionValue}]}/>}
          </View>
          <View style={wide && {flex: 1}}><Text style={s.text} numberOfLines={2}>{title}</Text>
            <Text style={s.sub}>{[subtitle || file.metadata.year, file.mediaInfo.resolution].filter(Boolean).join(' • ')}</Text></View>
        </View>
      </Button>
    </View>;
  };
  return <View style={[s.screen, {paddingTop: top}]}>
    <FlatList testID="plex-grid" key={cols} ref={ref} numColumns={cols} data={result.items} keyExtractor={r => r.ratingKey}
      onEndReached={result.browse ? loadMore : undefined} onEndReachedThreshold={0.5}
      keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingHorizontal: 12, paddingBottom: bottom + 20}}
      renderItem={({item}) => card(item)}
      ListHeaderComponent={<>
        {home && !!cards.length && <HeroCarousel cards={cards} active={active && !selected} Button={Control} focused={noop} restoreFocus={noop}/>}
        {opening && <Text style={s.sub}>Resuming…</Text>}
        {home && !!rails.resume.length && <>
          <Text style={s.section}>Continue Watching</Text>
          <ScrollView horizontal>{rails.resume.map(item => card(item, 'resume'))}</ScrollView></>}
        {home && !!rails.items.length && <>
          <Text style={s.section}>Recently Added</Text>
          <ScrollView horizontal>{rails.items.map(item => card(item, 'recent'))}</ScrollView></>}
        <Text style={s.section}>{query ? 'Search results' : home ? 'All titles' :
          tab === 'watchlist' ? 'My List' : tab === 'movies' ? 'Movies' : 'Series'}</Text>
        {children}
      </>}
      ListFooterComponent={<View style={s.stack}>
        {!!failure && <><Text style={s.sub}>{failure}</Text><Button label="Try again" press={() => setRetry(retry + 1)}/></>}
        {busy ? <Text style={s.sub}>Loading Plex…</Text> : !failure && !result.items.length && <Text style={s.sub}>No titles found</Text>}
        {result.more && !failure && <Button label="Load more" disabled={busy} press={loadMore}/>}
      </View>}/>
    {selected && active && <Details {...{library, state, play}} item={selected} close={() => setSelected(undefined)}/>}
  </View>;
}

const s = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#07080C'},
  shade: {flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end'},
  sheet: {backgroundColor: '#101117', borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: '100%'},
  stack: {padding: 20, gap: 14},
  group: {gap: 8, paddingVertical: 6},
  line: {flexDirection: 'row', alignItems: 'center', gap: 10},
  heading: {fontFamily: 'PlusJakartaSans', fontWeight: '800', fontSize: 24, color: '#fff'},
  section: {fontFamily: 'PlusJakartaSans', fontWeight: '700', fontSize: 19, margin: 10, color: '#fff'},
  text: {fontFamily: 'PlusJakartaSans', fontWeight: '700', fontSize: 14, color: '#fff', paddingVertical: 4},
  copy: {fontFamily: 'PlusJakartaSans', color: '#E3E4EB', lineHeight: 22, fontSize: 15},
  sub: {fontFamily: 'PlusJakartaSans', color: '#ADB0C0', fontSize: 13},
  code: {textAlign: 'center', color: '#fff', letterSpacing: 8, fontSize: 32, fontWeight: '800'},
  press: {borderRadius: 16, borderColor: 'transparent', borderWidth: 2},
  button: {paddingVertical: 10, paddingHorizontal: 16, backgroundColor: '#FFFFFF12'},
  selected: {backgroundColor: '#fff'},
  focus: {borderColor: '#fff', transform: [{scale: 1.03}]},
  hero: {width: '100%', aspectRatio: 16 / 9},
  poster: {aspectRatio: 2 / 3, backgroundColor: '#151620', borderRadius: 12, overflow: 'hidden'},
  progress: {backgroundColor: '#DA2440', height: 3, position: 'absolute', left: 0, bottom: 0},
  person: {width: 98, alignItems: 'center'},
  avatar: {height: 72, width: 72, borderRadius: 36, backgroundColor: '#FFFFFF12'},
});
