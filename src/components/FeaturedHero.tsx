import React, {useEffect, useMemo, useSyncExternalStore} from 'react';
import {heroCandidates, heroEnrichmentPlan, heroReleases, selectHero} from './heroReleases';
import {HeroCarousel, type HeroCard} from './StudioRails';
import type {StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {artworkTarget} from './tmdbArtwork';
import {titleMeta, type DiscoveryMeta} from './titleDiscovery';

type Props = Omit<React.ComponentProps<typeof HeroCarousel>, 'cards'> & {
  library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>; apiKey: string; makeCard: (entry: StudioEntry) => HeroCard;
};

export function FeaturedHero({library, metadata, apiKey, makeCard, ...carousel}: Props) {
  const today = new Date().toISOString().slice(0, 10);
  const candidates = useMemo(() => heroCandidates(library, metadata), [library, metadata]);
  const releases = useSyncExternalStore(heroReleases.subscribe, heroReleases.snapshot);
  const selected = useMemo(() => selectHero(candidates, releases, today), [candidates, releases, today]);
  const featuredKeys = selected.flatMap(row => row.releaseKey ? [row.releaseKey] : []).join(',');
  const cards = useMemo(() => selected.map(({entry, releaseKey, rating, backdrop}) => {
    const card = makeCard(entry);
    const meta = titleMeta(entry.item, metadata);
    const target = artworkTarget({...meta, tmdbId: meta.tmdbId || entry.item.tmdbId}, entry.series,
      card.title, meta.year || parseMediaFilename(entry.item.name).year);
    const release = releaseKey ? releases[releaseKey] : undefined;
    return {...card, certification: release?.certification, genres: release?.genres,
      artTarget: target, image: backdrop || card.image, rating: rating > 0 ? rating : Number(meta.rating)};
  }), [selected, releases, makeCard, metadata]);
  // Poster and rating updates can leave the list of TMDB identities unchanged.
  const plan = useMemo(() => heroEnrichmentPlan(candidates, today).join(','), [candidates, today]);
  useEffect(() => {
    if (!carousel.active || !apiKey || !plan) return;
    let cancelled = false;
    void heroReleases.enrich(plan.split(','), apiKey, () => cancelled, featuredKeys.split(',').filter(Boolean));
    return () => { cancelled = true; };
  }, [plan, featuredKeys, apiKey, carousel.active, today]);
  return <HeroCarousel {...carousel} cards={cards} />;
}
