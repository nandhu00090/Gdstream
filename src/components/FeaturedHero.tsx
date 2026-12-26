import React, {useEffect, useMemo, useSyncExternalStore} from 'react';
import {heroCandidates, heroEnrichmentPlan, heroReleases, localReleaseDay, selectHero} from './heroReleases';
import {HeroCarousel, type HeroCard} from './StudioRails';
import type {StudioEntry} from './studioCatalog';
import {parseMediaFilename} from '../../mediaClassification';
import {artworkTarget, inactiveSubscription, titleArtwork} from './tmdbArtwork';
import {titleMeta, type DiscoveryMeta} from './titleDiscovery';

type Props = Omit<React.ComponentProps<typeof HeroCarousel>, 'cards'> & {
  deferBackground?: boolean; reportFiles?: (files: any[]) => void; inView: boolean; library: StudioEntry[]; metadata: Record<string, DiscoveryMeta>; metadataEnabled: boolean; makeCard: (entry: StudioEntry) => HeroCard;
};

export function FeaturedHero({deferBackground, reportFiles, inView, library, metadata, metadataEnabled, makeCard, ...carousel}: Props) {
  const today = localReleaseDay();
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
    const meta = titleMeta(entry.item, metadata, entry.series);
    const target = artworkTarget({...meta, tmdbId: meta.tmdbId || entry.item.tmdbId}, entry.series,
      card.title, meta.year || parseMediaFilename(entry.item.name).year);
    return {...card, certification, genres,
      artTarget: target, image: backdrop || card.image, rating};
  }), [selected, releases, makeCard, metadata]);
  // Poster and rating updates can leave the list of TMDB identities unchanged.
  const plan = useMemo(() => heroEnrichmentPlan(candidates, today, releases), [candidates, today, releases]);
  const queue = deferBackground ? featuredKeys : plan.keys.join(',');
  const priority = plan.priority.join(',');
  useEffect(() => {
    if (!carousel.active || !metadataEnabled || (!queue && !priority)) return;
    let cancelled = false;
    void heroReleases.enrich(queue.split(',').filter(Boolean), metadataEnabled, () => cancelled,
      featuredKeys.split(',').filter(Boolean), priority.split(',').filter(Boolean));
    return () => { cancelled = true; };
  }, [queue, priority, featuredKeys, metadataEnabled, carousel.active, today]);

  // Warm image metadata one title at a time. Only the carousel's nearby pages
  // prefetch actual bitmaps. Reuse the artwork cache and its in-flight requests.
  const artwork = useMemo(() => {
    const current = new Set(plan.current);
    return JSON.stringify(candidates.flatMap(({entry, meta, releaseKey, year}) => {
      if (!releaseKey || !current.has(releaseKey)) return [];
      return [artworkTarget({...meta, tmdbId: meta.tmdbId || entry.item.tmdbId}, entry.series, entry.item.name, year)];
    }));
  }, [plan, candidates]);
  useEffect(() => {
    if (!carousel.active || !metadataEnabled || deferBackground) return;
    let cancelled = false;
    async function warm() {
      for (const target of JSON.parse(artwork) as string[]) {
        if (cancelled) return;
        await titleArtwork.load(target, true);
      }
    }
    void warm();
    return () => { cancelled = true; };
  }, [artwork, carousel.active, metadataEnabled, deferBackground]);
  const visible = carousel.active && inView;
  return <HeroCarousel {...carousel} active={visible} focusedHome={carousel.active} artworkActive={visible} cards={cards} />;
}
