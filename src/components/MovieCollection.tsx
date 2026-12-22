import {useCatalogWindow, useCatalogInsets} from './CatalogWindow';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, Animated, Easing, Image, Platform, StatusBar, StyleSheet, Text, View} from 'react-native';
import {initialWindowMetrics, SafeAreaListener} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {CachedPosterImage} from './CachedPosterImage';
import {MicroPill} from './CatalogArt';
import {catalogWindow} from './catalogLayout';
import {artworkResizeMethod, displayArtwork, largeArtworkScreen} from './imageSizing';
import {collectionAction, type CollectionMovie} from './collectionMovies';
import type {CollectionArt} from './collectionMetadata';

type ButtonType = React.ComponentType<any>;

export const CollectionPoster = React.memo(function CollectionPoster({poster, tiles, name, cached}: {
  poster?: string; tiles: string[]; name: string; cached?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const uri = displayArtwork(poster, 'poster');
  if (uri && failed !== uri) return cached ? <CachedPosterImage uri={uri} onError={() => setFailed(uri)}/> : <Image resizeMethod={artworkResizeMethod(uri)} source={{uri}} style={s.fill} fadeDuration={150} onError={() => setFailed(uri)} />;
  if (!tiles.length) return <View style={s.monogram}><Text style={s.initial}>{name[0]}</Text></View>;
  const row = (images: string[]) => <View style={s.collageRow}>{images.map(image => {
    const tile = displayArtwork(image, 'avatar');
    return cached ? <View key={image} style={s.tile}><CachedPosterImage uri={tile}/></View> : <Image resizeMethod={artworkResizeMethod(tile)} key={image} resizeMode="cover" source={{uri: tile}} style={s.tile} fadeDuration={150} />;
  })}</View>;
  return <View testID="collection-collage" style={s.collage}>{row(tiles.slice(0, 2))}{tiles.length > 2 && row(tiles.slice(2, 4))}</View>;
});

export function CollectionEdges() {
  return <View pointerEvents="none" style={s.stack}><View style={s.outerEdge} /><View style={s.innerEdge} /></View>;
}

const rise = (value: Animated.Value) => ({opacity: value, transform: [{translateY: value.interpolate({
    inputRange: [0, 1], outputRange: [8, 0]})}]});

const MoviePart = React.memo(function MoviePart({movie, part, Button, open, index, recordFocus, entrance}: {
  entrance: Animated.Value; movie: CollectionMovie; part: number; index: number; Button: ButtonType; open: (file: any) => void;
  recordFocus: (inFolder: boolean, id: string) => void;
}) {
  const id = 'fcard_' + index;
  const poster = displayArtwork(movie.poster, 'poster');
  const onFocus = useCallback(() => recordFocus(true, id), [recordFocus, id]);
  const onPress = useCallback(() => open(movie.file), [movie.file, open]);
  return <Animated.View style={[s.slot, rise(entrance)]}><Button catalog mediaCard activeScale={0.97} focusId={id} focusedStyle={s.focus}
    onFocus={onFocus} onPress={onPress} accessibilityRole="button" accessibilityLabel={'Part ' + part + ', ' + movie.title} style={s.part}>
    <View style={s.poster}>
      {poster ? <Image resizeMethod={artworkResizeMethod(poster)} style={s.fill} source={{uri: poster}} fadeDuration={150} /> :
        <View style={s.monogram}><Text style={s.initial}>{movie.title[0]}</Text></View>}
      <View style={s.partNumber}><Text style={s.small}>Part {part}</Text></View>
      {movie.progress >= 95 ? <View style={s.watched}><Icon name="check" size={13} color="white"/><Text style={s.small}>Watched</Text></View> :
        movie.progress > 0 && <View style={s.track}><View style={[s.progress, {width: `${Math.min(100, movie.progress)}%`}]} /></View>}
    </View>
    <Text style={s.movieName} numberOfLines={2}>{movie.title}</Text>
    <View style={s.line}>{!!movie.year && <Text style={s.muted}>{movie.year}</Text>}
      {movie.rating > 0 && <Text style={s.rating}>★ {movie.rating.toFixed(1)}</Text>}</View>
    <View style={s.line}><MicroPill label={movie.quality}/>{movie.dv && <MicroPill label="Dolby Vision"/>}</View>
  </Button></Animated.View>;
});

const key = (movie: CollectionMovie) => movie.id;
const headerRowHeight = 56;
export const MovieCollection = React.memo(function MovieCollection({active = true, name, art, movies, loading, Button, open, start, back, recordFocus}: {
  active?: boolean; name: string; art?: CollectionArt | null; movies: CollectionMovie[]; loading: boolean; Button: ButtonType;
  open: (file: any) => void; start: (movie: CollectionMovie) => void; back: () => void; recordFocus: (inFolder: boolean, id: string) => void;
}) {
  const [newest, setNewest] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const scroll = useRef(new Animated.Value(0)).current;
  const intro = useRef(new Animated.Value(0)).current;
  const grid = useRef(new Animated.Value(0)).current;
  const {width, height} = useCatalogWindow();
  const [insets, measureInsets] = useCatalogInsets(active, initialWindowMetrics?.insets ?? {
    top: Platform.isTV ? 0 : (StatusBar.currentHeight ?? 0), left: 0, right: 0, bottom: 0,
  });
  const heroHeight = Math.max(184, Math.min(320, width * 9 / 16, height * 0.54));
  // Both the Hero and the bar include the top inset. Their bottom edges meet at this scroll offset.
  const coveredAt = heroHeight - headerRowHeight;
  const headerOpacity = useMemo(() => scroll.interpolate({
    inputRange: [coveredAt * 0.5, coveredAt], outputRange: [0, 1], extrapolate: 'clamp',
  }), [scroll, coveredAt]);
  const title = art?.name || name;
  const image = displayArtwork(art?.backdrop || movies.find(m => m.backdrop)?.backdrop,
    'hero', largeArtworkScreen(width, height, Platform.isTV));
  const tiles = useMemo(() => [...new Set(movies.flatMap(movie => movie.poster ? [movie.poster] : []))].slice(0, 4), [movies]);
  const years = movies.map(m => m.year).filter(Boolean);
  const quality = ['4K', '1080p', '720p', '480p'].find(res => movies.some(m => m.quality === res));
  const action = useMemo(() => collectionAction(movies), [movies]);
  const data = useMemo(() => newest ? [...movies].reverse() : movies, [movies, newest]);
  useEffect(() => {
    const enter = (value: Animated.Value) => Animated.timing(value, {toValue: 1, duration: 220,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false});
    const motion = Animated.stagger(45, [enter(intro), enter(grid)]);
    motion.start();
    return () => motion.stop();
  }, [intro, grid]);
  const renderPart = useCallback(({item, index}: {item: CollectionMovie; index: number}) =>
    <MoviePart entrance={grid} movie={item} index={index} part={newest ? movies.length - index : index + 1} Button={Button}
      recordFocus={recordFocus} open={open}/>, [grid, movies.length, newest, Button, open, recordFocus]);
  const onScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {y: scroll}}}], {useNativeDriver: true}), [scroll]);
  return <SafeAreaListener testID="movie-collection" style={s.page} onChange={measureInsets}>
    <Animated.FlatList data={data} numColumns={2} keyExtractor={key} renderItem={renderPart} focusable={false}
      {...catalogWindow} scrollEventThrottle={16} onScroll={onScroll} contentContainerStyle={[s.list, !Platform.isTV && {paddingBottom: Math.max(28, insets.bottom + 12)}]}
      ListHeaderComponent={<Animated.View style={rise(intro)}>
        <View style={{height: heroHeight + insets.top, overflow: 'hidden'}}>
          {!image && <CollectionPoster poster={art?.poster} name={title} tiles={tiles} />}
          {!!image && <Animated.Image resizeMethod={artworkResizeMethod(image)} source={{uri: image}} resizeMode="cover" fadeDuration={150} style={[s.fill, {transform: [
            {translateY: scroll.interpolate({inputRange: [0, heroHeight], outputRange: [0, heroHeight * 0.28], extrapolate: 'clamp'})}]}]}/>}
          <View style={s.gradient}/><Text style={s.heading} accessibilityRole="header" numberOfLines={2}>{title}</Text>
        </View>
        <View style={s.content}>
          <View style={s.line}><Text style={s.muted}>{[movies.length ? movies.length + (movies.length === 1 ? ' Movie' : ' Movies') : '',
            years.length ? [...new Set([years[0], years[years.length - 1]])].join(' – ') : ''].filter(Boolean).join(' • ')}</Text>
            <MicroPill label={quality || ''}/>{movies.some(m => m.dv) && <MicroPill label="Dolby Vision"/>}</View>
          {!!art?.overview && <Button catalog touchScaleOnly focusId="collection_overview" style={s.synopsis} focusedStyle={s.focus}
            accessibilityRole="button" accessibilityState={{expanded}} onPress={() => setExpanded(value => !value)}>
            <Text numberOfLines={expanded ? undefined : 3} style={s.body}>{art.overview}</Text>
            <Text style={s.more}>{expanded ? 'Show less' : 'Read more'}</Text>
          </Button>}
          <View style={s.actions}>
            {!!action && <Button catalog touchScaleOnly focusId="collection_start" onFocus={() => recordFocus(true, 'collection_start')} focusedStyle={s.focus} style={s.cta}
              accessibilityRole="button" onPress={() => start(action.movie)}>
              <Icon name="play-arrow" size={19} color="#101116"/><Text numberOfLines={1} style={s.ctaText}>{action.label}</Text>
            </Button>}
            {movies.length > 1 && <Button catalog touchScaleOnly focusId="collection_sort" style={s.sort} focusedStyle={s.focus}
              accessibilityRole="button" onPress={() => setNewest(value => !value)}><Text style={s.small}>Order: {newest ? 'Newest' : 'Chronological'}</Text></Button>}
          </View>
        </View>
      </Animated.View>}
      ListEmptyComponent={loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.empty}>No movies available in this folder.</Text>} />
    <View testID="collection-sticky-header" style={s.nav} pointerEvents="box-none">
      <Animated.View testID="collection-header-backdrop" pointerEvents="none" style={[s.navBackdrop, {opacity: headerOpacity}]} />
      <View pointerEvents="box-none" style={[s.navRow, {marginTop: insets.top, paddingLeft: 14 + insets.left, paddingRight: 14 + insets.right}]}>
        <Button catalog touchScaleOnly focusId="f_back" focusedStyle={s.focus} style={s.back}
          accessibilityRole="button" accessibilityLabel="Back" onPress={back}><Icon name="arrow-back" size={22} color="white"/></Button>
        <Animated.Text pointerEvents="none" numberOfLines={1} ellipsizeMode="tail" style={[s.sticky, {opacity: scroll.interpolate({
          inputRange: [heroHeight * 0.55, heroHeight * 0.88], outputRange: [0, 1], extrapolate: 'clamp'})}]}>{title}</Animated.Text>
      </View>
    </View>
  </SafeAreaListener>;
});

