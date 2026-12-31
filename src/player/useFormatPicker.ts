import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {Platform} from 'react-native';
import {formatOptions, resumeFormat, type PlaybackMode, type PlaybackRoute} from '../../hdrRouting';
import {useChoiceModal} from '../components/ChoiceModal';

const android = Platform.OS === 'android';

// Keep the caller's file, position and transition alive while the modal owns focus.
// Closing or superseding a request must also unblock the serialized episode queue.
export function useFormatPicker(enabled: boolean) {
  const modal = useChoiceModal(enabled);
  const {show, close} = modal;
  const [options, setOptions] = useState<ReturnType<typeof formatOptions>>([]);
  const pending = useRef<((mode: PlaybackMode | null) => void) | null>(null);
  const select = useCallback((mode: PlaybackMode | null) => {
    pending.current?.(mode);
    close();
  }, [close]);
  const cancel = useCallback(() => select(null), [select]);
  useLayoutEffect(() => { if (!enabled) pending.current?.(null); }, [enabled]);
  useLayoutEffect(() => () => pending.current?.(null), []);

  function choose(route: PlaybackRoute, signal?: AbortSignal) {
    if (signal?.aborted || route.mode === 'wait') return null;
    const items = formatOptions(route, android);
    if (!items.length || (!android && items.length === 1)) {
      const mode = resumeFormat(route, undefined, android);
      return mode === 'wait' ? null : mode;
    }
    pending.current?.(null);
    setOptions(items);
    show();
    return new Promise<PlaybackMode | null>(resolve => {
      const finish = (mode: PlaybackMode | null) => {
        signal?.removeEventListener('abort', cancel);
        pending.current = null;
        resolve(mode);
      };
      pending.current = finish;
      signal?.addEventListener('abort', cancel);
    });
  }

  return {control: {...modal, close: cancel}, options, select, choose};
}
