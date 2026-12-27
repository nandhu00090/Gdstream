import {loadedBackdrops} from './artworkPrefetch';
import {PlayingEpisode} from './EpisodeCardFrame';
import {resolutionLabel} from './mediaFormats';
import {MediaFormatBadge} from './MediaFormatBadge';
import {MetadataBadges} from './MetadataBadges';
import {useCatalogWindow, useCatalogInsets} from './CatalogWindow';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, type FlatList, Image, LayoutAnimation, Platform, StatusBar, StyleSheet, Text, View} from 'react-native';
import {initialWindowMetrics, SafeAreaListener} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {DetailHeaderGlass} from './DetailHeaderGlass';
import {CatalogArtMotion, useShimmerClock} from './ObsidianShimmer';
import {navigationHaptics} from '../utils/navigationHaptics';
import {catalogWindow} from './catalogLayout';
import {artworkResizeMethod, displayArtwork, largeArtworkScreen} from './imageSizing';
import {tmdbImageUrl} from '../../tmdbEndpoints';

type ButtonType = React.ComponentType<any>;
export interface SeriesEpisodeRow {
  key: string; file: any; versions: any[]; season: number; episode: number; title: string; image?: string;
  pending: boolean; quality?: string; runtime: number; progress: number;
}
export interface SeriesSeason {key: string; number: number; specs: string[]}
export interface SeriesAction {label: string; file?: any; history?: import('../auth/cloudSync').WatchEntry}

const episodePadding = 4;
type OpenEpisode = (file: any, preview?: string) => void;

const seasonLabel = (number: number) => 'Season ' + String(number).padStart(2, '0');
const loadingRows = [0, 1, 2, 3];

function EpisodeSkeleton({phase}: {phase: Animated.Value}) {
  const opacity = phase.interpolate({inputRange: [0, .5, 1], outputRange: [.14, .45, .14]});
  return <View testID="episode-skeleton" style={s.episodeContent} pointerEvents="none" accessible={false}>
    <View style={[s.thumb, s.skeletonThumb]}>
      <Animated.View style={[s.sheen, {opacity}]}/>
    </View>
    <Animated.View style={[s.copy, s.skeletonTitle, {opacity: phase.interpolate({
      inputRange: [0, .5, 1], outputRange: [0.60, 1, 0.60],
    })}]}>
      <View style={[s.titleBar, s.longBar]}/><View style={[s.titleBar, s.shortBar]}/>
    </Animated.View>
  </View>;
}

const EpisodeRow = React.memo(function EpisodeRow({row, playing, index, Button, details, recordFocus, phase, visible, reduced}: {
  playing?: 'paused' | 'playing'; row: SeriesEpisodeRow; index: number; Button: ButtonType;
  details: OpenEpisode; recordFocus: (folder: boolean, id: string) => void;
  phase: Animated.Value; visible: boolean; reduced: boolean;
}) {
  const id = 'fcard_' + index;
  const uri = row.image && tmdbImageUrl(row.image, 'w342');
  const [failed, setFailed] = useState<string>();
  // A bitmap can arrive late or never send onLoadEnd. Only the metadata
  // request owns the row skeleton; the thumbnail has its own fallback.
  return <View style={s.episode}>
    <Button catalog mediaCard activeScale={reduced ? 1 : .96} focusId={id} style={s.episodeButton} focusedStyle={s.focus}
      onFocus={() => recordFocus(true, id)} accessibilityRole="button"
      accessibilityLabel={'Episode details, S' + row.season + ' E' + row.episode + ', ' + row.title + (playing ? ', ' + playing : '')}
      onPress={() => {
        navigationHaptics.selection();
        details(row.file, uri !== failed ? uri : undefined);
      }}>
      <View pointerEvents="none" testID="series-episode-card">
        <View style={s.episodeContent}>
          <View testID="episode-thumbnail" style={s.thumb}>
            <Icon name="movie" size={24} color="#686877"/>
            {row.pending && !uri && <Animated.View testID="episode-skeleton" pointerEvents="none"
              style={[s.sheen, {opacity: phase.interpolate({inputRange: [0, .5, 1], outputRange: [.14, .45, .14]})}]}/>}
            {!!uri && uri !== failed && <Image resizeMethod={artworkResizeMethod(uri)} key={uri} testID="episode-still" source={{uri}} style={s.cover}
              resizeMode="cover" fadeDuration={reduced ? 0 : 140} onError={() => setFailed(uri)}/>}
            {!!row.quality && <View style={s.quality}><MediaFormatBadge label={row.quality} size="xs"/></View>}
            {row.runtime > 0 && <View style={s.runtime}><Text style={s.time}>{row.runtime}m</Text></View>}
            {playing && !row.pending && <PlayingEpisode animate={playing === 'playing' && !reduced && visible}/>}
            {row.progress > 0 && <View style={s.track}><View style={[s.progress, {width: `${Math.min(100, row.progress)}%`}]} /></View>}
          </View>
          <View style={s.copy}><Text style={s.name} numberOfLines={3} ellipsizeMode="tail">{row.episode}. {row.title}</Text></View>
        </View>
      </View>
    </Button>
  </View>;
});

