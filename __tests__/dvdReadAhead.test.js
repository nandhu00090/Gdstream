const fs = require('fs');
const vault = fs.readFileSync('android/app/src/main/java/com/gdstream/SecurityVaultModule.kt', 'utf8');

test('DVD HLS GETs share playback lanes for demand and speculative reads', () => {
  expect(vault).toContain('dvdWindow = dvd && !entry.standalone && entry.sourceSize > 0 && method == "GET"');
  expect(vault).toContain('isoChunkCache.prefetchDvd(file, entry.dvdPlaylist[dvdIndex].start, owner, ::playbackFetch)');
  expect(vault).toMatch(/dvdWindow\) ::playbackFetch else ::upstream/);
  expect(vault).toMatch(/fun playbackFetch[\s\S]*?fetchIsoByteRange\(entry\.archiveUrl, from, to, owner, playbackWindow = true\)/);
});

test('the native DVD seek replaces the old window and player cleanup cancels it', () => {
  const seek = vault.split('fun seekIsoPlayback(')[1].split('@ReactMethod')[0];
  expect(seek).toMatch(/dvdChunks\.cancelPrefetch\(entry\.id\)[\s\S]*?primeDvd\(entry, start\)/);
  expect(vault).toContain('dvdChunks.cancelPrefetch(id, "player stopped")');
});
