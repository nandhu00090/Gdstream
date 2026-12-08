import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Easing, Image, LayoutAnimation, Platform, StatusBar, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {initialWindowMetrics, SafeAreaListener} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {EpisodeCardFrame} from './EpisodeCardFrame';
import {catalogWindow} from './catalogLayout';
import {displayArtwork, largeArtworkScreen} from './imageSizing';
import {tmdbImageUrl} from '../../tmdbEndpoints';

type ButtonType = React.ComponentType<any>;
export interface SeriesEpisodeRow {
  key: string; file: any; season: number; episode: number; title: string; overview?: string; image?: string;
  pending: boolean; rating?: number; quality?: string; specs: string[]; runtime: number; progress: number;
}
export interface SeriesSeason {key: string; number: number; specs: string[]}
export interface SeriesAction {label: string; file?: any; history?: import('../auth/cloudSync').WatchEntry}

const EpisodeRow = React.memo(function EpisodeRow({row, index, Button, play, details, recordFocus}: {
  row: SeriesEpisodeRow; index: number; Button: ButtonType; play: (file: any) => void;
  details: (file: any) => void; recordFocus: (folder: boolean, id: string) => void;
}) {
  const {width, fontScale} = useWindowDimensions();
  const height = Math.max(Math.min(224, (width - 72) * .38) * 9 / 16, 82 * fontScale);
  const id = 'fcard_' + index;
  const waiting = useRef(row.pending);
  const [loaded, setLoaded] = useState('');
  const uri = row.image && tmdbImageUrl(row.image, 'w342');
  if (row.pending) waiting.current = true;
  const metadata = [row.rating && row.rating > 0 ? '★ ' + row.rating.toFixed(1) : '', ...row.specs].filter(Boolean).join(' • ');
  const pending = row.pending || !!(waiting.current && uri && loaded !== uri);
  return <View style={s.episode}>
    <Button catalog touchScaleOnly focusId={id} style={s.episodeButton} focusedStyle={s.focus}
      onFocus={() => recordFocus(true, id)} accessibilityRole="button"
      accessibilityLabel={'Play S' + row.season + ' E' + row.episode + ', ' + row.title} onPress={() => play(row.file)}>
      <EpisodeCardFrame list pending={pending} style={{minHeight: height}}>
        <View style={s.thumb}>
          {uri ? <Image source={{uri}} style={s.cover} resizeMode="cover" fadeDuration={120}
            onLoadEnd={() => { if (waiting.current) { waiting.current = false; setLoaded(uri); } }} /> :
            <Icon name="movie" size={24} color="#686877"/>}
          {!!row.quality && <View style={s.quality}><Text style={s.qualityText}>{row.quality}</Text></View>}
          {row.runtime > 0 && <View style={s.runtime}><Text style={s.time}>{row.runtime}m</Text></View>}
          {row.progress > 0 && <View style={s.track}><View style={[s.progress, {width: `${Math.min(100, row.progress)}%`}]} /></View>}
        </View>
        <View style={s.copy}>
          <Text style={s.name} numberOfLines={2}>{row.episode}. {row.title}</Text>
          {!!metadata && <Text style={s.meta} numberOfLines={2}>{metadata}</Text>}
          {!!row.overview && <Text style={s.summary} numberOfLines={2}>{row.overview}</Text>}
        </View>
      </EpisodeCardFrame>
    </Button>
    <Button catalog touchScaleOnly focusId={'episode_details_' + index} style={s.moreButton} focusedStyle={s.focus}
      onFocus={() => recordFocus(true, 'episode_details_' + index)} accessibilityRole="button" accessibilityLabel={'Details for ' + row.title} onPress={() => details(row.file)}>
      <Icon name="more-vert" size={19} color="#C4BDC3"/>
    </Button>
  </View>;
});

