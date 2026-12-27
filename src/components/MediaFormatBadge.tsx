import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

const colors = {
  'Dolby Vision': '#38BDF8', Atmos: '#E2E8F0', 'DD+': '#CBD5E1',
  HDR: '#FBBF24', HDR10: '#FBBF24', 'HDR10+': '#FBBF24',
  '4K': '#F59E0B', '1080p': '#F1F5F9', '720p': '#CBD5E1', '540p': '#94A3B8', '480p': '#94A3B8',
};
type Format = keyof typeof colors;
export function isMediaFormat(label: string): label is Format {
  return Object.prototype.hasOwnProperty.call(colors, label);
}
export function hasDolbyMark(label: string) {
  return label === 'Dolby Vision' || label === 'Atmos' || label === 'DD+';
}

// The bundled vector font supplies the double-D mark. Poster cells need only text.
export const MediaFormatBadge = React.memo(function MediaFormatBadge({label, size = 'sm', abbreviated}: {
  label: string; size?: 'sm' | 'xs'; abbreviated?: boolean;
}) {
  const small = size === 'xs';
  const color = isMediaFormat(label) ? colors[label] : '#CBD5E1';
  const border = label === 'Atmos' ? '#7DD3FC' : color;
  return <View testID={'format-' + label} pointerEvents="none" focusable={false} accessible accessibilityLabel={label}
    style={[styles.badge, small && styles.corner,
      {borderColor: border + '52', backgroundColor: small ? '#08090DED' : color + '14'}]}>
    {!small && hasDolbyMark(label) &&
      <MaterialCommunityIcons name="dolby" size={14} color={color} accessible={false} style={styles.mark}/>}
    <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={[styles.label, small && styles.tiny, {color}]}>
      {(abbreviated || small) && label === 'Dolby Vision' ? 'DV' : label}
    </Text>
  </View>;
});

const styles = StyleSheet.create({
  badge: {height: 20, borderRadius: 6, paddingHorizontal: 5, borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2},
  corner: {height: 15, borderRadius: 4, paddingHorizontal: 4},
  mark: {lineHeight: 16, includeFontPadding: false},
  label: {fontFamily: 'PlusJakartaSans-Bold', fontVariant: ['tabular-nums'], fontSize: 10, lineHeight: 14, includeFontPadding: false},
  tiny: {fontSize: 9, lineHeight: 12},
});
