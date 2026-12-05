import {playerTrackLanguage} from '../components/playerTrackLabel';

export type TrackKind = 'audio' | 'subtitle';
export interface AudioPref {
  trackId?: string; language?: string; title?: string; mimeType?: string; channels?: number; updatedAt: number;
}
export interface SubtitlePref {
  trackId?: string; language?: string; title?: string; subtitleDisabled: boolean; updatedAt: number;
}
export interface TrackPrefs {audioPref?: AudioPref; subtitlePref?: SubtitlePref}
// Inherited values travel with progress so the series choice can survive the
// history limit without turning a passive episode into a permanent override.
export interface HistoryTrackPrefs extends TrackPrefs {audioFromSeries?: true; subtitleFromSeries?: true}
export function mergeHistoryPrefs<T extends HistoryTrackPrefs>(base: T, other: HistoryTrackPrefs): T {
  let result = base;
  for (const [field, origin] of [['audioPref', 'audioFromSeries'], ['subtitlePref', 'subtitleFromSeries']] as const) {
    const previous = base[field], candidate = other[field];
    if (!candidate || (previous && (base[origin] === other[origin] ? previous.updatedAt >= candidate.updatedAt : !base[origin]))) continue;
    result = {...result, [field]: candidate, [origin]: other[origin]};
  }
  return result;
}

export interface PlayerTrack {
  index?: number; trackId?: string | number; id?: string | number; selected?: boolean;
  language?: string; displayLanguage?: string; title?: string; label?: string;
  type?: string; codecs?: string; bitrate?: number; isDefault?: boolean; mimeType?: string; channelCount?: number; forced?: boolean;
}

// Only portable catalog descriptors may enter history. In particular, never
// serialize a picker result, sidecar path, URI, or the native selection object.
export function safeLabel(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const text = String(value).trim();
  if (text && !/[\\/]|(?:file|content|https?):|[\u0000-\u001f]/i.test(text)) return text.slice(0, 160);
}

function portable(kind: TrackKind, raw: any) {
  if (!raw || !Number.isSafeInteger(raw.updatedAt) || raw.updatedAt < 0) return;
  if (kind === 'subtitle' && typeof raw.subtitleDisabled !== 'boolean') return;
  if (kind === 'subtitle' && raw.subtitleDisabled) return {subtitleDisabled: true, updatedAt: raw.updatedAt};
  const trackId = safeLabel(raw.trackId);
  const language = safeLabel(raw.language);
  const title = safeLabel(raw.title);
  const mimeType = kind === 'audio' && typeof raw.mimeType === 'string' &&
    /^audio\/[a-z\d.+-]{1,64}$/i.test(raw.mimeType) ? raw.mimeType.toLowerCase() : undefined;
  const channels = kind === 'audio' && Number.isInteger(raw.channels) && raw.channels > 0 && raw.channels <= 64 ? raw.channels : undefined;
  if (!trackId && !language && !title && !mimeType && !channels) return;
  return {...(trackId && {trackId}), ...(language && {language}), ...(title && {title}),
    ...(mimeType && {mimeType}), ...(channels && {channels}), ...(kind === 'subtitle' && {subtitleDisabled: false}), updatedAt: raw.updatedAt};
}
export function portablePrefs(raw: TrackPrefs): TrackPrefs {
  const audioPref = portable('audio', raw?.audioPref) as AudioPref | undefined;
  const subtitlePref = portable('subtitle', raw?.subtitlePref) as SubtitlePref | undefined;
  return {...(audioPref && {audioPref}), ...(subtitlePref && {subtitlePref})};
}

export function mergePrefs<T extends TrackPrefs>(base: T, other: TrackPrefs): T {
  const mergedAudio = other.audioPref && (!base.audioPref || other.audioPref.updatedAt > base.audioPref.updatedAt);
  const mergedText = other.subtitlePref && (!base.subtitlePref || other.subtitlePref.updatedAt > base.subtitlePref.updatedAt);
  if (!mergedAudio && !mergedText) return base;
  return {...base, ...(mergedAudio && {audioPref: other.audioPref}), ...(mergedText && {subtitlePref: other.subtitlePref})};
}

function languageOf(track: PlayerTrack) {
  const code = safeLabel(track.language)?.toLowerCase();
  if (code && !/^(und|unk|unknown|zxx)$/.test(code)) return playerTrackLanguage({language: code}) || code;
  return playerTrackLanguage(track) || undefined;
}
export function trackFingerprint(kind: TrackKind, track: PlayerTrack, position: number, updatedAt: number): TrackPrefs {
  const title = safeLabel((track.title || track.label)?.replace(/\s+\/\s+/g, ' • '));
  const label = track.forced && !/\bforced\b/i.test(title || '') ? [title, 'Forced'].filter(Boolean).join(' • ') : title;
  const fields = {trackId: safeLabel(track.trackId ?? track.id) || 'index:' + (track.index ?? position),
    language: languageOf(track), title: label, updatedAt};
  return portablePrefs(kind === 'audio'
    ? {audioPref: {...fields, mimeType: track.mimeType || track.type, channels: track.channelCount}}
    : {subtitlePref: {...fields, subtitleDisabled: false}});
}

const norm = (value?: string) => (value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const lang = (value?: string) => norm(value && (languageOf({language: value}) || value));

// Index is a renderer slot, not a persistent stream ID. A different language,
// role, or codec occupying the old slot must not outrank a matching track.
export function matchTrack(kind: TrackKind, saved: AudioPref | SubtitlePref, tracks: PlayerTrack[], sameItem = true) {
  const language = lang(saved.language), title = norm(saved.title);
  const audio = saved as AudioPref;
  let best = -1, bestScore = 0;
  tracks.forEach((track, index) => {
    const fingerprint = trackFingerprint(kind, track, index, 0);
    const item = (fingerprint.audioPref || fingerprint.subtitlePref) as AudioPref;
    const candidateLanguage = lang(item.language), candidateTitle = norm(item.title);
    const sameId = !!saved.trackId && saved.trackId === item.trackId;
    const realId = sameId && !item.trackId!.startsWith('index:');
    if (sameItem && realId) {
      if (bestScore < 1000) { best = index; bestScore = 1000; }
      return;
    }
    if (language && candidateLanguage && language !== candidateLanguage) return;
    const sameLanguage = !!language && language === candidateLanguage;
    const exactTitle = !!title && title === candidateTitle;
    if (language && !candidateLanguage && !exactTitle) return;
    let score = sameLanguage ? 20 : 0;
    if (exactTitle) score += 32;
    else if (title && candidateTitle) {
      const words = candidateTitle.split(' ');
      const shared = title.split(' ').filter(word => words.includes(word));
      score += Math.min(12, shared.length * 3);
      for (const role of ['commentary', 'forced', 'sdh']) {
        if (words.includes(role) !== title.split(' ').includes(role) && sameLanguage) score -= 8;
      }
    }
    if (audio.mimeType && item.mimeType === audio.mimeType) score += 6;
    if (audio.channels && item.channels === audio.channels) score += 4;
    if (sameId && sameItem && (!language || sameLanguage) && (!title || exactTitle) &&
        (!audio.channels || item.channels === audio.channels) && (!audio.mimeType || item.mimeType === audio.mimeType)) score += 80;
    if (!sameItem && !sameLanguage && !exactTitle) return;
    if (score > bestScore) { best = index; bestScore = score; }
  });
  return best;
}