function SeriesArtwork({image, titled, title, reduced, loaded, reject}: {
  image?: string; titled: boolean; title: string; reduced: boolean; loaded: (uri: string) => void; reject: () => void;
}) {
  const {warm, opacity} = useMemo(() => {
    const warm = !!image && loadedBackdrops.has(image);
    return {warm, opacity: new Animated.Value(warm ? 1 : 0)};
  }, [image]);
  useEffect(() => () => opacity.stopAnimation(), [opacity]);
  const reveal = () => {
    if (!image) return;
    loadedBackdrops.remember(image);
    loaded(image);
    if (warm) return;
    if (reduced || Platform.isTV) { opacity.setValue(1); return; }
    Animated.timing(opacity, {toValue: 1, duration: 160, useNativeDriver: true, isInteraction: false}).start();
  };
  return <>
    <View testID="series-hero-gradient" pointerEvents="none" style={s.heroGradient}/>
    {!!image && <Animated.View key={image} testID="series-landscape" pointerEvents="none" style={[StyleSheet.absoluteFill, {opacity, backgroundColor: '#08080B'}]}>
      <Image resizeMethod={artworkResizeMethod(image)} testID="series-hero-image"
        accessible={titled} accessibilityLabel={titled ? title : undefined}
        source={{uri: image, cache: 'force-cache'}} style={s.cover} resizeMode={titled ? 'contain' : 'cover'}
        fadeDuration={0} onLoad={reveal} onError={() => { loadedBackdrops.forget(image); reject(); }}/>
    </Animated.View>}
  </>;
}

type Props = {
  seasonQuality?: (number: number) => React.ReactNode; rootTop: number; quality?: string; seriesId?: number;
  title: string; overview?: string; backdrop?: string; landscape?: {english: string | null; neutral: string | null}; rating?: string; year?: string; seasons: SeriesSeason[];
  playingKey?: string; paused?: boolean; episodeRevision: number; activeKey?: string; chooseSeason: (key: string) => void; episodes: SeriesEpisodeRow[]; action?: SeriesAction;
  inlineHeader?: React.ReactNode; inlineEpisode?: string; bottomClearance?: number; reduced?: boolean; listAction?: React.ReactNode; start: (action: SeriesAction) => void; details: OpenEpisode;
  otherFiles: any[]; active: boolean; busy: boolean; refreshing: boolean; refresh?: () => void;
  back: () => void; Button: ButtonType; recordFocus: (folder: boolean, id: string) => void;
};
const episodeKey = (row: SeriesEpisodeRow) => row.season + ':' + row.episode;

