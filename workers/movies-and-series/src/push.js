import {allowedUsers, binding, requireOk} from '../../shared/security.js';
import {assertion} from './drive.js';

const MAX_DEVICES = 8;
const slot = uid => 'push:' + encodeURIComponent(uid);
const validDevice = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(value);
const validToken = value => typeof value === 'string' && /^[a-zA-Z0-9_:-]{32,2048}$/.test(value);

async function devices(kv, uid) {
  const list = await kv.get(slot(uid), 'json');
  if (list === null) return [];
  requireOk(Array.isArray(list));
  return list.filter(d => validDevice(d?.deviceId) && validToken(d.token)).slice(-MAX_DEVICES);
}

export async function pushRegistration(env, uid, body, register, headers) {
  const kv = env.ONYX_PUSH_KV;
  requireOk(kv);
  requireOk(validDevice(body?.deviceId) && validToken(body.token) && Object.keys(body).length === 2, 400);
  const list = await devices(kv, uid);
  const {token, deviceId} = body;
  const next = list.filter(d => register ? d.deviceId !== deviceId && d.token !== token :
    d.deviceId !== deviceId || d.token !== token);
  if (register) next.push({deviceId, token});
  if (JSON.stringify(next) !== JSON.stringify(list)) {
    await kv.put(slot(uid), JSON.stringify(next.slice(-MAX_DEVICES)));
  }
  return Response.json({ok: true}, {headers});
}

