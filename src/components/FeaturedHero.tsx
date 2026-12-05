import React, {useEffect, useMemo, useSyncExternalStore} from 'react';
import {heroCandidates, heroEnrichmentPlan, heroReleases, selectHero} from './heroReleases';
import {HeroCarousel, type StudioCard} from './StudioRails';
import type {StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {artworkTarget} from './tmdbArtwork';
import {titleMeta, type DiscoveryMeta} from './titleDiscovery';

type Props = Omit<React.ComponentProps<typeof HeroCarousel>, 'cards'> & {
  library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>; apiKey: string; makeCard: (entry: StudioEntry) => StudioCard;
};

export function FeaturedHero({library, metadata, apiKey, makeCard, ...carousel}: Props) {
  const today = new Date().toISOString().slice(0, 10);
  const candidates = useMemo(() => heroCandidates(library, metadata), [library, metadata]);
  const releases = useSyncExternalStore(heroReleases.subscribe, heroReleases.snapshot);
  const cards = useMemo(() => selectHero(candidates, releases, today).map(({entry, badge, backdrop}) => {
    const card = makeCard(entry);
    const meta = titleMeta(entry.item, metadata);
    const target = artworkTarget({...meta, tmdbId: meta.tmdbId || entry.item.tmdbId}, entry.series,
      card.title, meta.year || parseMediaFilename(entry.item.name).year);
    return {...card, artTarget: target, image: backdrop || card.image, tags: badge ? [...card.tags, badge] : card.tags};
  }), [candidates, releases, today, makeCard, metadata]);
  // Poster and rating updates can leave the list of TMDB identities unchanged.
  const plan = useMemo(() => heroEnrichmentPlan(candidates, today).join(','), [candidates, today]);
  useEffect(() => {
    if (!carousel.active || !apiKey || !plan) return;
    let cancelled = false;
    void heroReleases.enrich(plan.split(','), apiKey, () => cancelled);
    return () => { cancelled = true; };
  }, [plan, apiKey, carousel.active, today]);
  return <HeroCarousel {...carousel} cards={cards} />;
}
