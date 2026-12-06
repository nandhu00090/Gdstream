import {mediaInfoKey} from '../../mediaClassification';

export function episodePresentation(name: string, metadataTitle?: string, season = 1, ordinal = 1) {
  const stem = name.split(/[\\/]/).pop()!.replace(/\.(mkv|mp4|ts|m2ts|webm|avi|mov|m4v)$/i, '');
  const episode = /(?:^|[\s._\[-])(?:s(\d{1,3})[ ._-]*e(\d{1,3})|(\d{1,2})x(\d{1,3})|(?:ep(?:isode)?|e)[ ._-]*(\d{1,3}))(?=$|[^0-9])/i.exec(stem);
  const num = Number(episode?.[2] || episode?.[4] || episode?.[5] || ordinal);
  const series = Number(episode?.[1] || episode?.[3] || season);
  const code = 'S' + String(series).padStart(2, '0') + 'E' + String(num).padStart(2, '0');
  const tail = episode ? stem.slice(episode.index + episode[0].length) : '';
  const clean = tail.split(/(?:^|[\s._\[(\-])(?:\d{3,4}[pi]|4k|uhd|hdr(?:10)?|dv|hs|web(?:[- .]?dl|rip)?|blu[- ]?ray|remux|multi|ddp?\d*|dts|aac|x26[45]|h[ .]?26[45]|hevc|amzn|nf|dsnp)(?=$|[^a-z])/i)[0]
    .replace(/[._]/g, ' ').replace(/^[\s\-[\]()]+|[\s\-[\]()]+$/g, '').trim();
  return {code, season: series, episode: num, title: metadataTitle?.trim() || clean || 'Episode ' + num};
}

export function episodeDisplayTitle(name: string, metadataTitle?: string, season = 1, ordinal = 1) {
  const episode = episodePresentation(name, metadataTitle, season, ordinal);
  return episode.code + ' • ' + episode.title;
}

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function episodeTrayTags(season: number, episode: number, airDate?: string, runtime?: number) {
  const tags = ['S' + season + ' E' + String(episode).padStart(2, '0')];
  if (airDate && /^\d{4}-\d{2}-\d{2}$/.test(airDate)) {
    const date = new Date(airDate + 'T00:00:00Z');
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === airDate) {
      tags.push(date.getUTCDate() + ' ' + months[date.getUTCMonth()] + ' ' + date.getUTCFullYear());
    }
  }
  const minutes = Math.round(runtime ?? 0);
  if (Number.isFinite(minutes) && minutes > 0) {
    tags.push(minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h ' + String(minutes % 60).padStart(2, '0') + 'm');
  }
  return tags;
}

export function watchTrayTags(genres?: string[], year?: string) {
  const tags = [...new Set((genres ?? []).map(name => name.trim()).filter(Boolean))].slice(0, 3);
  return tags.length ? tags : year?.trim() ? [year.trim()] : [];
}

function trayQuality(resolution?: string) {
  const label = resolution?.trim();
  if (!label) return undefined;
  if (/^(2160p|4k(?: uhd)?|uhd)$/i.test(label)) return '4K';
  if (/^(4320p|8k)$/i.test(label)) return '8K';
  return /^\d{3,4}[pi]$/i.test(label) ? label.toLowerCase() : undefined;
}

type TrayFile = {name: string; resolution?: string; mediaInfo?: {resolution?: string}; _versions?: TrayFile[]};
type ProbeMap = Record<string, {resolution?: string}>;

export function fileTrayQuality(file: TrayFile, probes: ProbeMap) {
  const probe = file.mediaInfo || probes[mediaInfoKey(file)];
  const fromName = file.name?.replace(/_/g, ' ').match(/\b(?:4k|8k|uhd|\d{3,4}[pi])\b/i)?.[0];
  return trayQuality(probe?.resolution) || trayQuality(file.resolution) || trayQuality(fromName);
}

export function watchTrayQuality(file: TrayFile, episodes: TrayFile[], mediaInfoMap: ProbeMap) {
  let quality: string | undefined;
  let highest = 0;
  for (const edition of [...(file._versions?.length ? file._versions : [file]), ...episodes]) {
    const label = fileTrayQuality(edition, mediaInfoMap);
    const height = label === '4K' ? 2160 : label === '8K' ? 4320 : parseInt(label || '', 10);
    if (height > highest) { quality = label; highest = height; }
  }
  return quality;
}