const hair = StyleSheet.hairlineWidth;
const s = StyleSheet.create({
  page: {...StyleSheet.absoluteFill, backgroundColor: '#0B0B0F'},
  fill: {...StyleSheet.absoluteFill, width: '100%', height: '100%'},
  list: {paddingBottom: 28}, collage: {...StyleSheet.absoluteFill, gap: 1, backgroundColor: '#111217'},
  collageRow: {flexDirection: 'row', flex: 1, gap: 1}, tile: {flex: 1, height: '100%'},
  monogram: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#202128'},
  initial: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 32, color: '#B7BAC5'},
  stack: {position: 'absolute', left: 4, right: 4, top: 0, height: 18},
  outerEdge: {position: 'absolute', top: 0, left: 5, right: 5, height: 14, borderRadius: 8, backgroundColor: '#34353D'},
  innerEdge: {position: 'absolute', top: 3, left: 0, right: 0, height: 14, borderRadius: 8, backgroundColor: '#4B4C54'},
  gradient: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, rgba(11,11,15,0.16) 12%, rgba(11,11,15,0.08) 40%, #0B0B0F 100%)'},
  nav: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, elevation: 1},
  navBackdrop: {...StyleSheet.absoluteFill, backgroundColor: '#0B0B0F', borderBottomWidth: hair, borderBottomColor: 'rgba(255,255,255,0.08)'},
  navRow: {height: headerRowHeight, flexDirection: 'row', alignItems: 'center', gap: 10},
  back: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(12,13,18,0.84)', borderWidth: hair,
    borderColor: '#777881', borderRadius: 22},
  sticky: {flex: 1, color: 'white',
    fontFamily: 'PlusJakartaSans-Bold', fontSize: 16},
  heading: {position: 'absolute', left: 18, right: 18, bottom: 8, color: 'white', fontFamily: 'PlusJakartaSans-Bold', fontSize: 29},
  content: {paddingHorizontal: 18, paddingTop: 4, paddingBottom: 14, gap: 10}, line: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6},
  muted: {fontSize: 12, color: '#C6C6CE', fontVariant: ['tabular-nums']}, synopsis: {borderRadius: 8},
  body: {fontSize: 13, lineHeight: 19, color: '#D4D5DE'}, more: {fontSize: 11, color: '#EEE', marginTop: 3},
  actions: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8}, cta: {flexShrink: 1, maxWidth: '100%', flexDirection: 'row',
    alignItems: 'center', backgroundColor: '#FAFAFC', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 20},
  ctaText: {flexShrink: 1, color: '#14151A', fontFamily: 'PlusJakartaSans-Bold', fontSize: 13},
  sort: {paddingHorizontal: 12, paddingVertical: 10, borderRadius: 18, backgroundColor: '#202128', borderWidth: hair, borderColor: '#454650'},
  small: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 11, color: 'white'}, slot: {width: '50%', paddingHorizontal: 8, marginBottom: 14},
  part: {borderRadius: 10}, poster: {width: '100%', aspectRatio: 2 / 3, borderRadius: 9, overflow: 'hidden', backgroundColor: '#191A21'},
  focus: {borderWidth: 1, borderColor: '#FFFFFF'}, partNumber: {position: 'absolute', top: 7, left: 7, paddingHorizontal: 6,
    paddingVertical: 3, borderRadius: 5, backgroundColor: 'rgba(12,13,18,0.86)'},
  watched: {position: 'absolute', right: 6, bottom: 6, flexDirection: 'row', alignItems: 'center', backgroundColor: '#1B1D25', borderRadius: 6, padding: 4},
  track: {position: 'absolute', bottom: 0, height: 3, left: 0, right: 0, backgroundColor: '#393A42'}, progress: {height: '100%', backgroundColor: 'white'},
  movieName: {minHeight: 36, color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', fontSize: 14, marginTop: 6}, rating: {color: '#E8CC94', fontSize: 12},
  empty: {textAlign: 'center', color: '#BBBCC4', margin: 20},
});
