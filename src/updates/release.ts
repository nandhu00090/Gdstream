export function versionParts(raw: string): number[] {
  const match = /^v?(\d{1,9}\.\d{1,9}(?:\.\d{1,9})?)$/.exec(raw);
  if (!match) throw new Error('Invalid Onyx release version');
  return match[1].split('.').map(Number);
}

export function compareVersions(left: string, right: string) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let i = 0; i < 3; i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export type Release = {
  currentVersion: string; latestVersion: string; releaseNotes: string;
  apkUrl: string; apkSizeBytes: number; updateAvailable: boolean;
};

export function parseUpdatePayload(value: unknown): Release {
  const data = value as Partial<Release> | null;
  if (!data || typeof data.currentVersion !== 'string' || typeof data.latestVersion !== 'string' ||
      typeof data.updateAvailable !== 'boolean') throw new Error('Invalid update response');
  const newer = compareVersions(data.latestVersion, data.currentVersion) > 0;
  if (newer !== data.updateAvailable) throw new Error('Inconsistent update version');
  const latestVersion = data.latestVersion.replace(/^v/, '');
  const apkUrl = data.apkUrl ?? '';
  const apkSizeBytes = data.apkSizeBytes ?? 0;
  if (newer) {
    const match = /^https:\/\/github\.com\/nandhu00090\/onyx-releases\/releases\/download\/(v?[\d.]+)\/[\w.-]+\.apk$/i.exec(apkUrl);
    if (!match || match[1].replace(/^v/, '') !== latestVersion || !Number.isSafeInteger(apkSizeBytes) || apkSizeBytes <= 0)
      throw new Error('Invalid Onyx APK');
  }
  return {currentVersion: data.currentVersion.replace(/^v/, ''), latestVersion, apkUrl, apkSizeBytes,
    updateAvailable: newer, releaseNotes: typeof data.releaseNotes === 'string' ? data.releaseNotes : ''};
}

export function releaseHighlights(notes: string) {
  return notes.split(/\r?\n/).map(line => line.trim().replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'))
    .filter(Boolean);
}

export function changelogSections(notes: string) {
  const sections: {title: string; items: string[]}[] = [];
  let title = 'Highlights';
  for (const line of notes.split(/\r?\n/)) {
    const clean = releaseHighlights(line)[0]?.replace(/[`*#]/g, '').trim();
    if (!clean) continue;
    if (/^\s*#{1,6}\s/.test(line)) { title = clean; continue; }
    if (sections[sections.length - 1]?.title !== title) sections.push({title, items: []});
    sections[sections.length - 1].items.push(clean);
  }
  return sections;
}
