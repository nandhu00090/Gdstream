// InnerTube returns temporary URLs tied to the requesting device. Resolve at Play time.
type Client = {id: string; clientName: string; clientVersion: string; ua: string; deviceModel?: string; osVersion?: string};
const clients: Client[] = [
  {id: '28', clientName: 'ANDROID_VR', clientVersion: '1.65.10', deviceModel: 'Quest 3', osVersion: '12',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; Android 12; Quest 3) gzip'},
  {id: '5', clientName: 'IOS', clientVersion: '20.10.4', deviceModel: 'iPhone16,2', osVersion: '18.3.1',
    ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_1 like Mac OS X)'},
  {id: '85', clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', clientVersion: '2.0', ua: 'Mozilla/5.0 (SMART-TV; Linux)'},
];
const searchClient = {id: '1', clientName: 'WEB', clientVersion: '2.20250101.00.00', ua: 'Mozilla/5.0'};
const botChallenge = /\b(?:not a bot|automated (?:traffic|requests))\b/i;
const cooldownMs = 12 * 60 * 1000;
let challengedUntil = 0;
let loggedSkip = false;
const idPattern = /^[\w-]{11}$/;
const restricted = /red[\s-]*band|age[\s-]*restricted|18\+|nsfw/i;

type Candidate = {key: string; name?: string; official?: boolean; type?: string};
export function orderTrailerCandidates<T extends Candidate>(videos: readonly T[]): T[] {
  function score(v: T) {
    const name = v.name || '';
    return (restricted.test(name) ? -100 : 0) + (/official trailer|theatrical trailer/i.test(name) ? 8 : 0)
      + (v.type === 'Trailer' ? 4 : 0) + (v.official ? 2 : 0);
  }
  return [...videos].filter(v => idPattern.test(v.key)).sort((a, b) => score(b) - score(a));
}

export type Stream = {videoUrl: string; audioUrl?: string; mimeType: string; width: number; height: number;
  fps: number; quality: string; headers: {'User-Agent': string}};
type Status = 'OK' | 'AGE_RESTRICTED' | 'UNPLAYABLE' | 'EXTRACT_FAILED';
type Extraction = {status: Status; streams: Stream[]; durationSeconds: number; clientUsed: string; reason: string};
type Log = (tag: string, message: string) => void;
type Post = (endpoint: string, client: Client, payload: object, signal?: AbortSignal) => Promise<any>;
const post: Post = async (endpoint, client, payload, signal) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 5000);
  try {
    const {ua, id, ...identity} = client;
    const context = {client: {...identity, hl: 'en', ...(endpoint === 'search' ? {gl: 'IN'} : {})}, ...(client.id === '85' ? {thirdParty: {embedUrl: 'https://com.gdstream/'}} : {})};
    const response = await fetch('https://www.youtube.com/youtubei/v1/' + endpoint, {
      method: 'POST', headers: {'Content-Type': 'application/json', 'User-Agent': ua,
        'X-YouTube-Client-Name': id, 'X-YouTube-Client-Version': client.clientVersion},
      body: JSON.stringify({context, ...payload}), signal: controller.signal,
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
};

type Format = {url?: string; mimeType?: string; width?: number; height?: number; fps?: number; bitrate?: number;
  qualityLabel?: string; audioQuality?: string; audioChannels?: number; audioTrack?: {audioIsDefault?: boolean}};
function direct(f: Format) {
  return f && typeof f.url === 'string' && /^https:\/\/(?:[\w-]+\.)+googlevideo\.com\//i.test(f.url);
}
export function parseTrailerResponse(raw: any, client: Client, videoId: string): Extraction {
  const play = raw?.playabilityStatus;
  const base = {streams: [] as Stream[], durationSeconds: Number(raw?.videoDetails?.lengthSeconds) || 0,
    clientUsed: client.clientName, reason: String(play?.reason || play?.status || 'Missing playability status').slice(0, 180)};
  if (play?.status === 'LOGIN_REQUIRED' && botChallenge.test(base.reason)) return {...base, status: 'EXTRACT_FAILED'};
  if (['LOGIN_REQUIRED', 'AGE_CHECK_REQUIRED', 'CONTENT_CHECK_REQUIRED'].includes(play?.status)) return {...base, status: 'AGE_RESTRICTED'};
  if (play?.playableInEmbed === false) return {...base, status: 'UNPLAYABLE', reason: 'Embedding disabled'};
  if (play?.status === 'UNPLAYABLE') return {...base, status: 'UNPLAYABLE'};
  if (play?.status !== 'OK' || raw?.videoDetails?.videoId !== videoId) return {...base, status: 'EXTRACT_FAILED'};
  if (play.playableInEmbed !== true) return {...base, status: 'EXTRACT_FAILED', reason: 'Embed eligibility unknown'};
  const data = raw.streamingData;
  const adaptive: Format[] = Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats.filter(direct) : [];
  const audio = adaptive.filter(f => /^audio\/(?:mp4|webm)/.test(f.mimeType || '') && (!f.audioTrack || f.audioTrack.audioIsDefault))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  const muxed: Format[] = Array.isArray(data?.formats) ? data.formats.filter(direct) : [];
  const tiers = new Map<string, Stream>();
  const byBitrate = (a: Format, b: Format) => (b.bitrate || 0) - (a.bitrate || 0);
  for (const f of [...(audio ? adaptive.sort(byBitrate) : []), ...muxed.sort(byBitrate)]) {
    if (!f.height || !f.width || !/^video\/(mp4|webm)/.test(f.mimeType || '')) continue;
    const height = parseInt(f.qualityLabel || '', 10) || f.height;
    const quality = ({240: 'small', 360: 'medium', 480: 'large'} as Record<number,string>)[height] || 'hd' + height;
    if (tiers.has(quality)) continue;
    tiers.set(quality, {videoUrl: f.url!, audioUrl: adaptive.includes(f) ? audio?.url : undefined,
      mimeType: f.mimeType!, height: f.height, width: f.width, fps: f.fps || 0, quality, headers: {'User-Agent': client.ua}});
  }
  const streams = [...tiers.values()].sort((a, b) => b.height - a.height);
  return {...base, streams, status: streams.length ? 'OK' : 'EXTRACT_FAILED', reason: streams.length ? '' : 'No usable direct formats'};
}

export async function extractTrailer(videoId: string, log: Log, signal?: AbortSignal, request: Post = post, quality?: string) {
  let available: Extraction | undefined;
  let last: Extraction = {status: 'EXTRACT_FAILED', reason: 'Invalid video ID', streams: [], durationSeconds: 0, clientUsed: ''};
  if (!idPattern.test(videoId)) return last;
  for (const client of clients) {
    if (signal?.aborted) break;
    if (Date.now() < challengedUntil) {
      if (!loggedSkip) {
        loggedSkip = true;
        log('TRAILER_EXTRACT_SKIPPED', 'reason=bot_challenge_cooldown');
      }
      return {...last, status: 'EXTRACT_FAILED' as const, streams: [], reason: 'bot_challenge_cooldown'};
    }
    try {
      const raw = await request('player', client, {videoId}, signal);
      last = parseTrailerResponse(raw, client, videoId);
      if (raw?.playabilityStatus?.status === 'LOGIN_REQUIRED' && botChallenge.test(last.reason)) {
        if (Date.now() >= challengedUntil) {
          challengedUntil = Date.now() + cooldownMs;
          loggedSkip = false;
        }
      }
    } catch (e) {
      last = {...last, status: 'EXTRACT_FAILED', streams: [], reason: e instanceof Error ? e.message : 'Request failed', clientUsed: client.clientName};
    }
    log('TRAILER_EXTRACT', `videoId=${videoId} client=${client.clientName} status=${last.status} max=${last.streams[0]?.height || 0} reason=${last.reason}`);
    if (last.status === 'OK') {
      // A client may expose only muxed HD while another exposes the 4K adaptive pair.
      const tiers: Map<string, Stream> = new Map(available?.streams.map(s => [s.quality, s]));
      last.streams.forEach(s => { if (!tiers.has(s.quality)) tiers.set(s.quality, s); });
      available = {...last, streams: [...tiers.values()].sort((a, b) => b.height - a.height)};
      if (quality && quality !== 'auto' ? tiers.has(quality) : tiers.has('hd2160') || tiers.has('hd4320')) return available;
    } else if (last.status !== 'EXTRACT_FAILED') {
      return last;
    } else if (/bot|automated|^HTTP (401|403|429)$|^Embed eligibility unknown$/i.test(last.reason)) {
      return last;
    }
  }
  return available || last;
}

type Query = {title: string; year: string; language: string; ids: string[]; excluded?: string[]; quality?: string};
function rendererText(value: any): string {
  return value?.simpleText || value?.runs?.map((r: any) => r.text).join('') || '';
}
const words = (s: string): string[] => s.toLowerCase().normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) || [];

function searchCandidates(raw: any, q: Query, purpose: 'discovery' | 'mirror'): Candidate[] {
  const selected = new Map<string, Candidate>();
  const movie = words(q.title).join(' ');
  function walk(node: any) {
    if (!node || typeof node !== 'object') return;
    // Search responses use both the classic renderer and the newer lockup metadata.
    const lockup = node.lockupViewModel;
    const meta = lockup?.metadata?.lockupMetadataViewModel;
    const byline = meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text;
    const v = node.videoRenderer || (lockup?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && {
      videoId: lockup.contentId, title: {simpleText: meta?.title?.content}, ownerText: {simpleText: byline?.content},
      ownerBadges: byline?.attachmentRuns?.some((r: any) => JSON.stringify(r).includes('CHECK_CIRCLE')) ?
        [{metadataBadgeRenderer: {style: 'VERIFIED'}}] : [],
    });
    if (v) {
      const name = rendererText(v.title);
      const tokens = ' ' + words(name).join(' ') + ' ';
      const channel = rendererText(v.ownerText || v.longBylineText);
      const verified = v.ownerBadges?.some((b: any) => /VERIFIED/.test(b.metadataBadgeRenderer?.style || ''));
      const officialChannel = /^(warner bros|marvel entertainment|sony pictures|netflix|disney|prime video|paramount pictures|universal pictures|sun tv|lyca productions|hombale films|zee studios|dream warrior pictures)$/i.test(channel.trim());
      if (v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url?.startsWith('/shorts/') ||
          v.thumbnailOverlays?.some((o: any) => o.thumbnailOverlayTimeStatusRenderer?.style === 'SHORTS')) return;
      // Regional distributors can publish an official dub without a YouTube verification badge.
      // Keep stricter channel checks for substitute mirrors after a playback denial.
      const official = /\bofficial\b/i.test(name);
      const studio = officialChannel || /pictures|films|studios|productions|entertainment|movies|music/i.test(channel);
      const trusted = purpose === 'mirror' ? verified && studio : official || verified || studio;
      if (!movie || !idPattern.test(v.videoId) || q.ids.includes(v.videoId) || (purpose === 'mirror' && restricted.test(name)) ||
          /shorts?|reactions?|reviews?|fan[ -]?made|concept|explained|breakdown|parody|recap/i.test(name) ||
          !/\b(trailer|teaser)\b/i.test(name) || (purpose === 'mirror' && !official && !/\btheatrical trailer\b/i.test(name)) ||
          !tokens.includes(' ' + movie + ' ') || /^\s*(?:part\s*)?(?:[1-9]\b|ii+\b|iv\b)/i.test(tokens.split(' ' + movie + ' ')[1] || '') || (q.language && !tokens.includes(' ' + q.language.toLowerCase() + ' ')) ||
          (q.year && (name.match(/\b(?:19|20)\d{2}\b/g) || []).some(y => y !== q.year && !q.title.includes(y))) ||
          (!trusted || /\b(fans?|reactions?|reviews?)\b/i.test(channel))) return;
      selected.set(v.videoId, {key: v.videoId, name, official, type: /\btrailer\b/i.test(name) ? 'Trailer' : 'Teaser'});
    } else {
      Object.values(node).forEach(walk);
    }
  }
  walk(raw?.contents);
  return orderTrailerCandidates([...selected.values()]).slice(0, purpose === 'mirror' ? 2 : 3);
}

export function mirrorIds(raw: any, q: Query): string[] {
  return searchCandidates(raw, q, 'mirror').map(v => v.key);
}

export type Route = {engine: 'native' | 'web' | 'restricted'; videoId: string; streams?: Stream[]};
export async function resolveTrailerLanguage(q: Query, log: Log, signal?: AbortSignal, request: Post = post): Promise<Route> {
  async function tryIds(ids: string[]): Promise<Route | undefined> {
    for (const videoId of ids) {
      if (signal?.aborted) throw new Error('Trailer closed');
      const r = await extractTrailer(videoId, log, signal, request, q.quality);
      if (r.status === 'OK' && (!q.quality || q.quality === 'auto' || r.streams.some(s => s.quality === q.quality))) {
        return {engine: 'native', videoId, streams: r.streams};
      }
      if (r.status === 'EXTRACT_FAILED' || r.status === 'OK') return {engine: 'web', videoId};
    }
  }
  const initial = await tryIds([...new Set(q.ids)].filter(id => !q.excluded?.includes(id)));
  if (initial) return initial;
  if (signal?.aborted) throw new Error('Trailer closed');
  try {
    const query = [q.title, q.year, q.language, 'Official Trailer'].filter(Boolean).join(' ');
    const results = await request('search', searchClient, {query}, signal);
    if (!results?.contents) throw new Error('Missing search results');
    const mirrors = mirrorIds(results, q).filter(id => !q.excluded?.includes(id));
    log('TRAILER_MIRROR_SEARCH', `language=${q.language} matches=${mirrors.length}`);
    return await tryIds(mirrors) || {engine: 'restricted', videoId: q.ids[0]};
  } catch (error) {
    if (signal?.aborted) throw error;
    log('TRAILER_MIRROR_SEARCH', `language=${q.language} search unavailable`);
    const untried = q.ids.find(id => !q.excluded?.includes(id));
    return untried ? {engine: 'web', videoId: untried} : {engine: 'restricted', videoId: q.ids[0]};
  }
}

const languages: Record<string,string> = {ta:'Tamil', te:'Telugu', hi:'Hindi', ml:'Malayalam', kn:'Kannada', en:'English', ja:'Japanese', ko:'Korean', fr:'French', es:'Spanish'};

// Keep dubbed language slots discoverable even when TMDB only lists the original.
const discoveryCache = new Map<string, {until: number; candidates: Candidate[]}>();
export async function discoverTrailerLanguages(title: string, year: string, original: string,
    candidates: (Candidate & {lang: string})[], signal?: AbortSignal, request: Post = post): Promise<(Candidate & {lang: string})[]> {
  const present = new Set(candidates.filter(v => !restricted.test(v.name || '')).map(v => {
    const dubbed = Object.entries(languages).find(([,lang]) => words(v.name || '').includes(lang.toLowerCase()));
    return dubbed?.[0] || v.lang;
  }));
  const codes = [...new Set([original, 'ta', 'te', 'hi', 'ml', 'kn', 'en'])].filter(code => languages[code] && !present.has(code));

  async function search(code: string) {
    const language = languages[code] || '';
    const query = [title, year, language, 'Official Trailer'].filter(Boolean).join(' ');
    try {
      const cached = discoveryCache.get(query);
      let hits: Candidate[];
      if (cached && cached.until > Date.now()) {
        hits = cached.candidates;
      } else {
        const raw = await request('search', searchClient, {query}, signal);
        hits = searchCandidates(raw, {title, year, language, ids: []}, 'discovery');
        if (hits.length && !signal?.aborted) {
          if (discoveryCache.size >= 120) discoveryCache.delete(discoveryCache.keys().next().value!);
          discoveryCache.set(query, {until: Date.now() + 3600000, candidates: hits});
        }
      }
      return hits.map(v => ({...v, lang: code}));
    } catch { return []; }
  }

  const found = await Promise.all(codes.map(search));
  const seen = new Set<string>();
  const slots = orderTrailerCandidates([...candidates, ...found.flat()]).filter(v => {
    if (seen.has(v.key)) return false;
    seen.add(v.key);
    return true;
  });
  if (slots.length || signal?.aborted) return slots;
  return search('');
}
