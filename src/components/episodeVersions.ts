import {mediaInfoKey, parseMediaFilename} from '../../mediaClassification';
import {episodeIdentity} from './episodeMetadata';
import {fileTrayQuality} from './playerControls';
import {videoMetrics} from './detailMedia';

export type SeasonPreferences = Record<string, string>;
export type EpisodeGroup = {season: number; episode: number; file: any; versions: any[]};
type Probes = Record<string, any>;

export function seasonKey(file: any, season: number, parent: string) {
  const path = file.outerPath || file._parentPath || parent;
  // Loose series share the Drive root. A season folder already identifies its show.
  return JSON.stringify([path, /^\/\d+:\/$/.test(path) ? parseMediaFilename(file.name).searchTitle.toLowerCase() : '', season]);
}

function describe(file: any, probes: Probes) {
  const probe = file.mediaInfo || probes[mediaInfoKey(file)] || {};
  const tier = fileTrayQuality(file, probes) || '';
  const height = tier === '8K' ? 4320 : tier === '4K' ? 2160 : parseInt(tier, 10) || 0;
  const tags = file.name.replace(/\.[^.]+$/, '').replace(/[._]/g, ' ').toLowerCase();
  const source = tags.match(/\b(remux|blu[ -]?ray|bdrip|web[ -]?(?:dl|rip)|hdtv|dvd)\b/)?.[0].replace(/[ -]/g, '');
  const video = tags + ' ' + (file.mediaInfo?.videoCodec || '').toLowerCase();
  const codec = /\bav1\b/.test(video) ? 'av1' : /\b(?:hevc|[hx] ?265)\b/.test(video) ? 'hevc'
    : /\b(?:avc|[hx] ?264)\b/.test(video) ? 'avc' : '';
  const audio = tags.match(/\b(?:ddp|e-?ac-?3|ac3|truehd|dts|aac|multi|dual|hin|eng|tam|tel|mal|tamil|hindi|english|malayalam|telugu)\b/g);
  const group = tags.match(/-([a-z0-9]+)$/)?.[1];
  const {mbps} = videoMetrics(probe);
  // File sizes and bitrates vary between episodes. Use them to order
  // otherwise identical releases, never as a cross-episode identifier.
  const signature = JSON.stringify([fileTrayQuality(file, {}) || tier, source, codec, audio,
    group === 'dl' ? '' : group || '', /\b(?:dv|dovi)\b/.test(tags), /\bhdr/.test(tags)]);
  return {file, signature, height, bitrate: mbps || Number(file.videoBitrateMbps || file.bitrate) || 0,
    size: Number(probe.totalBytes || file.size) || 0, codec: codec === 'av1' ? 3 : codec === 'hevc' ? 2 : codec ? 1 : 0};
}

type Release = ReturnType<typeof describe>;
function compare(a: Release, b: Release) {
  return b.height - a.height || b.bitrate - a.bitrate || b.size - a.size || b.codec - a.codec ||
    a.file.name.localeCompare(b.file.name);
}

// Input belongs to one show. Keep original physical paths for playback,
// history, downloads and probes. Never mutate the cached Drive listing.
export function groupEpisodeVersions(files: any[], show: string, season: number | undefined, path: string,
  preferences: SeasonPreferences, probes: Probes, identities?: ReturnType<typeof episodeIdentity>[]) {
  const groups = new Map<string, {season: number; episode: number; files: Map<string, any>}>();
  for (const [i, file] of files.entries()) {
    const ep = identities ? identities[i] : episodeIdentity(file, show, season, path);
    if (!ep) continue;
    const key = ep.season + ':' + ep.episode;
    let group = groups.get(key);
    if (!group) {
      group = {season: ep.season, episode: ep.episode, files: new Map()};
      groups.set(key, group);
    }
    const physical = JSON.stringify([file._parentPath || path, mediaInfoKey(file)]);
    if (!group.files.has(physical)) group.files.set(physical, file);
  }
  const result: EpisodeGroup[] = [];
  for (const group of groups.values()) {
    const {season: number, episode} = group;
    const releases = Array.from(group.files.values(), file => describe(file, probes)).sort(compare);
    const scope = seasonKey(releases[0].file, number, path);
    const counts = new Map<string, number>();
    const versions = releases.map(({file, signature}) => {
      const rank = counts.get(signature) || 0;
      counts.set(signature, rank + 1);
      return {...file, _seriesSeason: number, _episodeScope: scope, _episodeProfile: signature + ':' + rank};
    });
    const active = versions.find(v => v._episodeProfile === preferences[scope]) || versions[0];
    const file = versions.length > 1 ? {...active, _editionGroup: versions} : active;
    result.push({season: number, episode, versions, file});
  }
  return result.sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function seasonProfiles(groups: EpisodeGroup[], probes: Probes) {
  const profiles = new Map<number, Map<string, any>>();
  for (const {season, versions} of groups) {
    if (versions.length < 2) continue;
    const options = profiles.get(season) || new Map<string, any>();
    for (const file of versions) {
      if (!options.has(file._episodeProfile)) options.set(file._episodeProfile, file);
    }
    profiles.set(season, options);
  }
  const result = new Map<number, any[]>();
  for (const [number, options] of profiles) {
    result.set(number, Array.from(options.values(), file => describe(file, probes)).sort(compare).map(r => r.file));
  }
  return result;
}
