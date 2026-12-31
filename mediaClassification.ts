import {dvProfileFromTag} from './hdrRouting';

export interface ParsedMediaInfo {
  rawName: string;
  cleanTitle: string;
  searchTitle: string;
  year: string;
  yearExplicit: boolean;
  seasonEpisode: string;
  seasonNum: number;
  episodeNum: number;
  resolution: string;
  badges: string[];
  hasDV: boolean;
  dvProfile?: number;
  hasHDR: boolean;
  hasHDR10Plus?: boolean;
  hasHLG?: boolean;
  langCode: string;
  langName: string;
  isFolder: boolean;
}

export interface FolderClassification {
  kind: 'movie' | 'series' | 'collection' | 'folder';
  folderPath: string;
  folderName: string;
  title: string;
  searchTitle: string;
  year: string;
  langCode: string;
  langName: string;
  versions: any[];
  seasons?: number[];
  latestUpload?: number;
  episodes?: any[];
  catalogItems?: any[];
  minSeason: number;
  maxSeason: number;
}

export const TYPO_FIXES: Record<string, string> = {
  'attach on titan': 'Attack on Titan',
};

const VIDEO_EXT_RE = /\.(mkv|mp4|avi|mov|webm|m4v|ts|m2ts|vob|mpg|mpeg|flv|wmv|iso)$/i;
const MEDIA_EXT_STRIP_RE = /\.(mkv|mp4|avi|mov|webm|m4v|ts|m2ts|vob|mpg|mpeg|flv|wmv|zip|rar|iso)$/i;
const EDITION_WORDS_RE = /\b(director'?s?\s*cut|extended(?:\s*cut)?|theatrical(?:\s*cut)?|uncut|unrated|remastered|special\s*edition|imax|proper|repack)\b/gi;
const QUALITY_STRIP_RE = /\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu\s*ray|remux|web\s*dl|webdl|webrip|web|hevc|avc|x264|x265|h\s*264|h\s*265|dv|dovi|dolby\s*vision|hdr10\+?|hdr|atmos|ddp\d*|dd\+?|aac|eac3|ac3|truehd|dts(?:hd)?|multi|dual|org|fhd|tam|tamil|tel|telugu|mal|malayalam|hin|hindi|kan|kannada|eng|english)\b/gi;
const AUXILIARY_SUBFOLDER_RE = /^(?:subs?|subtitles?|sample|extras?|featurettes?|behind[\s._-]*the[\s._-]*scenes|audio|covers?|artwork|scans?)$/i;

// Use the original separators so complete packs, brackets and compact S03E02 names agree.
export function seasonNumbersInName(name: string): number[] {
  const seasons = new Set<number>();
  const text = name.replace(/[._]/g, ' ');
  const marker = /\b(?:season[\s-]*|s)(\d{1,2})(?:\s*(?:[-–—]|to)\s*(?:season[\s-]*|s)?(\d{1,2}))?(?=\b|e\d)/gi;
  for (const match of text.matchAll(marker)) {
    const first = Number(match[1]), last = Number(match[2] ?? match[1]);
    for (let n = Math.min(first, last); n <= Math.max(first, last); n++) seasons.add(n);
  }
  const episode = text.match(/\b(\d{1,2})x\d{1,3}\b/i);
  if (episode) seasons.add(Number(episode[1]));
  return [...seasons];
}

export function formatOwnedSeasons(seasons: number[]): string {
  const numbers = [...new Set(seasons)].sort((a, b) => a - b);
  const label = (n: number) => 'S' + String(n).padStart(2, '0');
  const ranges: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    const first = numbers[i];
    while (numbers[i + 1] === numbers[i] + 1) i++;
    ranges.push(first === numbers[i] ? label(first) : label(first) + '-' + label(numbers[i]));
  }
  return ranges.join(', ');
}

export const extractSeasonNumberFromFolder = (name: string): number | null => {
  const numbers = seasonNumbersInName(name);
  return numbers.length === 1 ? numbers[0] : null;
};

