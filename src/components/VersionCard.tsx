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
    : /\b(blu[ -]?ray|bdrip|brrip|bdmv)\b/i.test(tags) ? 'Blu-ray'
    : /\bweb[ -]?dl\b/i.test(tags) ? 'WEB-DL' : /\bwebrip\b/i.test(tags) ? 'WEBRip'
    : /\bdvd\b/i.test(tags) ? 'DVD' : '';
  const edition = tags.match(/\b(director['’]?s cut|extended(?: edition| cut)?|theatrical(?: cut)?|remastered|final cut|unrated)\b/i)?.[0];
  const title = edition ? edition[0].toUpperCase() + edition.slice(1).toLowerCase()
    : source === 'REMUX' ? 'Blu-ray remux' : source || `Version ${index + 1}`;
  const codec = videoMetrics(probe || {}).codec || (info.badges.includes('HEVC') ? 'HEVC'
    : /\b(avc|x264|h[ .]?264)\b/i.test(tags) ? 'AVC' : '');
  const audio = (probe?.languages?.length || 0) > 1 || info.badges.includes('Multi Audio') ? 'Multi Audio' : info.langName;
  const pills = [probe?.resolution || info.resolution, source && title !== source ? source : '',
    (probe?.hasDV ?? info.hasDV) && 'Dolby Vision', (probe?.hasHDR ?? info.hasHDR) && 'HDR', size].filter(Boolean) as string[];
  return {title, pills, detail: [codec, audio].filter(Boolean).join(' • ')};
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
      accessibilityLabel={[summary.title, ...summary.pills, summary.detail].filter(Boolean).join(', ')}
      activeScale={0.97} glowBorderRadius={14} focusedStyle={s.focus} style={[s.card, selected && s.selected]} onPress={onPress}>
      <Animated.View pointerEvents="none" style={[s.specular, {opacity: choice}]} />
      <View style={s.copy}>
        <Text style={[s.title, selected && s.white]}>{summary.title}</Text>
        {!!summary.pills.length && <View style={s.pills}>{summary.pills.map(label =>
          <Text key={label} style={s.pill}>{label}</Text>)}</View>}
        {!!summary.detail && <Text numberOfLines={2} style={s.detail}>{summary.detail}</Text>}
      </View>
      <View style={s.ring}>
        <Animated.View style={[s.check, {opacity: choice, transform: [{scale: choice}]}]}>
          <Icon name="check" size={15} color="#07080C" />
        </Animated.View>
      </View>
    </Button>
  </Animated.View>;
}

const s = StyleSheet.create({
  card: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15, paddingVertical: 12, gap: 12,
    borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.03)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)'},
  selected: {backgroundColor: 'rgba(255,255,255,0.09)', borderColor: 'rgba(255,255,255,0.34)'},
  focus: {borderColor: '#FFFFFF'},
  specular: {position: 'absolute', top: 0, left: 16, right: 16, height: 1,
    backgroundImage: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.38), transparent)'},
  copy: {flex: 1, gap: 6}, title: {color: '#CFD0D5', fontFamily: 'PlusJakartaSans-Bold', fontSize: 15},
  white: {color: '#FFFFFF'}, pills: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  pill: {backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 9, paddingHorizontal: 8, paddingVertical: 2,
    fontFamily: 'PlusJakartaSans-SemiBold', fontVariant: ['tabular-nums'], color: '#E0E1E6', fontSize: 11},
  detail: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: 'rgba(255,255,255,0.62)'},
  ring: {width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)'},
  check: {...StyleSheet.absoluteFill, backgroundColor: '#FFFFFF', borderRadius: 11, alignItems: 'center', justifyContent: 'center'},
});
