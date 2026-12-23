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
import type {AvatarRef} from './ProfileSwitchTransition';
import { Action, Portrait, s, theme } from './ProfileControls';

export function pickerAvatarSize(width: number) {
  return Math.max(68, Math.min(104, (width - 60) / 3 - 20)) - 8;
}

function Tile({
  profile,
  index,
  manage,
  reduced,
  choose,
  size, hidden,
}: {
  profile?: Profile;
  index: number;
  manage: boolean;
  reduced: boolean;
  choose: (source: AvatarRef) => void;
  hidden?: boolean;
  size: number;
}) {
  const source = useRef<React.ComponentRef<typeof View>>(null);
  const [focus, setFocus] = useState(false);
  const [pressed, setPressed] = useState(false);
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
      scale.setValue(1);
      return;
    }
    const run = Animated.spring(scale, {
      ...nativeMotion,
      toValue: pressed ? 0.95 : focus ? 1.06 : 1,
      damping: 19,
      stiffness: 270,
    });
    run.start();
    return () => run.stop();
  }, [reduced, pressed, focus, scale]);
  const label = profile?.name ?? 'Add Profile';
  const halo = profileAvatar(profile?.avatarId).glowColor;
  return (
    <View style={{width: size + 20}}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={manage && profile ? 'Edit ' + label : label}
        accessibilityHint={profile?.pinHash ? 'PIN protected' : undefined}
        onPress={() => choose(source)}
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
            styles.medal, hidden && {opacity: 0},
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
            <View ref={source} collapsable={false} testID={'picker-avatar-' + profile.id}>
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, {alignItems: 'center', justifyContent: 'center'}]}>
                <Icon name="person" size={size * .45} color={profileAvatar(profile.avatarId).accentColor}/>
              </View>
              <Portrait id={profile.avatarId} size={size - 8} transparent />
            </View>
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
    </View>
  );
}
export function ProfilePicker({
  profiles, hiddenId,
  manage,
  reduced,
  toggle,
  choose,
  add,
  cancel,
}: {
  profiles: Profile[];
  manage: boolean;
  reduced: boolean;
  toggle: () => void;
  hiddenId?: string;
  choose: (p: Profile, source: AvatarRef) => void;
  add: () => void;
  cancel?: () => void;
}) {
  const { width } = useWindowDimensions();
  const size = pickerAvatarSize(width) + 8;
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.top}>
        {cancel && <Action label="Back" icon="arrow-back" compact press={cancel} />}
        <View style={{ flex: 1 }} />
        <Action compact label={manage ? 'Done' : 'Manage'} icon={manage ? 'check' : 'edit'} press={toggle} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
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
              hidden={p.id === hiddenId}
              choose={source => choose(p, source)}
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
