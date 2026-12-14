import React, {useEffect, useMemo, useSyncExternalStore} from 'react';
import {heroCandidates, heroEnrichmentPlan, heroReleases, selectHero} from './heroReleases';
import {HeroCarousel, type HeroCard} from './StudioRails';
import type {StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {artworkTarget, inactiveSubscription, titleArtwork} from './tmdbArtwork';
import {titleMeta, type DiscoveryMeta} from './titleDiscovery';

type Props = Omit<React.ComponentProps<typeof HeroCarousel>, 'cards'> & {
  deferBackground?: boolean; reportFiles?: (files: any[]) => void; inView: boolean; library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>; metadataEnabled: boolean; makeCard: (entry: StudioEntry) => HeroCard;
};

export function FeaturedHero({deferBackground, reportFiles, inView, library, metadata, metadataEnabled, makeCard, ...carousel}: Props) {
  const today = new Date().toISOString().slice(0, 10);
  const candidates = useMemo(() => heroCandidates(library, metadata), [library, metadata]);
  const releases = useSyncExternalStore(carousel.active ? heroReleases.subscribe : inactiveSubscription, heroReleases.snapshot);
  const backdrops = useSyncExternalStore(carousel.active ? titleArtwork.subscribe : inactiveSubscription, titleArtwork.getHeroBackdrops);
  const selected = useMemo(() => selectHero(candidates, releases, today, backdrops), [candidates, releases, today, backdrops]);
  React.useLayoutEffect(() => {
    reportFiles?.(selected.map(row => row.entry.item));
    return () => reportFiles?.([]);
  }, [selected, reportFiles]);
  const featuredKeys = selected.flatMap(row => row.releaseKey ? [row.releaseKey] : []).join(',');
  const cards = useMemo(() => selected.map(({entry, certification, genres, rating, backdrop}) => {
    const card = makeCard(entry);
    const meta = titleMeta(entry.item, metadata);
    const target = artworkTarget({...meta, tmdbId: meta.tmdbId || entry.item.tmdbId}, entry.series,
      card.title, meta.year || parseMediaFilename(entry.item.name).year);
    return {...card, certification, genres,
      artTarget: target, image: backdrop || card.image, rating};
  }), [selected, releases, makeCard, metadata]);
  // Poster and rating updates can leave the list of TMDB identities unchanged.
  const plan = useMemo(() => heroEnrichmentPlan(candidates, today).join(','), [candidates, today]);
  useEffect(() => {
    if (!carousel.active || !inView || !metadataEnabled || !plan) return;
    let cancelled = false;
    void heroReleases.enrich((deferBackground ? featuredKeys : plan).split(',').filter(Boolean), metadataEnabled, () => cancelled, featuredKeys.split(',').filter(Boolean));
    return () => { cancelled = true; };
  }, [plan, featuredKeys, metadataEnabled, carousel.active, inView, deferBackground, today]);
  const visible = carousel.active && inView;
  return <HeroCarousel {...carousel} active={visible} artworkActive={visible} cards={cards} />;
}
