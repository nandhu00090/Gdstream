import React, {useEffect, useRef, useState} from 'react';
import {DeviceEventEmitter, NativeModules, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {captionCue, captionLanguage, captionPage, type Language} from './liveCaptions';
import type {PlayerTrack} from './trackFingerprint';

const api = NativeModules.VideoPlayerManager;
let sequence = 0;
const label = (row: Language) => row.name + (row.code.includes('-') ? ' · ' + row.code : '');

type Props = {
  Button: React.ComponentType<any>; active?: string; prompt?: string; track?: PlayerTrack;
  select: (code: string, followAudio: boolean, rows: Language[]) => void;
  disable: () => void;
};

export function CaptionMenu({Button, active, prompt, track, select, disable}: Props) {
  const [expanded, expand] = useState(false);
  const [rows, setRows] = useState<Language[]>([]);
  const [choice, choose] = useState<string>();
  const [picker, showPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [progress, setProgress] = useState('');
  const request = useRef('');
  const suggested = captionLanguage(rows, track);
  const chosen = choice ? rows.find(row => row.code === choice) : suggested;

  useEffect(() => {
    const listener = DeviceEventEmitter.addListener('CAPTION_PROGRESS', ({id, body}) => {
      if (id !== request.current) return;
      const [received, total] = JSON.parse(body);
      setProgress(total > 0 ? Math.min(99, Math.floor(received * 100 / total)) + '%' :
        (received / 1048576).toFixed(1) + ' MiB');
    });
    return () => {
      listener.remove();
      if (request.current) api.cancelCaptionDownload();
      request.current = '';
    };
  }, []);

  const cancel = () => {
    if (!rows.length) expand(false);
    request.current = '';
    api.cancelCaptionDownload();
    setBusy('');
    setFailed('');
  };
  const load = async (action: string) => {
    const id = request.current = String(++sequence);
    setBusy(action);
    setProgress('');
    setFailed('');
    try {
      const result: Language[] = await api.captionModels(action, chosen?.code || '', id);
      if (request.current !== id) return;
      setRows(result);
      const automatic = captionLanguage(result, track);
      if (action === 'install' && chosen && result.some(l => l.ready && l.code === chosen.code)) {
        select(chosen.code, !choice, result);
      } else if (action === 'list') {
        if (!active && automatic?.ready) select(automatic.code, true, result);
        else {
          choose(active);
          showPicker(!active && !automatic);
        }
      }
    } catch {
      if (request.current === id) setFailed(action);
    } finally {
      if (request.current === id) {
        request.current = '';
        setBusy('');
      }
    }
  };
  useEffect(() => {
    if (prompt) {
      expand(true);
      load('list');
    }
  }, [prompt]);

  const button = (title: string, onPress: () => void, selected = false, key = title) =>
    <Button key={key} catalog touchScaleOnly accessibilityRole="button" accessibilityState={{selected}}
      style={[styles.row, selected && styles.selected]} onPress={onPress}>
      <Text style={[styles.label, selected && styles.bold]}>{selected ? '✓  ' : ''}{title}</Text>
    </Button>;
  return <>
    {button('AI Live Captions (Beta)', () => {
      if (expanded) cancel();
      else load('list');
      expand(!expanded);
    }, !!active)}
    {expanded && <View style={styles.panel}>
      {busy ? button((busy === 'install' ? 'Downloading ' + progress : 'Preparing…') + ' · Cancel', cancel, false, 'cancel')
        : failed ? button('Couldn’t prepare captions · Retry', () => load(failed))
        : <>
          {chosen && !picker && button(chosen.ready ? 'Use ' + label(chosen) :
            'Download ' + label(chosen) + ' + voice detection (~32–40 MiB)',
            () => chosen.ready ? select(chosen.code, !choice, rows) : load('install'), chosen.code === active)}
          {button(picker ? 'Close languages' : 'Choose language', () => showPicker(!picker))}
          {picker && [...rows].sort((a, b) => a.name.localeCompare(b.name)).map(row =>
            button(label(row) + (row.ready ? ' · Installed' : ''), () => {
              choose(row.code);
              showPicker(false);
              if (row.ready) select(row.code, false, rows);
            }, row.code === chosen?.code, row.code))}
          {!picker && button('Refresh languages', () => load('refresh'))}
          {!picker && button('Clear downloaded packs', () => {
            if (active) disable();
            load('clear');
          })}
        </>}
    </View>}
  </>;
}

export function LiveCaptionOverlay({code, external, size, bottom, failure}: {
  code: string; external: boolean; size: number; bottom: number; failure: () => void;
}) {
  const [cue, setCue] = useState<ReturnType<typeof captionCue>>();
  const {width} = useWindowDimensions();
  const [available, measure] = useState(width);
  const onFailure = useRef(failure);
  onFailure.current = failure;
  useEffect(() => {
    const token = String(++sequence);
    let pending: ReturnType<typeof captionCue>;
    let settle: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let lastEnd = -1;
    let expiredThrough = -1;
    let lastText = '';
    const cancelPartial = () => {
      clearTimeout(settle);
      settle = undefined;
      pending = undefined;
    };
    const clear = () => {
      cancelPartial();
      clearTimeout(silence);
      expiredThrough = lastEnd;
      lastText = '';
      setCue(undefined);
    };
    setCue(undefined);
    const listener = DeviceEventEmitter.addListener('CAPTION_EVENTS', ({id, body}) => {
      if (id !== token) return;
      if (body === 'error') {
        clear();
        return onFailure.current();
      }
      const events = JSON.parse(body);
      if (!events.length) {
        lastEnd = -1;
        clear();
        return;
      }
      const next = captionCue(events, expiredThrough);
      if (!next) return;

      // Only new speech extends the deadline. VAD can finalize punctuation
      // several seconds after the last word, with small timestamp revisions.
      const end = next.words[next.words.length - 1].end;
      const text = end == null ? next.words.map(word => word.text).join(' ') : '';
      if (end != null ? end > lastEnd + 0.12 : text !== lastText) {
        if (end != null) lastEnd = end;
        clearTimeout(silence);
        silence = setTimeout(clear, 2750);
      }
      lastText = text;

      if (next.final) {
        cancelPartial();
        setCue(next);
      } else {
        // Coalesce revisions without postponing display indefinitely during speech.
        pending = next;
        if (settle == null) settle = setTimeout(() => {
          settle = undefined;
          setCue(pending);
          pending = undefined;
        }, 150);
      }
    });
    api.setLiveCaptions(code, external, token);
    return () => {
      listener.remove();
      cancelPartial();
      clearTimeout(silence);
      api.setLiveCaptions('', false, token);
    };
  }, [code, external]);

  const fontSize = Math.min(size, Math.max(12, available / 12));
  const wide = cue?.words.some(word => /[\u3000-\u9fff\uac00-\ud7af]/.test(word.text));
  const columns = Math.min(42, Math.max(8, Math.floor((available - 20) / (fontSize * (wide ? 1 : 0.58)))));
  return <View testID="live-captions" pointerEvents="none" style={[styles.overlay, {bottom}]}
    onLayout={e => measure(e.nativeEvent.layout.width)}>
    {cue && <Text style={[styles.caption, {fontSize}]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
      {captionPage(cue.words, columns)}
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: {marginHorizontal: 6, borderLeftWidth: 1, borderColor: 'rgba(255,255,255,0.1)', paddingLeft: 6},
  row: {minHeight: 46, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12},
  selected: {backgroundColor: 'rgba(255,255,255,0.08)'},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans', fontSize: 14, fontVariant: ['tabular-nums']},
  bold: {fontFamily: 'PlusJakartaSans-Bold'},
  overlay: {position: 'absolute', left: 24, right: 24, alignItems: 'center'},
  caption: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', textAlign: 'center',
    backgroundColor: 'rgba(7,8,12,0.72)', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 5,
    textShadowColor: '#07080C', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 2},
});
