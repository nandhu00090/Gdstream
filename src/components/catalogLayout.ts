export type CatalogViewMode = 'grid2' | 'grid3' | 'list';

export function restoreCatalogView(value: string | null): CatalogViewMode {
  return value === 'grid3' || value === 'list' ? value : 'grid2';
}

export function nextCatalogView(mode: CatalogViewMode): CatalogViewMode {
  switch (mode) {
    case 'grid2': return 'grid3';
    case 'grid3': return 'list';
    case 'list': return 'grid2';
  }
}

export function catalogColumns(mode: CatalogViewMode, width: number, height: number, isTV: boolean) {
  if (mode === 'list') return 1;
  const wide = isTV || (width >= 640 && width > height);
  return mode === 'grid2' ? (wide ? 4 : 2) : (wide ? 5 : 3);
}
