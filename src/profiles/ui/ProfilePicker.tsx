import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { Profile } from '../profileModel';
import { MAX_PROFILES } from '../profileModel';
import { profileAvatar } from '../../utils/profileAvatars';
import { nativeMotion } from '../../components/OnyxGlass';
import { Gemstone } from '../../components/OnyxLogo';
import { Action, Portrait, s, theme } from './ProfileControls';

function Tile({
  profile,
  index,
  manage,
  reduced,
  choose,
  size,
}: {
  profile?: Profile;
  index: number;
  manage: boolean;
  reduced: boolean;
  choose: () => void;
  size: number;
}) {
  const [focus, setFocus] = useState(false);
  const [pressed, setPressed] = useState(false);
  const entrance = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const edit = useRef(new Animated.Value(manage ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      edit.setValue(manage ? 1 : 0);
      return;
    }
    const animation = Animated.timing(edit, { ...nativeMotion, toValue: manage ? 1 : 0, duration: 180 });
    animation.start();
    return () => animation.stop();
  }, [edit, manage, reduced]);
  useEffect(() => {
    if (reduced) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    const run = Animated.spring(entrance, {
      ...nativeMotion,
      toValue: 1,
      delay: index * 55,
      damping: 20,
      stiffness: 185,
      mass: 0.82,
    });
    run.start();
    return () => run.stop();
  }, [entrance, index, reduced]);
  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const run = Animated.spring(scale, {
      ...nativeMotion,
      toValue: pressed ? 0.96 : focus ? 1.06 : 1,
      damping: 19,
      stiffness: 270,
    });
    run.start();
    return () => run.stop();
  }, [reduced, pressed, focus, scale]);
  const label = profile?.name ?? 'Add Profile';
  const halo = profileAvatar(profile?.avatarId).glowColor;
  return (
    <Animated.View
      style={{
        width: size + 20,
        opacity: entrance,
        transform: [
          { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
          { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
        ],
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={manage && profile ? 'Edit ' + label : label}
        accessibilityHint={profile?.pinHash ? 'PIN protected' : undefined}
        onPress={choose}
        focusable
        hasTVPreferredFocus={Platform.isTV && index === 0}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        style={styles.tile}
      >
        <Animated.View
          style={[
            styles.medal,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              transform: [{ scale }],
              borderColor: focus ? '#FFF' : profile ? '#FFFFFF32' : '#FFFFFF55',
              backgroundColor: focus ? halo : '#121218',
              borderStyle: profile ? 'solid' : 'dashed',
            },
          ]}
        >
          {profile ? (
            <Portrait id={profile.avatarId} size={size - 8} />
          ) : (
            <Icon name="add" size={34} color="#DCD8E1" />
          )}
          {profile?.pinHash && (
            <Animated.View
              testID={'lock-' + profile.id}
              style={[
                styles.badge,
                {
                  opacity: edit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
                },
              ]}
            >
              <Icon name="lock" size={13} color="white" />
            </Animated.View>
          )}
          {profile && (
            <Animated.View
              pointerEvents="none"
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.badge,
                {
                  opacity: edit,
                  transform: [{ scale: edit.interpolate({ inputRange: [0, 1], outputRange: [0.76, 1] }) }],
                },
              ]}
            >
              <Icon name="edit" size={13} color="white" />
            </Animated.View>
          )}
        </Animated.View>
        <Text numberOfLines={2} style={styles.name}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}
export function PickerWordmark() {
  return <>
    <Gemstone size={29}/>
    <Text style={styles.word}>NYX</Text>
  </>;
}

export function ProfilePicker({
  brandRef, hideBrand,
  profiles,
  manage,
  reduced,
  toggle,
  choose,
  add,
  cancel,
}: {
  brandRef: React.RefObject<React.ComponentRef<typeof View> | null>;
  hideBrand: boolean;
  profiles: Profile[];
  manage: boolean;
  reduced: boolean;
  toggle: () => void;
  choose: (p: Profile) => void;
  add: () => void;
  cancel?: () => void;
}) {
  const { width } = useWindowDimensions();
  const size = Math.max(68, Math.min(104, (width - 60) / 3 - 20));
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.top}>
        {cancel && <Action label="Back" icon="arrow-back" compact press={cancel} />}
        <View style={{ flex: 1 }} />
        <Action compact label={manage ? 'Done' : 'Manage'} icon={manage ? 'check' : 'edit'} press={toggle} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View ref={brandRef} collapsable={false} style={[styles.brand, hideBrand && {opacity: 0}]} accessible accessibilityRole="image" accessibilityLabel="ONYX">
          <PickerWordmark/>
        </View>
        <Text accessibilityRole="header" style={s.heading}>
          {manage ? 'Manage profiles' : "Who's Watching?"}
        </Text>
        <View style={styles.tiles}>
          {profiles.map((p, i) => (
            <Tile
              key={p.id}
              index={i}
              profile={p}
              manage={manage}
              size={size}
              reduced={reduced}
              choose={() => choose(p)}
            />
          ))}
          {profiles.length < MAX_PROFILES && (
            <Tile index={profiles.length} manage={false} size={size} reduced={reduced} choose={add} />
          )}
        </View>
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 8 },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 40,
    paddingTop: 16,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 3, marginBottom: 12 },
  word: {
    fontFamily: theme.bold,
    fontSize: 25,
    lineHeight: 29,
    color: theme.silver,
    letterSpacing: 4,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  tiles: {
    marginTop: 30,
    justifyContent: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 15,
    maxWidth: 780,
  },
  tile: { alignItems: 'center', gap: 9 },
  medal: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  badge: {
    position: 'absolute',
    bottom: 0,
    right: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FFFFFF50',
    backgroundColor: '#25232C',
    justifyContent: 'center',
    alignItems: 'center',
  },
  name: { fontFamily: theme.bold, color: theme.silver, fontSize: 14, textAlign: 'center', minHeight: 22 },
});
