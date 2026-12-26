import {mediaInfoKey} from '../../mediaClassification';
import {episodeIdentity, normalizeSeriesTitle} from './episodeMetadata';

// History and disc inspection return new objects, often an inner member of a catalog edition.
export function editionIndex(files: any[], selected: any, path: string) {
  if (!selected) return -1;
  return files.findIndex(file => {
    if (file.isZipEntry) return mediaInfoKey(file) === mediaInfoKey(selected);
    if (!selected.isZipEntry && file.id && file.id === selected.id) return true;
    return (file._parentPath || path) === (selected._parentPath || path) &&
      file.name === (selected.outerName || selected.name);
  });
}

export function playbackEditions(file: any, path: string, groups: (any[] | undefined)[],
  siblings: any[], show: string) {
  for (const group of groups) {
    if (group && group.length > 1 && editionIndex(group, file, path) >= 0) return group;
  }
  // Cold playback can precede the grouped Series listing. Recover matching encodes from the raw siblings.
  const episode = episodeIdentity(file, show, 1, path);
  if (!episode) return [file];
  const editions = [file];
  for (const candidate of siblings) {
    if ((candidate._parentPath || path) !== path || candidate.outerPath !== file.outerPath) continue;
    const other = episodeIdentity(candidate, show, 1, path);
    if (other?.code !== episode.code || normalizeSeriesTitle(other.show.title) !== normalizeSeriesTitle(episode.show.title)) continue;
    if (editionIndex(editions, candidate, path) < 0) editions.push(candidate);
  }
  return editions;
}