export const hasEpisodeMarker = (name: string): boolean => {
  const cleaned = String(name || '')
    .replace(MEDIA_EXT_STRIP_RE, '')
    .replace(/[._[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return false;
  return (
    /\bS\d{1,2}\s*E\d{1,3}\b/i.test(cleaned) ||
    /\bE\d{1,3}\b/i.test(cleaned) ||
    /\bEp\s*\d{1,3}\b/i.test(cleaned) ||
    /\bEpisode\s*\d{1,3}\b/i.test(cleaned) ||
    /\bSeason\s*\d{1,2}\b/i.test(cleaned) ||
    /\b\d{1,2}x\d{1,3}\b/i.test(cleaned)
  );
};

export const hasExplicitSeriesFolderMarker = (name: string): boolean => {
  const cleaned = String(name || '')
    .replace(/[._[\]()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return false;
  return (
    /\b(?:Season\s*\d{1,2}|S\d{1,2}(?:\s*[-–]\s*S?\d{1,2})?)\b/i.test(cleaned) ||
    /\b(?:Complete\s+Series|Web\s*Series|TV\s*Series|Mini[\s-]?Series)\b/i.test(cleaned) ||
    hasEpisodeMarker(name)
  );
};

export const parseMediaFilename = (name: string, isFolder = false, fallbackModifiedTime?: string): ParsedMediaInfo => {
  const withoutExt = isFolder ? name : name.replace(MEDIA_EXT_STRIP_RE, '');
  const normalized = withoutExt
    .replace(/[._]+/g, ' ')
    .replace(/\[((?:19|20)\d{2})\]/g, ' $1 ').replace(/\[.*?\]/g, ' ')
    .replace(/\((?!19\d{2}|20\d{2}).*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let resolution = '';
  if (/\b(2160p|4k|uhd)\b/i.test(normalized)) resolution = '4K';
  else if (/\b1080p\b/i.test(normalized)) resolution = '1080p';
  else if (/\b720p\b/i.test(normalized)) resolution = '720p';
  else if (/\b480p\b/i.test(normalized)) resolution = '480p';

  const formatTags = withoutExt.replace(/[._]+/g, ' ');
  const hasHDR10Plus = /\bHDR10(?:\+|\s*Plus\b)/i.test(formatTags);
  const hasHLG = /\bHLG\b/i.test(formatTags);
  const dvProfile = dvProfileFromTag(withoutExt);
  const hasDV = dvProfile !== undefined || /\b(dv|dovi|dolby\s*vision)\b/i.test(formatTags);
  const hasHDR = hasHDR10Plus || /\b(hdr|hdr10)\b/i.test(formatTags);

  let langCode = '';
  let langName = '';
  if (/\b(tam|tamil)\b/i.test(normalized)) { langCode = 'ta'; langName = 'Tamil'; }
  else if (/\b(mal|malayalam)\b/i.test(normalized)) { langCode = 'ml'; langName = 'Malayalam'; }
  else if (/\b(tel|telugu)\b/i.test(normalized)) { langCode = 'te'; langName = 'Telugu'; }
  else if (/\b(hin|hindi)\b/i.test(normalized)) { langCode = 'hi'; langName = 'Hindi'; }
  else if (/\b(kan|kannada)\b/i.test(normalized)) { langCode = 'kn'; langName = 'Kannada'; }
  else if (/\b(kor|korean)\b/i.test(normalized)) { langCode = 'ko'; langName = 'Korean'; }

  const badges: string[] = [];
  if (/\b(atmos)\b/i.test(normalized)) badges.push('Atmos');
  if (hasDV) badges.push('DV');
  if (hasHDR) badges.push('HDR');
  if (/\b(remux)\b/i.test(normalized)) badges.push('REMUX');
  else if (/\b(bluray|blu-ray)\b/i.test(normalized)) badges.push('BluRay');
  else if (/\b(web-dl|webdl|web\s*dl|webrip)\b/i.test(normalized)) badges.push('WEB-DL');
  if (/\b(h\s*265|x265|hevc)\b/i.test(normalized)) badges.push('HEVC');
  if (/\b(multi|dual)\b/i.test(normalized)) badges.push('Multi Audio');
  else if (langName) badges.push(langName);

  const seasonNum = seasonNumbersInName(withoutExt)[0] ?? 0;
  let episodeNum = 0;
  const eMatch = normalized.match(/\b(?:S\d{1,2}\s*E|E|Ep\s*|Episode\s*|\d{1,2}x)(\d{1,3})\b/i);
  if (eMatch && !isFolder) episodeNum = parseInt(eMatch[1], 10);

  const seMatch = normalized.match(/\b(S\d{1,2}(?:\s*E\d{1,3})?|E\d{1,3}|Ep\s*\d{1,3}|Episode\s*\d{1,3}|Season\s*\d{1,2}|\d{1,2}x\d{1,3})\b/i);
  let seasonEpisode = seMatch ? seMatch[1].replace(/\s+/g, '').toUpperCase() : '';
  if (isFolder) {
    seasonEpisode = seasonNum > 0 ? `S${seasonNum < 10 ? `0${seasonNum}` : seasonNum}` : '';
  }

  const cutPattern = /\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|remux|web-dl|webdl|webrip|web|amzn|nf|snxt|sonyliv|jiohotstar|zee5|aha|it|hdtv|ddp\d|dd[+]|\bddp\b|aac|eac3|ac3|truehd|dts|dtshd|hevc|avc|x264|x265|h\s*264|h\s*265|multi|dual|org|fhd|jpn|kor|tam|tel|mal|hin|kan|eng|esub|esubs|msub|msubs|subs|sub|uncut|remastered|imax)\b/i;
  const cutMatch = normalized.match(cutPattern);
  const yearMatches = Array.from(normalized.matchAll(/(?:^|[\s(\-–—])((?:19|20)\d{2})(?=[\s)\-–—]|$)/g));
  const yearsBeforeTech = cutMatch?.index !== undefined
    ? yearMatches.filter(m => (m.index ?? 0) < cutMatch.index!)
    : yearMatches;
  const yearPool = yearsBeforeTech.length > 0 ? yearsBeforeTech : yearMatches;
  const yearMatch = yearPool.length > 0 ? yearPool[yearPool.length - 1] : null;
  const parsedYear = yearMatch ? yearMatch[1] : '';
  const fallbackYearMatch = !parsedYear && fallbackModifiedTime ? String(fallbackModifiedTime).match(/^((?:19|20)\d{2})/) : null;
  const year = parsedYear || (fallbackYearMatch ? fallbackYearMatch[1] : '');
  const yearExplicit = Boolean(parsedYear);

  let titlePart = normalized;
  if (seMatch && seMatch.index !== undefined && seMatch.index > 1) titlePart = titlePart.slice(0, seMatch.index);
  if (yearMatch && yearMatch.index !== undefined && yearMatch.index >= 1) {
    const beforeYear = normalized.slice(0, yearMatch.index);
    if (beforeYear.replace(/[-–—:([{\s]+$/, '').trim().length >= 1 && beforeYear.length < titlePart.length) {
      titlePart = beforeYear;
    }
  }
  const titleCutMatch = titlePart.match(cutPattern);
  if (titleCutMatch && titleCutMatch.index !== undefined && titleCutMatch.index > 1) titlePart = titlePart.slice(0, titleCutMatch.index);

  titlePart = titlePart
    .replace(/\((?:19|20)\d{2}\)/g, '')
    .replace(/\b(movie|jpn|kor|tam|mal|tel|hin|eng|tamil|malayalam|telugu|hindi|kannada|english|japanese|korean)\b$/gi, '')
    .replace(/[-–—:([{\s]+$/, '')
    .trim();

  const cleanTitle = titlePart || normalized.slice(0, 40);
  const searchTitle = TYPO_FIXES[cleanTitle.toLowerCase()] || cleanTitle;

  return {
    rawName: name, cleanTitle, searchTitle, year, yearExplicit, seasonEpisode,
    seasonNum, episodeNum, resolution, badges: badges.slice(0, 4),
    hasDV, dvProfile, hasHDR, hasHDR10Plus, hasHLG, langCode, langName, isFolder,
  };
};

export const isVideoFileItem = (file: any): boolean => {
  if (!file || file.mimeType?.includes('folder')) return false;
  const name = String(file.name || '');
  return VIDEO_EXT_RE.test(name) || String(file.mimeType || '').startsWith('video/');
};

export const isAmbiguousDriveFolder = (item: any): boolean =>
  Boolean(item && !item.isZipEntry && item.mimeType?.includes('folder') && !hasExplicitSeriesFolderMarker(String(item.name || '')));

export const isSeriesContainerItem = (item: any, classified?: FolderClassification): boolean => {
  if (!item || item.isZipEntry) return false;
  if (item.mimeType?.includes('folder')) {
    if (classified) return classified.kind === 'series';
    if (item.type === 'series' || item.metadata?.mediaType === 'tv') return true;
    return hasExplicitSeriesFolderMarker(String(item.name || ''));
  }
  const n = String(item.name || '');
  if (/\.(zip|rar)$/i.test(n)) return hasExplicitSeriesFolderMarker(n);
  return false;
};

const qualityScore = (name: string): number => {
  const n = String(name || '').toUpperCase();
  let score = 0;
  if (/\b(2160P|4K|UHD)\b/.test(n)) score += 400;
  else if (/\b1080P\b/.test(n)) score += 300;
  else if (/\b720P\b/.test(n)) score += 200;
  else if (/\b480P\b/.test(n)) score += 100;
  if (/\bREMUX\b/.test(n)) score += 40;
  else if (/\b(BLURAY|BLU-RAY|BD25|BD50|BD66|BD100)\b/.test(n)) score += 30;
  else if (/\b(WEB-DL|WEBDL|WEB\s*DL)\b/.test(n)) score += 20;
  else if (/\bWEBRIP\b/.test(n)) score += 10;
  if (/\b(DV|DOVI|DOLBY\s*VISION)\b/.test(n)) score += 8;
  if (/\b(HDR10\+|HDR10|HDR)\b/.test(n)) score += 4;
  return score;
};

export const sortMovieVersionsByQuality = <T extends { name?: string }>(versions: T[]): T[] =>
  [...versions].sort((a, b) => qualityScore(String(b?.name || '')) - qualityScore(String(a?.name || '')));

const RESOLUTION_RANK: Record<string, number> = { '4K': 4, '1080p': 3, '720p': 2, '480p': 1 };

// Separate equal member names in different archives while keeping existing direct-file and ISO keys.
export function mediaInfoKey(file: any): string {
  if (file?.isZipEntry && /^(zip|rar)$/i.test(file.archiveFormat) && file.outerPath)
    return JSON.stringify([file.outerPath, file.archiveEntryPath || file.innerName || file.name, file.size]);
  return file?.name || '';
}

export const highestResolutionLabel = (item: any, mediaInfoMap: Record<string, any> = {}): string => {
  const candidates = Array.isArray(item?._versions) && item._versions.length > 0 ? item._versions : [item];
  let best = '';
  let bestRank = 0;
  for (const v of candidates) {
    if (!v?.name) continue;
    const mi = v.mediaInfo ?? mediaInfoMap[mediaInfoKey(v)];
    const res = mi?.resolution || parseMediaFilename(String(v.name), false).resolution;
    const rank = RESOLUTION_RANK[res] || 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = res;
    }
  }
  return best;
};

const normalizeComparisonTitle = (raw: string): string =>
  raw
    .replace(EDITION_WORDS_RE, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const isQualityOnlyTitle = (title: string): boolean => {
  const cleaned = title.replace(/[-–—\s]+/g, ' ').replace(QUALITY_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length === 0;
};

export const classifyFolderContents = (
  folderName: string,
  subFiles: any[],
  folderPath: string,
  knownSeries = false,
): FolderClassification => {
  const folderInfo = parseMediaFilename(folderName, false);
  const folderBase = normalizeComparisonTitle(folderInfo.cleanTitle);
  const subFolders = subFiles.filter(f => f?.mimeType?.includes('folder'));
  const significantSubFolders = subFolders.filter(sf => !AUXILIARY_SUBFOLDER_RE.test(String(sf.name || '').trim()));
  const rawVideos = subFiles.filter(f => isVideoFileItem(f) || (!f.mimeType?.includes('folder') && /\.(zip|rar)$/i.test(f.name)));
  const nonSampleVideos = rawVideos.filter(f => !/\b(sample|trailer)\b/i.test(String(f.name || '')));
  const videos = nonSampleVideos.length > 0 ? nonSampleVideos : rawVideos;

  const seasonEntries = [...significantSubFolders, ...videos, ...subFiles.filter(f =>
    !f.mimeType?.includes('folder') && /\.(zip|rar)$/i.test(String(f.name || '')))];
  const seasonNumbers = seasonEntries.flatMap(entry => seasonNumbersInName(String(entry.name || '')));

  const folderExplicitSeries = hasExplicitSeriesFolderMarker(folderName);
  const subFolderExplicitSeries = subFolders.some(sf => hasExplicitSeriesFolderMarker(String(sf.name || '')));
  const videoHasEpisode = videos.some(v => hasEpisodeMarker(String(v.name || '')));
  const firstShow = videos[0]?.metadata;
  const sameResolvedShow = firstShow?.mediaType === 'tv' && !!firstShow.tmdbId && videos.every(file =>
    file.metadata?.mediaType === 'tv' && file.metadata.tmdbId === firstShow.tmdbId);

  const buildSeriesResult = (): FolderClassification => {
    const seasons = [...new Set(seasonNumbers.length ? seasonNumbers : seasonNumbersInName(folderName))].sort((a, b) => a - b);
    return {
      kind: 'series',
      folderPath,
      folderName,
      title: folderInfo.cleanTitle,
      searchTitle: folderInfo.searchTitle,
      year: folderInfo.year,
      langCode: folderInfo.langCode,
      langName: folderInfo.langName,
      versions: [],
      seasons,
      minSeason: seasons[0] ?? 0,
      maxSeason: seasons[seasons.length - 1] ?? 0,
    };
  };

  if (knownSeries || sameResolvedShow || folderExplicitSeries || subFolderExplicitSeries || seasonNumbers.length > 0 || videoHasEpisode) {
    return buildSeriesResult();
  }

  if (videos.length === 0) {
    return {
      kind: 'folder',
      folderPath,
      folderName,
      title: folderInfo.cleanTitle,
      searchTitle: folderInfo.searchTitle,
      year: folderInfo.year,
      langCode: folderInfo.langCode,
      langName: folderInfo.langName,
      versions: [],
      minSeason: 0,
      maxSeason: 0,
    };
  }

  const parsedVideos = videos.map(v => ({
    file: v,
    info: parseMediaFilename(String(v.name || ''), false),
  }));

  const videoTitleBases = parsedVideos.map(({ info }) =>
    isQualityOnlyTitle(info.cleanTitle) ? folderBase : normalizeComparisonTitle(info.cleanTitle),
  );
  const nonEmptyBases = videoTitleBases.filter(Boolean);
  const uniqueBases = Array.from(new Set(nonEmptyBases));
  const uniqueYears = Array.from(new Set(parsedVideos.map(({ info }) => info.year).filter(Boolean)));

  const ids = videos.map(v => v.metadata?.tmdbId || v.tmdbId);
  const movieIds = new Set(ids.filter(Boolean));
  const sameTmdbMovie = movieIds.size === 1 && ids.every(Boolean);
  const sameTitleGroup = movieIds.size <= 1 && uniqueBases.length <= 1;

  if (videos.length === 1 && significantSubFolders.length === 0) {
    const only = parsedVideos[0].info;
    return {
      kind: 'movie',
      folderPath,
      folderName,
      title: folderInfo.cleanTitle,
      searchTitle: folderInfo.searchTitle,
      year: folderInfo.year || only.year,
      langCode: folderInfo.langCode || only.langCode,
      langName: folderInfo.langName || only.langName,
      versions: videos.map(v => ({
        ...v,
        _parentPath: folderPath,
        _folderName: folderName,
        _folderYear: folderInfo.year || only.year,
        _folderLangCode: folderInfo.langCode || only.langCode,
      })),
      minSeason: 0,
      maxSeason: 0,
    };
  }

  if (videos.length >= 2 && (sameTmdbMovie || (sameTitleGroup && uniqueYears.length <= 1)) && significantSubFolders.length === 0) {
    const inferredYear = folderInfo.year || uniqueYears[0] || '';
    const langMatch = parsedVideos.find(({ info }) => Boolean(info.langCode))?.info;
    const inferredLangCode = folderInfo.langCode || langMatch?.langCode || '';
    const inferredLangName = folderInfo.langName || langMatch?.langName || '';
    const sortedVersions = sortMovieVersionsByQuality(videos).map(v => ({
      ...v,
      _parentPath: folderPath,
      _folderName: folderName,
      _folderYear: inferredYear,
      _folderLangCode: inferredLangCode,
    }));
    return {
      kind: 'movie',
      folderPath,
      folderName,
      title: folderInfo.cleanTitle,
      searchTitle: folderInfo.searchTitle,
      year: inferredYear,
      langCode: inferredLangCode,
      langName: inferredLangName,
      versions: sortedVersions,
      minSeason: 0,
      maxSeason: 0,
    };
  }

  // Some shows use numbered filenames like "01 - Pilot" without an SxxExx marker.
  if (!significantSubFolders.length && uniqueYears.length <= 1 && !movieIds.size &&
      videos.every(file => /^\s*\d{1,3}\s*[-._ ]+\D/.test(file.name))) return buildSeriesResult();

  return {
    kind: significantSubFolders.length ? 'folder' : 'collection',
    folderPath,
    folderName,
    title: folderInfo.cleanTitle,
    searchTitle: folderInfo.searchTitle,
    year: folderInfo.year,
    langCode: folderInfo.langCode,
    langName: folderInfo.langName,
    versions: [],
    minSeason: 0,
    maxSeason: 0,
  };
};

export const metadataCacheKey = (info: ParsedMediaInfo): string => {
  const isTv = Boolean(info.seasonEpisode || info.seasonNum > 0 || info.isFolder);
  const ver = /\.m2ts$/i.test(info.rawName) ? 'v9' : 'v8';
  const base = `${info.searchTitle.toLowerCase()}_${info.year}_${info.langCode}`;
  return isTv ? `meta_tv_${ver}_${base}` : `meta_${ver}_${base}`;
};

export const legacyMetadataCacheKeys = (info: ParsedMediaInfo): string[] => {
  const base = `${info.searchTitle.toLowerCase()}_${info.year}_${info.langCode}`;
  const keys = [
    `meta_tv_v8_${base}`,
    `meta_tv_v9_${base}`,
  ];
  const rawYears = Array.from(String(info.rawName || '').replace(/[._]+/g, ' ').matchAll(/(?:^|[\s(\-–—])((?:19|20)\d{2})(?=[\s)\-–—]|$)/g)).map(m => m[1]);
  if (rawYears.length >= 2) {
    keys.push(`meta_v8_${rawYears.slice(0, 2).join(' ')}_${rawYears[0]}_${info.langCode}`);
  }
  return keys;
};

const TWO_YEARS_RE = /\b(?:19|20)\d{2}\b.*\b(?:19|20)\d{2}\b/;

export const isStaleMovieCache = (cached: any, info: ParsedMediaInfo): boolean => {
  if (!cached || info.isFolder || info.seasonEpisode || info.seasonNum > 0) return false;
  if (cached.mediaType === 'tv') return true;
  if (!info.yearExplicit) return false;
  const infoYear = info.year ? parseInt(info.year, 10) : 0;
  const cachedYear = cached.year ? parseInt(String(cached.year).slice(0, 4), 10) : 0;
  return infoYear > 0 && cachedYear > 0 && Math.abs(cachedYear - infoYear) > 2;
};

export const isUsableCachedMetadata = (cached: any, info: ParsedMediaInfo): boolean => {
  if (!cached || typeof cached !== 'object') return false;
  if (!cached.poster && !(Number.isSafeInteger(cached.tmdbId) && cached.tmdbId > 0)) return false;
  if (isStaleMovieCache(cached, info)) return false;
  if (info.isFolder || info.seasonEpisode || info.seasonNum) {
    if (cached.mediaType === 'movie' || cached.media_type === 'movie') return false;
    // Legacy IMDb suggestions could have been labelled TV solely by the caller.
    if (!cached.tmdbId && info.yearExplicit && cached.year && Math.abs(Number(cached.year) - Number(info.year)) > 1) return false;
  }
  if (TWO_YEARS_RE.test(String(cached.title || '')) || TWO_YEARS_RE.test(info.searchTitle)) return false;
  return true;
};

// A season subtitle can carry the season's year rather than the show's first air year.
export function subtitleBase(title: string) {
  return title.trim().match(/^(.+?)(?:\s*:\s*|\s*[-–—]\s+).+$/)?.[1].trim();
}

function withoutInitials(base: string) {
  // International listings sometimes omit a leading pair of initials (C.B. Strike → Strike).
  return base.replace(/^(?:[A-Za-z][.\s]+){2,}(?=[A-Za-z]{4})/, '');
}

export const buildTvSearchQueries = (searchTitle: string): string[] => {
  const trimmed = String(searchTitle || '').trim();
  if (!trimmed) return [];
  const queries: string[] = [];
  const push = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && !queries.some(x => x.toLowerCase() === clean.toLowerCase())) {
      queries.push(clean);
    }
  };
  const dotInitials = (q: string) =>
    q.replace(/\b([A-Za-z](?:\s+[A-Za-z])+)\b/g, m => m.split(/\s+/).map(ch => `${ch}.`).join(''));
  const joinInitials = (q: string) =>
    q.replace(/\b([A-Za-z](?:\s+[A-Za-z])+)\b/g, m => m.split(/\s+/).join(''));

  push(trimmed);
  const base = subtitleBase(trimmed);
  if (base && base.length >= 2) {
    push(base);
    push(dotInitials(base));
    push(joinInitials(base));
    push(withoutInitials(base));
  }
  push(dotInitials(trimmed));
  push(joinInitials(trimmed));
  if (/[:–—-]/.test(trimmed)) {
    push(trimmed.replace(/[:–—-]+/g, ' '));
  }
  return queries;
};

const sequelNumbers: Record<string, string> = {ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10'};

function sequelSearchTitle(title: string) {
  return title.normalize('NFKC').trim()
    .replace(/[०-९০-৯௦-௯౦-౯೦-೯൦-൯]/g, digit => {
      const zero = ['०', '০', '௦', '౦', '೦', '൦'].find(z => digit >= z && digit.charCodeAt(0) - z.charCodeAt(0) < 10)!;
      return String(digit.charCodeAt(0) - zero.charCodeAt(0));
    })
    .replace(/\s+(ii|iii)\b/gi, (_, n: string) => ' ' + sequelNumbers[n.toLowerCase()])
    .replace(/([\p{L}])(\d+)$/u, '$1 $2')
    .replace(/\s+(?:part\s+)?(ii|iii|iv|v|vi|vii|viii|ix|x|\d+)$/i, (_, n: string) => ' ' + (sequelNumbers[n.toLowerCase()] || n));
}

const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const numberPattern = new RegExp('\\b(?:' + numberWords.join('|') + ')\\b', 'gi');

function numberedTitle(title: string) {
  return title.replace(numberPattern, word => String(numberWords.indexOf(word.toLowerCase())));
}

export function sequelSearchQueries(title: string) {
  const spaced = sequelSearchTitle(title);
  const roman = spaced.replace(/ (\d+)\b/g, (suffix, n: string) => {
    const numeral = Object.keys(sequelNumbers).find(key => sequelNumbers[key] === n);
    return numeral ? ' ' + numeral.toUpperCase() : suffix;
  });
  return [title, spaced, roman, numberedTitle(title)];
}

export function titleIdentity(title: string) {
  return sequelSearchTitle(title).toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

export function validTmdbId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function rankTmdbMatches(results: any[], kind: 'movie' | 'tv', title: string, year: string, lang: string) {
  const forms = kind === 'tv' ? [title, ...buildTvSearchQueries(title)] : [title];
  const variants = forms.map(titleIdentity).filter(Boolean);
  const numbers = forms.map(name => titleIdentity(numberedTitle(name))).filter(Boolean);
  const base = subtitleBase(title);
  const parent = kind === 'tv' ? base : undefined;
  const root = base && titleIdentity(numberedTitle(base));
  const parents = parent ? [parent, withoutInitials(parent)].map(titleIdentity) : [];
  const targetYear = Number(year);
  let ranked = results.flatMap(hit => {
    if (!validTmdbId(hit?.id) || (hit.media_type && hit.media_type !== kind)) return [];
    const labels = [hit.title, hit.original_title, hit.name, hit.original_name].filter(Boolean);
    const names = labels.map(titleIdentity);
    let variant = variants.findIndex(v => names.includes(v));
    if (variant < 0) {
      const numbered = labels.map(name => titleIdentity(numberedTitle(name)));
      if (numbers.some(v => numbered.includes(v))) variant = variants.length;
    }
    if (variant < 0 && kind === 'movie') {
      // Compare the whole base, not an arbitrary string prefix. Keep sequel
      // numbers on the base so "Vaazha II" cannot resolve to "Vaazha".
      const roots = labels.map(label => titleIdentity(numberedTitle(subtitleBase(label) || '')));
      if (numbers.some(n => n.length >= 4 && roots.includes(n)) ||
          (root && root.length >= 4 && labels.some(label => titleIdentity(numberedTitle(label)) === root))) variant = variants.length + 1;
    }
    if (variant < 0) return [];
    const actual = Number((hit.release_date || hit.first_air_date || '').slice(0, 4));
    const distance = targetYear && actual ? Math.abs(targetYear - actual) : 0;
    if (distance > 1 && !(actual < targetYear && parents.some(name => names.includes(name)))) return [];
    return [{hit, variant, seasonYear: distance > 1, distance: targetYear && !actual ? 2 : distance}];
  });
  // A later season year cannot disambiguate multiple series with the same name.
  if (parent && new Set(ranked.map(row => row.hit.id)).size > 1) {
    ranked = ranked.filter(row => !row.seasonYear);
  }
  ranked.sort((a, b) => a.variant - b.variant || a.distance - b.distance ||
    (lang && lang !== 'unknown' ? Number(b.hit.original_language === lang) - Number(a.hit.original_language === lang) : 0) ||
    (b.hit.popularity || 0) - (a.hit.popularity || 0) || a.hit.id - b.hit.id);
  return ranked.map(row => row.hit);
}

export const selectBestTmdbTvMatch = (results: any[], title: string, year: string, yearExplicit: boolean, lang = '') =>
  rankTmdbMatches(results, 'tv', title, yearExplicit ? year : '', lang)[0] || null;

export const selectBestTmdbMovieMatch = (results: any[], title: string, year: string, lang = '') =>
  rankTmdbMatches(results, 'movie', title, year, lang)[0] || null;

export interface ProcessCatalogOptions {
  rawList: any[];
  isEpFolder: boolean;
  searchQuery: string;
  activeCategory: string;
  sortBy: 'newest' | 'az';
  folderClassifications: Record<string, FolderClassification>;
  getFolderPath: (item: any) => string;
  mediaInfoMap?: Record<string, any>;
  metadataMap?: Record<string, {tmdbId?: number; mediaType?: string}>;
  watchlist?: Record<string, boolean>;
  collectionTitles?: ReadonlyMap<string, string>;
  collectionFilter?: ReadonlySet<string>;
  dolbyVisionOnly?: boolean;
}

// A catalog snapshot can outlive a repaired title. The live identity drives edition grouping as well as the Hero.
export function catalogTmdbId(item: any, map: Record<string, {tmdbId?: number; mediaType?: string}>, kind: 'movie' | 'tv') {
  const named = !item._folderName || !isQualityOnlyTitle(parseMediaFilename(item.name).cleanTitle);
  const sources = [map[item._folderName], named && map[item.name], item.metadata];
  return sources.find(row => row?.tmdbId && (!row.mediaType || row.mediaType === kind))?.tmdbId || item.tmdbId;
}

export function prepareCatalogItems({
  rawList, isEpFolder, folderClassifications, getFolderPath, metadataMap = {},
}: Pick<ProcessCatalogOptions, 'rawList' | 'isEpFolder' | 'folderClassifications' | 'getFolderPath' | 'metadataMap'>) {
  const resolveEntry = (file: any) => {
    const classified = file?.mimeType?.includes('folder') ? folderClassifications[getFolderPath(file)] : undefined;
    const isSeriesItem = isSeriesContainerItem(file, classified);
    const isCollectionFolder = Boolean(file?.mimeType?.includes('folder') && (classified?.kind === 'collection' || classified?.kind === 'folder'));
    const isMovieFolder = Boolean(
      file?._movieFolder || (file?.mimeType?.includes('folder') && classified?.kind === 'movie' && classified.versions.length > 0),
    );
    const isPendingAmbiguous = Boolean(file?.mimeType?.includes('folder') && !classified && isAmbiguousDriveFolder(file));

    if (isMovieFolder && classified && classified.versions.length > 0) {
      const orderedVersions = sortMovieVersionsByQuality(classified.versions);
      const primary = orderedVersions[0];
      const primaryInfo = parseMediaFilename(String(primary.name || file.name), false);
      const info: ParsedMediaInfo = {
        ...primaryInfo,
        cleanTitle: primaryInfo.cleanTitle || classified.title,
        searchTitle: primaryInfo.searchTitle || classified.searchTitle,
        year: primaryInfo.year || classified.year,
        langCode: primaryInfo.langCode || classified.langCode,
        langName: primaryInfo.langName || classified.langName,
        isFolder: false,
      };
      const promotedItem = {
        ...primary,
        createdTime: primary.createdTime || file.createdTime,
        modifiedTime: primary.modifiedTime || file.modifiedTime,
        _uploadParent: {createdTime: file.createdTime, modifiedTime: file.modifiedTime, uploadedAt: file.uploadedAt, date: file.date},
        _movieFolder: true,
        _folderName: file.name,
        _folderId: file.id,
        _folderPath: classified.folderPath,
        _folderYear: classified.year,
        _folderLangCode: classified.langCode,
        _folderLangName: classified.langName,
        _versions: orderedVersions,
        versions: orderedVersions,
        files: orderedVersions,
      };
      return {
        item: promotedItem,
        rawName: String(file.name || ''),
        classified,
        isSeriesItem: false,
        isCollectionFolder: false,
        isMovieFolder: true,
        isPendingAmbiguous: false,
        info,
        versions: orderedVersions,
      };
    }

    const rawInfo = parseMediaFilename(String(file?.name || ''), isSeriesItem);
    return {
      item: file,
      rawName: String(file?.name || ''),
      classified,
      isSeriesItem,
      isCollectionFolder,
      isMovieFolder: Boolean(file?._movieFolder),
      isPendingAmbiguous,
      info: rawInfo,
      versions: Array.isArray(file?._versions) ? (file._versions as any[]) : undefined,
    };
  };

  const resolvedEntries = rawList.map((file, originalIndex) => ({
    ...resolveEntry(file),
    originalIndex,
  }));

  // Resolve identities before filtering so searching for a single format still offers every edition.
  type Entry = typeof resolvedEntries[number];
  const movieIdentity = (entry: Entry) => {
    if (isEpFolder || entry.isSeriesItem || entry.isCollectionFolder || entry.isPendingAmbiguous ||
        entry.info.seasonEpisode || !(isVideoFileItem(entry.item) || /\.(zip|rar)$/i.test(entry.item.name))) return null;
    const id = catalogTmdbId(entry.item, metadataMap, 'movie');
    const title = normalizeComparisonTitle(entry.item._folderName && isQualityOnlyTitle(entry.info.searchTitle)
      ? parseMediaFilename(entry.item._folderName, true).searchTitle : entry.info.searchTitle);
    return {id, fallback: title + '|' + (entry.info.year || entry.item._folderYear || '')};
  };
  const identities = resolvedEntries.map(movieIdentity);
  const known = new Map<string, Set<number>>();
  for (const identity of identities) {
    if (!identity?.id) continue;
    const ids = known.get(identity.fallback) || new Set<number>();
    ids.add(identity.id);
    known.set(identity.fallback, ids);
  }
  const groups = new Map<string, Entry>();
  const catalog: Entry[] = [];
  for (const entry of resolvedEntries) {
    const identity = identities[entry.originalIndex];
    if (!identity) {
      catalog.push(entry);
      continue;
    }
    const ids = known.get(identity.fallback);
    const id = identity.id || (ids?.size === 1 && ids.values().next().value);
    const key = id ? 'tmdb:' + id : 'name:' + identity.fallback;
    const group = groups.get(key);
    if (!group) {
      const first = {...entry, versions: [...(entry.versions || [entry.item])]};
      catalog.push(first);
      groups.set(key, first);
      continue;
    }
    for (const file of entry.versions || [entry.item]) {
      if (!group.versions!.some(v => v.name === file.name && v._parentPath === file._parentPath && v.id === file.id)) {
        group.versions!.push(file);
      }
    }
    if (entry.isMovieFolder && !group.isMovieFolder) Object.assign(group, {...entry, versions: group.versions});
  }
  for (const entry of groups.values()) {
    if (!entry.versions || entry.versions.length < 2) continue;
    const versions = sortMovieVersionsByQuality(entry.versions);
    entry.versions = versions;
    const primary = entry.isMovieFolder ? entry.item : versions[0];
    entry.item = {...primary, _versions: versions, versions, files: versions};
  }

  return catalog.map(entry => ({
    ...entry,
    modMs: Math.max(Date.parse(entry.item?.modifiedTime) || 0, ...(entry.versions || []).map(v => Date.parse(v.modifiedTime) || 0)),
  }));
}

export function selectCatalogItems(catalog: ReturnType<typeof prepareCatalogItems>, {
  isEpFolder, searchQuery, activeCategory, sortBy, mediaInfoMap = {}, watchlist = {}, collectionTitles, collectionFilter, dolbyVisionOnly,
}: Pick<ProcessCatalogOptions, 'isEpFolder' | 'searchQuery' | 'activeCategory' | 'sortBy' | 'mediaInfoMap' | 'watchlist' | 'collectionTitles' | 'collectionFilter' | 'dolbyVisionOnly'>) {
  const q = searchQuery.trim().toLowerCase();
  const queryWords = q.split(/\s+/).filter(Boolean);
  const indexed = catalog.filter((entry) => {
    const { item, rawName, isSeriesItem, isCollectionFolder, isPendingAmbiguous, info, versions } = entry;
    const realMi = item.mediaInfo ?? mediaInfoMap[mediaInfoKey(item)];

    if (q) {
      const titleLower = info.cleanTitle.toLowerCase();
      const titleWords = titleLower.split(/\s+/);
      const folderTitleLower = rawName.toLowerCase();
      const versionMatch = Boolean(versions?.some((v: any) => String(v?.name || '').toLowerCase().includes(q)));
      const matchesSearch =
        titleLower.includes(q) ||
        folderTitleLower.includes(q) ||
        (!isSeriesItem && (entry.classified?.kind === 'collection' || isPendingAmbiguous) && collectionTitles?.get(rawName)?.toLowerCase().includes(q)) ||
        queryWords.every(qw => titleWords.some(tw => tw.startsWith(qw))) ||
        info.year.toLowerCase().startsWith(q) ||
        info.langName.toLowerCase().includes(q) ||
        info.seasonEpisode.toLowerCase().includes(q) ||
        versionMatch;
      if (!matchesSearch) return false;
    }

    if (collectionFilter && !collectionFilter.has(rawName)) return false;
    if (dolbyVisionOnly || activeCategory === 'dv') {
      const hasDV = (file: any) => (file.mediaInfo ?? mediaInfoMap[mediaInfoKey(file)])?.hasDV ?? parseMediaFilename(file.name).hasDV;
      const hasEdition = (file: any) => hasDV(file) || file._versions?.some(hasDV);
      const contents = entry.classified?.kind === 'collection' ? entry.classified.catalogItems : entry.classified?.episodes;
      if (!(realMi?.hasDV ?? info.hasDV) && !versions?.some(hasDV) && !contents?.some(hasEdition)) return false;
    }

    switch (activeCategory) {
      case 'movies':
        return !isSeriesItem && (!!collectionFilter || (!isCollectionFolder && !isPendingAmbiguous)) && !info.seasonEpisode;
      case 'series':
        return isSeriesItem || !!info.seasonEpisode;
      case '4k':
        return (realMi?.resolution || info.resolution) === '4K' ||
          Boolean(versions?.some((v: any) => (mediaInfoMap[mediaInfoKey(v)]?.resolution || parseMediaFilename(String(v.name || ''), false).resolution) === '4K'));
      case 'watchlist':
        return Boolean(
          watchlist[item.name] ||
          (item._folderName && watchlist[item._folderName]) ||
          versions?.some((v: any) => watchlist[v.name]),
        );
      default:
        return true;
    }
  });

  if (isEpFolder && sortBy === 'newest') {
    indexed.sort((a, b) => {
      if (a.info.episodeNum !== b.info.episodeNum) return a.info.episodeNum - b.info.episodeNum;
      return String(a.item?.name || '').localeCompare(String(b.item?.name || ''));
    });
    return indexed.map(x => x.item);
  }

  if (sortBy === 'az') {
    indexed.sort((a, b) => a.info.cleanTitle.localeCompare(b.info.cleanTitle));
  } else {
    indexed.sort((a, b) => {
      if (a.modMs > 0 && b.modMs > 0 && a.modMs !== b.modMs) {
        return b.modMs - a.modMs;
      }
      return b.originalIndex - a.originalIndex;
    });
  }

  return indexed.map(entry => entry.item);
}

export function processCatalogItems(options: ProcessCatalogOptions): any[] {
  return selectCatalogItems(prepareCatalogItems(options), options);
}
