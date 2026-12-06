import {catalogFocusTarget} from '../src/components/catalogFocus';

const home = {folder: false, hasSeasons: false, hasFeatured: true, category: 'all',
  columns: 3, recentCount: 2, cardCount: 10};

test('D-pad traverses Hero, Continue Watching and the poster grid in both directions', () => {
  const order = ['chip_all', 'featured_details', 'cw_remove_0', 'cw_play_0', 'card_0'];
  for (let i = 1; i < order.length; i++) {
    expect(catalogFocusTarget(order[i - 1], 20, home)).toBe(order[i]);
    expect(catalogFocusTarget(order[i], 19, home)).toBe(order[i - 1]);
  }
  expect(catalogFocusTarget('card_2', 19, home)).toBe('cw_play_1');
  expect(catalogFocusTarget('card_3', 19, home)).toBeUndefined();
  expect(catalogFocusTarget('card_0', 22, home)).toBeUndefined();
});

test('empty rails, filtered lists and season folders only route to visible controls', () => {
  expect(catalogFocusTarget('featured_details', 20, {...home, recentCount: 0})).toBe('card_0');
  const list = {...home, columns: 1, recentCount: 0, hasFeatured: false, category: 'watchlist'};
  expect(catalogFocusTarget('chip_watchlist', 20, list)).toBe('card_0');
  expect(catalogFocusTarget('card_0_action', 19, list)).toBe('chip_watchlist');
  expect(catalogFocusTarget('card_1_action', 19, list)).toBeUndefined();
  expect(catalogFocusTarget('chip_watchlist', 20, {...list, cardCount: 0})).toBeUndefined();
  expect(catalogFocusTarget('fcard_2', 19, {...home, folder: true, recentCount: 0, hasSeasons: true})).toBe('f_season');
});

test('the D-pad crosses only the visible Home search controls', () => {
  expect(catalogFocusTarget('chip_all', 19, home)).toBe('hdr_search');
  expect(catalogFocusTarget('hdr_dl', 20, home)).toBe('chip_all');
  const expanded = {...home, searchOpen: true, category: 'watchlist'};
  expect(catalogFocusTarget('hdr_search', 20, expanded)).toBe('search_close');
  expect(catalogFocusTarget('search_close', 20, expanded)).toBe('chip_watchlist');
  expect(catalogFocusTarget('chip_watchlist', 19, expanded)).toBe('search_close');
  expect(catalogFocusTarget('search_close', 19, expanded)).toBe('hdr_search');
});

test('the Home history behind a folder never receives TV focus', () => {
  const folder = {...home, folder: true, hasSeasons: true, recentCount: 4};
  expect(catalogFocusTarget('f_back', 20, folder)).toBe('fcard_0');
  expect(catalogFocusTarget('fcard_0', 19, folder)).toBe('f_back');
});

test('the visible update banner is reachable from the header and returns focus to its source', () => {
  const offered = {...home, bannerReturn: 'hdr_dl'};
  expect(catalogFocusTarget('hdr_dl', 19, offered)).toBe('update_banner_open');
  expect(catalogFocusTarget('update_banner_dismiss', 20, offered)).toBe('hdr_dl');
  expect(catalogFocusTarget('hdr_dl', 19, home)).toBe('hdr_dl');
});
