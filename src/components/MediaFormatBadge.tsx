import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

const pearl = '#F8FAFC';
const ice = '#7DD3FC';
const champagne = '#FDE68A';
const amber = '#FCD34D';
const slate = '#94A3B8';

type Plate = {ink: string; accent: string; notch?: 'FHD' | 'HD' | 'SD'};
const plates = {
  '4K': {ink: champagne, accent: champagne},
  'Dolby Vision': {ink: '#E0F2FE', accent: ice},
  Atmos: {ink: pearl, accent: ice},
  'DD+': {ink: pearl, accent: '#DBEAFE'},
  HDR: {ink: '#FEF3C7', accent: amber},
  HDR10: {ink: '#FEF3C7', accent: amber},
  'HDR10+': {ink: '#FEF3C7', accent: amber},
  '1080p': {ink: pearl, accent: pearl, notch: 'FHD'},
  '720p': {ink: '#E2E8F0', accent: '#CBD5E1', notch: 'HD'},
  '540p': {ink: '#CBD5E1', accent: slate, notch: 'SD'},
  '480p': {ink: '#CBD5E1', accent: slate, notch: 'SD'},
} satisfies Record<string, Plate>;

type Format = keyof typeof plates;
export function isMediaFormat(label: string): label is Format {
  return Object.prototype.hasOwnProperty.call(plates, label);
}

function dolby(label: string) {
  return label === 'Dolby Vision' || label === 'Atmos' || label === 'DD+';
}

// Include the fixed artwork in the first frame's budget before native measurement.
export function plateWidth(label: Format, fontScale: number) {
  if (label === '4K') return 30;
  const plate = plates[label];
  const prefix = 'notch' in plate ? (plate.notch === 'FHD' ? 22 : 16) : dolby(label) ? 18 : 12;
  const suffix = label === 'Atmos' || label.endsWith('+') ? 14 : 0;
  return 10 + prefix + suffix + Math.ceil(label.replace('+', '').length * 6.5 * Math.min(fontScale, 1.15));
}

function DoubleD() {
  return <Svg testID="plate-dolby" width={16} height={10} viewBox="0 0 16 10">
    <Path fill={pearl} d="M0 0H2A5 5 0 0 1 2 10H0Z M16 0H14A5 5 0 0 0 14 10H16Z"/>
  </Svg>;
}

function SpatialWave() {
  return <Svg testID="plate-wave" width={12} height={10} viewBox="0 0 12 10">
    <Path fill="none" stroke={ice} strokeLinecap="round" d="M1 4Q6 -1 11 4 M2 6Q6 2 10 6 M4 8Q6 6 8 8"/>
  </Svg>;
}

function Prism() {
  return <Svg testID="plate-prism" width={10} height={10} viewBox="0 0 10 10">
    <Path fill={amber} d="M5 0L7 4L10 5L7 6L5 10L3 6L0 5L3 4Z"/>
    <Path fill="#FFFFFF" d="M5 0V5H0L3 4Z M5 5H10L7 6L5 10Z"/>
  </Svg>;
}

function Viewfinder() {
  return <Svg testID="plate-viewfinder" style={styles.frame} width={28} height={16} viewBox="0 0 28 16">
    <Path fill="none" stroke={champagne} d="M1 5V1H5 M23 1H27V5 M27 11V15H23 M5 15H1V11"/>
  </Svg>;
}

export const MediaFormatBadge = React.memo(function MediaFormatBadge({label, size = 'sm', abbreviated}: {
  label: string; size?: 'sm' | 'xs'; abbreviated?: boolean;
}) {
  const corner = size === 'xs';
  const plate: Plate = isMediaFormat(label) ? plates[label] : {ink: pearl, accent: pearl};
  const {ink, accent} = plate;
  const notch = corner ? undefined : plate.notch;
  const plus = !corner && (label === 'DD+' || label === 'HDR10+');
  const frame = !corner && label === '4K';
  const text = (abbreviated || corner) && label === 'Dolby Vision' ? 'DV' : plus ? label.slice(0, -1) : label;

  // Poster and thumbnail corners need only a single native border and text.
  return <View testID={'format-' + label} pointerEvents="none" focusable={false} accessible accessibilityLabel={label}
    style={[styles.plate, {borderColor: accent + '66', borderTopColor: accent + 'DA'},
      corner && styles.corner, (corner || label === 'Dolby Vision') && {borderLeftWidth: 2, borderLeftColor: accent},
      abbreviated && styles.tight, frame && styles.cinema, notch && styles.split, plus && styles.tagged]}>
    {frame && <Viewfinder/>}
    {notch && <Text numberOfLines={1} allowFontScaling={false} style={[styles.cell, styles.notch, {backgroundColor: accent}]}>{notch}</Text>}
    {!corner && dolby(label) && <DoubleD/>}
    {!corner && label.startsWith('HDR') && <Prism/>}
    <Text numberOfLines={1} maxFontSizeMultiplier={1.15}
      style={[styles.label, corner && styles.tiny, frame && styles.fourK, {color: corner ? accent : ink}]}>{text}</Text>
    {!corner && label === 'Atmos' && <SpatialWave/>}
    {plus && <Text numberOfLines={1} allowFontScaling={false} style={[styles.cell, styles.plus, {backgroundColor: accent}]}>+</Text>}
  </View>;
});

const styles = StyleSheet.create({
  plate: {height: 20, borderRadius: 4, paddingHorizontal: 4, borderWidth: 1, overflow: 'hidden',
    backgroundColor: 'rgba(255, 255, 255, 0.04)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2},
  corner: {height: 17, backgroundColor: 'rgba(15, 18, 26, 0.90)'},
  label: {fontFamily: 'PlusJakartaSans-Bold', fontVariant: ['tabular-nums'], fontSize: 10, lineHeight: 14,
    letterSpacing: -0.15, includeFontPadding: false, textAlignVertical: 'center'},
  tiny: {fontSize: 9, lineHeight: 12},
  cinema: {width: 30, paddingHorizontal: 0},
  frame: {position: 'absolute', left: 0, top: 1},
  fourK: {fontSize: 11, letterSpacing: -0.4},
  tight: {paddingHorizontal: 2, gap: 1},
  split: {paddingLeft: 0, gap: 3},
  tagged: {paddingRight: 2},
  cell: {fontFamily: 'PlusJakartaSans-Bold', color: '#0A0C12', includeFontPadding: false, textAlign: 'center', textAlignVertical: 'center'},
  notch: {fontSize: 8, lineHeight: 18, paddingHorizontal: 3},
  plus: {fontSize: 12, lineHeight: 14, width: 12, borderRadius: 2},
});