type Props = {
  title: string; overview?: string; backdrop?: string; rating?: string; year?: string; seasons: SeriesSeason[];
  activeKey?: string; chooseSeason: (key: string) => void; episodes: SeriesEpisodeRow[]; action?: SeriesAction;
  start: (action: SeriesAction) => void; play: (file: any) => void; details: (file: any) => void;
  otherFiles: any[]; active: boolean; busy: boolean; refreshing: boolean; refresh?: () => void;
  back: () => void; Button: ButtonType; recordFocus: (folder: boolean, id: string) => void;
};
const episodeKey = (row: SeriesEpisodeRow) => row.key;

export function SeriesDetail({title, overview, backdrop, rating, year, seasons, activeKey, chooseSeason,
  episodes, action, start, play, details, otherFiles, active: visible, busy, refreshing, refresh, back, Button, recordFocus}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [expandedText, setExpandedText] = useState(false);
  const [flatSeason, setFlatSeason] = useState('');
  const active = seasons.find(option => option.key === (activeKey || flatSeason)) ?? seasons[0];
  const rows = useMemo(() => episodes.filter(ep => ep.season === active?.number), [episodes, active?.number]);
  const scroll = useRef(new Animated.Value(0)).current;
  const reveal = useRef(new Animated.Value(0)).current;
  const {width, height} = useWindowDimensions();
  const [insets, setInsets] = useState(initialWindowMetrics?.insets ?? {
    top: Platform.isTV ? 0 : StatusBar.currentHeight || 0, bottom: 0, left: 0, right: 0,
  });
  const hero = Math.max(160, Math.min(360, height * .34));
  const collapse = Math.max(60, hero - 50);
  const sticky = scroll.interpolate({inputRange: [0, collapse * .55, collapse], outputRange: [0, 0, 1], extrapolate: 'clamp'});
  const onScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {y: scroll}}}], {useNativeDriver: true}), [scroll]);
  const image = displayArtwork(backdrop, 'hero', largeArtworkScreen(width, height, Platform.isTV));
  const renderRow = useCallback(({item, index}: {item: SeriesEpisodeRow; index: number}) =>
    <EpisodeRow row={item} index={index} Button={Button} details={details} play={play} recordFocus={recordFocus}/>,
    [Button, play, details, recordFocus]);
  useEffect(() => {
    const motion = Animated.timing(reveal, {toValue: expanded ? 1 : 0, duration: 180,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [expanded, reveal]);
  function toggle(open: boolean) {
    LayoutAnimation.configureNext({...LayoutAnimation.Presets.easeInEaseOut, duration: 180});
    setExpanded(open);
  }
  const format = [rows[0]?.quality, ...(active?.specs || []), ...(rows[0]?.specs || [])];
  const badges = [...new Set(format.filter(Boolean))].slice(0, 3);
  const gutters = {paddingLeft: insets.left + 16, paddingRight: insets.right + 16};

  return <SafeAreaListener testID="series-detail" style={s.page} onChange={event => setInsets(event.insets)}
    pointerEvents={visible ? 'auto' : 'none'} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
    <Animated.FlatList data={rows} numColumns={1} renderItem={renderRow} keyExtractor={episodeKey} {...catalogWindow}
      focusable={false} onScroll={onScroll} scrollEventThrottle={16}
      onRefresh={Platform.isTV ? undefined : refresh} refreshing={refreshing}
      contentContainerStyle={{paddingBottom: insets.bottom + 24}}
      ListHeaderComponent={<>
        <View style={[s.hero, {minHeight: hero, paddingTop: insets.top + 50}, gutters]}>
          {!!image && <Image accessible={false} source={{uri: image}} style={s.cover} resizeMode="cover" fadeDuration={150}/>}
          <View style={s.gradient} pointerEvents="none"/>
          <Text accessibilityRole="header" style={s.heading} numberOfLines={2}>{title}</Text>
          <Text style={s.heroMeta}>{[Number(rating) > 0 && '★ ' + Number(rating).toFixed(1), year,
            seasons.length > 0 && seasons.length + (seasons.length === 1 ? ' Season' : ' Seasons'), ...badges].filter(Boolean).join(' • ')}</Text>
          {!!overview && <View style={s.synopsis}>
            <Text style={s.body} numberOfLines={expandedText ? undefined : 2}>{overview}</Text>
            <Button catalog touchScaleOnly focusId="series_overview" focusedStyle={s.focus} style={s.more}
              accessibilityRole="button" accessibilityState={{expanded: expandedText}} onPress={() => setExpandedText(v => !v)}>
              <Text style={s.moreText}>{expandedText ? 'Less' : 'More'}</Text>
            </Button>
          </View>}
        </View>
        <View style={[s.controls, gutters]}>
          {!!action && <Button catalog touchScaleOnly focusId="series_start" focusedStyle={s.focus} style={s.play}
            accessibilityRole="button" onPress={() => start(action)}><Icon name="play-arrow" size={22} color="white"/>
            <Text style={s.playText}>{action.label}</Text></Button>}
          <View style={s.selector}>
            {seasons.length > 1 ? <Button catalog touchScaleOnly focusId="f_season" style={s.pick} focusedStyle={s.focus}
              accessibilityRole="button" accessibilityState={{expanded}} onPress={() => toggle(!expanded)}>
              <Text style={s.name}>Season {active?.number}</Text>
              <Animated.View style={{transform: [{rotate: reveal.interpolate({inputRange: [0, 1], outputRange: ['0deg', '180deg']})}]}}>
                <Icon name="keyboard-arrow-down" color="white" size={21}/></Animated.View>
            </Button> : <Text style={s.name}>{active ? 'Season ' + active.number : 'Episodes'}</Text>}
            <Text style={s.count} numberOfLines={1}>{[!busy && rows.length + (rows.length === 1 ? ' Episode' : ' Episodes'), ...badges].filter(Boolean).join(' • ')}</Text>
          </View>
          {expanded && <Animated.View testID="inline-seasons" style={[s.menu, {opacity: reveal}]}>
            {seasons.map((option, i) => <Button key={option.key} catalog touchScaleOnly focusId={'season_opt_' + i}
              accessibilityRole="button" accessibilityState={{selected: option.key === active?.key}}
              focusedStyle={s.focus} style={[s.option, option.key === active?.key && s.selected]} onPress={() => {
                toggle(false); setFlatSeason(option.key);
                chooseSeason(option.key);
              }}>
              <Text style={s.name}>Season {option.number}</Text>
              <View style={s.tags}>{['S' + String(option.number).padStart(2, '0'), ...option.specs].map(tag =>
                <Text key={tag} style={s.tag}>{tag}</Text>)}</View>
              {option.key === active?.key && <Icon name="check" size={17} color="#EE8A9E"/>}
            </Button>)}
          </Animated.View>}
        </View>
      </>}
      ListEmptyComponent={busy ? <ActivityIndicator color="white"/> : !otherFiles.length ? <Text style={s.empty}>No episodes available.</Text> : undefined}
      ListFooterComponent={otherFiles.length ? <View style={gutters}>{otherFiles.map((file, index) =>
        <Button key={file.id || file.name} catalog touchScaleOnly focusId={'series_file_' + index} style={s.pick} focusedStyle={s.focus}
          onPress={() => details(file)}><Text numberOfLines={2} style={s.body}>{file.name}</Text><Icon name="chevron-right" color="white" size={18}/></Button>)}</View> : undefined}
    />
    <View pointerEvents="box-none" style={s.sticky}>
      <Animated.View pointerEvents="none" style={[s.surface, {opacity: sticky}]}/>
      <View style={[s.nav, gutters, {marginTop: insets.top}]} pointerEvents="box-none">
        <Button catalog touchScaleOnly focusId="f_back" style={s.back} focusedStyle={s.focus}
          accessibilityRole="button" accessibilityLabel="Back" onPress={back}><Icon name="arrow-back" size={22} color="white"/></Button>
        <Animated.Text numberOfLines={1} style={[s.navTitle, {opacity: sticky, transform: [{translateY: sticky.interpolate({
          inputRange: [0, 1], outputRange: [8, 0],
        })}]}]}>{title}</Animated.Text>
      </View>
    </View>
  </SafeAreaListener>;
}

const bold = 'PlusJakartaSans-Bold', medium = 'PlusJakartaSans-Medium', hair = StyleSheet.hairlineWidth;
const s = StyleSheet.create({
  page: {...StyleSheet.absoluteFill, backgroundColor: '#08080B'}, hero: {justifyContent: 'flex-end', paddingBottom: 12},
  cover: {...StyleSheet.absoluteFill, width: '100%', height: '100%'},
  gradient: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, rgba(8,8,11,0.25) 0%, rgba(8,8,11,0.1) 30%, rgba(8,8,11,0.82) 76%, #08080B 100%)'},
  heading: {fontFamily: bold, fontSize: 29, color: '#FFF'}, heroMeta: {fontFamily: medium, fontSize: 12, color: '#E3DBD9', marginTop: 4},
  synopsis: {flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 8}, body: {flex: 1, color: '#CDC8CD', fontFamily: medium, fontSize: 13, lineHeight: 19},
  more: {padding: 6, borderRadius: 6}, moreText: {fontFamily: bold, color: '#F0BAC6', fontSize: 12},
  controls: {paddingVertical: 8, gap: 10}, play: {width: '100%', borderRadius: 26, backgroundColor: '#AF2143', flexDirection: 'row', gap: 6, minHeight: 46, alignItems: 'center', justifyContent: 'center'},
  playText: {fontFamily: bold, color: 'white', fontSize: 15}, selector: {minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  pick: {minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 8},
  count: {flexShrink: 1, color: '#ABA6AE', fontFamily: medium, fontSize: 11}, menu: {backgroundColor: '#141217', borderRadius: 10, padding: 4},
  option: {flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 10, gap: 8, borderRadius: 8},
  selected: {backgroundColor: '#302028'}, tags: {flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingVertical: 4},
  tag: {color: '#DBD6DB', fontFamily: medium, fontSize: 10, backgroundColor: '#252328', paddingHorizontal: 5, borderRadius: 4},
  episode: {flexDirection: 'row', alignItems: 'center', marginHorizontal: 12, borderBottomWidth: hair, borderColor: '#27252A', paddingVertical: 8},
  episodeButton: {flex: 1, borderRadius: 8, padding: 4}, thumb: {width: '38%', maxWidth: 224, aspectRatio: 16/9, backgroundColor: '#201E24', borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
  copy: {flex: 1, paddingLeft: 10, paddingVertical: 3, gap: 4}, name: {fontFamily: bold, color: '#FFF', fontSize: 14}, summary: {fontFamily: medium, fontSize: 12, color: '#AFAAB1'},
  meta: {fontFamily: medium, fontSize: 11, color: '#D8C8AC'}, quality: {position: 'absolute', left: 5, top: 5, paddingHorizontal: 5, borderRadius: 4, backgroundColor: '#19151AE8'},
  qualityText: {color: '#EED5A6', fontSize: 10, fontFamily: bold}, runtime: {position: 'absolute', bottom: 5, right: 5, paddingHorizontal: 4, backgroundColor: '#101016D9', borderRadius: 3},
  time: {fontVariant: ['tabular-nums'], fontFamily: medium, fontSize: 10, color: '#FFF'}, track: {position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: '#54464C'}, progress: {height: 3, backgroundColor: '#D94365'},
  moreButton: {width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 20}, empty: {margin: 20, color: '#B7B5BB', textAlign: 'center'},
  sticky: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, elevation: 1}, nav: {height: 50, alignItems: 'center', flexDirection: 'row', gap: 12},
  surface: {...StyleSheet.absoluteFill, backgroundColor: '#08080B', borderBottomWidth: hair, borderColor: '#FFFFFF18'}, navTitle: {flex: 1, color: 'white', fontFamily: bold, fontSize: 16},
  back: {height: 44, width: 44, borderRadius: 22, backgroundColor: '#101016C9', borderWidth: hair, borderColor: '#FFFFFF3D', alignItems: 'center', justifyContent: 'center'}, focus: {borderWidth: 1, borderColor: '#FFFFFF'},
});
