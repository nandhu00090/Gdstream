import React, {useEffect, useState} from 'react';
import {
  Animated, NativeSyntheticEvent, Pressable, requireNativeComponent, StyleSheet, View, ViewProps,
} from 'react-native';
import Motion from 'react-native-reanimated';
import {GestureDetector} from 'react-native-gesture-handler';
import {useTrailerPan} from '../player/verticalSwipes';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {SeekBurstOverlay, useSeekFeedback} from '../../LoadingAnimations';
import {StreamLoadingCover} from '../player/StreamLoadingCover';

type HudAction = 'seekForward' | 'seekBack' | 'shown' | 'hidden' | 'settings' | 'dismissed';
type Action = 'loading' | 'ready' | 'fullscreen' | 'back' | 'close' | 'failure';
type Trailer = {cacheKey: string; title: string; fullscreen: boolean};
const Stage = requireNativeComponent<ViewProps & Trailer & {
  seekSide?: string;
  onTrailerAction: (event: NativeSyntheticEvent<{action: Action | HudAction}>) => void;
}>('OnyxInlineTrailer');

type Props = {
  trailer: Trailer;
  top: number;
  height: number;
  reveal: Animated.Value;
  artwork: Omit<React.ComponentProps<typeof StreamLoadingCover>, 'loading'>;
  onAction: (action: Exclude<Action, 'ready' | 'loading'>) => void;
};

// A sibling of the movie overlay, outside its dock gestures and PiP lifecycle.
// Pass a verified cache key only. Source URLs and track menus stay native.
export function InlineTrailer({trailer, top, height, reveal, artwork, onAction}: Props) {
  const [loading, setLoading] = useState(true);
  const latest = React.useRef(onAction);
  React.useLayoutEffect(() => { latest.current = onAction; });
  useEffect(() => {
    if (!loading) return;
    const timeout = setTimeout(() => latest.current('failure'), 30000);
    return () => clearTimeout(timeout);
  }, [loading]);
  const {fullscreen, cacheKey, title} = trailer;
  const {feedback, show: showSeek} = useSeekFeedback(fullscreen || loading);
  const seekVisible = !fullscreen && !loading && feedback.visible;
  const [controls, setControls] = useState(true);
  const [settings, setSettings] = useState(false);
  const change = React.useCallback(() => {
    latest.current(fullscreen ? 'back' : 'fullscreen');
  }, [fullscreen]);
  const swipe = useTrailerPan(fullscreen, !loading && !settings && (!fullscreen || controls), change);
  return <Animated.View testID="inline-trailer" style={[styles.slot,
    !fullscreen && {bottom: undefined, top, height, opacity: reveal}]}>
    <GestureDetector gesture={swipe.pan}>
      <Motion.View collapsable={false} style={[StyleSheet.absoluteFill, swipe.style]}>
        <Stage testID="trailer-stage" style={StyleSheet.absoluteFill} cacheKey={cacheKey}
          seekSide={seekVisible ? feedback.position : undefined}
          title={title} fullscreen={fullscreen} onTrailerAction={({nativeEvent: {action}}) => {
            if (action === 'loading' || action === 'ready') setLoading(action === 'loading');
            else if (action === 'seekForward' || action === 'seekBack') showSeek(action === 'seekForward');
            else if (action === 'shown' || action === 'hidden') setControls(action === 'shown');
            else if (action === 'settings' || action === 'dismissed') setSettings(action === 'settings');
            else onAction(action);
          }}/>
      </Motion.View>
    </GestureDetector>
    <SeekBurstOverlay {...feedback} portrait visible={seekVisible}/>
    <StreamLoadingCover {...artwork} trailer loading={loading}/>
    {loading && <View style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => true}>
      <Pressable accessibilityRole="button" accessibilityLabel={fullscreen ? 'Exit fullscreen' : 'Close trailer'}
        testID="trailer-loading-back" style={[styles.back, fullscreen && {left: 32, top: 16}]}
        onPress={() => onAction('back')}>
        <Icon name={fullscreen ? 'arrow-back' : 'close'} size={23} color="#FFFFFF"/>
      </Pressable>
    </View>}
  </Animated.View>;
}

const styles = StyleSheet.create({
  slot: {...StyleSheet.absoluteFill, backgroundColor: '#000', zIndex: 150, overflow: 'hidden'},
  back: {top: 4, left: 6, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center', justifyContent: 'center'},
});