// Same opaque lookup key as titleKeys in src/libraryNotifications.ts. No raw
// Drive ID, path or capability ever leaves the Worker in a push.
function selector(value) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619);
    b = Math.imul(b ^ value.charCodeAt(i), 0x85ebca6b);
  }
  return [a, b].map(n => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

const words = name => name.replace(/[._]/g, ' ').trim();
const isSeriesRoot = name => /^(?:tv|tv shows?|(?:web |tv )?series|shows?)$/i.test(words(name));
const seasonMarker = /\b(?:complete\s+series|(?:web|tv|mini)[ -]*series|season\s*[-:]?\s*\d{1,2}|s\d{1,2}(?:\s*e\d{1,3})?|(?:ep(?:isode)?|e)\s*[-:]?\s*\d{1,3}|\d{1,2}x\d{1,3})\b/i;
const isSeason = file => seasonMarker.test(words(file.name));
const isFolder = file => file.mimeType === 'application/vnd.google-apps.folder';
const extras = file => /^(extras?|subs?|subtitles?|artwork|samples?|trailers?)$/i.test(file.name);

const videoFile = file => !isFolder(file) && /\.(?:mkv|mp4|avi|mov|iso|zip|rar|m2ts|webm|ts|m4v)$/i.test(file.name)
  && !/\b(?:trailer|sample)\b/i.test(words(file.name));

// Even a long, underscore-delimited episode filename must contribute season
// evidence. Only these bounded fields can be inherited by its public title.
function badges(clean) {
  const year = clean.match(/(?:^|\D)((?:19|20)\d{2})(?!\d)/)?.[1] || '';
  const quality = [/2160p|\b4k\b|uhd/i.test(clean) ? '4K' : clean.match(/1080p|720p/i)?.[0],
    /dolby[ -]?vision|\bdv\b/i.test(clean) ? 'DV' : clean.match(/HDR10\+?|HDR/i)?.[0]].filter(Boolean).join(' • ');
  return {year, quality};
}

function titleInfo(file, seriesRoot = false) {
  const folder = isFolder(file);
  const name = file.name;
  if (typeof name !== 'string' || (!folder && !videoFile(file))) return;
  if (/\b(?:sample|trailer)\b|:\/\/|workers\.dev|authorization|cookie|bearer|x-gd-shield|token|password|api[_-]?key|ya29\.|eyJ|[\w-]{36,}|[\\/\x00-\x1f@%=]/i.test(name)) return;
  const clean = words(folder ? name : name.replace(/\.[^.]+$/, ''));
  const label = clean.split(seasonMarker)[0].split(/\s+[(\[]?(?:(?:19|20)\d{2}\b|2160p|1080p|720p|4k\b|uhd\b|web[- ]?dl\b)/i)[0];
  const title = Array.from(label.replace(/[\s([:-]+$/, '') || clean).slice(0, 72).join('').trim();
  if (!title) return;
  return {title, ...badges(clean), series: seriesRoot || isSeason(file)};
}

async function catalog(drive, describe) {
  const rows = new Map();
  const folders = new Map();
  const queue = [];
  const enqueue = (file, seriesRoot, show) => {
    if (!folders.has(file.id) && !extras(file)) {
      folders.set(file.id, {file, seriesRoot, show, children: []});
      queue.push(file.id);
    }
  };
  const add = async (file, info) => {
    if (!info || !file.id) return;
    const id = selector('id:' + (await describe(file)).id);
    const row = {id, ...info, mediaType: info.series ? 'series' : 'movie', time: Date.parse(file.modifiedTime) || 0};
    rows.set(id, row);
    return row;
  };
  const inherit = (show, info) => {
    if (!info || !show) return;
    show.year ||= info.year;
    if (!show.quality || (info.quality.startsWith('4K') && !show.quality.startsWith('4K'))) show.quality = info.quality;
  };
  async function pages(read, accept) {
    let cursor = '';
    const visited = new Set();
    do {
      requireOk(!visited.has(cursor));
      visited.add(cursor);
      const page = await read(cursor);
      for (const file of page.files) await accept(file);
      cursor = page.nextPageToken;
    } while (cursor);
  }
  for (const root of drive.roots) {
    const seriesRoot = isSeriesRoot(await drive.rootName(root));
    await pages(cursor => drive.directory(root, '', cursor), file =>
      isFolder(file) ? enqueue(file, seriesRoot) : add(file, titleInfo(file, seriesRoot)));
  }
  // One selector per show, including nested season directories. Keep batching
  // child listings so reading the episode metadata doesn't cost a call per title.
  while (queue.length) {
    const batch = queue.splice(0, 40);
    await pages(cursor => drive.children(batch, cursor), file => {
      for (const parent of file.parents || []) {
        if (batch.includes(parent)) folders.get(parent).children.push(file);
      }
    });
    for (const parent of batch) {
      const record = folders.get(parent);
      const {file: folder, seriesRoot, children: files} = record;
      record.children = [];
      const videos = files.filter(videoFile);
      const subs = files.filter(f => isFolder(f) && !extras(f));
      if (!record.show && isSeriesRoot(folder.name)) {
        for (const sub of subs) enqueue(sub, true);
        for (const file of videos) await add(file, titleInfo(file, true));
        continue;
      }
      const numbered = videos.filter(f => /^\d{1,3}(?:[\s._-]|$)/.test(f.name));
      const series = seriesRoot || isSeason(folder) || subs.some(isSeason) || videos.some(isSeason) ||
        (numbered.length > 1 && numbered.length === videos.length);
      if (record.show || series) {
        const show = record.show || await add(folder, titleInfo(folder, true));
        if (!show) continue;
        for (const child of [...subs, ...videos]) inherit(show, badges(words(child.name)));
        for (const sub of subs) enqueue(sub, true, show);
      } else if (!subs.length && videos.length && videos.every(f => titleInfo(f)) &&
          new Set(videos.map(f => titleInfo(f).title.toLowerCase())).size === 1) {
        const movie = await add(folder, titleInfo(folder));
        for (const file of videos) inherit(movie, titleInfo(file));
      } else {
        for (const sub of subs) enqueue(sub, false);
        for (const file of videos) await add(file, titleInfo(file));
      }
    }
  }
  return [...rows.values()].sort((a, b) => b.time - a.time);
}

async function authorization(account) {
  const jwt = await assertion(account, 'https://www.googleapis.com/auth/firebase.messaging');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt}),
  });
  requireOk(response.ok);
  return 'Bearer ' + binding((await response.json()).access_token);
}

async function deliver(url, authorization, device, data) {
  const response = await fetch(url, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: {Authorization: authorization, 'Content-Type': 'application/json'},
    body: JSON.stringify({message: {token: device.token, android: {priority: 'HIGH', ttl: '86400s'},
      data: {...data, installation: selector(device.deviceId)}}}),
  });
  if (response.ok) { await response.body?.cancel(); return true; }
  const error = (await response.json()).error;
  const code = error?.details?.find(d => d['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError')?.errorCode;
  if (code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT' || error?.status === 'UNREGISTERED' ||
      (error?.status === 'INVALID_ARGUMENT' && error.details?.some(d =>
        d.fieldViolations?.some(v => v.field === 'message.token')))) return false;
  // A bad payload, quota failure or provider outage must never purge registrations.
  requireOk(false);
}

export async function scanTitles(env, drive, describe) {
  const kv = env.ONYX_PUSH_KV;
  const allowed = allowedUsers(env);
  const rows = await catalog(drive, describe);
  const previous = await kv.get('catalog_snapshot', 'json');
  if (!rows.length && previous?.length) return;
  // v2.0.6 stored bare selectors. Upgrading a row's type never announces it again.
  const seen = new Map((Array.isArray(previous) ? previous : []).map(row =>
    typeof row === 'string' ? [row, {id: row}] : [row.id, row]));
  const added = rows.filter(row => !seen.has(row.id));
  const changed = rows.some(row => seen.get(row.id)?.mediaType !== row.mediaType);
  const snapshot = rows.map(({id, mediaType}) => {
    seen.delete(id);
    return {id, mediaType};
  });
  for (const old of seen.values()) {
    if (snapshot.length >= 20000) break;
    snapshot.push(old);
  }
  if (Array.isArray(previous) && added.length && allowed.length) {
    const account = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON);
    const project = binding(env.FIREBASE_PROJECT_ID);
    requireOk(account.project_id === project && /^[a-zA-Z0-9-]+$/.test(project));
    const url = 'https://fcm.googleapis.com/v1/projects/' + project + '/messages:send';
    const data = {type: 'new_titles', titles: JSON.stringify(added.slice(0, 3).map(({time, ...title}) => title)),
      ids: added.slice(0, 64).map(row => row.id).join(','), count: String(added.length)};
    let auth;
    const sent = new Set();
    let failed = false;
    for (const uid of allowed) {
      const list = await devices(kv, uid);
      if (!list.length) continue;
      auth ??= await authorization(account);
      const invalid = new Set();
      for (const device of list) {
        if (sent.has(device.token)) continue;
        try {
          if (await deliver(url, auth, device, data)) sent.add(device.token);
          else invalid.add(device.token);
        } catch {
          // One busy device must not prevent delivery to other users.
          failed = true;
        }
      }
      if (invalid.size) {
        const live = await devices(kv, uid);
        await kv.put(slot(uid), JSON.stringify(live.filter(d => !invalid.has(d.token))));
      }
    }
    requireOk(!failed);
  }
  // Commit only after a complete scan. Retries are idempotent on the device.
  if (changed || !Array.isArray(previous)) await kv.put('catalog_snapshot', JSON.stringify(snapshot));
}