export function SeriesDetail({seasonQuality, title, seriesId, rootTop, quality, overview, backdrop, landscape, rating, year, seasons, activeKey, chooseSeason,
  episodes, playingKey, paused, episodeRevision, action, inlineHeader, inlineEpisode, bottomClearance = 0, reduced = false, listAction, start, details, otherFiles, active: visible, busy, refreshing, refresh, back, Button, recordFocus}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [expandedText, setExpandedText] = useState(false);
  const [longSynopsis, setLongSynopsis] = useState(false);
  const [flatSeason, setFlatSeason] = useState('');
  const active = seasons.find(option => option.key === (activeKey || flatSeason)) ?? seasons[0];
  const rows = useMemo(() => episodes.filter(ep => ep.season === active?.number), [episodes, active?.number]);
  const list = useRef<FlatList<SeriesEpisodeRow>>(null);
  // The parent keys this page by series path. Keep the episode list mounted
  // behind Details, but never reuse an outgoing header's native scroll node.
  const scroll = useMemo(() => new Animated.Value(0), [active?.key, inlineEpisode]);
  React.useLayoutEffect(() => {
    if (inlineEpisode) list.current?.scrollToOffset({offset: 0, animated: false});
  }, [inlineEpisode]);
  const reveal = useRef(new Animated.Value(0)).current;
  const {width, height, fontScale} = useCatalogWindow();
  const [insets, measureInsets] = useCatalogInsets(visible, initialWindowMetrics?.insets ?? {
    top: 0, bottom: 0, left: 0, right: 0,
  });
  // Android measures both listeners relative to their animated views. Capture the
  // untransformed inset once per Series route, before the depth push starts.
  const [openingTop] = useState(() => Math.max(rootTop || insets.top, StatusBar.currentHeight ?? 0));
  const topInset = Platform.isTV ? insets.top : openingTop || rootTop || insets.top;
  const collapse = Math.max(60, width * 9 / 16);
  const sticky = scroll.interpolate({inputRange: [collapse * .6, collapse * .9], outputRange: [0, 1], extrapolate: 'clamp'});
  const onScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {y: scroll}}}], {useNativeDriver: true}), [scroll]);
  const large = largeArtworkScreen(width, height, Platform.isTV);
  const english = displayArtwork(landscape?.english, 'hero', large);
  const [failed, setFailed] = useState<string[]>([]);
  const candidates = [english, displayArtwork(landscape?.neutral, 'hero', large), displayArtwork(backdrop, 'hero', large)];
  // The route is keyed by show. Once a landscape is ready, keep it through
  // late metadata upgrades so a second landscape cannot replace it mid-fade.
  const [ready, setReady] = useState(() => ({seriesId, uri: candidates.find(uri => uri && loadedBackdrops.has(uri))}));
  const rematched = ready.seriesId && seriesId && ready.seriesId !== seriesId;
  const image = !rematched && ready.uri && !failed.includes(ready.uri) ? ready.uri : candidates.find(uri => uri && !failed.includes(uri));
  const titled = !!image && image === english;
  const rejectImage = () => {
    if (image) setFailed(previous => previous.includes(image) ? previous : [...previous, image]);
  };

  const emptyLoading = busy && rows.length === 0;
  const pending = emptyLoading || rows.some(row => row.pending);
  const hydration = useMemo(() => ({season: active?.key, episodeRevision, pending}),
    [active?.key, episodeRevision, pending]);
  const shimmer = useShimmerClock(pending && visible && !reduced);
  const renderRow = useCallback(({item, index}: {item: SeriesEpisodeRow; index: number}) =>
    <EpisodeRow row={item} playing={item.key === playingKey ? (paused ? 'paused' : 'playing') : undefined}
      index={index} Button={Button} details={details} recordFocus={recordFocus}
      phase={shimmer} visible={visible} reduced={reduced}/>, [playingKey, paused, Button, details, recordFocus, shimmer, visible, reduced]);
  useEffect(() => {
    if (reduced) { reveal.setValue(expanded ? 1 : 0); return; }
    const motion = Animated.timing(reveal, {toValue: expanded ? 1 : 0, duration: 120,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [expanded, reveal, reduced]);
  function toggle(open: boolean) {
    navigationHaptics.selection();
    if (!reduced) LayoutAnimation.configureNext({...LayoutAnimation.Presets.easeInEaseOut, duration: 120});
    setExpanded(open);
  }
  const seasonTitle = useRef(new Animated.Value(1)).current;
  const lastSeason = useRef(active?.key);
  useEffect(() => {
    const changed = lastSeason.current && lastSeason.current !== active?.key;
    lastSeason.current = active?.key;
    if (!changed || reduced) { seasonTitle.setValue(1); return; }
    seasonTitle.setValue(.45);
    const selected = Animated.timing(seasonTitle, {toValue: 1, duration: 120, useNativeDriver: true, isInteraction: false});
    selected.start();
    return () => selected.stop();
  }, [active?.key, reduced, seasonTitle]);
  const card = active && seasonQuality?.(active.number);
  const format = card ? [...active.specs] : [rows[0]?.quality, ...(active?.specs || [])];
  // Folder tags can repeat or contradict the active file. Keep its tier and
  // the most specific HDR label, even when the season has a generic HDR tag.
  const resolution = format.find(tag => tag && resolutionLabel.test(tag)) || quality;
  const hdr = ['HDR10+', 'HDR10', 'HDR'].find(tag => format.includes(tag));
  const score = Number(rating);
  const chips = [...new Set([year, Number.isFinite(score) && score > 0 && '★ ' + score.toFixed(1),
    resolution, format.includes('Dolby Vision') && 'Dolby Vision', hdr, format.includes('HLG') && 'HLG',
    seasons.length > 0 && seasons.length + (seasons.length === 1 ? ' Season' : ' Seasons'),
    ...format.filter(tag => tag && !resolutionLabel.test(tag) && !tag.startsWith('HDR'))]
    .filter((label): label is string => typeof label === 'string' && label.length > 0))];
  const heroArt = <CatalogArtMotion active={visible}>
    <SeriesArtwork image={image}
      title={title} titled={titled} reduced={reduced} loaded={uri => setReady({seriesId, uri})} reject={rejectImage}/>
    <View style={s.gradient} pointerEvents="none"/>
  </CatalogArtMotion>;
  const gutters = {paddingLeft: insets.left + 16, paddingRight: insets.right + 16};
  const badgeWidth = width - gutters.paddingLeft - gutters.paddingRight;
  const badgeHeight = Math.max(24, Math.ceil(s.chipText.lineHeight * fontScale) + 8);

  return <SafeAreaListener testID="series-detail" style={s.page} onChange={measureInsets}
    pointerEvents={visible ? 'auto' : 'none'} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
    <Animated.FlatList ref={list} data={rows} extraData={hydration} numColumns={1} renderItem={renderRow} keyExtractor={episodeKey} {...catalogWindow}
      focusable={false} onScroll={onScroll} scrollEventThrottle={16}
      onRefresh={Platform.isTV ? undefined : refresh} refreshing={refreshing}
      contentContainerStyle={{paddingBottom: insets.bottom + 24 + bottomClearance}}
      ListHeaderComponent={<>
        {inlineHeader || <>
          <View testID="series-status-ambient" pointerEvents="none" accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants" style={[s.ambient, {height: topInset}]}>
            {!!image && topInset > 0 && <Image resizeMethod={artworkResizeMethod(image)} source={{uri: image}} resizeMode="contain" style={s.reflection} />}
          </View>
          <View testID="series-hero" style={s.hero}>
            {heroArt}
            {!titled && <Text testID="series-hero-title" accessibilityRole="header" style={[s.heading, gutters]} numberOfLines={2}>{title}</Text>}
          </View>
        </>}
        <View style={[s.controls, gutters]}>
          {!inlineHeader && <>
            <View testID="series-metadata-slot" style={{minHeight: badgeHeight}}>
              <MetadataBadges id="series-metadata" initialWidth={badgeWidth} style={s.chipViewport} gap={6} Button={Button} labels={chips}
                pending={emptyLoading && <View testID="series-badge-skeleton" pointerEvents="none" style={s.badgeSkeleton}/>}
                render={label => {
                  const gold = label.startsWith('★');
                  return <View key={label} style={[s.chip, gold && s.goldChip]}>
                    <Text numberOfLines={1} style={[s.chipText, gold && s.goldText]}>{label}</Text>
                  </View>;
                }}/>
            </View>
            {(card || emptyLoading) && <View testID="series-quality-slot"
              style={{marginTop: -12, marginBottom: 10, minHeight: 24 + Math.ceil(16 * fontScale) + Math.max(57, Math.ceil(33 * fontScale) + 24)}}>
              {card || <View pointerEvents="none" style={s.qualitySkeleton}/>}
            </View>}
            <View testID="series-actions" style={s.actions}>
              <View style={s.primary}>
                <Button catalog touchScaleOnly activeScale={reduced ? 1 : .96} focusId="series_start" focusedStyle={s.playFocus} style={s.play}
                  accessibilityRole="button" disabled={!action} accessibilityState={{disabled: !action, busy: !action && busy}}
                  onPress={() => { if (action) { navigationHaptics.impactLight(); start(action); } }}>
                  <Icon name="play-arrow" size={22} color="#08080B"/><Text style={s.playText}>{action?.label || 'Play'}</Text>
                </Button>
              </View>
              {listAction && <View style={s.listAction}>{listAction}</View>}
            </View>
            {!!overview && <View>
              <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s.measure}>
                <Text style={s.synopsis} onTextLayout={event => setLongSynopsis(event.nativeEvent.lines.length > 2)}>{overview}</Text>
              </View>
              <Text style={s.synopsis} numberOfLines={expandedText ? undefined : 2}>{overview}</Text>
              {longSynopsis && <Button catalog touchScaleOnly focusId="series_overview" focusedStyle={s.focus} style={s.more}
                {...(!Platform.isTV && {focusable: false, activeScale: .99, pressedOpacity: .65})}
                accessibilityRole="button" accessibilityState={{expanded: expandedText}} onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setExpandedText(value => !value);
                }}>
                <Text style={s.moreText}>{expandedText ? 'Show less' : 'Read more'}</Text>
                <Icon name={expandedText ? 'expand-less' : 'expand-more'} size={16} color="#D4D4DC"/>
              </Button>}
            </View>}
            {!overview && pending && <View pointerEvents="none" style={s.synopsisSkeleton}>
              <View style={[s.placeholder, s.longBar]}/><View style={[s.placeholder, s.shortBar]}/>
            </View>}
          </>}
          <View testID="series-season-header" style={s.selector}>
            {!active && emptyLoading ? <View testID="series-season-skeleton" pointerEvents="none" style={s.badgeSkeleton}/> :
             seasons.length > 1 ? <Button catalog touchScaleOnly activeScale={reduced ? 1 : .96} focusId="f_season" style={s.pick} focusedStyle={s.focus}
              accessibilityRole="button" accessibilityState={{expanded}} onPress={() => toggle(!expanded)}>
              <Animated.Text style={[s.name, {opacity: seasonTitle}]}>{active && seasonLabel(active.number)}</Animated.Text>
              <Animated.View style={{transform: [{rotate: reveal.interpolate({inputRange: [0, 1], outputRange: ['0deg', '180deg']})}]}}>
                <Icon name="keyboard-arrow-down" color="white" size={21}/></Animated.View>
            </Button> : <Text style={s.name}>{active ? seasonLabel(active.number) : 'Episodes'}</Text>}
            {pending && <Animated.View testID="episode-loading-indicator" style={[s.indicator, {opacity: shimmer.interpolate({
              inputRange: [0, 0.5, 1], outputRange: [0.35, 1, 0.35],
            })}]}/>}
          </View>
          {expanded && <Animated.View testID="inline-seasons" style={[s.menu, {opacity: reveal}]}>
            {seasons.map((option, i) => <Button key={option.key} catalog touchScaleOnly activeScale={reduced ? 1 : .96} focusId={'season_opt_' + i}
              accessibilityRole="button" accessibilityState={{selected: option.key === active?.key}}
              focusedStyle={s.focus} style={[s.option, option.key === active?.key && s.selected]} onPress={() => {
                toggle(false); setFlatSeason(option.key);
                chooseSeason(option.key);
              }}>
              <Text style={s.name}>{seasonLabel(option.number)}</Text>
              {option.key === active?.key && <Icon name="check" size={17} color="#FFFFFF"/>}
            </Button>)}
          </Animated.View>}
        </View>
      </>}
      ListEmptyComponent={emptyLoading ? <View testID="series-episode-loader" accessible accessibilityLabel="Loading episodes">
        {loadingRows.map(index => <View key={index} style={s.episode}><View style={s.episodeButton}>
          <EpisodeSkeleton phase={shimmer}/>
        </View></View>)}
      </View> : !otherFiles.length ? <Text style={s.empty}>No episodes available.</Text> : undefined}
      ListFooterComponent={!emptyLoading && otherFiles.length ? <View style={gutters}>{otherFiles.map((file, index) =>
        <Button key={file.id || file.name} catalog touchScaleOnly focusId={'series_file_' + index} style={s.pick} focusedStyle={s.focus}
          onPress={() => details(file)}><Text numberOfLines={2} style={s.body}>{file.name}</Text><Icon name="chevron-right" color="white" size={18}/></Button>)}</View> : undefined}
    />
    {!inlineHeader && <View pointerEvents="box-none" style={s.sticky}>
      <DetailHeaderGlass scrollY={scroll}/>
      <View testID="series-nav" style={[s.nav, gutters, {marginTop: topInset}]} pointerEvents="box-none">
        <Button catalog touchScaleOnly focusId="f_back" style={s.back} focusedStyle={s.focus}
          accessibilityRole="button" accessibilityLabel="Back" onPress={back}><Icon name="arrow-back" size={22} color="white"/></Button>
        <Animated.Text numberOfLines={1} style={[s.navTitle, {opacity: sticky, transform: [{translateY: sticky.interpolate({
          inputRange: [0, 1], outputRange: [reduced ? 0 : 5, 0],
        })}]}]}>{title}</Animated.Text>
      </View>
    </View>}
  </SafeAreaListener>;
}

