import {catalogColumns, nextCatalogView, restoreCatalogView} from '../src/components/catalogLayout';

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
