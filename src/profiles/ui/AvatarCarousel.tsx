import React, { useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { nativeMotion } from '../../components/OnyxGlass';
import { PROFILE_AVATARS, profileAvatar } from '../../utils/profileAvatars';
import { onyxHaptics } from '../../utils/onyxHaptics';
import { Portrait } from './ProfileControls';

const step = 108;
const portraitSize = 96;
const selectedScale = 1.25;
const sideScale = 0.68;
const viewportHeight = 148;
export function AvatarCarousel({
  id,
  choose,
  reduced,
}: {
  id: string;
  choose: (id: string) => void;
  reduced: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [focused, setFocused] = useState(-1);
  const initial = useRef(PROFILE_AVATARS.indexOf(profileAvatar(id))).current;
  const current = useRef(initial);
  const dragging = useRef(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const x = useRef(new Animated.Value(initial * step)).current;
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  function select(index: number) {
    if (current.current === index) return;
    current.current = index;
    chooseRef.current(PROFILE_AVATARS[index].id);
    onyxHaptics.tick();
  }
  function center(index: number) {
    dragging.current = false;
    select(index);
    scroll.current?.scrollTo({ x: index * step, animated: !reduced });
  }
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
        ...nativeMotion,
        listener: (event: { nativeEvent: { contentOffset: { x: number } } }) => {
          if (dragging.current)
            select(
              Math.max(
                0,
                Math.min(PROFILE_AVATARS.length - 1, Math.round(event.nativeEvent.contentOffset.x / step)),
              ),
            );
        },
      }),
    [x],
  );
  return (
    <View testID="avatar-carousel" onLayout={e => setWidth(e.nativeEvent.layout.width)} style={styles.viewport}>
      {width > 0 && (
        <Animated.ScrollView
          horizontal
          ref={scroll}
          showsHorizontalScrollIndicator={false}
          snapToInterval={step}
          decelerationRate="fast"
          directionalLockEnabled
          contentOffset={{ x: initial * step, y: 0 }}
          contentContainerStyle={{ paddingHorizontal: Math.max(0, (width - step) / 2) }}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onScrollBeginDrag={() => {
            dragging.current = true;
          }}
          onMomentumScrollEnd={() => {
            dragging.current = false;
          }}
        >
          {PROFILE_AVATARS.map((avatar, i) => {
            const range = [(i - 1) * step, i * step, (i + 1) * step];
            const selected = avatar.id === id;
            const scale = reduced
              ? selected
                ? selectedScale
                : sideScale
              : x.interpolate({
                  inputRange: range,
                  outputRange: [sideScale, selectedScale, sideScale],
                  extrapolate: 'clamp',
                });
            const opacity = reduced
              ? selected
                ? 1
                : 0.5
              : x.interpolate({ inputRange: range, outputRange: [0.5, 1, 0.5], extrapolate: 'clamp' });
            return (
              <Pressable
                key={avatar.id}
                onPress={() => center(i)}
                focusable
                accessibilityRole="radio"
                accessibilityLabel={avatar.label}
                accessibilityState={{ selected }}
                hasTVPreferredFocus={Platform.isTV && i === initial}
                onFocus={() => {
                  setFocused(i);
                  if (Platform.isTV) center(i);
                }}
                onBlur={() => setFocused(-1)}
                style={styles.slot}
              >
                <Animated.View
                  style={[
                    styles.rim,
                    {
                      opacity,
                      transform: [{ scale }],
                      borderColor: focused === i || selected ? '#FFF' : 'transparent',
                      backgroundColor: selected ? avatar.glowColor : 'transparent',
                    },
                  ]}
                >
                  <Portrait id={avatar.id} size={portraitSize} />
                </Animated.View>
              </Pressable>
            );
          })}
        </Animated.ScrollView>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  viewport: { height: viewportHeight, width: '100%' },
  slot: { width: step, height: viewportHeight, alignItems: 'center', justifyContent: 'center' },
  rim: { padding: 1, borderRadius: 58, borderWidth: 2.25 },
});
