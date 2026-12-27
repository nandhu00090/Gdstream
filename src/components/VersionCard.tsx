import {SelectionCheck} from './SelectionCheck';
import {navigationHaptics} from '../utils/navigationHaptics';
import React from 'react';
import {Animated, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {ChoiceModal} from './ChoiceModal';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {parseMediaFilename} from '../../mediaClassification';
import {MediaFormatBadge} from './MediaFormatBadge';
import {resolutionLabel, mediaFormats, type FormatProbe} from './mediaFormats';
import {videoMetrics} from './detailMedia';

type VersionProbe = FormatProbe & {videoCodec?: string; languages?: string[]};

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
  const audio = (probe?.languages?.length || 0) > 1 || info.badges.includes('Multi Audio') ? 'Multi Audio' : info.langName || probe?.languages?.[0];
  const formats = mediaFormats(name, probe);
  const tier = formats.find(label => resolutionLabel.test(label)) || '';
  const detail = [size, codec, audio, source && editionName].filter(Boolean).join(' • ');
  return {title, tier, formats, detail};
}

type VersionOption = ReturnType<typeof versionPresentation> & {key: string};
type PickerProps = {playingIndex?: number; instant?: boolean; Button: React.ComponentType<any>; options: VersionOption[]; selectedIndex: number};

function useQualityLayout() {
  const {width, height, fontScale} = useWindowDimensions();
  const available = width / Math.max(1, fontScale);
  return {height, narrow: available < 420, available};
}

function VersionText({option, selected, available}: {option: VersionOption; selected: boolean; available: number}) {
  const isAudio = (label: string) => label === 'DD+' || label === 'Atmos';
  const video = option.formats.filter(label => !isAudio(label));
  const audio = option.formats.filter(isAudio);
  const tight = available < (video.length > 2 ? 420 : 360);
  return <View style={s.copy}>
    <View style={s.line}>
      <Text numberOfLines={1} style={[s.title, selected && s.white]}>{option.title}</Text>
      {video.map(label => <MediaFormatBadge key={label} size="sm" label={label}
        abbreviated={tight}/>)}
    </View>
    {(!!option.detail || audio.length > 0) && <View style={s.line}>
      {!!option.detail && <Text numberOfLines={1} ellipsizeMode="tail" style={[s.detail, s.specs]}>{option.detail}</Text>}
      {audio.map(label => <MediaFormatBadge key={label} size="sm" label={label} abbreviated={tight}/>)}
    </View>}
  </View>;
}

function tierHeight(tier: string) {
  if (tier === '4K') return 2160;
  if (tier === '8K') return 4320;
  return parseInt(tier, 10) || 0;
}

function PlayingBadge({previous, instant, stacked}: {previous?: string; instant?: boolean; stacked: boolean}) {
  const dropdown = !!previous;
  const phase = React.useRef(new Animated.Value(instant ? 1 : 0)).current;
  React.useEffect(() => {
    if (instant) { phase.setValue(1); return; }
    const fade = Animated.timing(phase, {toValue: 1, duration: 140, useNativeDriver: true, isInteraction: false});
    fade.start();
    return () => fade.stop();
  }, [phase, instant]);
  const mark = <Icon name={dropdown ? "check-circle" : "fiber-manual-record"} size={dropdown ? 14 : 8} color="#FFFFFF" />;
  const arrow = dropdown && <Icon name="keyboard-arrow-down" size={16} color="#E0E1E6" />;
  return <View>
    {previous && !instant && <Animated.View pointerEvents="none" importantForAccessibility="no-hide-descendants"
      style={[s.morePill, stacked && s.stacked, StyleSheet.absoluteFill, {opacity: Animated.subtract(1, phase)}]}>
      <Text numberOfLines={1} style={s.moreText}>{previous}</Text>
      <Icon name="keyboard-arrow-down" size={16} color="#E0E1E6" />
    </Animated.View>}
    <Animated.View style={[s.morePill, stacked && s.stacked, {opacity: phase}]}>
      {!stacked && mark}
      <Text numberOfLines={1} style={[s.moreText, s.white]}>Playing</Text>
      {stacked ? <View style={s.icons}>{mark}{arrow}</View> : arrow}
    </Animated.View>
  </View>;
}

