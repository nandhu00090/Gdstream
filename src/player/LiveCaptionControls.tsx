import React, {useEffect, useRef, useState} from 'react';
import {DeviceEventEmitter, NativeModules, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {CaptionLine, captionLanguage, captionTail, type Language} from './liveCaptions';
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

export function LiveCaptionOverlay({code, external, size, failure}: {
  code: string; external: boolean; size: number; failure: () => void;
}) {
  const [text, setText] = useState('');
  const {width} = useWindowDimensions();
  const [available, measure] = useState(width);
  const onFailure = useRef(failure);
  onFailure.current = failure;
  useEffect(() => {
    const token = String(++sequence);
    const line = new CaptionLine();
    let timeout: ReturnType<typeof setTimeout>;
    let previous = '';
    setText('');
    const listener = DeviceEventEmitter.addListener('CAPTION_EVENTS', ({id, body}) => {
      if (id !== token) return;
      if (body === 'error') return onFailure.current();
      const events = JSON.parse(body);
      const next = line.update(events);
      if (events.length && !next) return;
      if (next === previous) return;
      previous = next;
      clearTimeout(timeout);
      setText(next);
      timeout = setTimeout(() => {
        line.update([]);
        previous = '';
        setText('');
      }, 3200);
    });
    api.setLiveCaptions(code, external, token);
    return () => {
      listener.remove();
      clearTimeout(timeout);
      api.setLiveCaptions('', false, token);
    };
  }, [code, external]);

  const fontSize = Math.min(size, Math.max(12, available / 12));
  const limit = Math.floor(available * (/[\u3000-\u9fff\uac00-\ud7af]/.test(text) ? 1.75 : 3) / fontSize);
  return <View pointerEvents="none" style={styles.overlay} onLayout={e => measure(e.nativeEvent.layout.width)}>
    {!!text && <Text style={[styles.caption, {fontSize}]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
      {captionTail(text, Math.max(10, limit))}
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: {marginHorizontal: 6, borderLeftWidth: 1, borderColor: 'rgba(255,255,255,0.1)', paddingLeft: 6},
  row: {minHeight: 46, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12},
  selected: {backgroundColor: 'rgba(255,255,255,0.08)'},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans', fontSize: 14, fontVariant: ['tabular-nums']},
  bold: {fontFamily: 'PlusJakartaSans-Bold'},
  overlay: {position: 'absolute', left: 24, right: 24, bottom: 52, alignItems: 'center'},
  caption: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', textAlign: 'center',
    textShadowColor: '#07080C', textShadowOffset: {width: 1, height: 1}, textShadowRadius: 4},
});
