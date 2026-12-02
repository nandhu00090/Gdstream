interface Track {
  language?: string; displayLanguage?: string; title?: string; type?: string; codecs?: string;
  channelCount?: number; bitrate?: number; forced?: boolean; isDefault?: boolean;
}
interface Spec {language: string; codec?: string; channels?: string; bitrateKbps?: number; format?: string}

const languages: Record<string, string> = {};
for (const [name, codes] of Object.entries({
  Tamil: 'ta tam', English: 'en eng', Hindi: 'hi hin', Telugu: 'te tel', Malayalam: 'ml mal', Kannada: 'kn kan',
  Malay: 'ms msa may', Thai: 'th tha', Indonesian: 'id ind', Chinese: 'zh zho chi', Japanese: 'ja jpn',
  Korean: 'ko kor', French: 'fr fra fre', Spanish: 'es spa',
})) for (const code of codes.split(' ')) languages[code] = name;

const formats: Record<string, string> = {
  'audio/eac3': 'DD+', 'audio/eac3-joc': 'DD+ Atmos', 'audio/ac3': 'DD', 'audio/mp4a-latm': 'AAC',
  'audio/true-hd': 'TrueHD', 'audio/vnd.dts': 'DTS', 'audio/vnd.dts.hd': 'DTS-HD', 'audio/raw': 'PCM',
  'audio/flac': 'FLAC', 'audio/opus': 'Opus', 'audio/mpeg': 'MP3', 'audio/vorbis': 'Vorbis',
  'application/x-subrip': 'SRT', 'application/pgs': 'PGS', 'text/x-ssa': 'ASS', 'text/vtt': 'WebVTT',
  'application/vobsub': 'DVD Subpicture', 'application/ttml+xml': 'TTML', 'application/x-quicktime-tx3g': 'TX3G',
};
function languageOf(track: Track) {
  if (track.displayLanguage) return track.displayLanguage;
  const titleCode = track.title?.split('•')[0].trim().toLowerCase() || '';
  const code = track.language?.split(/[-_]/)[0].toLowerCase();
  if (!code || /^(und|unk|unknown|zxx)$/.test(code)) return languages[titleCode] || '';
  if (languages[code]) return languages[code];
  if (code.length > 3) return track.language || '';
  try {
    const display = new Intl.DisplayNames(['en'], {type: 'language', fallback: 'none'}).of(code);
    return display || '';
  } catch { return ''; }
}

export function playerTrackLabel(track: Track, index: number, audio: boolean, specs: Spec[] = []) {
  const language = languageOf(track);
  const codec = formats[track.codecs || ''] || formats[track.type || ''];
  const matches = specs.filter(s => language && s.language?.toLowerCase() === language.toLowerCase());
  // ExoPlayer and MediaInfo can enumerate tracks in different orders.
  const spec = matches.length === 1 ? matches[0] : undefined;
  const channels = ({1: '1.0', 2: '2.0', 6: '5.1 ch', 8: '7.1 ch'} as Record<number,string>)[track.channelCount || 0]
    || (track.channelCount && track.channelCount > 0 ? track.channelCount + ' ch' : spec?.channels);
  const kbps = track.bitrate && track.bitrate > 0 ? Math.round(track.bitrate / 1000) : spec?.bitrateKbps;
  const title = track.title?.trim() || '';
  const details = audio ? [spec?.codec || codec, channels].filter(Boolean).join(' ')
    .replace(/Dolby Digital Plus|E-AC-3/ig, 'DD+').replace(/Dolby Digital/ig, 'DD') : spec?.format || codec;
  const normalized = (value = '') => value.toLowerCase().replace(/e-ac-3/g, 'dd+').replace(/ac-3/g, 'dd').replace(/lpcm/g, 'pcm').trim();
  const languageCode = track.language?.toLowerCase().split(/[-_]/)[0];
  const extra = title.split(/\s*•\s*/).filter(part => part && !/^(?:default|unknown|track \d+)$/i.test(part)
    && part.toLowerCase() !== languageCode && !languages[part.toLowerCase()]
    && part.toLowerCase() !== language.toLowerCase() && !normalized(details).includes(normalized(part)));
  return [language || (audio ? 'Audio ' : 'Subtitle ') + (index + 1), ...extra,
    track.forced && !/forced/i.test(title) && 'Forced', details, audio && !!kbps && kbps + 'k'].filter(Boolean).join(' • ');
}
