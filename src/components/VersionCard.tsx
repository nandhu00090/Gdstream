import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {parseMediaFilename} from '../../mediaClassification';
import {videoMetrics} from './detailMedia';

type VersionProbe = {resolution?: string; videoCodec?: string; languages?: string[]; hasDV?: boolean; hasHDR?: boolean};

export function versionPresentation(name: string, probe: VersionProbe | undefined, size: string, index: number) {
  const tags = name.replace(/[._]/g, ' ');
  const info = parseMediaFilename(name);
  const source = /\bremux\b/i.test(tags) ? 'REMUX'
    : /\b(blu[ -]?ray|bdrip|brrip|bdmv|bd25|bd50|bd66|bd100)\b/i.test(tags) ? 'Blu-ray'
    : /\bweb[ -]?dl\b/i.test(tags) ? 'WEB-DL' : /\bwebrip\b/i.test(tags) ? 'WEBRip'
    : /\bdvd\b/i.test(tags) ? 'DVD' : '';
  const edition = tags.match(/\b(director['’]?s cut|extended(?: edition| cut)?|theatrical(?: cut)?|remastered|final cut|unrated)\b/i)?.[0];
  const editionName = edition && edition[0].toUpperCase() + edition.slice(1).toLowerCase();
  const title = source || editionName || `Version ${index + 1}`;
  const rawCodec = videoMetrics(probe || {}).codec || (info.badges.includes('HEVC') ? 'HEVC'
    : /\b(avc|x264|h[ .]?264)\b/i.test(tags) ? 'AVC' : '');
  const codec = /^(hevc|h\.?265)$/i.test(rawCodec) ? 'HEVC (H.265)' : rawCodec;
  const audio = (probe?.languages?.length || 0) > 1 || info.badges.includes('Multi Audio') ? 'Multi Audio' : info.langName;
  const quality = [probe?.resolution || info.resolution, (probe?.hasDV ?? info.hasDV) && 'DV',
    (probe?.hasHDR ?? info.hasHDR) && 'HDR'].filter(Boolean).join(' • ');
  const detail = [size, codec, audio, source && editionName].filter(Boolean).join(' • ');
  return {title, quality, detail};
}

export function VersionCard({Button, index, selected, summary, onPress}: {
  Button: React.ComponentType<any>; index: number; selected: boolean; summary: ReturnType<typeof versionPresentation>; onPress: () => void;
}) {
  const enter = useRef(new Animated.Value(0)).current;
  const choice = useRef(new Animated.Value(selected ? 1 : 0)).current;
  useEffect(() => {
    const motion = Animated.spring(enter, {toValue: 1, delay: Math.min(index, 6) * 45, speed: 22,
      bounciness: 0, useNativeDriver: true, isInteraction: false});
    motion.start();
    return () => motion.stop();
  }, [enter, index]);
  useEffect(() => {
    const motion = Animated.spring(choice, {toValue: selected ? 1 : 0, speed: 28, bounciness: 2, useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [selected, choice]);
  return <Animated.View style={{opacity: enter, transform: [{translateY: enter.interpolate({inputRange: [0, 1], outputRange: [10, 0]})}]}}>
    <Button catalog touchScaleOnly focusId={'detail_ver_' + index} accessibilityRole="radio" accessibilityState={{checked: selected}}
      accessibilityLabel={[summary.title, summary.quality, summary.detail].filter(Boolean).join(', ')}
      activeScale={0.98} glowBorderRadius={12} focusedStyle={s.focus} style={[s.card, selected && s.selected]} onPress={onPress}>
      <Animated.View pointerEvents="none" style={[s.specular, {opacity: choice}]} />
      <View style={s.firstRow}>
        <Text numberOfLines={1} style={[s.title, selected && s.white]}>{summary.title}</Text>
        {!!summary.quality && <Text numberOfLines={1} style={s.pill}>{summary.quality}</Text>}
        <View style={s.ring}>
          <Animated.View style={[s.check, {opacity: choice, transform: [{scale: choice}]}]}>
            <Icon name="check" size={13} color="#07080C" />
          </Animated.View>
        </View>
      </View>
      {!!summary.detail && <Text numberOfLines={1} style={s.detail}>{summary.detail}</Text>}
    </Button>
  </Animated.View>;
}

const s = StyleSheet.create({
  card: {justifyContent: 'center', minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, gap: 2,
    borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.03)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)'},
  selected: {backgroundColor: 'rgba(255,255,255,0.09)', borderColor: 'rgba(255,255,255,0.34)'},
  focus: {borderColor: '#FFFFFF'},
  specular: {position: 'absolute', top: 0, left: 16, right: 16, height: 1,
    backgroundImage: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.38), transparent)'},
  firstRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  title: {flexShrink: 1, fontSize: 14, lineHeight: 18, includeFontPadding: false, color: '#CFD0D5', fontFamily: 'PlusJakartaSans-Bold'},
  white: {color: '#FFFFFF'},
  pill: {flexShrink: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 8, paddingHorizontal: 7, lineHeight: 16,
    includeFontPadding: false, fontFamily: 'PlusJakartaSans-SemiBold', fontVariant: ['tabular-nums'], color: '#E0E1E6', fontSize: 11},
  detail: {fontFamily: 'PlusJakartaSans-Medium', fontVariant: ['tabular-nums'], fontSize: 12, lineHeight: 15,
    includeFontPadding: false, color: 'rgba(255,255,255,0.62)'},
  ring: {marginLeft: 'auto', width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)'},
  check: {...StyleSheet.absoluteFill, backgroundColor: '#FFFFFF', borderRadius: 11, alignItems: 'center', justifyContent: 'center'},
});
