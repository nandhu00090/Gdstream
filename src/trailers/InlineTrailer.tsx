import React, {useEffect, useState} from 'react';
import {
  Animated, NativeSyntheticEvent, Pressable, requireNativeComponent, StyleSheet, View, ViewProps,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {StreamLoadingCover} from '../player/StreamLoadingCover';

type Action = 'loading' | 'ready' | 'fullscreen' | 'back' | 'close' | 'failure';
type Trailer = {cacheKey: string; title: string; fullscreen: boolean};
const Stage = requireNativeComponent<ViewProps & Trailer & {
  onTrailerAction: (event: NativeSyntheticEvent<{action: Action}>) => void;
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
  return <Animated.View testID="inline-trailer" style={[styles.slot,
    !fullscreen && {bottom: undefined, top, height, opacity: reveal}]}>
    <Stage testID="trailer-stage" style={StyleSheet.absoluteFill} cacheKey={cacheKey}
      title={title} fullscreen={fullscreen} onTrailerAction={({nativeEvent: {action}}) => {
        if (action === 'loading' || action === 'ready') setLoading(action === 'loading');
        else onAction(action);
      }}/>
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
