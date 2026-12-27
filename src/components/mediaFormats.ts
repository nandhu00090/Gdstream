import type {StreamHdrFlags} from '../../hdrRouting';

export type FormatProbe = StreamHdrFlags & {
  resolution?: string; height?: number; hasAtmos?: boolean;
  audioTracks?: {codec?: string; summary?: string; mimeType?: string}[];
};

export const resolutionLabel = /^(?:[48]K|UHD|HD|\d+[pi])$/i;
const digitalPlus = /\b(?:dd\+|ddp|e[ -]?ac[ -]?3|dolby[ -]*digital\s*(?:\+|plus))(?![a-z])/i;

export function dolbyAudio(label: string) {
  return digitalPlus.test(label) || /\b(?:atmos|joc)\b/i.test(label);
}

function formatResolution(name: string, probe?: FormatProbe) {
  const tier = (value?: string) => value?.replace(/_/g, ' ').match(/\b(?:[48]k|uhd|\d{3,4}[pi])\b/i)?.[0];
  const pixels = probe?.resolution?.match(/\d{3,4}\s*[x×]\s*(\d{3,4})/i)?.[1] || probe?.height;
  const raw = tier(probe?.resolution) || (pixels && /^(4320|2160|1080|720|540|480)$/.test(String(pixels)) ? pixels + 'p' : tier(name));
  if (!raw) return '';
  if (/^(4k|uhd|2160p)$/i.test(raw)) return '4K';
  if (/^(8k|4320p)$/i.test(raw)) return '8K';
  return raw.toLowerCase();
}

// Presentation only. Never use filename hints to choose a decoder or an HDR route.
export function mediaFormats(name: string, probe?: FormatProbe) {
  const tags = name.replace(/[._]/g, ' ');
  const audio = [tags, ...(probe?.audioTracks || []).map(t => [t.codec, t.summary, t.mimeType].join(' '))].join(' ').replace(/_/g, ' ');
  const formats: string[] = [];
  const tier = formatResolution(name, probe);
  if (tier) formats.push(tier);
  if (probe?.hasDV ?? /\b(?:dv|dovi|dolby[ -]*vision)\b/i.test(tags)) formats.push('Dolby Vision');
  const plus = probe?.hasHDR10Plus ?? /\bhdr[ -]*10\s*(?:\+|plus\b)/i.test(tags);
  const ten = probe?.hasHDR10 ?? /\bhdr[ -]*10\b/i.test(tags);
  const hlg = probe?.hasHLG ?? /\bhlg\b/i.test(tags);
  if (plus) formats.push('HDR10+');
  else if (ten) formats.push('HDR10');
  else if (hlg) formats.push('HLG');
  else if (probe?.hasHDR ?? /\bhdr\b/i.test(tags)) formats.push('HDR');
  if (probe?.hasAtmos || /\b(?:atmos|joc)\b/i.test(audio)) formats.push('Atmos');
  if (digitalPlus.test(audio)) formats.push('DD+');
  return formats;
}