export function SelectedVersionCard({buttonId = 'detail_quality_btn', playingIndex, instant, Button, options, selectedIndex, open, show}: PickerProps & {buttonId?: string; open: boolean; show: () => void}) {
  const {narrow, available} = useQualityLayout();
  const selected = options[selectedIndex];
  if (options.length < 2 || !selected) return null;
  const tiers = [...new Set(options.map(option => option.tier).filter(Boolean))].sort((a, b) => tierHeight(b) - tierHeight(a));
  const playing = selectedIndex === playingIndex;
  // Keep the count and arrow inside the existing two-line card on dense releases.
  const stacked = narrow && selected.formats.length >= 3;
  const more = `+${options.length - 1} more`;
  return <View style={s.selector}>
    <Text accessibilityRole="header" numberOfLines={1} style={s.eyebrow}>{tiers.length ? 'QUALITY • ' + tiers.join(', ') : 'QUALITY'}</Text>
    <Button catalog touchScaleOnly focusId={buttonId} accessibilityRole="button" accessibilityState={{expanded: open}}
      accessibilityLabel={['Select quality', selected.title, selected.formats.join(' • '), selected.detail, playing ? 'Playing' : more].filter(Boolean).join(', ')}
      activeScale={instant ? 1 : 0.96} glowBorderRadius={12} focusedStyle={s.focus} style={[s.card, narrow && s.narrow]} onPress={show}>
      <VersionText option={selected} selected available={available} />
      {playing ? <PlayingBadge key={selected.key} instant={instant} previous={more} stacked={stacked} /> : <View style={[s.morePill, stacked && s.stacked]}><Text numberOfLines={1} style={s.moreText}>{more}</Text>
        <Icon name="keyboard-arrow-down" size={16} color="#E0E1E6" /></View>}
    </Button>
  </View>;
}

export function VersionSheet({playingIndex, instant, Button, options, selectedIndex, control, choose}: PickerProps & {
  control: React.ComponentProps<typeof ChoiceModal>['control']; choose: (index: number) => void;
}) {
  const {height, narrow, available} = useQualityLayout();
  const [picked, setPicked] = React.useState<number>();
  return <ChoiceModal instant={instant} control={control} sheet scrollProps={{style: {maxHeight: height * 0.68}, contentContainerStyle: s.rows}} dragHeader={<>
    <View style={s.handle} />
    <View style={s.sheetHeader}>
      <View style={s.copy}><Text accessibilityRole="header" style={s.heading}>Select Quality</Text>
        <Text style={s.detail}>{`${options.length} versions`}</Text></View>
      <Button catalog focusId="quality_close" accessibilityRole="button" accessibilityLabel="Close quality picker"
        focusedStyle={s.focus} style={s.close} onPress={control.close}><Icon name="close" size={20} color="white" /></Button>
    </View>
  </>}>
      {options.map((option, index) => {
        const selected = index === (picked ?? selectedIndex);
        return <Button key={option.key} catalog touchScaleOnly focusId={'detail_ver_' + index} accessibilityRole="radio"
          accessibilityState={{checked: selected}} accessibilityLabel={[option.title, option.formats.join(' • '), option.detail, playingIndex === index && 'Playing'].filter(Boolean).join(', ')}
          focusScale={1} activeScale={instant ? 1 : 0.96} glowBorderRadius={12}
          focusedStyle={s.focus} style={[s.card, narrow && s.narrow, selected && s.selected]} onPress={() => {
            if (control.closing) return;
            if (!selected) { navigationHaptics.selection(); setPicked(index); }
            control.close();
            if (!selected) choose(index);
          }}>
          <VersionText option={option} selected={selected} available={available} />
          {playingIndex === index && <PlayingBadge instant={instant} stacked={narrow && option.formats.length >= 3} />}
          <View style={s.ring}><SelectionCheck selected={selected} instant={instant}/></View>
        </Button>;
      })}
  </ChoiceModal>;
}

const s = StyleSheet.create({
  selector: {marginTop: 18, gap: 6},
  eyebrow: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.62)', fontSize: 11, letterSpacing: 1.2},
  handle: {width: 32, height: 3, borderRadius: 2, alignSelf: 'center', backgroundColor: '#71727B'},
  sheetHeader: {flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 10},
  heading: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 20, color: '#FFFFFF'},
  close: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)'},
  rows: {gap: 6, padding: 2},
  morePill: {flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.20)', backgroundColor: 'rgba(255,255,255,0.07)'},
  stacked: {flexDirection: 'column', justifyContent: 'center', gap: 0, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 10},
  icons: {flexDirection: 'row', alignItems: 'center'},
  moreText: {fontFamily: 'PlusJakartaSans-SemiBold', fontVariant: ['tabular-nums'], color: '#E0E1E6', fontSize: 11},
  copy: {flex: 1, minWidth: 0, gap: 2},
  card: {flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 14, paddingVertical: 6.5, gap: 10,
    borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.03)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)'},
  narrow: {paddingHorizontal: 8, gap: 5},
  selected: {backgroundColor: 'rgba(255,255,255,0.09)', borderColor: 'rgba(255,255,255,0.34)'},
  focus: {borderColor: '#FFFFFF'},
  line: {flexDirection: 'row', alignItems: 'center', minHeight: 20, gap: 4},
  title: {flexShrink: 1, fontSize: 14, lineHeight: 18, includeFontPadding: false, color: '#CFD0D5', fontFamily: 'PlusJakartaSans-Bold'},
  white: {color: '#FFFFFF'},
  specs: {flexShrink: 1},
  detail: {fontFamily: 'PlusJakartaSans-Medium', fontVariant: ['tabular-nums'], fontSize: 12, lineHeight: 15,
    includeFontPadding: false, color: 'rgba(255,255,255,0.62)'},
  ring: {alignItems: 'center', justifyContent: 'center', width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)'},

});