const bold = 'PlusJakartaSans-Bold', medium = 'PlusJakartaSans-Medium', hair = StyleSheet.hairlineWidth;
const s = StyleSheet.create({
  page: {...StyleSheet.absoluteFill, backgroundColor: '#08090D'},
  heroGradient: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, #08090D 0%, #12151E 100%)'},
  ambient: {width: '100%', overflow: 'hidden', backgroundColor: '#08080B'},
  reflection: {width: '100%', aspectRatio: 16 / 9, position: 'absolute', bottom: 0, opacity: 0.30, transform: [{scaleY: -1}]},
  hero: {width: '100%', aspectRatio: 16 / 9, overflow: 'hidden', backgroundColor: '#08090D', justifyContent: 'flex-end'},
  cover: {...StyleSheet.absoluteFill, width: '100%', height: '100%'},
  gradient: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, transparent 65%, rgba(8,8,11,0.2) 85%, #08080B 100%)'},
  heading: {fontFamily: bold, fontSize: 29, color: '#FFF', paddingBottom: 8},
  placeholder: {backgroundColor: '#171A22', height: 12, borderRadius: 8},
  badgeSkeleton: {width: 90, height: 22, borderRadius: 6, backgroundColor: '#171A22'},
  synopsisSkeleton: {height: 82, paddingTop: 5, gap: 10},
  chipViewport: {flexGrow: 0, minHeight: 24},
  chip: {paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: 'rgba(255,255,255,0.06)'},
  chipText: {fontFamily: bold, fontVariant: ['tabular-nums'], fontSize: 11, lineHeight: 16, color: '#E6E5EA'},
  goldChip: {backgroundColor: 'rgba(216,177,106,0.10)', borderColor: 'rgba(216,177,106,0.28)'}, goldText: {color: '#F1D299'},
  measure: {position: 'absolute', left: 0, right: 0, opacity: 0},
  synopsis: {color: '#D4D4DC', fontFamily: medium, fontSize: 14, lineHeight: 21},
  body: {flex: 1, color: '#CDC8CD', fontFamily: medium, fontSize: 13, lineHeight: 19},
  more: {...(!Platform.isTV && {borderWidth: 0, borderColor: 'transparent'}), alignSelf: 'flex-start', alignItems: 'center', flexDirection: 'row', gap: 3, minHeight: 40, borderRadius: 6},
  moreText: {fontFamily: bold, color: '#F1F1F4', fontSize: 13},
  qualitySkeleton: {marginTop: 40, minHeight: 57, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.04)'},
  controls: {paddingVertical: 8, gap: 12},
  actions: {minHeight: 55, flexDirection: 'row', alignItems: 'center', gap: 8},
  primary: {flex: 1}, listAction: {width: 84, minHeight: 55},
  play: {width: '100%', borderRadius: 26, backgroundColor: '#FFFFFF', flexDirection: 'row', gap: 6, minHeight: 46, alignItems: 'center', justifyContent: 'center'},
  playFocus: {outlineWidth: 2, outlineColor: '#FFFFFF', outlineOffset: 2},
  playText: {fontFamily: bold, color: '#08080B', fontSize: 15}, selector: {minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  pick: {minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8},
  menu: {backgroundColor: '#141217', borderRadius: 10, padding: 4},
  option: {flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 10, justifyContent: 'space-between', gap: 8, borderRadius: 8},
  selected: {backgroundColor: '#302028'},
  indicator: {height: 3, width: 26, backgroundColor: '#CF4967', borderRadius: 2},
  episode: {marginHorizontal: 12, borderBottomWidth: hair, borderColor: '#27252A', paddingVertical: 8},
  episodeButton: {borderRadius: 8, padding: episodePadding},
  episodeContent: {flexDirection: 'row', alignItems: 'center'},
  thumb: {width: '38%', maxWidth: 224, aspectRatio: 16/9, backgroundColor: '#201E24', borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
  copy: {flex: 1, justifyContent: 'center', paddingLeft: 12}, name: {fontFamily: bold, color: '#FFF', fontSize: 14},
  skeletonThumb: {backgroundColor: '#13131A', borderWidth: hair, borderColor: '#1F1F29'},
  sheen: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(110deg, transparent 5%, rgba(128,55,77,0.32) 48%, transparent 95%)'},
  skeletonTitle: {gap: 8}, titleBar: {borderRadius: 6, height: 8, backgroundColor: '#2D232E'}, longBar: {width: '75%'}, shortBar: {width: '48%'},
  quality: {position: 'absolute', left: 5, top: 5},
  runtime: {position: 'absolute', bottom: 5, right: 5, paddingHorizontal: 4, backgroundColor: '#101016D9', borderRadius: 3},
  time: {fontVariant: ['tabular-nums'], fontFamily: medium, fontSize: 10, color: '#FFF'}, track: {position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: '#54464C'}, progress: {height: 3, backgroundColor: '#D94365'},
  empty: {margin: 20, color: '#B7B5BB', textAlign: 'center'},
  sticky: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, elevation: 1}, nav: {height: 50, alignItems: 'center', flexDirection: 'row', gap: 12},
  navTitle: {flex: 1, color: 'white', fontFamily: bold, fontSize: 16},
  back: {height: 44, width: 44, borderRadius: 22, backgroundColor: '#101016C9', borderWidth: hair, borderColor: '#FFFFFF3D', alignItems: 'center', justifyContent: 'center'}, focus: {borderWidth: 1, borderColor: '#FFFFFF'},
});
