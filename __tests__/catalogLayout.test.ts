import {catalogBatch} from '../src/components/catalogBatch';
import {catalogColumns, catalogIdentities, catalogItemKey, catalogRowMetrics, resolveCatalogCard, nextCatalogView, restoreCatalogView} from '../src/components/catalogLayout';

test('cycles from the spacious grid through the dense grid and list, then back', () => {
  const start = restoreCatalogView(null);
  const dense = nextCatalogView(start);
  const list = nextCatalogView(dense);
  expect([start, dense, list, nextCatalogView(list)]).toEqual(['grid2', 'grid3', 'list', 'grid2']);
  expect(restoreCatalogView('unknown')).toBe('grid2');
});

test.each([
  [390, 844, false, [2, 3, 1]],
  [844, 390, false, [4, 5, 1]],
  [900, 1200, false, [2, 3, 1]],
  [600, 400, true, [4, 5, 1]],
] as const)('fits the saved modes to a %s×%s window (TV=%s)', (width, height, tv, expected) => {
  const modes = ['grid2', 'grid3', 'list'] as const;
  expect(modes.map(mode => catalogColumns(restoreCatalogView(mode), width, height, tv))).toEqual(expected);
});

test('poster and rating edits preserve grouping inputs, source keys survive folder promotion', () => {
  const film = {tmdbId: 7, mediaType: 'movie' as const, poster: 'old'};
  const identities = catalogIdentities({film}, {});
  const refreshed = {...film, poster: 'new', rating: '8.2'};
  expect(catalogIdentities({film: refreshed}, identities)).toBe(identities);
  expect(catalogIdentities({film: {...film, tmdbId: 8}}, identities)).not.toBe(identities);
  expect(catalogItemKey({id: 'folder', name: 'Film'})).toBe(catalogItemKey({_folderId: 'folder', id: 'edition'}));
  expect(catalogItemKey({name: 'Film%20One'})).toBe(catalogItemKey({_folderPath: '/0:/Film%20One/', id: 'edition'}));
  expect(catalogItemKey({name: 'Clip.mkv', _parentPath: '/0:/A/'})).not.toBe(catalogItemKey({name: 'Clip.mkv', _parentPath: '/0:/B/'}));
});

test('a held poster keeps its displayed source when only a namesake survives in another folder', () => {
  const rendered = {name: 'Signal.mkv', _parentPath: '/0:/Tamil/'};
  const other = {...rendered, id: 'another-file', _parentPath: '/0:/French/'};
  expect(resolveCatalogCard(rendered, [other], '/0:/')).toBe(rendered);
});

test('two and three column row lengths include artwork, footer and gaps', () => {
  for (const columns of [2, 3]) {
    const layout = catalogRowMetrics(390, columns, 1);
    const cardWidth = 370 * (1 / columns - 0.024);
    expect(layout.row).toBeCloseTo(cardWidth * 1.5 + layout.footer + 15);
    expect(catalogRowMetrics(390, columns, 1.4).footer).toBeGreaterThan(layout.footer);
  }
  const list = catalogRowMetrics(390, 1, 1);
  expect(list.row).toBe(list.listHeight + 10);
});

test('metadata bursts coalesce and a scan ending early flushes exactly once', () => {
  jest.useFakeTimers();
  try {
    const publish = jest.fn();
    const batch = catalogBatch<string>(publish);
    batch.add({film: 'poster'});
    jest.advanceTimersByTime(150);
    batch.add({film: 'updated', series: 'backdrop'});
    expect(publish).not.toHaveBeenCalled();
    jest.advanceTimersByTime(150);
    expect(publish.mock.calls).toEqual([[{film: 'updated', series: 'backdrop'}]]);
    batch.add({another: 'poster'});
    batch.flush();
    jest.runAllTimers();
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith({another: 'poster'});
  } finally { jest.useRealTimers(); }
});
