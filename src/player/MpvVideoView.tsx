import React, {useImperativeHandle, useRef, useSyncExternalStore} from 'react';
import {findNodeHandle, requireNativeComponent, UIManager, type NativeSyntheticEvent, type ViewProps} from 'react-native';
import type {ReactVideoProps} from 'react-native-video';
import type {PlayerValue} from './playerValue';

type Handle = {seek(seconds: number): void; setSource(): void};
type Props = ReactVideoProps & {
  ref?: React.Ref<Handle>;
  level: PlayerValue<number>;
  ducked?: boolean;
  externalTrack?: {uri: string; syncMs: number};
  dockSession?: object;
  profile5Hint?: boolean;
};
type Events = 'onLoadStart' | 'onLoad' | 'onProgress' | 'onBuffer' | 'onReadyForDisplay' |
  'onAudioTracks' | 'onTextTracks' | 'onError' | 'onEnd';
type NativeProps = ViewProps & Pick<Props, 'source' | 'paused' | 'rate' | 'resizeMode' | 'selectedTextTrack' |
  'progressUpdateInterval' | 'volume'> & {
  selectedAudioTrack?: Props['selectedAudioTrack'] | {type: 'external'; value: string};
  subtitleSize?: number;
  profile5Hint?: boolean;
} & {[K in Events]?: (event: NativeSyntheticEvent<Parameters<NonNullable<Props[K]>>[0]>) => void};

const NativeMpv = requireNativeComponent<NativeProps>('MpvVideoView');

// Keep the JS clock in seconds. Only source.startPosition and external sync use milliseconds.
export function MpvVideoView(props: Props) {
  const native = useRef<React.ElementRef<typeof NativeMpv>>(null);
  const volume = useSyncExternalStore(props.level.subscribe, props.level.snapshot) * (props.ducked ? 0.2 : 1);
  useImperativeHandle(props.ref, () => {
    function dispatch(command: string, args: number[]) {
      const tag = findNodeHandle(native.current);
      // Fabric accepts command names. The legacy TS declaration only lists numeric IDs.
      if (tag != null) (UIManager.dispatchViewManagerCommand as
        (id: number, name: string | number, values: number[]) => void)(tag, command, args);
    }
    return {
      seek: seconds => dispatch('seek', [seconds]),
      // Session handoff releases the old socket before the next source is prepared.
      setSource: () => dispatch('stop', []),
    };
  }, []);
  return <NativeMpv ref={native} style={props.style} focusable={false}
    source={props.source} profile5Hint={props.profile5Hint} paused={props.paused} rate={props.rate} resizeMode={props.resizeMode}
    volume={props.muted && !props.externalTrack ? 0 : volume}
    selectedAudioTrack={props.externalTrack
      ? {type: 'external', value: JSON.stringify({...props.externalTrack, volume})} : props.selectedAudioTrack}
    selectedTextTrack={props.selectedTextTrack} subtitleSize={props.subtitleStyle?.fontSize}
    progressUpdateInterval={props.progressUpdateInterval}
    onLoadStart={e => props.onLoadStart?.(e.nativeEvent)}
    onLoad={e => props.onLoad?.(e.nativeEvent)}
    onBuffer={e => props.onBuffer?.(e.nativeEvent)}
    onProgress={e => props.onProgress?.(e.nativeEvent)}
    onAudioTracks={e => props.onAudioTracks?.(e.nativeEvent)}
    onTextTracks={e => props.onTextTracks?.(e.nativeEvent)}
    onReadyForDisplay={() => props.onReadyForDisplay?.()}
    onError={e => props.onError?.(e.nativeEvent)}
    onEnd={() => props.onEnd?.()}/>;
}
