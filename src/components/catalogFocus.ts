interface CatalogRows {
  folder: boolean;
  searchOpen?: boolean;
  bannerReturn?: string;
  hasSeasons: boolean;
  hasFeatured: boolean;
  category: string;
  columns: number;
  recentCount: number;
  cardCount: number;
}

/** Route only vertical boundaries. Android owns horizontal navigation and movement inside the grid. */
export function catalogFocusTarget(source: string, keyCode: number, rows: CatalogRows): string | undefined {
  if (!source || (keyCode !== 19 && keyCode !== 20)) return;
  const {folder, hasSeasons, hasFeatured, category, columns, cardCount} = rows;
  const recentCount = folder ? 0 : rows.recentCount;
  const prefix = folder ? 'f' : '';
  const chip = 'chip_' + category;
  const hero = 'featured_details';
  const aboveRail = folder ? 'f_back' : hasFeatured ? hero : chip;
  const grid = cardCount ? prefix + 'card_0' : undefined;
  const belowHero = recentCount ? prefix + 'cw_remove_0' : grid;
  const remove = prefix + 'cw_remove_';
  const play = prefix + 'cw_play_';
  const filter = !folder && (source.startsWith('chip_') || source === 'hdr_sort');
  const folderHeader = folder && (source === 'f_back' || source === 'f_season');

  if (keyCode === 19) {
    if (source.startsWith(prefix + 'card_')) {
      const index = parseInt(source.slice((prefix + 'card_').length), 10);
      if (!(index >= 0 && index < columns)) return;
      if (recentCount) return play + Math.min(index, recentCount - 1);
      if (folder && hasSeasons && columns > 1 && index === columns - 1) return 'f_season';
      return aboveRail;
    }
    if (source.startsWith(play)) return remove + source.slice(play.length);
    if (source.startsWith(remove)) return aboveRail;
    if (folderHeader) return source;
    if (source === hero) return chip;
    if (filter) return rows.searchOpen ? 'search_close' : 'hdr_search';
    if (!folder && source.startsWith('search_')) return 'hdr_search';
    if (!folder && source.startsWith('hdr_')) return rows.bannerReturn ? 'update_banner_open' : source;
  } else {
    if (!folder && source.startsWith('update_banner_')) return rows.bannerReturn;
    if (filter) return hasFeatured ? hero : belowHero;
    if (source === hero || folderHeader) return belowHero;
    if (source.startsWith(remove)) return play + source.slice(remove.length);
    if (source.startsWith(play)) return grid;
    if (!folder && source.startsWith('search_')) return chip;
    if (!folder && source.startsWith('hdr_')) return rows.searchOpen ? 'search_close' : chip;
  }
}
