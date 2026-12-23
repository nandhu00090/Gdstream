import React, { useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { profileAvatar } from '../../utils/profileAvatars';

export const theme = {
  canvas: '#08080B',
  glass: 'rgba(14,15,22,0.88)',
  line: 'rgba(255,255,255,0.11)',
  silver: '#F7F6FA',
  muted: '#B4AFBD',
  ruby: '#E11D48',
  font: 'PlusJakartaSans-Medium',
  bold: 'PlusJakartaSans-Bold',
};

export function Portrait({ id, size, transparent }: { id?: string; size: number; transparent?: boolean }) {
  return (
    <Image
      source={profileAvatar(id).source}
      resizeMode="cover"
      resizeMethod="resize"
      accessible={false}
      fadeDuration={0}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: transparent ? 'transparent' : '#17171F' }}
    />
  );
}

export function Action({
  label,
  press,
  icon,
  primary,
  disabled,
  preferred,
  style,
  compact,
  destructive,
}: {
  label: string;
  press: () => void;
  icon?: string;
  primary?: boolean;
  disabled?: boolean;
  preferred?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
  destructive?: boolean;
}) {
  const [focused, focus] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      focusable={!disabled}
      hasTVPreferredFocus={!!preferred && Platform.isTV}
      onPress={press}
      onFocus={() => focus(true)}
      onBlur={() => focus(false)}
      style={({ pressed }) => [
        s.action,
        compact && s.compact,
        primary && s.primary,
        destructive && s.destructive,
        style,
        focused && s.focus,
        (pressed || disabled) && { opacity: disabled ? 0.48 : 0.8 },
      ]}
    >
      {icon && <Icon name={icon} size={17} color={theme.silver} />}
      <Text style={s.buttonText}>{label}</Text>
    </Pressable>
  );
}

export function Toggle({ label, checked, toggle }: { label: string; checked: boolean; toggle: () => void }) {
  const [focused, focus] = useState(false);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      focusable
      onPress={toggle}
      onFocus={() => focus(true)}
      onBlur={() => focus(false)}
      style={[s.switchRow, focused && s.focus]}
    >
      <Text style={[s.buttonText, { flex: 1 }]}>{label}</Text>
      <View style={[s.track, checked && { backgroundColor: '#9F234A', alignItems: 'flex-end' }]}>
        <View style={s.knob} />
      </View>
    </Pressable>
  );
}

export const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.canvas },
  aura: {
    position: 'absolute',
    top: -90,
    left: 0,
    right: 0,
    height: 280,
    backgroundImage: 'radial-gradient(ellipse at center, rgba(150,38,75,0.23), rgba(225,29,72,0) 72%)',
  },
  heading: { fontFamily: theme.bold, color: theme.silver, fontSize: 30, letterSpacing: -1, textAlign: 'center' },
  label: { fontFamily: theme.font, color: theme.muted, fontSize: 13 },
  action: {
    minHeight: 46,
    borderRadius: 24,
    paddingHorizontal: 19,
    borderWidth: 1,
    borderColor: theme.line,
    backgroundColor: '#1B1B24',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  compact: { minHeight: 38, paddingHorizontal: 12 },
  primary: {
    backgroundColor: '#8C1636',
    borderColor: '#C44766',
    backgroundImage: 'linear-gradient(125deg, #A01D43, #681029)',
  },
  destructive: { backgroundColor: '#32131D', borderColor: '#754250' },
  buttonText: { fontFamily: theme.bold, fontSize: 13, color: theme.silver },
  focus: { borderColor: '#FFFFFF', backgroundColor: '#36303C' },
  switchRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  track: {
    width: 40,
    height: 23,
    borderRadius: 14,
    backgroundColor: '#41404A',
    padding: 3,
    justifyContent: 'center',
  },
  knob: { width: 17, height: 17, borderRadius: 9, backgroundColor: '#FFFFFF' },
  error: { color: '#FFA6B7', fontFamily: theme.font, fontSize: 13, textAlign: 'center' },
});
