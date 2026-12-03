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
export function playerTrackLanguage(track: Track) {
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
  const language = playerTrackLanguage(track);
  const codec = formats[track.codecs || ''] || formats[track.type || ''];
  const matches = specs.filter(s => language && s.language?.toLowerCase() === language.toLowerCase());
  // ExoPlayer and MediaInfo can enumerate tracks in different orders.
  const spec = matches.length === 1 ? matches[0] : undefined;
  const title = track.title || '';
  const flags = [track.forced || /\bforced\b/i.test(title) ? 'Forced' : '',
    /\bcommentary\b/i.test(title) ? 'Commentary' : '', !audio && /\b(SDH|hearing impaired)\b/i.test(title) ? 'SDH' : ''];
  const parts = [language || (audio ? 'Audio ' : 'Subtitle ') + (index + 1), ...flags];
  if (!audio) {
    parts.push(codec || spec?.format || title.match(/\b(SRT|ASS|SSA|PGS|VobSub|WebVTT)\b/i)?.[0].toUpperCase() || '');
    return parts.filter(Boolean).join(' • ');
  }

  const namedCodec = (name: string) => {
    if (/true[ -]?hd/i.test(name)) return 'TrueHD';
    if (/dts[ .-]*hd.*(?:ma\b|master)/i.test(name)) return 'DTS-HD MA';
    if (/dts[ .-]*hd/i.test(name)) return 'DTS-HD';
    if (/\bdts/i.test(name)) return 'DTS';
    if (/e[ -]?ac[ -]?3|ddp|dd\+|dolby digital plus/i.test(name)) return 'DD+';
    if (/ac[ -]?3|dolby digital|\bdd\b/i.test(name)) return 'DD';
    return name.match(/\b(AAC|FLAC|Opus|PCM|MP3|Vorbis)\b/i)?.[0].toUpperCase() || '';
  };
  const trusted = namedCodec(codec || '') || namedCodec(spec?.codec || '');
  const descriptors = [spec?.codec, title].filter(Boolean).join(' ');
  const authored = namedCodec(descriptors);
  const base = trusted.startsWith('DTS') && authored.startsWith('DTS') && authored.length > trusted.length
    ? authored : trusted || authored;
  const atmos = /atmos/i.test([codec, descriptors].join(' ')) && (!base || ['DD+', 'TrueHD'].includes(base));
  const layout = ({1: '1.0', 2: '2.0', 6: '5.1', 8: '7.1'} as Record<number, string>)[track.channelCount || 0]
    || (track.channelCount && track.channelCount > 0 ? track.channelCount + ' ch' :
      (spec?.channels || title).match(/\b[1-9]\.[01]\b/)?.[0] || spec?.channels);
  const bitrate = track.bitrate && track.bitrate > 0 ? Math.round(track.bitrate / 1000) :
    spec?.bitrateKbps || Number(title.match(/\b(\d+)\s*k(?:bps)?\b/i)?.[1]);
  parts.push([base, atmos && 'Atmos', layout].filter(Boolean).join(' '));
  if (bitrate > 0) parts.push(bitrate + 'k');
  return parts.filter(Boolean).join(' • ');
}
