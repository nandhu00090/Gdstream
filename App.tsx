import {discoverTrailerLanguages, orderTrailerCandidates} from './src/trailers/trailerPipeline';
import {listenForTrailerRequests} from './src/trailers/trailerBridge';
import React, { useState, useEffect, useRef, useMemo, useCallback, useContext, createContext } from 'react';
import {
  View, Text, FlatList, Pressable, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, ToastAndroid, NativeModules, Keyboard, ScrollView, BackHandler, Animated, I18nManager,
  Platform, DeviceEventEmitter, Dimensions, Image, PanResponder, useWindowDimensions,
  Easing, LayoutAnimation, StatusBar, RefreshControl, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, AppState, requireNativeComponent, type ViewProps,
} from 'react-native';
import Video from 'react-native-video';
import {SafeAreaInsetsContext, SafeAreaListener, initialWindowMetrics} from 'react-native-safe-area-context';
import {CloudDocument, isContinuable, progressPercent, sameWatchTitle, type WatchEntry, type MyListEntry} from './src/auth/cloudSync';
import {archiveRows, historyCatalog, historyKey, resolveContinueWatching, watchRecord} from './continueWatching';
import {catalogFocusTarget} from './src/components/catalogFocus';
import {catalogColumns, catalogIdentities, catalogItemKey, catalogRowMetrics, catalogWindow, resolveCatalogCard, nextCatalogView, restoreCatalogView, type CatalogViewMode} from './src/components/catalogLayout';
import {HomeFilterSheet, defaultFilters, hasFilters, type HomeFilters} from './src/components/HomeFilterSheet';
import {GlassSurface, LiveBackdrop} from './src/components/GlassSurface';
import {useReducedMotion} from './src/components/OnyxGlass';
import {navigationHaptics} from './src/utils/navigationHaptics';
import {LiquidBottomBar, dockClearance, useHomeDockInsets} from './src/components/LiquidBottomBar';
import {CatalogWindow, CatalogWindowObserver, useCatalogWindow} from './src/components/CatalogWindow';
import {ProfileSkeleton} from './src/profiles/ui/ProfileSkeleton';
import {ProfileExperience, type ProfileNavigation} from './src/profiles/ui/ProfileExperience';
import {ProfileHub} from './src/profiles/ui/ProfileHub';
import {Portrait} from './src/profiles/ui/ProfileControls';
import {ProfileProvider, useProfiles, useProfileStore} from './src/profiles/ProfileContext';
import {OnyxHeartButton} from './src/components/OnyxHeartButton';
import {OnyxDownloadButton} from './src/components/OnyxDownloadButton';
import {useDebugMode, writeDebugLog} from './src/utils/debugMode';
import {useSeriesMotion} from './src/components/useSeriesMotion';
import {useEpisodeTextMotion} from './src/components/useBrowseMotion';
import {visiblePosterRect, usePosterMotion, usePosterBinding, PosterAnchor, PosterOverlay, type CardAnchor} from './src/components/PosterFlight';
import {VoiceSearchControl} from './src/components/VoiceSearchControl';
import type {VoiceResult} from './src/components/voiceSearch';
import {CatalogSearchInput, SearchBackdrop, SearchFocusRing} from './src/components/CatalogSearchInput';
import {CatalogTitleCache, hydrateInWaves} from './src/components/catalogHydration';
import {ArtworkPrefetch, loadedBackdrops} from './src/components/artworkPrefetch';
import {catalogBatch, useVisibleCatalogUpdates} from './src/components/catalogBatch';
import {useCatalogViewport} from './src/components/useCatalogViewport';
import {EpisodeCardFrame} from './src/components/EpisodeCardFrame';
import {InlineTrailer} from './src/trailers/InlineTrailer';
import {StreamLoadingCover} from './src/player/StreamLoadingCover';
import {episodeIdentity, episodeMetadata, normalizeSeriesTitle, type EpisodeMetadata} from './src/components/episodeMetadata';
import {episodePlan, useEpisodePlan} from './src/components/useEpisodePlan';
import {episodeDisplayTitle, episodePresentation, episodeTrayTags, fileTrayQuality, watchTrayQuality, watchTrayTags} from './src/components/playerControls';
import {playerTrackLabel} from './src/components/playerTrackLabel';
import {currentTitle, followingEpisode, indexCatalogFolder, isCollectionMovie, ownedCollectionFiles, studioLibrary, watchNext, type StudioEntry} from './src/components/studioCatalog';
import {tmdbImagePath} from './tmdbEndpoints';
import {distinctBackdrop, metadataBackdrop} from './src/components/tmdbBackdrops';
import {ArtworkEnabled, artworkTarget, titleArtwork, useTitleArtwork, type BackdropRepair} from './src/components/tmdbArtwork';
import {SeriesDetail, type SeriesEpisodeRow, type SeriesAction, type SeriesSeason} from './src/components/SeriesDetail';
import {MovieCollection, CollectionPoster, CollectionEdges} from './src/components/MovieCollection';
import {useCollectionMetadata, type CollectionArt} from './src/components/collectionMetadata';
import {collectionMovies, collectionPosters, collectionProgressLookup, type CollectionMovie} from './src/components/collectionMovies';
import {artworkResizeMethod, displayArtwork, largeArtworkScreen} from './src/components/imageSizing';
import {DetailHeaderGlass} from './src/components/DetailHeaderGlass';
import {DetailBackdrops} from './src/components/DetailBackdrops';
import {heroReleases, localReleaseDay} from './src/components/heroReleases';
import {FlashList} from '@shopify/flash-list';
import {CachedPosterImage} from './src/components/CachedPosterImage';
import {CatalogArtMotion, ObsidianShimmer, ShimmerBlock} from './src/components/ObsidianShimmer';
import {ContinueWatchingArt} from './src/components/ContinueWatchingArt';
import {HeroPlaceholder, type HeroCard} from './src/components/StudioRails';
import {HeroAmbientFrame} from './src/components/HeroAmbientFrame';
import {FeaturedHero} from './src/components/FeaturedHero';
import {usePlaybackNotice} from './src/player/usePlaybackNotice';
import {useFullscreenFrame} from './src/player/useFullscreenFrame';
import {PlayerValue} from './src/player/playerValue';
import {TrackPreferences, trackSubject} from './src/player/trackPreferences';
import {matchTrack, trackFingerprint, type PlayerTrack, type TrackKind} from './src/player/trackFingerprint';
import {onyxHaptics} from './src/utils/onyxHaptics';
import {HudPlayGlyph, SpeedReadout, PlayerLevelIndicator, SeekThumb, StudioHud, StudioSettings, StudioSpinner, type StudioTab} from './src/components/StudioPlayer';
import {TrayChevron, WatchTray, trayPeekHeight, type PlayerTrayTab, type TrayCard} from './src/components/PlayerTray';
import {FitHud} from './src/components/PlayerGlass';
import {LockGestureSurface} from './src/components/LockGestureSurface';
import {PlayerLock, pulseLockHaptic, type PlayerLockHandle} from './src/components/PlayerLock';
import {UpdateModal} from './src/components/UpdateModal';
import {titleKeys, useLibraryNotifications} from './src/libraryNotifications';
import {useAppUpdates} from './src/updates/useAppUpdates';
import {ChoiceModal, useChoiceModal} from './src/components/ChoiceModal';
import {stopIntroSound} from './src/startupSound';
import {StudioDiagnostics, type StudioPage} from './src/components/StudioDiagnostics';
import {homeHeaderInset, homeHeaderTop, HomeRevealSurface, OnyxHeaderBrand} from './src/components/OnyxHeaderBrand';
import {MediaSpecsCard, SpecReveal, SpecTile, specStyles} from './src/components/MediaSpecs';
import {useEpisodeSwitch} from './src/player/useEpisodeSwitch';
import {groupEpisodeVersions, seasonProfiles, seasonKey, type SeasonPreferences} from './src/components/episodeVersions';
import {editionIndex, playbackEditions} from './src/components/playbackEditions';
import {SelectedVersionCard, VersionSheet, versionPresentation} from './src/components/VersionCard';
import {DeferredDetailDiscovery, DetailAbout} from './src/components/DetailDiscovery';
import {cachedTitleDetails, detailsTarget, repairDetailsBackdrop, resolveTitleMetadata, type TitleDetails} from './src/components/titleDiscovery';
import {editionCacheKeys, incompleteTitle, mergeCast, mergeCatalogMetadata, mergeTitleMetadata, needsTitleDetails, realOverview, titleMeta, titleRating, type DiscoveryMeta as MediaMetadata} from './src/components/titleMetadata';
import {videoMetrics} from './src/components/detailMedia';
import {MetadataBadges} from './src/components/MetadataBadges';
import {ArtShade, MicroPill, catalogTitle, canPlayFromCatalog} from './src/components/CatalogArt';
import { LoginGate } from './src/auth/LoginGate';
import DvdSubtitleOverlay from './DvdSubtitleOverlay';
import {CaptionMenu, LiveCaptionOverlay} from './src/player/LiveCaptionControls';
import {captionContext, captionLanguage} from './src/player/liveCaptions';
import { DeviceHdrCaps, StreamHdrFlags, hasHdr10Base, hdrPlaybackRoute } from './hdrRouting';
import InAppAudioFileBrowser from './InAppAudioFileBrowser';
import {
  ShimmerCardGrid,
  FadeInPoster,
  DiscInspectLoader,
  DownloadProgress,
  TopSyncProgressBar,
  TactileSpringPressable,
  StaggeredSection,
  SlideUpSheet,
  SeekBurstOverlay, useSeekFeedback,
  DownloadPulseBadge,
  BitrateMeterBar,
  MiniEqualizerPulse,
  AnimationActiveProvider,
  useContinueWatchingPush,
  useIsAppActive,
} from './LoadingAnimations';
import { catalogRequest, catalogJson, inCatalogSlot } from './catalogRequests';
import Orientation from 'react-native-orientation-locker';
import Icon from 'react-native-vector-icons/MaterialIcons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { inspectRegisteredMember, MediaInfoProbes } from './mediaInfoProbe';
import { isArchiveProxyUrl, resumePositionReached, usePlaybackSource } from './playbackSession';
import {PortraitSettingsSheet} from './src/components/PortraitSettingsSheet';
import Motion, {useAnimatedStyle, type SharedValue} from 'react-native-reanimated';
import {GestureDetector} from 'react-native-gesture-handler';
import {useLandscapePan, useWatchMotion} from './src/player/verticalSwipes';
import {MiniProgress, playbackFraction, FloatingControls, useFloatingPlayer, usePortraitPan, useWatchDetailOpacity, useWatchFrameStyle} from './src/components/FloatingPlayer';
import {initialWatchMode, watchBack, type WatchMode, type WatchSession} from './watchPresentation';
import { resolveArchiveMember, isArchiveMember, isIsoArchiveUrl, withArchiveTimeout, playbackDuration, playbackErrorMessage, getPlayableUrl, encodeLibraryName, archiveSourceUrl, isoMovieDetails, sameShowEpisodes } from './archivePlayback';
import {
  ParsedMediaInfo,
  FolderClassification, mediaInfoKey,
  parseMediaFilename,
  extractSeasonNumberFromFolder,
  seasonNumbersInName,
  formatOwnedSeasons,
  isAmbiguousDriveFolder,
  isSeriesContainerItem,
  highestResolutionLabel,
  hasExplicitSeriesFolderMarker, classifyFolderContents,
  prepareCatalogItems, selectCatalogItems, processCatalogItems,
  metadataCacheKey,
  legacyMetadataCacheKeys,
  isUsableCachedMetadata, validTmdbId,
  isQualityOnlyTitle,
} from './mediaClassification';

import { linkedWatchKeys, watchAliases } from './watchHistory';

const {
  VideoPlayerManager, SubtitleFileModule, DownloadEngine, MediaInfoModule, SecurityVault,
} = NativeModules;

const IS_TV = Platform.isTV;
const MobileCatalog = Animated.createAnimatedComponent(FlashList<any>);
const catalogViewability = {minimumViewTime: 0, itemVisiblePercentThreshold: 0};
const explicitCatalogAnchor = {disabled: true};
const historyCardKey = (item: {id: string}) => item.id;
const historyGap = 10;
const historyInset = 6;
const HistoryGap = () => <View style={{width: historyGap}}/>;
const DISABLED_TRACK = { type: 'disabled' } as const;
const CW_STORAGE_KEY = 'gdstream_cw_history_v2';

// AsyncStorage v3 returns a record from getMany; callers below consume ordered pairs.
const readStoragePairs = async (keys: string[]) => {
  const values = await AsyncStorage.getMany(keys);
  return keys.map(key => [key, values[key]] as const);
};

const standaloneProbeCandidate = (file: any) => !file.isZipEntry && (!/\.(mkv|mp4|avi|mov|webm|m4v|iso)$/i.test(file.name) || /mp2t/i.test(file.mimeType || ''));

let directoryAttempt = 0;

interface RealMediaInfo extends StreamHdrFlags {
  width: number;
  height: number;
  resolution: string;
  videoCodec: string;
  videoBitrateMbps?: number;
  frameRate: number;
  durationSec: number;
  totalBytes: number;
  hasDV: boolean;
  hasHDR: boolean;
  dvProfile: number;
  hasAtmos: boolean;
  audioTracks: Array<{ language: string; codec: string; channels: string; bitrateKbps: number; summary: string }>;
  subtitleTracks: Array<{ language: string; format: string }>;
  languages: string[];
}

interface DownloadItem {
  noticeKey?: string;
  id: string;
  fileName: string;
  title: string;
  poster: string;
  url: string;
  filePath: string;
  totalBytes: number;
  downloadedBytes: number;
  speedBytesPerSec: number;
  progress: number;
  status: 'downloading' | 'paused' | 'completed' | 'missing' | 'error';
  threadsCount: number;
}

const localDownloadUri = (path: string) => /^(file|content):/i.test(path) ? path : 'file://' + path;
const deletedMessage = 'File was deleted from storage';
class MissingDownload extends Error {}

async function checkDownload(path: string | null): Promise<boolean> {
  try {
    return await DownloadEngine?.reconcileDownloads?.(path) === true;
  } catch {
    // Fail closed for local playback. Catalog items still have their online source.
    return false;
  }
}

const rootPath = (item: any) => '/0:/' + encodeLibraryName(item.name) + '/';
function allRootItems(files: any[], classifications: Record<string, FolderClassification>, identities: Record<string, Pick<MediaMetadata, 'tmdbId' | 'mediaType'>>) {
  return processCatalogItems({rawList: files, isEpFolder: false, searchQuery: '', activeCategory: 'all',
    sortBy: 'newest', folderClassifications: classifications, metadataMap: identities, getFolderPath: rootPath});
}

type ArchiveListing = {path: string; url: string; size: number};
interface SeriesView {
  files: any[]; displayPath: string; seasons: SeasonFolderItem[]; season: SeasonFolderItem | null; title: string;
}
function hasEpisodeRows(view: SeriesView) {
  return Array.isArray(view?.files) && view.files.some(file => file?.name && !file.isZipEntry && parseMediaFilename(file.name).episodeNum > 0);
}

interface SeasonFolderItem {
  seasonNum: number;
  label: string;
  folderName: string;
  path: string;
}

function isCollectionCard(file: any, info: FolderClassification | undefined, official: boolean, knownTV: (name: string, item: any) => boolean) {
  return file.mimeType?.includes('folder') && (info?.kind === 'collection' || (!info && official)) &&
    !hasExplicitSeriesFolderMarker(file.name) && !knownTV(file.name, file);
}

const formatBytes = (bytes: number) => {
  if (!bytes || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) { val /= 1024; idx++; }
  return `${val.toFixed(idx >= 3 ? 2 : 1)} ${units[idx]}`;
};

const formatRuntime = (seconds: number) => {
  if (!seconds || seconds <= 0) return '';
  const totalMin = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

const formatTime = (seconds: number) => {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
};

const formatRemainingLabel = (savedSec: number, totalDur: number) => {
  if (totalDur > savedSec + 30) {
    const remSec = totalDur - savedSec;
    const totalMin = Math.max(1, Math.round(remSec / 60));
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
  }
  return `at ${formatTime(savedSec)}`;
};

const getVersionTag = (name: string): string => {
  const n = name.toUpperCase();
  const tags: string[] = [];
  if (/\bREMUX\b/.test(n)) tags.push('BluRay REMUX');
  else if (/\b(BLURAY|BLU-RAY|BDRIP|BRRIP)\b/.test(n)) tags.push('BluRay');
  else if (/\b(WEB-DL|WEBDL|WEB\s*DL)\b/.test(n)) tags.push('WEB-DL');
  else if (/\bWEBRIP\b/.test(n)) tags.push('WEBRip');
  else tags.push('Standard');

  if (/\b(2160P|4K|UHD)\b/.test(n)) tags.push('4K');
  else if (/\b1080P\b/.test(n)) tags.push('1080p');
  else if (/\b720P\b/.test(n)) tags.push('720p');

  if (/\b(DV|DOVI|DOLBY\s*VISION)\b/.test(n)) tags.push('DV');
  if (/\b(HDR10\+|HDR10|HDR)\b/.test(n)) tags.push('HDR');
  return tags.join(' • ');
};

const ActiveLayerContext = createContext<string>('home');
const FocusLayerContext = createContext<string>('home');
const HeaderFocusableContext = createContext<boolean>(true);
const ReduceCardMotion = createContext(false);

// Keep the native lists and their offsets mounted. Publish the inactive state once
// so descendants can stop their timers, then resume with the latest props on return.
const CatalogSurface = React.memo(function CatalogSurface({children}: React.PropsWithChildren<{covered: boolean}>) {
  return <>{children}</>;
}, (previous, next) => previous.covered && next.covered);

const ContinueWatchingHeader = React.memo(function ContinueWatchingHeader({render}: {render: () => React.ReactNode}) {
  return <>{render()}</>;
});

const tvFocusRegistry: Record<string, any> = {};
let currentFocusedId = '';
let previousFocusedId = '';
let lastFocusChangeTime = 0;
let pendingInitialFocusId = '';
let onGlobalTvActivity: (() => void) | null = null;

const focusById = (id: string): boolean => {
  if (!id) return false;
  let triggered = false;
  if (IS_TV && VideoPlayerManager?.focusByNativeId) {
    try {
      VideoPlayerManager.focusByNativeId(id);
      triggered = true;
    } catch (_e) {}
  }
  const target = tvFocusRegistry[id];
  if (target && typeof target.focus === 'function') {
    try {
      target.focus();
      triggered = true;
    } catch (_e) {}
  }
  return triggered;
};

const requestInitialScreenFocus = (id: string) => {
  if (!IS_TV || !id) return;
  pendingInitialFocusId = id;
  focusById(id);
};

const SELECT_HOLD_MS = 350;

// TV Select reports down/up separately from the native click. Listen only
// while the control owns focus, leaving directional navigation to Android.
function useSelectHold(active: boolean, onHold: () => void) {
  const [focused, setFocused] = useState(false);
  const held = useRef(false);
  const open = useRef(onHold);
  open.current = onHold;
  useEffect(() => {
    if (!Platform.isTV || !active || !focused) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = DeviceEventEmitter.addListener('onHWKeyEvent', ({eventType, eventKeyAction}) => {
      if (eventType !== 'select') return;
      if (eventKeyAction === 0 && timer === undefined) {
        held.current = false;
        timer = setTimeout(() => {
          if (held.current) return;
          held.current = true;
          open.current();
        }, SELECT_HOLD_MS);
      } else if (eventKeyAction === 1) {
        clearTimeout(timer);
        timer = undefined;
      }
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [active, focused]);
  return {held, focusProps: Platform.isTV ? {onFocus: () => setFocused(true), onBlur: () => setFocused(false)} : {}};
}

const EXIT_WINDOW_MS = 2000;

// Mounted exclusively at root Home. Leaving Home discards the first press,
// including when a modal or Android Recents temporarily covers the catalog.
function HomeExitPrompt({bottom, reduced}: {bottom: number; reduced: boolean}) {
  const [visible, setVisible] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let expires = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const now = Date.now();
      clearTimeout(timeout);
      if (now < expires) {
        expires = 0;
        setVisible(false);
        if (Platform.OS === 'android' && typeof NativeModules.IntroSoundModule?.exitAppCompletely === 'function') {
          NativeModules.IntroSoundModule.exitAppCompletely();
        } else {
          BackHandler.exitApp();
        }
        return true;
      }
      expires = now + EXIT_WINDOW_MS;
      navigationHaptics.selection();
      setVisible(true);
      timeout = setTimeout(() => {
        expires = 0;
        setVisible(false);
      }, EXIT_WINDOW_MS);
      return true;
    });
    return () => { sub.remove(); clearTimeout(timeout); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    opacity.setValue(1);
    if (reduced) return;
    const fade = Animated.timing(opacity, {toValue: 0, delay: EXIT_WINDOW_MS - 160,
      duration: 160, useNativeDriver: true, isInteraction: false});
    fade.start();
    return () => { fade.stop(); opacity.setValue(1); };
  }, [visible, reduced, opacity]);
  return visible ? <Animated.View testID="home-exit-prompt" pointerEvents="none"
    style={[styles.exitPrompt, {bottom: bottom + dockClearance + 10, opacity}]}>
    <Text accessibilityLiveRegion="polite" style={styles.exitPromptText}>Press back again to exit</Text>
  </Animated.View> : null;
}

const parseSeasonFolderSpecs = (folderName: string): string[] => {
  const raw = String(folderName || '');
  const specs: string[] = [];
  if (/(2160p|4K|UHD)/i.test(raw)) specs.push('4K');
  else if (/1080p/i.test(raw)) specs.push('1080p');
  else if (/720p/i.test(raw)) specs.push('720p');

  if (/REMUX/i.test(raw)) specs.push('REMUX');
  else if (/Blu-?Ray|BDRip|BRRip/i.test(raw)) specs.push('BluRay');
  else if (/WEB[ ._-]?DL/i.test(raw)) specs.push('WEB-DL');
  else if (/WEB[ ._-]?Rip/i.test(raw)) specs.push('WEBRip');

  if (/\b(DoVi|DV|Dolby[ ._-]?Vision)\b/i.test(raw)) specs.push('DV');
  if (/HDR10\+/i.test(raw)) specs.push('HDR10+');
  else if (/HDR10/i.test(raw)) specs.push('HDR10');
  else if (/HDR/i.test(raw)) specs.push('HDR');

  if (/TrueHD/i.test(raw)) specs.push('TrueHD');
  else if (/DDP|DD\+|E-?AC-?3|Dolby Digital Plus/i.test(raw)) {
    const channels = /(?:DDP|DD\+|E-?AC-?3|Dolby Digital Plus)[ ._-]*(\d\.\d)/i.exec(raw)?.[1];
    specs.push(channels ? 'DDP ' + channels : 'DDP');
  }
  else if (/DTS-?HD/i.test(raw)) specs.push('DTS-HD');
  else if (/\bDTS\b/i.test(raw)) specs.push('DTS');

  if (/Atmos/i.test(raw)) specs.push('Atmos');

  if (/Dual|Multi|\b(HIN|TAM|TEL|ENG)[.\-_+](HIN|TAM|TEL|ENG)\b/i.test(raw)) {
    specs.push('Multi Audio');
  } else if (/\b(Tamil|Tam)\b/i.test(raw)) {
    specs.push('Tamil');
  } else if (/\b(Hindi|Hin)\b/i.test(raw)) {
    specs.push('Hindi');
  }
  return specs;
};

const PlayerViewport = Platform.OS === 'android'
  ? requireNativeComponent<ViewProps>('GDStreamPlayerViewport')
  : View;

const zoomPctToScale = (pct: number): number => {
  const clamped = Math.max(-100, Math.min(300, pct));
  return clamped >= 0 ? 1 + clamped / 100 : 1 + (clamped / 100) * 0.75;
};

const formatCompactAudioLabel = (
  track: { language: string; codec: string; channels: string; bitrateKbps: number; summary: string },
  hasAtmos?: boolean,
) => {
  const shortCodec = (track.codec || '')
    .replace(/Dolby TrueHD.*/i, hasAtmos ? 'TrueHD Atmos' : 'TrueHD')
    .replace(/Dolby Digital Plus.*/i, 'DD+')
    .replace(/Dolby Digital.*/i, 'DD')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = [
    track.language && track.language !== 'Undetermined' ? track.language : '',
    shortCodec ? (track.channels ? `${shortCodec} ${track.channels}` : shortCodec) : track.channels,
    track.bitrateKbps > 0 ? `${track.bitrateKbps}k` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' • ') : track.summary;
};

const FocusableButton = ({
  style,
  focusedStyle,
  onPress,
  onFocus: userOnFocus,
  onBlur: userOnBlur,
  children,
  hasTVPreferredFocus,
  activeOpacity = 0.8,
  disabled = false,
  focusId,
  isHeaderControl = false,
  catalog = false,
  enableSheen = false,
  touchScaleOnly = false,
  mediaCard = false,
  Component,
  ...rest
}: any) => {
  const [isFocused, setIsFocused] = useState(false);
  const btnRef = useRef<any>(null);
  const activeLayer = useContext(ActiveLayerContext);
  const myLayer = useContext(FocusLayerContext);
  const headerAllowed = useContext(HeaderFocusableContext);
  const isLayerActive = !disabled && (myLayer === activeLayer) && (!isHeaderControl || headerAllowed);

  useEffect(() => {
    if (focusId && isLayerActive && btnRef.current) {
      tvFocusRegistry[focusId] = btnRef.current;
      if (IS_TV && pendingInitialFocusId === focusId) {
        const targetToFocus = focusId;
        const t = setTimeout(() => {
          if (pendingInitialFocusId === targetToFocus) {
            focusById(targetToFocus);
          }
        }, 25);
        return () => {
          clearTimeout(t);
          if (tvFocusRegistry[focusId] === btnRef.current) {
            delete tvFocusRegistry[focusId];
          }
        };
      }
      return () => {
        if (tvFocusRegistry[focusId] === btnRef.current) {
          delete tvFocusRegistry[focusId];
        }
      };
    }
  }, [focusId, isLayerActive]);

  useEffect(() => {
    if (!isLayerActive && isFocused) {
      setIsFocused(false);
    }
  }, [isLayerActive, isFocused]);

  // The tactile rim animates on press independently of focus. Mobile cards
  // keep their press spring but must never mount the rim or acquire TV focus.
  const tv = Platform.isTV;
  const touchCard = mediaCard && !tv;
  const reduceCards = useContext(ReduceCardMotion);
  const scaleOnly = touchCard || (touchScaleOnly && !tv);
  const showFocus = isFocused && isLayerActive && !scaleOnly;
  const BtnComp: React.ComponentType<any> = Component || TactileSpringPressable;

  return (
    <BtnComp
      innerRef={btnRef}
      scaleOnly={scaleOnly}
      nativeID={isLayerActive && focusId ? focusId : undefined}
      disabled={disabled || !isLayerActive}
      focusable={isLayerActive && !touchCard}
      accessible={isLayerActive}
      highlighted={showFocus}
      enableSheen={enableSheen}
      glowColor={catalog ? '#FFFFFF' : showFocus ? '#FFD700' : 'rgba(229, 9, 20, 0.72)'}
      {...(catalog && tv ? {focusScale: 1.05} : {})}
      onPress={(e: any) => {
        if (onGlobalTvActivity) onGlobalTvActivity();
        if (onPress) onPress(e);
      }}
      onFocus={(e: any) => {
        if (touchCard) return;
        if (onGlobalTvActivity) onGlobalTvActivity();
        if (focusId) {
          if (pendingInitialFocusId === focusId || (isLayerActive && (myLayer === 'home' || myLayer === 'folder'))) {
            pendingInitialFocusId = '';
          }
          previousFocusedId = currentFocusedId;
          currentFocusedId = focusId;
          lastFocusChangeTime = Date.now();
        }
        setIsFocused(true);
        if (userOnFocus) userOnFocus(e);
      }}
      onBlur={(e: any) => {
        setIsFocused(false);
        if (userOnBlur) userOnBlur(e);
      }}
      style={[
        style,
        showFocus && (catalog ? styles.catalogFocused : styles.tvFocused),
        showFocus && focusedStyle,
      ]}
      {...rest}
      {...(touchCard && reduceCards && {activeScale: 1})}>
      {children}
    </BtnComp>
  );
};

// Use the same hero, poster and action measurements as the destination,
// including the landscape height limit on TV.
function detailHeroHeight(width: number, height: number) {
  return Math.min(width * 9 / 16, height * 0.62, 240);
}

function NotificationDetailsSkeleton() {
  const {width, height} = useWindowDimensions();
  return <View testID="opening-notification" style={styles.noticeCover} accessible accessibilityRole="progressbar"
    accessibilityLabel="Opening">
    <CatalogArtMotion active>
      <ShimmerBlock testID="notice-hero" style={[styles.detailHero, {height: detailHeroHeight(width, height), borderRadius: 0}]}/>
      <View style={styles.detailContent}>
        <View style={styles.detailHeaderRow}>
          <ShimmerBlock testID="notice-poster" style={styles.detailPosterThumb}/>
          <View style={{flex: 1}}>
            <ShimmerBlock style={{width: '86%', height: 24}}/>
            <View style={[styles.detailMetaRow, styles.detailMetaViewport]}>
              {[42, 46, 38].map(size => <ShimmerBlock key={size} style={{width: size, height: 18}}/>)}
            </View>
          </View>
        </View>
        <View style={styles.detailActionButtons}>
          <ShimmerBlock testID="notice-play" style={styles.primaryPlayButton}/>
          <View style={styles.detailActionRow}>
            {[0, 1, 2, 3].map(index => <ShimmerBlock key={index} style={styles.detailActionPill}/>)}
          </View>
        </View>
        <View style={{marginTop: 22, gap: 12}}>
          <ShimmerBlock style={{height: 13}}/>
          <ShimmerBlock style={{height: 13, width: '72%'}}/>
          <ShimmerBlock style={{height: 12, width: 98, marginTop: 12}}/>
          <ShimmerBlock style={{height: 54, borderRadius: 14}}/>
        </View>
      </View>
    </CatalogArtMotion>
  </View>;
}

const synopsisLine = IS_TV ? 25 : 23;
const synopsisToggleHeight = 38;

function DetailSynopsis({text, reserve}: {text: string; reserve: boolean}) {
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Let native text layout budget a fourth line for Read more before
  // onTextLayout reaches JS. Short summaries still size to their own text.
  const preview = reserve && !expanded;
  return <View style={{marginTop: 16}}>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={preview ? styles.synopsisReserve : styles.synopsisMeasure}>
      <Text style={styles.detailOverview} numberOfLines={4} onTextLayout={e => setLong(e.nativeEvent.lines.length > 3)}>{text}</Text>
    </View>
    <View testID="synopsis-copy" style={preview && StyleSheet.absoluteFill}>
      <Text style={styles.detailOverview} numberOfLines={expanded ? undefined : 3}>{text}</Text>
      {long && <FocusableButton catalog touchScaleOnly focusId="detail_synopsis" accessibilityRole="button"
        {...(!IS_TV && {focusable: false, activeScale: .99, pressedOpacity: .65})}
        accessibilityState={{expanded}} style={styles.synopsisToggle} onPress={() => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setExpanded(value => !value);
        }}>
        <Text style={styles.detailActionLabel}>{expanded ? 'Less' : 'Read more'}</Text>
        <Icon name={expanded ? 'expand-less' : 'expand-more'} size={16} color="#D7D2DB" />
      </FocusableButton>}
    </View>
  </View>;
}

const parseCueTime = (ts: string) => {
  const m = ts.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
  if (!m) return -1;
  return parseInt(m[1] || '0', 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4].padEnd(3, '0'), 10) / 1000;
};

const parseSubtitleFile = (raw: string) => {
  const cues: Array<{ start: number; end: number; text: string }> = [];
  const blocks = raw.replace(/\r/g, '').replace(/^WEBVTT.*\n/i, '').split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.split('\n').filter(l => l.trim() !== '');
    if (!lines.length) continue;
    const timeLineIdx = lines.findIndex(l => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [startStr, endStr] = lines[timeLineIdx].split('-->');
    const start = parseCueTime(startStr);
    const end = parseCueTime(endStr);
    if (start < 0 || end < 0) continue;
    const text = lines.slice(timeLineIdx + 1).map(l => l.replace(/<[^>]+>/g, '').trim()).filter(Boolean).join('\n');
    if (text) cues.push({ start, end, text });
  }
  return cues;
};

type LevelSample = {visible: boolean; type: 'brightness' | 'volume'; value: number};

const PlayerLevelHud = React.memo(function PlayerLevelHud({sample, meter, leftInset, rightInset}: {
  sample: PlayerValue<LevelSample>; meter: SharedValue<number>; leftInset: number; rightInset: number;
}) {
  const level = React.useSyncExternalStore(sample.subscribe, sample.snapshot);
  // Create the animated meter only on the first edge gesture. Keep it alive for fade-out.
  const [activated, setActivated] = useState(false);
  useEffect(() => {
    if (level.visible) setActivated(true);
  }, [level.visible]);
  if (!activated && !level.visible) return null;
  return <PlayerLevelIndicator {...level} meter={meter} leftInset={leftInset} rightInset={rightInset} />;
});

function describeSpecTracks(selectedProbe?: RealMediaInfo) {
  if (!selectedProbe) return;
  const counts = new Map<string, number>();
  for (const track of selectedProbe.subtitleTracks || []) {
    const label = track.language + ' • ' + track.format;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return {subtitles: Array.from(counts, ([label, count]) => ({label, count})),
    audio: (selectedProbe.audioTracks || []).map(track => formatCompactAudioLabel(track, selectedProbe.hasAtmos)),
    preferred: Math.max(0, selectedProbe.audioTracks?.findIndex(track => /tamil/i.test(track.language || track.summary || '')) ?? 0)};
}

const SpecTiles = React.memo(function SpecTiles({vMi, vRes, vItem, metrics, entryBytes, totalDur}: {
  vMi: RealMediaInfo; vRes?: string; vItem: {name: string; videoExtension?: string; archiveFormat?: string};
  metrics: ReturnType<typeof videoMetrics>; entryBytes: number; totalDur: number;
}) {
  const resDisplay = vRes === '4K' || vRes === '2160p' ? '4K UHD' : vRes || 'HD';
  const hdrTag = hasHdr10Base(vMi) ? (vMi.hasHDR10Plus ? 'HDR10+' : 'HDR10') : vMi.hasHLG ? 'HLG' : '';
  const dynamicRangeTag = [vMi.hasDV && 'DV', hdrTag].filter(Boolean).join(' + ') || 'SDR';
  const lowerName = String(vItem.name || '').toLowerCase();
  const isDvdContainer = vItem?.videoExtension === 'vob' || /\b(dvd|video_ts|vob)\b/.test(lowerName);
  const isIsoContainer = vItem?.archiveFormat === 'ISO' || /\.iso$|m2ts$/.test(lowerName);
  const containerLabel = isDvdContainer
    ? 'DVD • VIDEO_TS'
    : isIsoContainer
    ? 'BDMV • ISO'
    : /\.mkv$/.test(lowerName)
    ? 'MKV • Matroska'
    : /\.mp4$|\.m4v$/.test(lowerName)
    ? 'MP4 • MPEG-4'
    : 'Digital Stream';
  const fpsClean = vMi.frameRate > 0 ? vMi.frameRate.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : '';
  return (
    <View style={specStyles.grid}>
      <SpecTile>
        <Text style={specStyles.label}>RESOLUTION & CODEC</Text>
        <View style={styles.miTileBadgesRow}>
          <MicroPill label={resDisplay} amber={resDisplay === '4K UHD'} />
          {!!metrics.codec && <MicroPill label={metrics.codec} />}
          <MicroPill label={dynamicRangeTag} amber={vMi.hasDV} />
        </View>
        <Text style={specStyles.secondary}>
          {vMi.width > 0 ? `${vMi.width}×${vMi.height}` : containerLabel}
        </Text>
      </SpecTile>

      <SpecTile>
        <Text style={specStyles.label}>BITRATE & FPS</Text>
        <Text style={specStyles.value}>{metrics.label}</Text>
        {!!fpsClean && <Text style={specStyles.secondary}>{fpsClean} fps</Text>}
        {metrics.mbps > 0 && <BitrateMeterBar bitrateMbps={metrics.mbps} maxMbps={120} delayMs={0} />}
      </SpecTile>

      <SpecTile>
        <Text style={specStyles.label}>FILE SIZE</Text>
        <Text style={specStyles.value}>
          {entryBytes > 0 ? formatBytes(entryBytes) : '—'}
        </Text>
        <Text style={specStyles.secondary}>Total stream size</Text>
      </SpecTile>

      <SpecTile>
        <Text style={specStyles.label}>RUNTIME</Text>
        <Text style={specStyles.value}>
          {totalDur > 0 ? formatRuntime(totalDur) : '—'}
        </Text>
        <Text style={specStyles.secondary}>
          {fpsClean ? `${containerLabel} • ${fpsClean} fps` : containerLabel}
        </Text>
      </SpecTile>
    </View>
  );
});

type SpecRowsProps = {
  vMi: RealMediaInfo; specTracks: ReturnType<typeof describeSpecTracks>;
};

const AudioSpecRows = React.memo(function AudioSpecRows({vMi, specTracks}: SpecRowsProps) {
  if (!vMi.audioTracks?.length) return null;
  const preferredAudioIdx = specTracks?.preferred;
  return (
    <View style={styles.miSpecRow}>
      <Text style={specStyles.label}>AUDIO ({vMi.audioTracks.length})</Text>
      <View style={styles.miTrackPillWrap}>
        {specTracks?.audio.map((label, idx) => {
          const isPreferred = idx === preferredAudioIdx;
          return (
            <View key={idx} style={[styles.miAudioPill, isPreferred && styles.miAudioPillPreferred]}>
              <View style={styles.miAudioRowInner}>
                {isPreferred && <MiniEqualizerPulse active={true} color="#F5C518" />}
                <Text style={[styles.miAudioPillText, isPreferred && { color: '#FFF', fontWeight: '800' }]}>
                  {label}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
});

const SubtitleSpecRows = React.memo(function SubtitleSpecRows({vMi, specTracks}: SpecRowsProps) {
  const [subsExpanded, setSubsExpanded] = useState(false);
  if (!vMi.subtitleTracks?.length) return null;
  const groupedSubs = specTracks?.subtitles || [];
  const INITIAL_SUB_LIMIT = 6;
  const visibleSubs = subsExpanded ? groupedSubs : groupedSubs.slice(0, INITIAL_SUB_LIMIT);
  const hiddenCount = groupedSubs.length - visibleSubs.length;
  return (
    <View style={styles.miSpecRow}>
      <Text style={specStyles.label}>SUBTITLES ({vMi.subtitleTracks.length})</Text>
      <View style={styles.miTrackPillWrap}>
        {visibleSubs.map((gs, idx) => (
          <View key={gs.label} style={[styles.miSubPill, idx === 0 && styles.miSubPrimary]}>
            <Text style={styles.miSubPillText}>
              {gs.count > 1 ? `${gs.label} ×${gs.count}` : gs.label}
            </Text>
          </View>
        ))}
        {groupedSubs.length > INITIAL_SUB_LIMIT && (
          <FocusableButton
            focusId="detail_subs_toggle"
            style={[styles.miSubPill, { backgroundColor: '#1E2433', borderColor: '#4B5563' }]}
            onPress={() => setSubsExpanded(prev => !prev)}>
            <Text style={[styles.miSubPillText, { color: '#F5C518', fontWeight: '800' }]}>
              {subsExpanded ? 'Show less' : `+${hiddenCount} more`}
            </Text>
          </FocusableButton>
        )}
      </View>
    </View>
  );
});

const hiddenAudioStyle = {width: 0, height: 0};
type VideoProps = React.ComponentPropsWithRef<typeof Video> & {
  level: PlayerValue<number>; ducked?: boolean; externalTrack?: {uri: string; syncMs: number};
};

// Browser navigation creates fresh closures. Forward them without reconciling
// the native player. A retired source keeps its own callbacks and session guards.
function SessionVideo({dockSession, ...props}: VideoProps & {dockSession?: object}) {
  const live = useMemo(() => ({current: props}), [dockSession]);
  React.useLayoutEffect(() => { live.current = props; });
  const events = useMemo<Partial<VideoProps> | undefined>(() => {
    if (!dockSession) return;
    const shared: Partial<VideoProps> = {
      onLoad: event => live.current.onLoad?.(event),
      onProgress: event => live.current.onProgress?.(event),
    };
    // The auxiliary audio player only registers load and progress.
    if (!live.current.onReadyForDisplay) return shared;
    return {
      ...shared,
      onAudioBecomingNoisy: () => live.current.onAudioBecomingNoisy?.(),
      onAudioFocusChanged: event => live.current.onAudioFocusChanged?.(event),
      onReadyForDisplay: () => live.current.onReadyForDisplay?.(),
      onLoadStart: event => live.current.onLoadStart?.(event),
      onBuffer: event => live.current.onBuffer?.(event),
      onAudioTracks: event => live.current.onAudioTracks?.(event),
      onTextTracks: event => live.current.onTextTracks?.(event),
      onEnd: () => live.current.onEnd?.(),
      onError: event => live.current.onError?.(event),
    };
  }, [dockSession, live]);
  return <VolumeVideo {...props} {...events}/>;
}

const VolumeVideo = React.memo(function VolumeVideo({level, ducked, externalTrack, ...props}: VideoProps) {
  const volume = Math.min(1, React.useSyncExternalStore(level.subscribe, level.snapshot)) * (ducked ? 0.2 : 1);
  const track = useMemo(() => externalTrack
    ? {type: 'external', value: JSON.stringify({...externalTrack, volume})} : props.selectedAudioTrack,
    [externalTrack, volume, props.selectedAudioTrack]);
  return <Video {...props} selectedAudioTrack={track as typeof props.selectedAudioTrack} volume={props.muted ? 0 : volume} />;
});

const PlayerTimeline = React.memo(function PlayerTimeline({clock, scrubClock, isScrubbing, duration: length,
  progressBarRef, progressBarMetrics, panHandlers, seekbar}: {
  seekbar: SharedValue<{x: number; y: number; width: number; height: number}>;
  clock: PlayerValue<number>; scrubClock: PlayerValue<number>; isScrubbing: boolean; duration: PlayerValue<number>;
  progressBarRef: React.RefObject<React.ComponentRef<typeof View> | null>; progressBarMetrics: React.RefObject<{pageX: number; width: number}>;
  panHandlers: ReturnType<typeof PanResponder.create>['panHandlers'];
}) {
  const display = isScrubbing ? scrubClock : clock;
  const effectiveDisplayTime = React.useSyncExternalStore(display.subscribe, display.snapshot);
  const [progressWidth, setProgressWidth] = useState(0);
  const duration = React.useSyncExternalStore(length.subscribe, length.snapshot);
  if (duration <= 0) return null;
  const progressPercent = playbackFraction(effectiveDisplayTime, duration) * 100;
  const remainingTime = Math.max(0, duration - effectiveDisplayTime);
  const timeLabelWidth = 160;
  const safeBarWidth = progressWidth > 0 ? progressWidth : 300;
  const thumbPixelX = (progressPercent / 100) * safeBarWidth;
  const timeLeftPx = Math.max(0, Math.min(safeBarWidth - timeLabelWidth, thumbPixelX - timeLabelWidth / 2));
  return (
    <View pointerEvents="box-none" style={styles.netflixScrubberRow}>
      <Text style={styles.netflixTimeLabel}>{formatTime(effectiveDisplayTime)}</Text>
      <View
        ref={progressBarRef} testID="player-seekbar"
        style={styles.netflixProgressHitBox}
        onLayout={e => {
          const w = e.nativeEvent.layout.width;
          setProgressWidth(w);
          progressBarRef.current?.measureInWindow?.((x: number, y: number, mw: number, mh: number) => {
            seekbar.value = {x, y, width: mw || w, height: mh};
            progressBarMetrics.current = { pageX: x, width: mw || w };
          });
        }}
        {...panHandlers}>
        {isScrubbing && duration > 0 && (
          <View testID="scrub-time" style={[styles.scrubLabel, {left: timeLeftPx}]} pointerEvents="none">
            <View style={styles.scrubTimePill}>
              <Text style={styles.scrubTimeText}>
                {formatTime(effectiveDisplayTime)} / {formatTime(duration)}
              </Text>
            </View>
          </View>
        )}
        <View style={[styles.netflixProgressTrack, isScrubbing && { height: 6, borderRadius: 3 }]} pointerEvents="none" />
        <View style={[styles.netflixProgressFill, { width: `${progressPercent}%` }, isScrubbing && { height: 6, borderRadius: 3 }]} pointerEvents="none" />
        <SeekThumb percent={progressPercent} scrubbing={isScrubbing} />
      </View>
      <Text style={styles.netflixTimeLabel}>-{formatTime(remainingTime)}</Text>
    </View>
  );
});

const ExternalSubtitle = React.memo(function ExternalSubtitle({clock, cues, delay, size, bottom}: {
  clock: PlayerValue<number>; cues: ReturnType<typeof parseSubtitleFile>; delay: number; size: number; bottom: number;
}) {
  const activeText = useCallback(() => {
    const time = clock.current - delay;
    return cues.find(cue => time >= cue.start && time <= cue.end)?.text || '';
  }, [clock, cues, delay]);
  const text = React.useSyncExternalStore(clock.subscribe, activeText);
  return text ? <View testID="external-subtitles" style={[styles.externalSubtitleContainer, {bottom}]} pointerEvents="none">
    <Text style={[styles.externalSubtitleText, {fontSize: size}]}>{text}</Text>
  </View> : null;
});

const normalizeAudioTrackSpec = (rawSpec: string, index: number, allSpecs: string[], fileName: string): string => {
  if (!rawSpec) return '';
  let spec = rawSpec;
  const brMatch = spec.match(/(\d+)\s*kbps/i);
  const kbps = brMatch ? parseInt(brMatch[1], 10) : 0;

  if (kbps > 0 && kbps < 384) {
    spec = spec
      .replace(/Dolby Atmos \(DD\+\)/gi, 'Dolby Digital Plus (DD+)')
      .replace(/Dolby Digital Plus with Dolby Atmos/gi, 'Dolby Digital Plus (DD+)')
      .replace(/\bAtmos\b/gi, 'DD+');
    return spec;
  }

  if (allSpecs.length > 1 && /Atmos/i.test(spec)) {
    const allKbps = allSpecs.map(s => {
      const m = s.match(/(\d+)\s*kbps/i);
      return m ? parseInt(m[1], 10) : 0;
    });
    const maxKbps = Math.max(...allKbps);
    if (maxKbps >= 448 && kbps > 0 && kbps < maxKbps) {
      spec = spec
        .replace(/Dolby Atmos \(DD\+\)/gi, 'Dolby Digital Plus (DD+)')
        .replace(/Dolby Digital Plus with Dolby Atmos/gi, 'Dolby Digital Plus (DD+)');
    }
  }
  return spec;
};

function CatalogCardFrame({episode, pending, list, style, children}: React.ComponentProps<typeof EpisodeCardFrame> & {episode: boolean}) {
  return episode ? <EpisodeCardFrame pending={pending} list={list} style={style}>{children}</EpisodeCardFrame>
    : <View style={style}>{children}</View>;
}

// Keep the displayed source attached to its press handler across cell recycling.
interface CatalogCardItemProps {
  posterBridge: ReturnType<typeof usePosterMotion>['bridge'];
  item: any; index: number; isFolderCard: boolean; numColumns: number;
  title: string; year: string; season: string; cardRes: string; hasDV: boolean;
  rating: string; isFav: boolean; progress: number; footer: string; listDetail: string;
  canPlay: boolean; artTarget: string; imageUri?: string; tint?: string;
  collection?: {name: string; count?: number; art?: CollectionArt | null; tiles: string[]};
  seriesFolder: boolean; seriesCard: boolean; episodePending: boolean; artWidth: number; footerHeight: number; listHeight: number;
  onSelect: (item: any, folder: boolean, play: boolean, anchor?: CardAnchor) => void;
  onRecordFocus: (folder: boolean, focusId: string) => void;
}

const CatalogCardItem = React.memo(function CatalogCardItem({
  item, index, isFolderCard, numColumns, title, year, season, cardRes, hasDV, rating, isFav,
  progress, footer, listDetail, canPlay, artTarget, collection, imageUri: fallbackImage, tint: fallbackTint, seriesFolder, seriesCard, episodePending,
  artWidth, footerHeight, listHeight, onSelect, onRecordFocus, posterBridge,
}: CatalogCardItemProps) {
  const artwork = useTitleArtwork(artTarget, false); // The viewport schedules artwork requests for these cells.
  const imageUri = displayArtwork(artwork?.posterUrl || fallbackImage, seriesCard ? 'thumbnail' : 'poster');
  const tint = numColumns === 1 ? displayArtwork(artwork?.heroBackdropUrl || fallbackTint, 'thumbnail') : undefined;
  const cardFocusId = (isFolderCard ? 'fcard_' : 'card_') + index;
  const handleFocus = useCallback(() => onRecordFocus(isFolderCard, cardFocusId),
    [onRecordFocus, isFolderCard, cardFocusId]);
  const itemId = catalogItemKey(item);
  const binding = usePosterBinding(itemId, imageUri);
  const {activeMovieId} = binding;
  // A recycled cell follows its new key without waiting for a list render on Back.
  const posterVisibility = useAnimatedStyle(() => ({opacity: activeMovieId.value === itemId ? 0 : 1}));
  const handlePressCard = useCallback((event?: import('react-native').GestureResponderEvent) => {
    handleFocus();
    if (IS_TV || collection || seriesCard || seriesFolder) {
      onSelect(item, isFolderCard, false);
      return;
    }
    // The grid footer sits below the artwork. Both ignore touches, so even a
    // title tap reports coordinates relative to the top of the pressable.
    const fallback = numColumns === 1
      ? {x: styles.listAction.padding, y: styles.listAction.padding, width: styles.listPosterFallback.width, height: styles.listPosterFallback.height}
      : {x: 0, y: 0, width: artWidth, height: artWidth * 1.5};
    const anchor = binding.capture(event, fallback);
    const card = anchor.node.current;
    // Never wait for native layout or start a second navigation from a late
    // callback. An interrupted return bypasses measurement altogether.
    if (event && anchor.uri && card?.measureInWindow && !posterBridge.returning && !posterBridge.dismiss) {
      const window = Dimensions.get('window');
      let measuring = true;
      try {
        card.measureInWindow((x, y, width, height) => {
          if (!measuring) return;
          const rect = {x, y, width, height};
          if (visiblePosterRect(rect, window)) anchor.rect = rect;
        });
      } catch {
        // A detached Fabric host can throw even though the tap has valid bounds.
      } finally {
        measuring = false;
      }
    }
    onSelect(item, isFolderCard, false, anchor);
  }, [handleFocus, item, isFolderCard, onSelect, collection, seriesFolder, seriesCard, binding, posterBridge, artWidth, numColumns]);
  const handlePlay = useCallback(() => {
    handleFocus();
    onSelect(item, isFolderCard, canPlay);
  }, [handleFocus, item, isFolderCard, canPlay, onSelect]);

  const [awaitImage, setAwaitImage] = useState(episodePending);
  React.useLayoutEffect(() => {
    if (episodePending) setAwaitImage(true);
    else if (!imageUri) setAwaitImage(false);
  }, [episodePending, imageUri]);
  const resolving = episodePending || (awaitImage && !!imageUri);
  const imageReady = useCallback(() => setAwaitImage(false), []);
  const badges = <>
    {collection && <MicroPill amber label={collection.count ? collection.count + (collection.count === 1 ? ' Movie' : ' Movies') : 'Collection'} />}
    {!!season && <MicroPill label={season} />}
    {!!cardRes && <MicroPill label={cardRes} />}
    {hasDV && <MicroPill label="Dolby Vision" />}
  </>;
  const frameProps = {episode: seriesCard, pending: resolving, list: numColumns === 1};
  const poster = <CachedPosterImage uri={imageUri} onLoad={binding.onLoad} onError={binding.onError} onLoadEnd={awaitImage ? imageReady : undefined}/>;
  const fadeDuration = seriesCard ? 0 : 120;
  if (numColumns === 1) {
    return <CatalogCardFrame {...frameProps} style={[styles.listCard, {height: listHeight}]}>
      {!!tint && <View pointerEvents="none" style={styles.listTint}><Image resizeMethod={artworkResizeMethod(tint)} fadeDuration={fadeDuration} source={{uri: tint}} style={styles.fillArt} /></View>}
      <FocusableButton catalog mediaCard focusId={cardFocusId} activeScale={collection ? 0.97 : undefined} style={styles.listAction} onFocus={handleFocus} onPress={handlePressCard}>
        <Motion.View testID="catalog-artwork" ref={binding.node} onLayout={binding.onLayout} collapsable={false} pointerEvents="none" style={[styles.listPosterFallback, posterVisibility]}>{collection && <CollectionPoster cached name={title} poster={collection.art?.poster} tiles={collection.tiles}/>}
          {!collection && poster}
        </Motion.View>
        <View pointerEvents="none" style={styles.listCardBody}>
          <Text style={styles.listCardTitle} numberOfLines={2}>{title}</Text>
          <View style={styles.listCardMetaRow}>{!!year && <Text style={styles.cardSubText}>{year}</Text>}{badges}</View>
          {!!listDetail && <Text style={styles.posterYear} numberOfLines={1}>{listDetail}</Text>}
        </View>
      </FocusableButton>
      <View style={styles.listEnd}>
        {!!rating && <MicroPill label={rating} />}
        <FocusableButton catalog mediaCard focusId={cardFocusId + '_action'} accessibilityRole="button"
          accessibilityLabel={(canPlay ? 'Play ' : 'Open ') + title} style={styles.listPlay}
          onFocus={handleFocus} onPress={handlePlay}>
          <Icon name={canPlay ? 'play-arrow' : 'chevron-right'} size={17} color="#191820" />
        </FocusableButton>
      </View>
    </CatalogCardFrame>;
  }

  return <CatalogCardFrame {...frameProps}
    style={[styles.posterGridSlot, isFolderCard || IS_TV ? {width: `${100 / numColumns - 2.4}%`}
      : {alignSelf: 'stretch', marginHorizontal: `${1.2 * numColumns}%`}]}>
    {collection && <CollectionEdges/>}
    <FocusableButton catalog mediaCard activeScale={collection ? 0.97 : undefined} focusId={cardFocusId} style={styles.posterCard} onFocus={handleFocus} onPress={handlePressCard}>
      <Motion.View testID="catalog-artwork" ref={binding.node} onLayout={binding.onLayout} collapsable={false} pointerEvents="none" style={[styles.posterImageContainer, posterVisibility, seriesCard && {aspectRatio: 16 / 9}, collection && {backgroundColor: 'transparent'}]}>
        {collection && <View style={[StyleSheet.absoluteFill, {top: 6, borderRadius: 10, overflow: 'hidden'}]}>
          <CollectionPoster cached name={title} poster={collection.art?.poster} tiles={collection.tiles}/></View>}
        {!collection && poster}
        <ArtShade subtle />
        <View style={styles.posterTopBadges}>{badges}</View>
        <View style={styles.posterBottomRow}>
          {!!rating && <MicroPill label={rating} />}
          {isFav && <Icon name="favorite" size={14} color="#FF758B" />}
        </View>
        {progress > 0 && <View style={styles.resumeBarBg}>
          <View style={[styles.resumeBarFill, {width: `${progress}%`}]} /></View>}
      </Motion.View>
      <View pointerEvents="none" style={[styles.posterCardFooter, {height: footerHeight}]}>
        <Text style={[styles.posterTitle, numColumns === 2 && styles.spaciousPosterTitle]} numberOfLines={2}>{title}</Text>
        <Text style={styles.posterYear} numberOfLines={1}>{footer}</Text>
      </View>
    </FocusableButton>
  </CatalogCardFrame>;
});

type HistoryList = Pick<FlatList, 'scrollToOffset'>;

function ContinueWatchingRail<T extends {id: string}>({data, renderItem, reduced}: {
  data: T[];
  renderItem: (info: {item: T; index: number}) => React.ReactElement;
  reduced: boolean;
}) {
  const list = useRef<HistoryList | null>(null);
  const attach = useCallback((node: HistoryList | null) => { list.current = node; }, []);
  const bounds = useRef({x: 0, viewport: 0, content: 0, count: data.length});
  const clamp = useCallback(() => {
    const {x, viewport, content} = bounds.current;
    if (!list.current || viewport <= 0 || content <= 0) return;
    const maxOffset = Math.max(0, content - viewport);
    if (x <= maxOffset) return;
    bounds.current.x = maxOffset;
    list.current.scrollToOffset({offset: maxOffset, animated: !reduced && !Platform.isTV});
  }, [reduced]);

  React.useLayoutEffect(() => {
    const previous = bounds.current.count;
    bounds.current.count = data.length;
    if (data.length >= previous) return;
    // FlashList can deliver the new content size after the data commit. The
    // cards have fixed widths, so we can correct the old offset on that frame.
    bounds.current.content = 2 * historyInset + data.length * styles.cwCard.width + (data.length - 1) * historyGap;
    clamp();
  }, [data.length, clamp]);

  const railProps = {
    ref: attach, horizontal: true, focusable: false, showsHorizontalScrollIndicator: false,
    data, keyExtractor: historyCardKey, ItemSeparatorComponent: HistoryGap,
    contentContainerStyle: {paddingHorizontal: historyInset}, renderItem, scrollEventThrottle: 16,
    onScroll: ({nativeEvent}: NativeSyntheticEvent<NativeScrollEvent>) => {
      const x = nativeEvent.contentOffset.x;
      bounds.current.x = I18nManager.isRTL ? nativeEvent.contentSize.width - nativeEvent.layoutMeasurement.width - x : x;
    },
    onLayout: ({nativeEvent}: LayoutChangeEvent) => {
      bounds.current.viewport = nativeEvent.layout.width;
      clamp();
    },
    onContentSizeChange: (width: number) => {
      bounds.current.content = width;
      clamp();
    },
  };
  return Platform.isTV
    ? <FlatList {...railProps} removeClippedSubviews={false} initialNumToRender={4} maxToRenderPerBatch={4} windowSize={5}/>
    : <FlashList {...railProps} drawDistance={440} maintainVisibleContentPosition={explicitCatalogAnchor}/>;
}

const ContinueWatchingCard = React.memo(function ContinueWatchingCard({
  id, idx, title, subtitle, target, still, showBackdrop, parentBackdrop, historyBackdrop, detailBackdrops,
  showPoster, parentPoster, historyPoster, cwPct, vaultReady, resume, details, remove,
}: {
  id: string; idx: number; title: string; subtitle: string; target: string; still?: string;
  showBackdrop?: string; parentBackdrop?: string; historyBackdrop?: string; detailBackdrops?: string[];
  showPoster?: string; parentPoster?: string; historyPoster?: string; cwPct: number; vaultReady: boolean;
  resume: (id: string) => void; details: (id: string) => void; remove: (id: string) => void;
}) {
  const home = useContext(ActiveLayerContext) === 'home';
  const select = useSelectHold(home && vaultReady, () => details(id));
  const removeCard = useCallback(() => remove(id), [remove, id]);
  return (
    <View style={styles.cwCard}>
      {IS_TV && (
        <FocusableButton
          focusId={`cw_remove_${idx}`}
          catalog style={styles.cwTvRemove}
          accessibilityLabel={`Remove ${title} from Continue Watching`}
          onPress={removeCard}>
          <Text style={{ color: '#9BA6B8', fontSize: 10, fontWeight: '800' }} numberOfLines={1}>
            Remove
          </Text>
          <Icon name="close" size={14} color="#FFFFFF" />
        </FocusableButton>
      )}
      {!IS_TV && (
        <TouchableOpacity
          style={styles.cwRemoveBtn}
          accessibilityLabel={`Remove ${title} from Continue Watching`}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          onPress={removeCard}>
          <Icon name="close" size={15} color="#FFFFFF" />
        </TouchableOpacity>
      )}
      <FocusableButton
        focusId={`cw_play_${idx}`}
        catalog mediaCard style={styles.cwAction} accessibilityLabel={`Resume ${title}`}
        disabled={!vaultReady}
        accessibilityHint="Hold to view details"
        {...select.focusProps}
        delayLongPress={SELECT_HOLD_MS}
        onPressIn={() => { select.held.current = false; }}
        onLongPress={() => {
          if (select.held.current) return;
          select.held.current = true;
          details(id);
        }}
        onPress={() => {
          if (select.held.current) { select.held.current = false; return; }
          resume(id);
        }}>
        <View style={styles.cwImageWrap}>
          <ContinueWatchingArt itemKey={id} target={target} still={still}
            landscapes={[showBackdrop, parentBackdrop, historyBackdrop, ...(detailBackdrops || [])]}
            posters={[showPoster, parentPoster, historyPoster]} />
          <ArtShade />
          <View style={styles.cwBadgeWrap}><View style={styles.cwPlayBadge}><Icon name="play-arrow" size={20} color="white" /></View></View>
          <View style={styles.cwFooter}>
            <Text style={styles.cwTitle} numberOfLines={1}>{title}</Text>
            <Text style={styles.cwTimeText} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          <View style={styles.resumeBarBg}><View style={[styles.resumeBarFill, {width: `${cwPct}%`}]}/></View>
        </View>
      </FocusableButton>
    </View>
  );
});

type AccountProps = {homeVisible?: boolean; uid: string; idToken?: string; onLogout: () => void; onHomeReady?: (uid: string, route?: 'home' | 'profiles') => void};

// Pre-cloud progress on this installation belongs to the first verified account that imports it.
let claimingLegacy = Promise.resolve('');
function legacyOwner(uid: string) {
  claimingLegacy = claimingLegacy.then(async () => {
    const key = 'gdstream.legacyHistoryOwner';
    const owner = await AsyncStorage.getItem(key);
    if (!owner) await AsyncStorage.setItem(key, uid);
    return owner || uid;
  }).catch(() => '');
  return claimingLegacy;
}
const catalogViewKey = (uid: string) => 'gdstream.account.' + encodeURIComponent(uid) + '.catalogViewMode';

export const AuthenticatedApp = (props: AccountProps) => {
  useEffect(listenForTrailerRequests, []);
  return <ProfileProvider uid={props.uid} token={props.idToken}><AccountBootstrap {...props}/></ProfileProvider>;
};
const AccountBootstrap = (props: AccountProps) => {
  const store = useProfileStore();
  const accountTracks = useMemo(() => new TrackPreferences(props.uid), [props.uid]);
  const titleCache = useMemo(() => new CatalogTitleCache(), [props.uid]);
  const [settings, setSettings] = useState<{uid: string; legacy: boolean; initialViewMode: CatalogViewMode}>();
  useEffect(() => {
    let live = true;
    void Promise.all([titleCache.hydrate(), episodeMetadata.hydrate(), heroReleases.hydrate(), titleArtwork.hydrate()]);
    void Promise.all([legacyOwner(props.uid), AsyncStorage.getItem(catalogViewKey(props.uid)).catch(() => null), accountTracks.hydrate(), store.hydrateLocal()])
      .then(([owner, saved]) => {
        if (live) setSettings({uid: props.uid, legacy: owner === props.uid, initialViewMode: restoreCatalogView(saved)});
      });
    return () => { live = false; };
  }, [props.uid, accountTracks, titleCache, store]);
  const ready = useCallback(() => props.onHomeReady?.(props.uid, 'profiles'), [props.uid, props.onHomeReady]);
  return settings?.uid === props.uid ? <ProfileExperience visible={props.homeVisible !== false} onReady={ready}>
    {navigation => <AccountLibrary key={props.uid} {...props} homeVisible={props.homeVisible !== false && (!navigation.covered || navigation.revealingHome)}
      profileNavigation={navigation} accountTracks={accountTracks} titleCache={titleCache} accountLegacy={settings.legacy}
      initialViewMode={settings.initialViewMode}/>}
  </ProfileExperience> : props.homeVisible !== false ? <ProfileSkeleton/> : null;
};

const NO_HISTORY: WatchEntry[] = [];
const NO_LIST: MyListEntry[] = [];
// Keep viewport requests and the opening Hero on exactly the same landscape asset.
function seriesHeaderArtwork(meta: MediaMetadata, show: ReturnType<typeof episodeMetadata.series>, id: number | undefined, item: any) {
  const landscape = episodeMetadata.backdrop(id);
  const art = titleArtwork.snapshot(artworkTarget(meta, true));
  const clean = (uri?: string | null) => distinctBackdrop(uri, meta.poster, item?.posterUrl, item?.metadata?.posterUrl,
    show?.poster_path, art?.posterUrl);
  return {
    landscape: {english: clean(landscape?.english) || null, neutral: clean(landscape?.neutral) || null},
    backdrop: clean(landscape?.regional) || clean(metadataBackdrop(meta)) || clean(item?.backdropUrl)
      || clean(item?.metadata?.backdropUrl) || clean(show?.backdrop_path) || clean(art?.heroBackdropUrl),
  };
}

// Details prefers its rotating stills to the Home Hero. Use that same order
// for prefetch and reject portrait aliases even at a different CDN size.
function detailLandscapes(meta: MediaMetadata, art: ReturnType<typeof titleArtwork.snapshot>, movie?: any, tappedPoster?: string) {
  const clean = (uri?: string | null) => distinctBackdrop(uri, art?.posterUrl, meta.poster, tappedPoster,
    movie?.posterUrl, movie?.metadata?.poster, movie?.metadata?.posterUrl);
  const artworkStills = art?.detailBackdrops.filter(clean);
  return {
    stills: artworkStills?.length ? artworkStills : meta.detailBackdrops?.filter(clean),
    fallback: clean(art?.heroBackdropUrl) || clean(metadataBackdrop(meta)) || clean(movie?.backdropUrl) || clean(movie?.metadata?.backdropUrl),
  };
}

// Scrolling updates the prefetch window independently of the catalog and live player.
type PosterPosition = {scope: object; first: number; visible: number[]};
const CatalogPosterPrefetch = React.memo(function CatalogPosterPrefetch({
  position, scanScope, displayedFiles, folderClassifications, metadataMap, ahead, numColumns, catalogActive, isInsideFolder, vaultReady, enrichVisibleArt,
}: {
  folderClassifications: Record<string, FolderClassification>;
  position: PlayerValue<PosterPosition>; scanScope: object; displayedFiles: any[]; metadataMap: Record<string, MediaMetadata>;
  ahead: number; numColumns: number; catalogActive: boolean; isInsideFolder: boolean; vaultReady: boolean; enrichVisibleArt: boolean;
}) {
  const posterWindow = React.useSyncExternalStore(position.subscribe, position.snapshot);
  const {width, height} = useCatalogWindow();
  const large = largeArtworkScreen(width, height, IS_TV);
  React.useSyncExternalStore(titleArtwork.subscribe, titleArtwork.getHeroBackdrops);
  React.useSyncExternalStore(episodeMetadata.subscribe, episodeMetadata.snapshot);
  // Only warm landscape assets for visible titles. A short scroll burst replaces
  // the pending set without changing list rendering or the poster lookahead.
  const heroes = JSON.stringify(catalogActive && posterWindow.scope === scanScope ? posterWindow.visible.map(index => {
    const item = displayedFiles[index];
    if (!item) return;
    const info = item._studioInfo || folderClassifications[(item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/'];
    const meta = titleMeta(item, metadataMap, isSeriesContainerItem(item, info) || item.type === 'series');
    if (!isSeriesContainerItem(item, info) && meta.mediaType !== 'tv' && item.type !== 'series') {
      if (item.mimeType?.includes('folder') && !item._movieFolder) return;
      const parsed = parseMediaFilename(item.outerName || item.name);
      if (parsed.episodeNum > 0) return;
      const art = titleArtwork.snapshot(artworkTarget(meta, false, parsed.searchTitle, parsed.year));
      const known = mergeTitleMetadata(cachedTitleDetails(meta)?.summary, meta);
      const {stills, fallback} = detailLandscapes(known, art, item);
      return displayArtwork(stills?.[0] || fallback, 'hero', large);
    }
    const show = episodeMetadata.series({tmdbId: meta.tmdbId, title: meta.title || parseMediaFilename(item.name, true).searchTitle, year: meta.year});
    const {landscape, backdrop} = seriesHeaderArtwork(meta, show, show?.id || meta.tmdbId, item);
    return displayArtwork(landscape.english || landscape.neutral || backdrop, 'hero', large);
  }).filter(Boolean) : []);
  useEffect(() => {
    if (heroes === '[]') return;
    const timer = setTimeout(() => loadedBackdrops.update(JSON.parse(heroes)), 64);
    return () => { clearTimeout(timer); loadedBackdrops.update([]); };
  }, [heroes]);
  const posterStart = posterWindow.scope === scanScope ? posterWindow.first : 0;
  const [prefetch] = useState(() => new ArtworkPrefetch());
  const posterPlan = useMemo(() => JSON.stringify(catalogActive ? displayedFiles.slice(posterStart, posterStart + ahead + numColumns).map(item => {
    const info = item._studioInfo || folderClassifications[(item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/'];
    const series = isSeriesContainerItem(item, info) || item.type === 'series' || hasExplicitSeriesFolderMarker(item.name);
    const meta = titleMeta(item, metadataMap, series);
    const target = !isInsideFolder && (meta.tmdbId || meta.title || meta.poster) ? artworkTarget(meta, series) : '';
    return [target, displayArtwork(titleArtwork.snapshot(target)?.posterUrl || meta.poster || item.posterUrl, 'poster')];
  }) : []), [catalogActive, displayedFiles, posterStart, ahead, numColumns, metadataMap, isInsideFolder, folderClassifications]);
  useEffect(() => {
    let live = true;
    const plan: [string, string | undefined][] = JSON.parse(posterPlan);
    const urls = plan.map(([, uri]) => uri);
    prefetch.update(urls);
    let next = 0;
    const metadataEnabled = vaultReady;
    async function warmArt() {
      while (live && next < plan.length && enrichVisibleArt && metadataEnabled) {
        const index = next++;
        const [target] = plan[index];
        if (!target) continue;
        const art = await titleArtwork.load(target, metadataEnabled);
        const uri = displayArtwork(art?.posterUrl, 'poster');
        if (live && uri && urls[index] !== uri) {
          urls[index] = uri;
          prefetch.update(urls);
        }
      }
    }
    void Promise.all([warmArt(), warmArt()]);
    return () => { live = false; prefetch.update([]); };
  }, [prefetch, posterPlan, enrichVisibleArt, vaultReady]);
  return null;
});

const AccountLibrary = ({uid, idToken, homeVisible, onLogout, onHomeReady, accountLegacy, initialViewMode, accountTracks, titleCache, profileNavigation}: AccountProps & {
  profileNavigation: ProfileNavigation;
  accountTracks: TrackPreferences; titleCache: CatalogTitleCache; accountLegacy: boolean; initialViewMode: CatalogViewMode;
}) => {
  const {store, profiles, activeProfile} = useProfiles();
  const profiled = profiles.length > 0;
  const profileId = activeProfile?.id;
  const legacy = accountLegacy && !profiled;
  const catalogScope = accountLegacy ? '' : 'gdstream.account.' + encodeURIComponent(uid) + '.';
  const scope = profiled ? 'gdstream.profile.' + encodeURIComponent(uid) + '.' + (profileId || 'locked') + '.' : catalogScope;
  const trackStore = useMemo(() => profiled ? new TrackPreferences(uid, profileId || 'locked') : accountTracks,
    [uid, profiled, profileId, accountTracks]);
  const snapshotKey = scope + CW_STORAGE_KEY;
  const token = useRef(idToken);
  token.current = idToken;
  const [legacyHistory, setLegacyHistory] = useState<WatchEntry[]>([]);
  const [legacyList, setLegacyList] = useState<MyListEntry[]>([]);
  const legacyDocs = useMemo(() => ({
    history:new CloudDocument<WatchEntry>(uid, 'watchHistory', () => token.current, rows => {
      void accountTracks.importHistory(rows);
      setLegacyHistory(rows);
    }, row => accountTracks.enrich(row)),
    myList:new CloudDocument<MyListEntry>(uid, 'myList', () => token.current, setLegacyList),
  }), [uid, accountTracks]);
  const history = useMemo(() => profiled ? {
    get rows() { return store.watchRows(profileId) || NO_HISTORY; },
    update(rows: WatchEntry[], immediate=false, deferCheckpoint=false) {
      if (profileId) store.updateRows(profileId, {continueWatching: rows}, immediate, deferCheckpoint);
    },
    publishCheckpoint() { store.publishCheckpoint(); },
    flush:store.flush,
  } : legacyDocs.history, [profiled,profileId,store,legacyDocs]);
  const myList = useMemo(() => profiled ? {
    get rows() { return store.getSnapshot().profiles.find(p=>p.id===profileId)?.myList || NO_LIST; },
    update(rows: MyListEntry[], immediate=false) { if (profileId) store.updateRows(profileId,{myList:rows},immediate); },
  } : legacyDocs.myList, [profiled,profileId,store,legacyDocs]);
  const historyRows = profiled ? activeProfile?.continueWatching || NO_HISTORY : legacyHistory;
  const listRows = profiled ? activeProfile?.myList || NO_LIST : legacyList;
  const watchlist = useMemo(() => Object.fromEntries(listRows.filter(row => !row.deleted).map(row => [row.mediaKey, true])), [listRows]);
  useEffect(() => {
    if (profiled) return;
    const {history,myList}=legacyDocs;
    history.open(); myList.open();
    if (legacy) void AsyncStorage.getItem('gdstream_watchlist_v1').then(raw => {
      if (raw) myList.update(Object.entries(JSON.parse(raw)).filter(([, on]) => on)
        .map(([mediaKey, value]) => ({mediaKey, updatedAt: 1, deleted: false, ...(typeof value==='string' && {reaction:value})})));
    }).catch(() => {});
    return () => { history.close(); myList.close(); };
  }, [legacyDocs, profiled, legacy]);
  useEffect(() => {
    if (!profiled) { void legacyDocs.history.refresh(); void legacyDocs.myList.refresh(); }
  }, [idToken, profiled, legacyDocs]);
  useEffect(() => { if (profiled) void trackStore.hydrate().then(()=>trackStore.importHistory(historyRows)); }, [profiled,trackStore,historyRows]);
  const vaultRef = useRef({ baseUrl: '' });
  const [vaultReady, setVaultReady] = useState(false);
  const [securityCompromised, setSecurityCompromised] = useState(false);

  // Separate Home Catalog vs Series/Subfolder Files so Home FlatList never unmounts or loses scroll position!
  const directoryRequest = useRef(0);
  const [homeFiles, setHomeFiles] = useState<any[]>([]);
  const homeFilesRef = useRef<any[]>([]);
  homeFilesRef.current = homeFiles;
  const [folderFiles, setFolderFiles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const seriesViews = useRef(new Map<string, SeriesView>()).current;
  // Directory persistence holds the ZIP file itself, never process-local
  // proxy links. Keep a bounded set of already expanded packs for warm opens.
  const warmPacks = useRef(new Map<string, SeriesView & {archive: ArchiveListing}>()).current;
  const [folderLoading, setFolderLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [isEnrichingMetadata, setIsEnrichingMetadata] = useState(false);
  const [pathStack, setPathStack] = useState(['/0:/']);
  const [currentPath, setCurrentPath] = useState('/0:/');
  const [searchQuery, setSearchQuery] = useState('');
  const [voiceResult, setVoiceResult] = useState<VoiceResult>();
  const [searchSession, resetSearchInput] = React.useReducer(value => value + 1, 0);
  const clearSearchQuery = () => { setVoiceResult(undefined); resetSearchInput(); setSearchQuery(''); };
  const searchInputRef = useRef<any>(null);
  const lastHomeCardIdRef = useRef<string>('featured_details');
  const lastFolderCardIdRef = useRef<string>('fcard_0');
  const lastPlayerActivityRef = useRef<number>(Date.now());
  const [headerFocusUnlocked, setHeaderFocusUnlocked] = useState(!IS_TV);
  const [searchOpen, setSearchOpen] = useState(false);
  const lastFocusedScreenKeyRef = useRef<string>('');
  const [activeCategory, setActiveCategory] = useState('all');
  const looseSeriesListKey = useRef('');
  const [seriesOrigin, setSeriesOrigin] = useState<{path: string; item: any; related: boolean; year?: string; rating: number; quality?: string}>();
  function captureSeriesOrigin(path: string, item: any) {
    const meta = titleMeta(item, metadataMap, true);
    setSeriesOrigin({path, item, related: !!item._relatedSeries, rating: titleRating(meta), quality: fileTrayQuality(item, mediaInfoMap),
      year: meta.year || parseMediaFilename(item.name, true).year || item._folderYear || folderClassifications[path]?.year});
  }
  const [homeFilters, setHomeFilters] = useState(defaultFilters);
  const sortBy = homeFilters.sort;
  const filterSheet = useChoiceModal();
  const [viewMode, setViewMode] = useState(initialViewMode);
  const [feedSize, setFeedSize] = useState(() => Dimensions.get('window'));
  const {width, height, fontScale} = feedSize;
  const [presentation, setPresentation] = useState(() => initialWatchMode(IS_TV));
  // Native layout is authoritative in multi-window, during rotation and on return from PiP.
  const playerBounds = useRef<{width: number; height: number} | null>(null);
  const [hudFrame, setHudFrame] = useState<{width: number; height: number} | null>(null);
  const syncPlayerFrame = useCallback(({width: w, height: h}: {width: number; height: number}) => {
    if (w <= 0 || h <= 0 || (playerBounds.current?.width === w && playerBounds.current.height === h)) return;
    playerBounds.current = {width: w, height: h};
    setHudFrame(playerBounds.current);
  }, []);
  const [playerInsets, setPlayerInsets] = useState(initialWindowMetrics?.insets ?? {top: 0, bottom: 0, left: 0, right: 0});
  const syncPlayerInsets = useCallback((insets: typeof playerInsets) => {
    setPlayerInsets(prev => prev.top === insets.top && prev.bottom === insets.bottom &&
      prev.left === insets.left && prev.right === insets.right ? prev : insets);
  }, []);
  const viewport = hudFrame ?? Dimensions.get('window');
  const landscape = viewport.width > viewport.height;
  const horizontalGutters = {
    paddingLeft: Math.max(playerInsets.left, 16) + (landscape ? 8 : 0),
    paddingRight: Math.max(playerInsets.right, 16) + (landscape ? 8 : 0),
  };
  const bottomGutters = {...horizontalGutters, paddingBottom: Math.max(8, playerInsets.bottom)};
  const numColumns = catalogColumns(viewMode, width, height, IS_TV);
  const [activeTab, setActiveTab] = useState<'catalog' | 'downloads' | {fromDetail: object}>('catalog');

  const isInsideFolder = pathStack.length > 1;
  const folderFromSearch = useRef<string | null>(null);
  const searchReturnCard = useRef<string | undefined>(undefined);
  const activeRawFiles = isInsideFolder ? folderFiles : homeFiles;

  const [seasonFolders, setSeasonFolders] = useState<SeasonFolderItem[]>([]);
  const [activeSeason, setActiveSeason] = useState<SeasonFolderItem | null>(null);
  const [seriesParentTitle, setSeriesParentTitle] = useState('');

  const [metadataMap, setMetadataMap] = useState<Record<string, MediaMetadata>>({});
  const [mediaInfoMap, setMediaInfoMap] = useState<Record<string, RealMediaInfo>>({});
  const [mediaProbes] = useState(() => new MediaInfoProbes<RealMediaInfo | null>());
  const mediaInspection = useRef<AbortController | null>(null);
  const [specProbe, setSpecProbe] = useState<{file: object; phase: 'scanning' | 'finished'} | null>(null);
  // Async reads retain their original namespace across profile switches, including
  // old disk writes that finish after the new profile is already visible.
  const progressMemory = useMemo(() => ({
    times:{current:{} as Record<string,number>}, durations:{current:{} as Record<string,number>},
    aliases:{current:{} as Record<string,string[]>}, removed:{current:new Set<string>()},
  }), [scope]);
  const {times:savedTimesRef, durations:savedDurationsRef, aliases:historyAliasesRef, removed:removedHistoryRef} = progressMemory;
  const [progressRevision, invalidateProgress] = React.useReducer((n:number)=>n+1,0);
  const savedTimesMap = useMemo(()=>({...Object.fromEntries(Object.entries(activeProfile?.resume || {}).map(([k,v])=>[k,v.seconds])),
    ...savedTimesRef.current}),[activeProfile?.resume,savedTimesRef,progressRevision]);
  const savedDurationsMap = useMemo(()=>({...Object.fromEntries(Object.entries(activeProfile?.resume || {}).map(([k,v])=>[k,v.duration])),
    ...savedDurationsRef.current}), [activeProfile?.resume,savedDurationsRef,progressRevision]);

  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const latestDownloads = useRef(downloads);
  const [downloadsReady, setDownloadsReady] = useState(!DownloadEngine?.getDownloads);
  const [completedDownloads, setCompletedDownloads] = useState<DownloadItem[]>([]);
  const [activeHdrMode, setActiveHdrMode] = useState<'dv' | 'hdr' | 'sdr'>('dv');
  const [hdrCaps, setHdrCaps] = useState<DeviceHdrCaps | null | undefined>(() =>
    Platform.OS === 'android' && VideoPlayerManager?.getDeviceHdrCapabilities ? undefined : null);
  useEffect(() => {
    if (Platform.OS !== 'android' || !VideoPlayerManager?.getDeviceHdrCapabilities) return;
    let mounted = true;
    VideoPlayerManager.getDeviceHdrCapabilities().then((caps: DeviceHdrCaps) => {
      if (mounted) setHdrCaps(caps);
    }).catch(() => {
      if (mounted) setHdrCaps({dv: false, hdr10: false, hdr10Plus: false, hlg: false});
    });
    return () => { mounted = false; };
  }, []);
  const [hubOpen, setHubOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const closeHub = useCallback(() => {
    setHubOpen(false);
    if (IS_TV) requestInitialScreenFocus('hdr_profile');
  }, []);
  const debugMode = useDebugMode();
  const studio = useChoiceModal();
  const [studioPage, setStudioPage] = useState<StudioPage>('logs');
  const diagnostics = studio.visible && (studioPage !== 'logs' || debugMode.enabled) ? studioPage : null;
  const afterStudioClose = useRef<(() => void) | null>(null);
  const studioReturnFocus = useRef('');
  const openStudio = useCallback((page: StudioPage) => {
    if (page === 'logs' && !debugMode.enabled) return;
    studioReturnFocus.current = page === 'logs' ? 'hdr_brand' : currentFocusedId;
    setStudioPage(page);
    studio.show();
  }, [studio.show, debugMode.enabled]);
  const finishStudio = useCallback(() => {
    studio.onClosed();
    const action = afterStudioClose.current;
    afterStudioClose.current = null;
    if (action) action();
    else if (IS_TV && !hubOpen && studioReturnFocus.current) requestInitialScreenFocus(studioReturnFocus.current);
  }, [studio.onClosed, hubOpen]);
  const closeStudioThen = (action: () => void) => {
    if (studio.closing || afterStudioClose.current) return;
    afterStudioClose.current = action;
    studio.close();
  };
  const [hybridMkvUrl, setHybridMkvUrl] = useState<string | null>(null);
  const hdrResume = useRef<{ uri: string; time: number } | null>(null);
  const [playerInstanceKey, setPlayerInstanceKey] = useState(0);

  const archiveListing = useRef<ArchiveListing | null>(null);
  const [navigationReady, setNavigationReady] = useState(true);
  useEffect(() => {
    if (navigationReady) onHomeReady?.(uid);
  }, [navigationReady, onHomeReady, uid]);
  const [committedFile, setSelectedFile] = useState<any>(null);
  const specsPicker = useChoiceModal(!!committedFile);
  const formatPicker = useChoiceModal(!!committedFile);
  const {visible: showHdrChoiceModal, show: openFormatModal, close: closeFormatModal} = formatPicker;
  const [playMode, setPlayMode] = useState<string | null>(null);
  type Session = WatchSession<any, SeasonFolderItem> & {
    series?: {path: string; displayPath: string};
  };
  type InlineSwitch = {from: Session; kind: 'quality' | 'episode'; signal?: AbortSignal};
  const [session, setSession] = useState<Session | null>(null);
  const owner = useRef<Session | null>(null);
  const modeRef = useRef(presentation);
  const docked = !!session && presentation === 'mini';
  const portrait = !!session && presentation === 'portrait';
  // Publish the last saved sample when the dock ends, including reverse expansion.
  React.useLayoutEffect(() => {
    if (!docked) history.publishCheckpoint();
  }, [history, docked]);
  const {preview, pending: episodePending, queue: queueEpisode, cancel: cancelEpisode} = useEpisodeSwitch<Session>();
  const previewing = portrait && preview?.from === session ? preview : null;
  const selectedFile = previewing?.file ?? committedFile;
  const [launchFromSeries, setLaunchFromSeries] = useState(false);
  const launchingInline = !IS_TV && !!committedFile && playMode === 'resuming';
  const inlineSession = portrait && session.file === committedFile ? session : null;
  const [trailer, setTrailer] = useState<{
    file: typeof selectedFile; cacheKey: string; title: string; fullscreen: boolean;
  } | null>(null);
  const activeTrailer = trailer && trailer.file === selectedFile && !playMode && !hubOpen &&
    homeVisible !== false && !profileNavigation.covered ? trailer : null;
  const inlineLayout = launchingInline || !!inlineSession || !!activeTrailer;
  const mainFullscreen = !!session && presentation === 'fullscreen';
  const [fullscreenFrame, measurePlayerRoot, measurePlayerInsets] =
    useFullscreenFrame(mainFullscreen, syncPlayerFrame, syncPlayerInsets);
  const immersive = mainFullscreen || !!activeTrailer?.fullscreen;
  const trailerBack = useCallback(() => {
    setTrailer(current => current?.fullscreen ? {...current, fullscreen: false} : null);
  }, []);
  const browseMode = docked || portrait ? null : playMode;
  const playerFile = session?.file ?? selectedFile;
  const playerPath = session?.path ?? currentPath;
  const playerShow = session?.show ?? seriesParentTitle;
  const playerSeason = session ? session.season : activeSeason;
  const playerSeasons = session?.seasons ?? seasonFolders;
  const externalRequest = useRef(0);
  const cancelExternal = useCallback(() => {
    ++externalRequest.current;
    VideoPlayerManager?.cancelExternalLaunch?.();
    setPlayMode(old => old === 'external' ? null : old);
  }, []);
  React.useLayoutEffect(() => () => cancelExternal(), [activeTab, profileId, cancelExternal]);
  const appInForeground = useIsAppActive();
  const [dockInsets, measureDockInsets] = useHomeDockInsets(appInForeground && !immersive);
  const [chromeHeight, setChromeHeight] = useState(homeHeaderTop + 52);
  const reduceChromeMotion = useReducedMotion();
  const historyPush = useContinueWatchingPush(reduceChromeMotion);
  const railEntry = !!committedFile?._fromHistoryRail && !activeTrailer;
  const {bridge: posterBridge, screen: movieExit} = usePosterMotion();
  // Only pass the row's cached artwork to Details. Its native view stays in the list.
  const episodePreview = useRef<{keys: string[]; uri: string} | null>(null);
  React.useLayoutEffect(() => {
    if (!selectedFile || inlineLayout) episodePreview.current = null;
    if ((!selectedFile && !isInsideFolder) || inlineLayout) posterBridge.source = null;
  }, [selectedFile, inlineLayout, isInsideFolder, posterBridge]);
  const floating = useFloatingPlayer(presentation, session,
    {...dockInsets, width, height, navigation: dockClearance, header: chromeHeight});
  const {bounds} = floating;
  const miniClearance = docked ? bounds.miniHeight + 24 : 0;
  const downloadsOverDetail = typeof activeTab === 'object' && activeTab.fromDetail === selectedFile;
  const downloadsOnTop = activeTab !== 'catalog' && (!selectedFile || downloadsOverDetail);
  React.useLayoutEffect(() => {
    if (trailer && (!activeTrailer || downloadsOnTop || !appInForeground)) setTrailer(null);
  }, [trailer, activeTrailer, downloadsOnTop, appInForeground]);
  const downloadView: string | true | null = !appInForeground || browseMode ? null : downloadsOnTop ? true :
    selectedFile ? selectedFile.innerName || selectedFile.name : null;
  const downloadViewRef = useRef(downloadView);
  React.useLayoutEffect(() => {
    downloadViewRef.current = downloadView;
    if (downloadView) setDownloads(latestDownloads.current);
  }, [downloadView]);
  useEffect(() => {
    if (downloadsOnTop) {
      void checkDownload(null);
    } else if (selectedFile) {
      const name = selectedFile.innerName || selectedFile.name;
      const task = latestDownloads.current.find(d => d.fileName === name);
      if (task && (task.status === 'completed' || task.status === 'missing')) void checkDownload(task.filePath);
    }
  }, [downloadsOnTop, selectedFile]);
  const onCatalogRoute = !selectedFile && !browseMode && !portrait && activeTab === 'catalog';
  const catalogVisible = onCatalogRoute && !hubOpen && !diagnostics && homeVisible !== false;
  const catalogActive = catalogVisible && appInForeground;

  
  const [folderClassifications, setFolderClassifications] = React.useState<Record<string, FolderClassification>>({});
  const directoryName = isInsideFolder ? decodeURIComponent(currentPath.split('/').filter(Boolean).pop() || '') : '';
  const knownTv = (name: string, file?: any) => {
    const meta = metadataMap[name];
    const info = parseMediaFilename(name, true);
    return (file?.metadata?.mediaType === 'tv' && !!file.metadata.tmdbId) || (meta?.mediaType === 'tv' && !!meta.tmdbId) ||
      !!episodeMetadata.series({title: info.searchTitle, year: info.year})?.id;
  };
  const knownTvRef = useRef(knownTv);
  knownTvRef.current = knownTv;
  const directoryInfo = folderClassifications[currentPath];
  const collectionQueries = useMemo(() => activeRawFiles.filter(file => {
    if (!file.mimeType?.includes('folder') || hasExplicitSeriesFolderMarker(file.name) || knownTvRef.current(file.name, file)) return false;
    const kind = folderClassifications[(file._parentPath || currentPath) + encodeLibraryName(file.name) + '/']?.kind;
    return !kind || kind === 'collection';
  }).map(file => file.name as string), [activeRawFiles, currentPath, folderClassifications]);
  const probeCollection = directoryName && !/\.(?:zip|rar|iso)$/i.test(directoryName) && !hasExplicitSeriesFolderMarker(directoryName) && !knownTv(directoryName)
    && (!directoryInfo || directoryInfo.kind === 'collection') ? directoryName : '';
  const scanScope = useMemo(() => ({files: activeRawFiles, searchQuery, sortBy, activeCategory}),
    [activeRawFiles, searchQuery, sortBy, activeCategory]);
  const [visibleDone, setVisibleDone] = useState<typeof scanScope>();
  const firstCatalogNames = useRef<ReadonlySet<string>>(new Set());
  const collectionArt = useCollectionMetadata(collectionQueries, probeCollection,
    vaultReady && catalogActive, visibleDone === scanScope, firstCatalogNames, scanScope);
  const seriesPath = pathStack[pathStack.length - 1];
  const seriesFolderName = isInsideFolder ? decodeURIComponent(seriesPath.split('/').filter(Boolean).pop() || '') : '';
  const seriesIndex = folderClassifications[seriesPath];
  const resolvedSeries = isInsideFolder && knownTv(seriesFolderName);
  const relatedSeries = seriesOrigin?.path === seriesPath && seriesOrigin.related;
  const inSeries = useMemo(() => isInsideFolder && (
    relatedSeries || seasonFolders.length > 0 || seriesIndex?.kind === 'series' || resolvedSeries ||
    hasExplicitSeriesFolderMarker(seriesFolderName) || folderFiles.some(file => !!episodeIdentity(file, seriesFolderName))
  ), [isInsideFolder, relatedSeries, seasonFolders, seriesIndex, seriesFolderName, folderFiles, resolvedSeries]);
  const qualityPicker = useChoiceModal(!!committedFile || inSeries);
  const [qualitySeason, setQualitySeason] = useState<number>();
  const preferenceKey = scope + 'episodeQuality.v1';
  const [savedPreferences, setSavedPreferences] = useState<Record<string, SeasonPreferences>>({});
  const episodePreferences = useMemo(() => savedPreferences[preferenceKey] || {}, [savedPreferences, preferenceKey]);
  useEffect(() => {
    let live = true;
    void AsyncStorage.getItem(preferenceKey).then(raw => {
      if (!live || !raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        setSavedPreferences(current => ({...current, [preferenceKey]: {...saved, ...current[preferenceKey]}}));
      }
    }).catch(() => {});
    return () => { live = false; };
  }, [preferenceKey]);
  const rememberEpisodeQuality = (file: any) => {
    if (!file?._episodeScope || !file._episodeProfile) return;
    const next = {...episodePreferences, [file._episodeScope]: file._episodeProfile};
    setSavedPreferences(current => ({...current, [preferenceKey]: next}));
    void AsyncStorage.setItem(preferenceKey, JSON.stringify(next)).catch(() => {});
  };
  const inCollection = !inSeries && !!probeCollection && (directoryInfo?.kind === 'collection' || !!collectionArt[probeCollection]);
  const mergeFolders = useCallback((entries: Record<string, FolderClassification>) =>
    setFolderClassifications(prev => ({...prev, ...entries})), []);
  const mergeMetadata = useCallback((entries: Record<string, MediaMetadata>) =>
    setMetadataMap(prev => mergeCatalogMetadata(prev, entries)), []);
  const publishFolders = useVisibleCatalogUpdates(catalogActive, mergeFolders);
  const restorePosters = (files: any[]) => {
    const entries = titleCache.forFiles(files);
    if (Object.keys(entries).length) mergeMetadata(entries);
  };
  const publishMetadata = useVisibleCatalogUpdates(catalogActive, mergeMetadata);
  const previousIdentities = useRef<Record<string, Pick<MediaMetadata, 'tmdbId' | 'mediaType'>>>({});
  const identities = useMemo(() => catalogIdentities(metadataMap, previousIdentities.current), [metadataMap]);
  React.useLayoutEffect(() => { previousIdentities.current = identities; }, [identities]);
  const structural = {folderClassifications, metadataMap: identities, mediaInfoMap, watchlist};
  const continueWatchingItems = useMemo(() => historyRows.filter(isContinuable)
    .map(row => ({name: row.fileName, id: row.mediaKey, _history: row})), [historyRows]);
  const homeViewport = useCatalogViewport({...structural, files: homeFiles, hasHistory: continueWatchingItems.length > 0}, viewMode + numColumns, true);
  React.useLayoutEffect(() => {
    if (!IS_TV && (selectedFile || isInsideFolder || immersive || portrait) && homeFiles.length) homeViewport.hold();
  }, [!!selectedFile, isInsideFolder, immersive, portrait, homeViewport.hold]);
  const homeScrollRef = useRef<Parameters<typeof homeViewport.attachList>[0]>(null);
  const attachHome = useCallback((node: typeof homeScrollRef.current) => {
    homeScrollRef.current = node;
    homeViewport.attachList(node);
  }, [homeViewport.attachList]);
  const previousProfileId = useRef(profileId);
  React.useLayoutEffect(() => {
    if (previousProfileId.current === profileId) return;
    previousProfileId.current = profileId;
    Keyboard.dismiss();
    folderFromSearch.current = null;
    setSearchFocused(false);
    setSearchOpen(false);
    setVoiceResult(undefined);
    setSearchQuery('');
    resetSearchInput();
    setActiveCategory('all');
    if (isInsideFolder) {
      setPathStack(['/0:/']);
      setCurrentPath('/0:/');
      setFolderFiles([]);
    }
    homeViewport.reset();
    lastHomeCardIdRef.current = 'featured_details';
  }, [profileId, homeViewport.reset, isInsideFolder]);
  const homeScrollY = useRef(new Animated.Value(0)).current;
  const headerOpacity = useMemo(() => homeScrollY.interpolate({
    inputRange: reduceChromeMotion ? [31, 32] : [16, 48], outputRange: [0, 1], extrapolate: 'clamp',
  }), [homeScrollY, reduceChromeMotion]);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const scrolled = useRef(false);
  const catalogScroll = useMemo(() => Animated.event([{nativeEvent: {contentOffset: {y: homeScrollY}}}], {
    useNativeDriver: true, listener: (event: Parameters<typeof homeViewport.onScroll>[0]) => {
      homeViewport.onScroll(event);
      const away = event.nativeEvent.contentOffset.y > 0;
      if (away !== scrolled.current) {
        scrolled.current = away;
        setHeaderScrolled(away);
      }
    },
  }), [homeScrollY, homeViewport.onScroll]);
  React.useLayoutEffect(() => {
    homeScrollY.setValue(0);
    scrolled.current = false;
    setHeaderScrolled(false);
  }, [viewMode, numColumns, homeScrollY]);
  const measureChrome = useCallback(({nativeEvent: {layout}}: LayoutChangeEvent) => {
    if (layout.height > 0) setChromeHeight(layout.height);
  }, []);
  // The measured mobile header includes the input so the glow fills both rows.
  // Keep the same input mounted when a folder or Series Detail covers Search.
  // A phone series page animates above the catalog. Keep the grid and its
  // header in the same coordinates on both sides of the transition.
  const catalogBehindSeries = !IS_TV && inSeries;
  const scrollUnderHeader = (!isInsideFolder || catalogBehindSeries) && (!IS_TV || !searchOpen);
  const folderViewport = useCatalogViewport({...structural, files: folderFiles}, currentPath + viewMode + numColumns);
  const resetCatalog = isInsideFolder ? folderViewport.reset : homeViewport.reset;
  const selectCategory = useCallback((category: string) => {
    if (category === activeCategory) return;
    resetCatalog();
    setActiveCategory(category);
  }, [activeCategory, resetCatalog]);
  const changeHomeFilters = (next: HomeFilters) => {
    homeViewport.reset();
    setHomeFilters(next);
  };
  const applySearch = useCallback((query: string) => {
    setVoiceResult(undefined);
    if (query === searchQuery) return;
    lastHomeCardIdRef.current = 'card_0';
    resetCatalog();
    setSearchQuery(query);
  }, [resetCatalog, searchQuery]);
  const closeSearch = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    Keyboard.dismiss();
    if (searchQuery) resetCatalog();
    setSearchFocused(false);
    setSearchOpen(false);
    setVoiceResult(undefined);
    setSearchQuery('');
    if (IS_TV) requestAnimationFrame(() => focusById('hdr_search'));
  }, [searchQuery, resetCatalog]);
  const seriesRefresh = useRef<number | undefined>(undefined);
  const checkedFolderPaths = useRef(new Set<string>());

  const folderPathForItem = useCallback((item: any): string => {
    const baseFolderPath = currentPath.startsWith('/0:/') ? currentPath : '/0:/';
    return `${baseFolderPath}${encodeLibraryName(String(item?.name || ''))}/`;
  }, [currentPath]);

  const looseSeriesSeasons = useMemo(() => {
    const byTitle = new Map<string, Set<number>>();
    for (const file of homeFiles) {
      if (!file.name || file.mimeType?.includes('folder')) continue;
      const numbers = seasonNumbersInName(file.name);
      if (!numbers.length) continue;
      const title = parseMediaFilename(file.name).searchTitle.toUpperCase();
      const owned = byTitle.get(title) ?? new Set<number>();
      numbers.forEach(season => owned.add(season));
      byTitle.set(title, owned);
    }
    return byTitle;
  }, [homeFiles]);

  const episodeRevision = React.useSyncExternalStore(episodeMetadata.subscribe, episodeMetadata.snapshot);
  const seriesRoot = useMemo(() => {
    if (!inSeries) return;
    const origin = seriesOrigin?.path === seriesPath ? seriesOrigin.item : undefined;
    const file = origin || homeFiles.find(f => f.name === seriesFolderName) || {name: seriesFolderName};
    const info = parseMediaFilename(file.name, !!file.mimeType?.includes('folder'));
    const meta = titleMeta(file, metadataMap, true);
    const id = meta.tmdbId;
    return {file, meta, id, title: info.searchTitle, year: info.year || meta.year};
  }, [inSeries, seriesFolderName, seriesOrigin, seriesPath, homeFiles, metadataMap]);
  const [openDetails, setOpenDetails] = useState<{file: any; meta?: MediaMetadata; data?: TitleDetails; complete?: boolean}>();
  const [trailerState, setTrailerState] = React.useState<{
    loading: boolean;
    available: boolean;
    cacheKey: string;
    bestQuality: string;
    title: string;
  }>({ loading: false, available: false, cacheKey: '', bestQuality: '', title: '' });

  // Preparing the same file keeps its in-flight Details lookup and trailer state.
  // Rotation of the same phone session must not abort and restart the title,
  // trailer and MediaInfo jobs as the HUD changes shape.
  const watchingSelection = !!inlineSession || (!IS_TV && mainFullscreen && session.file === selectedFile);
  const inspectionMode = watchingSelection ? null : browseMode;
  const detailMode = launchingInline ? null : inspectionMode;
  React.useEffect(() => {
    if (detailMode && detailMode !== 'external') return;
    let cancelled = false;
    const rawName = (typeof selectedFile !== 'undefined' && selectedFile?.name) ? String(selectedFile.name) : '';
    if (!rawName || selectedFile?.isoPending) {
      setTrailerState({ loading: false, available: false, cacheKey: '', bestQuality: '', title: '' });
      return;
    }

    const trailerAbort = new AbortController();
    const metadataEnabled = vaultReady;
    const parsed = parseMediaFilename(selectedFile.archiveFormat === 'ISO' ? selectedFile.outerName || rawName : rawName, false);
    const epMatch = rawName.match(/(?:[.\s_-]|\b)S(\d{1,2})[\s._-]*E(\d{1,3})\b/i)
      || (parsed.seasonEpisode ? parsed.seasonEpisode.match(/S(\d{1,2})E(\d{1,3})/i) : null);

    const isSeriesEp = Boolean(selectedFile._discoverySeries || epMatch || parsed.seasonEpisode || parsed.episodeNum > 0 ||
      (selectedFile._discoverySeries == null && (inSeries || seasonFolders.length > 0)));
    const searchTitle = isSeriesEp
      ? selectedEpisode?.show.title || selectedFile._discoveryTitle || seriesParentTitle || parsed.searchTitle
      : selectedFile._folderName ? parseMediaFilename(selectedFile._folderName).searchTitle : parsed.searchTitle;
    const year = (isSeriesEp ? selectedEpisode?.show.year : undefined) || parsed.year || selectedFile?._folderYear || '';
    const effectiveLangCode = parsed.langCode || selectedFile?._folderLangCode || '';
    const cacheKey = `${searchTitle}_${year}_${isSeriesEp ? 'tv' : 'mv'}`.toLowerCase();

    setTrailerState({ loading: true, available: false, cacheKey, bestQuality: '', title: searchTitle || 'Official Trailer' });
    const fetchEpisodeAndVerifiedTrailer = async () => {
      let tmdbYtVideos: Array<{ key: string; lang: string; name?: string; official?: boolean; type?: string }> = [];
      let imdbId = '';
      try {
        if (!searchTitle) setOpenDetails({file: selectedFile, complete: true});
        if (searchTitle) {
          const kind = isSeriesEp ? 'tv' : 'movie';
          const cached = titleMeta(selectedFile, metadataMap, isSeriesEp);
          const id = (isSeriesEp && selectedEpisode?.show.tmdbId) ||
            (cached.mediaType === kind && cached.tmdbId) || (!isSeriesEp && selectedFile.tmdbId);
          const previous: MediaMetadata = id ? {...(!cached.tmdbId || cached.tmdbId === id ? cached : {}), tmdbId: id, mediaType: kind} : cached;
          // Keep the independent trailer resolver available during metadata outages.
          // A notification can open Details before Home has hydrated this title.
          // Display the match immediately, but persist only the resolved metadata.
          const resolved = await resolveTitleMetadata(kind, metadataEnabled, searchTitle, year, effectiveLangCode,
            previous, 'explicit', titleCache, meta => {
              if (!cancelled) setOpenDetails({file: selectedFile, meta});
            }).catch(() => undefined);
          if (cancelled) return;
          setOpenDetails({file: selectedFile, meta: resolved?.meta, data: resolved?.details, complete: true});
          if (resolved?.meta.tmdbId) {
            const {meta, details} = resolved;
            const inspected = library.find(entry => currentTitle(entry, selectedFile));
            const editions = !isSeriesEp && inspected && !inspected.series ? inspected.item._versions || [] : [];
            const aliases = editionCacheKeys([selectedFile, ...editions]);
            if (isSeriesEp) {
              const info = {...parseMediaFilename(rawName), isFolder: true};
              aliases.clear();
              // Episode-only filenames recur in different shows. Persist the show identity instead.
              if (!/^(?:s\d+\s*)?(?:e|ep|episode)\s*\d+$/i.test(info.searchTitle)) aliases.set(rawName, metadataCacheKey(info));
              aliases.set(searchTitle, metadataCacheKey({...parseMediaFilename(searchTitle, true), year, langCode: effectiveLangCode}));
            } else if (selectedFile.archiveFormat === 'ISO' && selectedFile.outerName) {
              aliases.set(selectedFile.outerName, metadataCacheKey(parseMediaFilename(selectedFile.outerName)));
            }
            for (const key of new Set(aliases.values())) titleCache.save(key, meta);
            const updates = Object.fromEntries([...aliases.keys()].map(name => [name, meta]));
            setMetadataMap(prev => mergeCatalogMetadata(prev, updates));
            if (cancelled) return;
            if (isSeriesEp && !selectedFile._discoveryTitle) propagateShowMetadataToParent(meta, searchTitle);
            const origLang = String(meta.originalLanguage || parsed.langCode || '').toLowerCase();
            imdbId = `${meta.tmdbId}|${kind}|${origLang}`;
            for (const v of orderTrailerCandidates(details?.videos || [])) {
              if (v.key && !tmdbYtVideos.some(video => video.key === v.key)) {
                tmdbYtVideos.push({key: v.key, lang: String(v.iso_639_1 || origLang || 'en').toLowerCase(),
                  name: v.name || '', official: Boolean(v.official), type: v.type});
              }
            }
          }
        }

        if (!cancelled && SecurityVault?.resolveVerifiedTrailer && searchTitle) {
          if (SecurityVault.completeTrailerRequest) {
            tmdbYtVideos = await discoverTrailerLanguages(searchTitle, String(year), imdbId.split('|')[2] || effectiveLangCode, tmdbYtVideos, trailerAbort.signal);
            if (cancelled) return;
          }
          const verified = await SecurityVault.resolveVerifiedTrailer(
            cacheKey,
            searchTitle,
            year,
            imdbId,
            JSON.stringify(tmdbYtVideos)
          );
          if (!cancelled) {
            setTrailerState({
              loading: false,
              available: Boolean(verified?.available),
              cacheKey: verified?.cacheKey || cacheKey,
              bestQuality: verified?.bestQuality || '',
              title: searchTitle || 'Official Trailer',
            });
            return;
          }
        }
      } catch (_err) {}

      if (!cancelled) {
        setTrailerState({
          loading: false,
          available: false,
          cacheKey,
          bestQuality: '',
          title: searchTitle || 'Official Trailer',
        });
      }
    };

    const frame = requestAnimationFrame(() => { void fetchEpisodeAndVerifiedTrailer(); });
    return () => { cancelAnimationFrame(frame); cancelled = true; trailerAbort.abort(); };
  }, [selectedFile, vaultReady, detailMode, seriesRoot?.id]);

  const selectedFileRef = useRef<any>(null);
  useEffect(() => { selectedFileRef.current = committedFile; }, [committedFile]);
  const [versionGroup, setVersionGroup] = useState<any[]>([]);
  const requestedResume = useRef<number | null>(null);
  const fromContinueWatching = useRef(false);
  const updateHome = !hubOpen && !profileNavigation.covered && navigationReady && !selectedFile && !browseMode && !diagnostics && !searchOpen &&
    activeTab === 'catalog' && !isInsideFolder;
  const updates = useAppUpdates(vaultReady && !securityCompromised, updateHome && !docked);
  const updateModalOpen = updates.model.modal;
  const updateBannerVisible = updateHome && updates.model.banner && !updateModalOpen;
  const bannerReturnFocus = useRef('hdr_search');
  const recordBannerFocus = useCallback((id: string) => {
    if (currentFocusedId === id) return;
    if (currentFocusedId.startsWith('hdr_')) bannerReturnFocus.current = currentFocusedId;
    previousFocusedId = currentFocusedId;
    currentFocusedId = id;
    lastFocusChangeTime = Date.now();
  }, []);
  useEffect(() => {
    if (IS_TV && updateHome && !updateModalOpen && !updateBannerVisible && currentFocusedId.startsWith('update_banner_')) {
      const frame = requestAnimationFrame(() => focusById(bannerReturnFocus.current));
      return () => cancelAnimationFrame(frame);
    }
  }, [updateHome, updateBannerVisible, updateModalOpen]);
  const playing = useRef(false);
  playing.current = playMode === 'internal';
  useEffect(() => {
    if (!selectedFile && playMode === 'external') setPlayMode(null);
  }, [selectedFile, playMode]);
  const [resizeMode, setResizeMode] = useState<'contain' | 'cover'>('contain');
  const [showAudioBrowserModal, setShowAudioBrowserModal] = useState(false);
  const zoomPctRef = useRef(0);
  const [zoomed, setZoomed] = useState(false);
  const pinchActiveRef = useRef(false);
  const pinchStartDistRef = useRef(1);
  const pinchStartZoomRef = useRef(0);
  const panXRef = useRef(0);
  const panYRef = useRef(0);
  const panStartRef = useRef({ x: 0, y: 0 });
  const videoScaleAnim = useRef(new Animated.Value(1)).current;
  const videoPanXAnim = useRef(new Animated.Value(0)).current;
  const videoPanYAnim = useRef(new Animated.Value(0)).current;
  const [showControls, setShowControls] = useState(true);
  const [isLocked, setIsLocked] = useState(false);
  const lockControl = useRef<PlayerLockHandle>(null);
  const isLockedRef = useRef(false);
  React.useLayoutEffect(() => { isLockedRef.current = isLocked; }, [isLocked]);
  const unlockPlayer = useCallback(() => {
    isLockedRef.current = false;
    setIsLocked(false);
    setShowControls(true);
    lastPlayerActivityRef.current = Date.now();
  }, []);
  const [userPaused, setIsPaused] = useState(false);
  const [interruption, setInterruption] = useState<'pause' | 'duck' | null>(null);
  const isPaused = userPaused || interruption === 'pause';
  const [isVideoBuffering, setIsVideoBuffering] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1.0);

  const [volumeLevel, setVolumeLevel] = useState(0.8);
  const brightnessRef = useRef(0.65);
  const [volumeRef] = useState(() => new PlayerValue(0.8));
  const [levelOsd] = useState(() => new PlayerValue<LevelSample>({visible: false, type: 'volume', value: 0.8}));
  const gestureHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hideLevel = useCallback(() => {
    if (levelOsd.current.visible) levelOsd.set({...levelOsd.current, visible: false});
  }, [levelOsd]);
  useEffect(() => {
    hideLevel();
    return () => clearTimeout(gestureHideTimer.current);
  }, [playMode, hideLevel]);

  const [currentTimeRef] = useState(() => new PlayerValue(0));
  const [durationRef] = useState(() => new PlayerValue(0));
  const zipPrewarmQueuedRef = useRef<Set<string>>(new Set());

  const fetchZipRawJsonFast = useCallback((url: string, sizeHint: number) => {
    const scan = (): Promise<string> => SecurityVault.listZipMediaEntries(url, sizeHint);
    return isIsoArchiveUrl(url) ? withArchiveTimeout(scan()) : inCatalogSlot(scan);
  }, []);

  const progressBarRef = useRef<React.ComponentRef<typeof View>>(null);
  const progressBarMetrics = useRef<{ pageX: number; width: number }>({ pageX: 0, width: 0 });
  const [isScrubbing, setIsScrubbing] = useState(false);
  const isScrubbingRef = useRef(false);
  const [scrubTimeRef] = useState(() => new PlayerValue(0));
  const lastScrubPageXRef = useRef<number>(-1);

  const getStreamUrl = useCallback((file: any) => {
    if (!file) return '';
    if (file.link && file.isZipEntry && (file._historyKey || file.archiveFormat === 'ISO')) return file.link;
    if (file.localPath) return localDownloadUri(file.localPath);
    const completedDl = completedDownloads.find(d => d.fileName === file.name && d.status === 'completed' && d.filePath &&
      (!file._historyKey || d.url === file.link));
    if (completedDl) return localDownloadUri(completedDl.filePath);
    const baseUrl = vaultRef.current.baseUrl;
    return getPlayableUrl(baseUrl, file._parentPath || currentPath, file.name, file.link);
  }, [currentPath, completedDownloads]);

  const [sourceRevision, setSourceRevision] = useState(0);
  const sourceStartMs = useRef(0);
  const [preparedUrl, setPreparedUrl] = useState('');
  const loadRequestId = useRef(0);
  const awaitingSource = useRef<Session | null>(null);
  const preparingFile = useRef<{file: any} | null>(null);
  const playbackIdentity = playMode === 'internal' ? playerInstanceKey + ':' + sourceRevision : null;
  const playbackSource = usePlaybackSource(preparedUrl, playbackIdentity, playerFile?.isZipEntry || playerFile?.archiveFormat === 'ISO', sourceStartMs.current);

  const [displayedPlayer, setDisplayedPlayer] = useState<string | null>(null);
  const [clockReady, setClockReady] = useState<string | null>(null);
  const [qualityPending, setQualityPending] = useState<{from: Session} | null>(null);
  const streamLoading = playMode === 'resuming' || !!previewing || (portrait && qualityPending?.from === session) ||
    displayedPlayer !== playbackIdentity || (!!playbackSource.startPosition && clockReady !== playbackIdentity);
  const [loadedPlayer, setLoadedPlayer] = useState<string | null>(null);

  const videoRef = useRef<any>(null);
  const externalAudioRef = useRef<any>(null);
  const externalAudioTimeRef = useRef(0);
  const lastAudioSyncMs = useRef(0);
  const switchingEpisode = useRef(false);
  const isLoggedIn = useRef(false);
  const lastCheckpointMs = useRef(-Infinity);
  const hasRestoredResumeRef = useRef(false);
  const fetchedKeysRef = useRef<Set<string>>(new Set());
  const retryMetadataAfter = useRef(new Map<string, number>());
  const [refreshAttempts, setRefreshAttempts] = useState<{checked: Set<string>; home: boolean; at: number} | null>(null);

  const trackSession = useMemo(() => ({id: playbackIdentity, audio: false, subtitle: false,
    pendingStart: (playbackSource.startPosition ?? 0) / 1000}), [playbackIdentity, playbackSource]);
  const activeTrackSession = useRef(trackSession);
  React.useLayoutEffect(() => { activeTrackSession.current = trackSession; setInterruption(null); }, [trackSession]);
  const [audioTracks, setAudioTracks] = useState<PlayerTrack[]>([]);
  const [textTracks, setTextTracks] = useState<PlayerTrack[]>([]);
  const [selectedAudio, setSelectedAudio] = useState<any>(undefined);
  const [selectedText, setSelectedText] = useState<any>({ type: 'disabled' });
  const [fitHint, setFitHint] = useState(false);
  useEffect(() => {
    if (!fitHint) return;
    const timer = setTimeout(() => setFitHint(false), 1100);
    return () => clearTimeout(timer);
  }, [fitHint, resizeMode]);
  const [activeMenu, setActiveMenu] = useState<'settings' | 'watch' | null>(null);
  const [settingsTab, setSettingsTab] = useState<StudioTab>('tracks');
  const [closingPanel, setClosingPanel] = useState(false);
  const menuOpener = useRef('');
  const initialPanelFocus = useRef('player_panel_close');
  const openPanel = (menu: StudioTab, opener = 'player_menu_' + menu) => {
    clearTimeout(singleTapTimer.current);
    menuOpener.current = opener;
    initialPanelFocus.current = 'studio_tab_' + menu;
    setSettingsTab(menu);
    setClosingPanel(false);
    setActiveMenu('settings');
  };
  const watchMotion = useWatchMotion();
  const [watchPreview, setWatchPreview] = useState(false);
  const [trayTab, setTrayTab] = useState<PlayerTrayTab>('watch');
  useEffect(() => { setWatchPreview(false); setTrayTab('watch'); }, [playbackIdentity]);
  const openTray = useCallback((tab: PlayerTrayTab) => {
    clearTimeout(singleTapTimer.current);
    menuOpener.current = tab === 'episodes' ? 'player_menu_episodes' : 'player_watch';
    initialPanelFocus.current = 'tray_tab_' + tab;
    setTrayTab(tab);
    setClosingPanel(false);
    setWatchPreview(false);
    setActiveMenu('watch');
  }, []);
  const openPeek = useCallback(() => openTray(trayTab), [openTray, trayTab]);
  const dismissPanel = useCallback(() => setClosingPanel(true), []);
  const finishPanel = useCallback(() => { setActiveMenu(null); setClosingPanel(false); }, []);
  useEffect(() => {
    if (!activeMenu || !IS_TV) return;
    const timer = setTimeout(() => focusById(initialPanelFocus.current), 35);
    return () => clearTimeout(timer);
  }, [activeMenu]);

  const [subtitleSize, setSubtitleSize] = useState(20);
  const [captionFooter, setCaptionFooter] = useState<{portrait: boolean; height: number}>();
  const [subtitleDelay, setSubtitleDelay] = useState(0);
  const [audioDelay, setAudioDelay] = useState(0);
  const [externalSubtitle, setExternalSubtitle] = useState<{ name: string; content: string } | null>(null);
  const [externalAudio, setExternalAudio] = useState<{ name: string; uri: string } | null>(null);

  const isExternalSubtitleSelected = selectedText?.type === 'external' && !!externalSubtitle;
  const isExternalAudioSelected = selectedAudio?.type === 'external' && !!externalAudio;
  const separateAudioPlayer = isExternalAudioSelected && Platform.OS !== 'android';
  const auxiliarySource = useMemo(() => ({uri: externalAudio?.uri}), [externalAudio?.uri]);
  const externalTrack = useMemo(() => isExternalAudioSelected && !separateAudioPlayer && externalAudio
    ? {uri: externalAudio.uri, syncMs: Math.round(audioDelay * 1000)} : undefined,
    [audioDelay, externalAudio, isExternalAudioSelected, separateAudioPlayer]);
  const dvdPlayerUrl = playMode === 'internal' && playerFile?.archiveFormat === 'ISO' &&
    /\/(?:dvd\.m3u8|[^/?]+\.vob)(?:$|[?#])/i.test(playbackSource.uri) ? playbackSource.uri : '';
  const [dvdCatalog, setDvdCatalog] = useState<{url: string; tracks: string[]}>();
  const dvdTracks = dvdCatalog?.url === dvdPlayerUrl ? dvdCatalog.tracks : [];
  const dvdChoices = useMemo(() => dvdCatalog?.url === dvdPlayerUrl ? dvdCatalog.tracks.map((label, index) =>
    ({index, trackId: 'index:' + index, language: label, title: label})) : [], [dvdCatalog, dvdPlayerUrl]);
  const [dvdAspect, setDvdAspect] = useState(0);
  useEffect(() => {
    let active = true;
    if (dvdPlayerUrl) SecurityVault.dvdSubtitleTracks(dvdPlayerUrl)
      .then((tracks: string[]) => { if (active) setDvdCatalog({url: dvdPlayerUrl, tracks}); })
      .catch(() => { if (active) setDvdCatalog({url: dvdPlayerUrl, tracks: []}); });
    return () => { active = false; };
  }, [dvdPlayerUrl]);
  const dvdSelected = !!dvdPlayerUrl && selectedText?.type === 'dvd';
  const englishDvdTrack = dvdSelected && dvdTracks[selectedText.value] === 'English' ? Number(selectedText.value) : -1;
  useEffect(() => {
    if (englishDvdTrack < 0) return;
    VideoPlayerManager.setDvdDialogue(dvdPlayerUrl, englishDvdTrack, subtitleDelay);
    return () => VideoPlayerManager.setDvdDialogue(dvdPlayerUrl, -1, 0);
  }, [dvdPlayerUrl, englishDvdTrack, subtitleDelay, playbackIdentity]);
  const liveSelected = selectedText?.type === 'live';
  const overlaySubtitles = liveSelected || isExternalSubtitleSelected;
  // The tray animates up from its peek. Keep its heading and cards below
  // two lines even while swiping, without resizing on individual cue changes.
  const captionBand = overlaySubtitles ? Math.ceil(subtitleSize * 2.8) + 16 : 0;
  const trayGutters = useMemo(() => ({paddingLeft: horizontalGutters.paddingLeft, paddingRight: horizontalGutters.paddingRight,
    paddingBottom: bottomGutters.paddingBottom, paddingTop: playerInsets.top + captionBand}),
    [horizontalGutters.paddingLeft, horizontalGutters.paddingRight, bottomGutters.paddingBottom, playerInsets.top, captionBand]);
  const captionTrack = isExternalAudioSelected ? undefined :
    audioTracks.find(track => track.selected) ?? audioTracks.find((track, i) =>
      selectedAudio?.type === 'index' && String(track.index ?? i) === selectedAudio.value);
  const followLanguage = liveSelected && selectedText.followAudio && captionTrack
    ? captionLanguage(selectedText.rows, captionTrack) : undefined;
  const captionCode = followLanguage?.ready ? followLanguage.code : selectedText?.value;
  useEffect(() => {
    if (!followLanguage || followLanguage.ready || followLanguage.code === selectedText.value) return;
    // A track switch must never spend data without an explicit download.
    setSelectedText({type: 'disabled', captionPrompt: followLanguage.code});
    openPanel(portrait ? 'subtitles' : 'tracks', 'player_settings');
  }, [followLanguage, selectedText, portrait]);
  const subtitlesActive = !liveSelected && !dvdSelected && selectedText?.type !== 'disabled' && selectedText?.type !== 'external';

  const coverSubtitleStyle = Platform.OS !== 'android' && resizeMode === 'cover';
  const subtitleStyle = useMemo(() => ({
    opacity: 1,
    paddingBottom: coverSubtitleStyle ? 70 : 20,
    fontSize: subtitleSize,
    subtitlesFollowVideo: Platform.OS !== 'android' && !coverSubtitleStyle,
  }), [coverSubtitleStyle, subtitleSize]);

  const parsedExternalCues = useMemo(() => externalSubtitle?.content ? parseSubtitleFile(externalSubtitle.content) : [], [externalSubtitle]);
  const {feedback: seekOverlay, show: showSeek, clear: clearSeek} = useSeekFeedback(playbackIdentity);
  // Keep the route and its rails mounted during Play. Only the header's
  // scroll binding resets when the same title changes presentation.
  // Disc inspection replaces the file ID with a generated inner entry.
  // The outer source still owns this Details visit and its flying poster.
  const discKey = selectedFile?.isoPending || selectedFile?.archiveFormat === 'ISO'
    ? historyKey(selectedFile, currentPath) : undefined;
  const detailPageKey = selectedFile?._historyKey || discKey || JSON.stringify([selectedFile?._detailEntryKey,
    selectedFile?.id, selectedFile?._parentPath, selectedFile?.name]);
  const tappedCard = useMemo(() => selectedFile && posterBridge.source?.keys.includes(catalogItemKey(selectedFile))
    ? posterBridge.source : undefined, [detailPageKey, posterBridge]);
  const tapPoster = tappedCard?.uri;
  const episodeThumb = useMemo(() => selectedFile && episodePreview.current?.keys.includes(catalogItemKey(selectedFile))
    ? episodePreview.current.uri : undefined, [detailPageKey]);
  const detailScrollY = useMemo(() => new Animated.Value(0), [detailPageKey, inlineLayout]);
  const detailScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const detailFocused = !!selectedFile && appInForeground && homeVisible !== false && !downloadsOverDetail && !immersive;
  React.useLayoutEffect(() => {
    if (!detailFocused) return;
    detailScrollY.setValue(0);
    detailScroll.current?.scrollTo?.({y: 0, animated: false});
  }, [detailFocused, detailScrollY]);
  const expandedSession = useRef<typeof session>(null);
  const inlineReveal = useMemo(() => new Animated.Value(inlineLayout && !railEntry && !reduceChromeMotion &&
    (!session || expandedSession.current !== session) ? 0 : 1),
    [inlineLayout, reduceChromeMotion]);
  React.useLayoutEffect(() => {
    if (!inlineLayout) { expandedSession.current = null; return; }
    if (railEntry || reduceChromeMotion || (session && expandedSession.current === session)) return;
    const fade = Animated.timing(inlineReveal, {toValue: 1, duration: 180, easing: Easing.out(Easing.cubic),
      isInteraction: false, useNativeDriver: true});
    fade.start();
    return () => fade.stop();
  }, [inlineLayout, reduceChromeMotion, inlineReveal]);
  const accumulatedSeek = useRef(0);
  const seekBaseTime = useRef<number | null>(null);
  const multiTapTimer = useRef<any>(null);
  const singleTapTimer = useRef<any>(null);
  const lastTapTime = useRef(0);
  const lastTapDirection = useRef<boolean | null>(null);

  const historyWriteRef = useRef(Promise.resolve());
  const queueHistoryWrite = useCallback((write: () => Promise<void>) => {
    const pending = historyWriteRef.current.then(write);
    historyWriteRef.current = pending.catch(error => {
      writeDebugLog('WATCH_HISTORY_ERR', String(error));
    });
    return pending;
  }, []);
  const writeHistorySnapshot = useCallback(() => profiled ? Promise.resolve() : AsyncStorage.setItem(snapshotKey, JSON.stringify({
    times: savedTimesRef.current, durations: savedDurationsRef.current,
    aliases: historyAliasesRef.current, removed: [...removedHistoryRef.current],
  })), [snapshotKey,profiled]);

  const recordContext = useRef({parent: currentPath, metadata: metadataMap, info: mediaInfoMap, mode: activeHdrMode, seriesParentTitle});
  recordContext.current = {parent: playerPath, metadata: metadataMap, info: mediaInfoMap, mode: activeHdrMode, seriesParentTitle: playerShow};
  const recordFor = useCallback((file: any, sec: number, dur: number, stamp = Date.now()) => {
    const ctx = recordContext.current;
    const row = watchRecord(file, ctx.parent, vaultRef.current.baseUrl,
      ctx.metadata[file?.name] || ctx.metadata[file?._folderName] || file?.metadata, sec, dur, stamp, ctx.mode,
      file?.mediaInfo || ctx.info[file?.name] || file?._historyHdrFlags);
    if (!row) return;
    const subject = trackSubject(file, ctx.parent, ctx.seriesParentTitle);
    return {...row, trackFileId: subject?.trackFileId, trackSeriesKey: subject?.trackSeriesKey, ...trackStore.forHistory(subject)};
  }, [trackStore]);

  const subject = useMemo(() => trackSubject(playerFile, playerPath, playerShow),
    [playerFile, playerPath, playerShow]);
  const playbackOwner = useRef(scope);
  const rememberTrack = (kind: TrackKind, track?: PlayerTrack, ordinal = 0) => {
    if ((profiled && !profileId) || playbackOwner.current !== scope || !subject || !playbackIdentity || activeTrackSession.current !== trackSession) return;
    trackSession[kind] = true;
    const stamp = trackStore.nextStamp(subject, kind);
    const prefs = track ? trackFingerprint(kind, track, ordinal, stamp) :
      {subtitlePref: {subtitleDisabled: true, updatedAt: stamp}};
    void trackStore.save(subject, prefs);
    const row = recordFor(playerFile, currentTimeRef.current, durationRef.current);
    if (!row) return;
    const prior = history.rows.find(entry => entry.mediaKey === row.mediaKey);
    // A choice made before the resume seek must not overwrite the saved position.
    const sameTitle = prior && sameWatchTitle(prior, row);
    history.update([sameTitle && !prior.deleted ? {...prior, trackFileId: row.trackFileId, trackSeriesKey: row.trackSeriesKey,
      ...trackStore.forHistory(subject), audioFromSeries: row.audioFromSeries, subtitleFromSeries: row.subtitleFromSeries} : row], true);
  };

  useEffect(() => {
    if (!playbackIdentity || !subject || trackSession !== activeTrackSession.current) return;
    const prefs = trackStore.resolve(subject);
    const explicit = trackStore.explicit(subject);
    if (!trackSession.audio && prefs.audioPref && audioTracks.length && !isExternalAudioSelected) {
      const i = matchTrack('audio', prefs.audioPref, audioTracks, !!explicit.audioPref);
      // Initial track events can precede the native player's load-time defaults.
      // Confirm an already-selected match on load before consuming the guard.
      if (i >= 0 && (!audioTracks[i].selected || loadedPlayer === playbackIdentity)) {
        trackSession.audio = true;
        const value = String(audioTracks[i].index ?? i);
        if (!audioTracks[i].selected && !(selectedAudio?.type === 'index' && selectedAudio.value === value))
          setSelectedAudio({type: 'index', value});
      }
    }
    if (trackSession.subtitle || !prefs.subtitlePref || isExternalSubtitleSelected || selectedText?.type === 'live') return;
    if (prefs.subtitlePref.subtitleDisabled) {
      trackSession.subtitle = true;
      if (selectedText?.type !== 'disabled') setSelectedText(DISABLED_TRACK);
      return;
    }
    // DVD subpictures have a separate catalog and renderer. Wait for its
    // discovery before considering the demuxer's text tracks.
    if (dvdPlayerUrl && dvdCatalog?.url !== dvdPlayerUrl) return;
    const isDvd = dvdChoices.length > 0;
    const choices: PlayerTrack[] = isDvd ? dvdChoices : textTracks;
    const i = matchTrack('subtitle', prefs.subtitlePref, choices, !!explicit.subtitlePref);
    if (i < 0 || (!isDvd && choices[i].selected && loadedPlayer !== playbackIdentity)) return;
    trackSession.subtitle = true;
    const index = choices[i].index ?? i;
    if (isDvd) {
      if (!dvdSelected || selectedText.value !== index) setSelectedText({type: 'dvd', value: index});
    } else if (!(choices[i].selected && !selectedText) && !(selectedText?.type === 'index' && String(selectedText.value) === String(index))) {
      setSelectedText({type: 'index', value: String(index)});
    }
  }, [playbackIdentity, loadedPlayer, subject, trackSession, trackStore, historyRows, audioTracks, textTracks, selectedAudio,
    selectedText, isExternalAudioSelected, isExternalSubtitleSelected, dvdPlayerUrl, dvdCatalog, dvdChoices, dvdSelected]);

  // Serialize native + JS writes so an older progress update cannot overtake removal.
  const persistPlaybackProgress = useCallback((fileName: string | undefined, sec: number, dur: number, immediate = false, active = owner.current?.file) => {
    if (playbackOwner.current !== scope) return;
    if (!fileName || sec <= 0 || removedHistoryRef.current.has(fileName)) {
      if (immediate) void history.flush();
      return;
    }
    // Keep disk and cloud checkpoints on schedule. Only defer fan-out to
    // the catalog for the live mini session, never explicit saves or removals.
    const deferCheckpoint = !immediate && modeRef.current === 'mini' && active === owner.current?.file;
    if (active?.name === fileName && !active.isoPending && hasRestoredResumeRef.current) {
      const row = recordFor(active, sec, dur);
      if (row) history.update([row], immediate, deferCheckpoint);
    }
    if (profiled || sec <= 3) return; // Legacy name-only records start at three seconds.
    if (progressPercent(sec, dur) >= 95) {
      delete savedTimesRef.current[fileName];
      if (!deferCheckpoint) invalidateProgress();
      void queueHistoryWrite(async () => {
        if (legacy) await VideoPlayerManager?.removeWatchProgress?.(fileName);
        await AsyncStorage.removeItem(`${scope}time_${fileName}`);
        await writeHistorySnapshot();
      }).catch(() => {});
      return;
    }
    savedTimesRef.current = { ...savedTimesRef.current, [fileName]: sec };
    if (!deferCheckpoint) invalidateProgress();
    if (dur > 0 && savedDurationsRef.current[fileName] !== dur) {
      savedDurationsRef.current = { ...savedDurationsRef.current, [fileName]: dur };
      if (!deferCheckpoint) invalidateProgress();
    }
    void queueHistoryWrite(async () => {
      if (removedHistoryRef.current.has(fileName)) return;
      if (legacy) await VideoPlayerManager?.saveWatchProgress?.(fileName, sec, dur);
      await AsyncStorage.setItem(`${scope}time_${fileName}`, sec.toString());
      if (dur > 0) await AsyncStorage.setItem(`${scope}dur_${fileName}`, dur.toString());
      await writeHistorySnapshot();
    }).catch(() => {});
  }, [queueHistoryWrite, writeHistorySnapshot, history, recordFor, legacy, profiled, scope]);

  const removeContinueWatchingItem = useCallback((fileToRemove: any, reason: 'finished' | 'removed' = 'finished') => {
    const item = { ...fileToRemove, metadata: metadataMap[fileToRemove.name] };
    const row: WatchEntry | undefined = fileToRemove._history ?? recordFor(fileToRemove, 0, 0);
    if (row) {
      // Completion and manual removal both leave the Home rail. Collections need the former.
      const watched = reason === 'finished' && !row.isSeries;
      const durationMs = Math.round((durationRef.current || fileToRemove.durationSec || currentTimeRef.current || 0) * 1000);
      history.update([{...row, ...(watched && {positionMs: durationMs, durationMs, progressPct: 100}),
        deleted: !watched, updatedAt: Date.now()}], true);
    }
    const purge = (keys: string[]) => {
      for (const key of keys) {
        removedHistoryRef.current.add(key);
        delete savedTimesRef.current[key];
        delete savedDurationsRef.current[key];
      }
      invalidateProgress();
    };
    purge(linkedWatchKeys(item, Object.keys(savedTimesRef.current), historyAliasesRef.current));
    if (profiled) return;
    void queueHistoryWrite(async () => {
      const base = vaultRef.current.baseUrl;
      const source = row && /^\/\d+:\//.test(row.filePath) ? getPlayableUrl(base, '', '', row.filePath)
        : archiveSourceUrl(item.name || '', base, item._parentPath || currentPath, item.link || item.url || '');
      const [stored, native, storageKeys, nativeAliases] = await Promise.all([
        AsyncStorage.getItem(snapshotKey), legacy ? VideoPlayerManager?.getAllWatchProgress?.() : null, AsyncStorage.getAllKeys(),
        /\.iso$/i.test(item.name || '') ? SecurityVault?.getArchiveWatchAliases?.(source, Number(row?.sourceSize || item.size || 0)) : [],
      ]);
      item.historyAliases = [...(item.historyAliases || []), ...(nativeAliases || [])];
      let old: any = {};
      try { old = JSON.parse(stored || '{}'); } catch { /* empty/corrupt legacy index */ }
      historyAliasesRef.current = { ...old.aliases, ...historyAliasesRef.current };
      const known = [...Object.keys(old.times || {}), ...Object.keys(old.durations || {}),
        ...Object.keys(native?.times || {}), ...Object.keys(native?.durations || {}),
        ...storageKeys.filter(key => key.startsWith(scope)).map(key => key.slice(scope.length)).filter(key => /^(time_|dur_)/.test(key)).map(key => key.replace(/^(time_|dur_)/, ''))];
      const keys = linkedWatchKeys(item, known, historyAliasesRef.current);
      purge(keys);
      // Commit tombstones before deleting legacy stores; interrupted cleanup cannot resurrect them.
      await writeHistorySnapshot();
      if (legacy) for (const key of keys) await VideoPlayerManager?.removeWatchProgress?.(key);
      await AsyncStorage.removeMany(keys.flatMap(key => [`${scope}time_${key}`, `${scope}dur_${key}`]));
    }).catch(error => Alert.alert('Watch history', `Could not finish clearing saved progress: ${String(error)}`));
  }, [metadataMap, currentPath, queueHistoryWrite, writeHistorySnapshot, history, recordFor, scope, legacy, snapshotKey]);

  // Load Watch Progress from Native Disk + AsyncStorage on startup
  const restoreAllSavedWatchHistory = useCallback(async () => {
    if (profiled) return;
    try {
      await historyWriteRef.current;
      const mergedTimes: Record<string, number> = { ...savedTimesRef.current };
      const mergedDurs: Record<string, number> = { ...savedDurationsRef.current };

      const cwRaw = await AsyncStorage.getItem(snapshotKey);
      if (cwRaw) {
        try {
          const parsed = JSON.parse(cwRaw);
          historyAliasesRef.current = { ...parsed.aliases, ...historyAliasesRef.current };
          for (const key of parsed.removed || []) removedHistoryRef.current.add(key);
          if (parsed?.times) Object.assign(mergedTimes, parsed.times);
          if (parsed?.durations) Object.assign(mergedDurs, parsed.durations);
        } catch {}
      }

      if (legacy && VideoPlayerManager?.getAllWatchProgress) {
        try {
          const nativeRes = await VideoPlayerManager.getAllWatchProgress();
          if (nativeRes?.times) Object.assign(mergedTimes, nativeRes.times);
          if (nativeRes?.durations) Object.assign(mergedDurs, nativeRes.durations);
        } catch {}
      }

      for (const key of removedHistoryRef.current) { delete mergedTimes[key]; delete mergedDurs[key]; }
      savedTimesRef.current = mergedTimes;
      savedDurationsRef.current = mergedDurs;
      invalidateProgress();
    } catch {}
  }, [snapshotKey,legacy,progressMemory]);
  useEffect(()=>{ void restoreAllSavedWatchHistory(); },[restoreAllSavedWatchHistory]);
  const currentProgress = useRef({persistPlaybackProgress,profiled});
  currentProgress.current = {persistPlaybackProgress,profiled};

  useEffect(() => {
    if (IS_TV) Orientation.lockToLandscape();
    if (VideoPlayerManager?.getSystemLevels) {
      VideoPlayerManager.getSystemLevels().then((res: any) => {
        if (typeof res?.brightness === 'number') { brightnessRef.current = res.brightness; }
        if (typeof res?.volume === 'number') { setVolumeLevel(res.volume); volumeRef.set(res.volume); }
      }).catch(() => {});
    }
    let downloadIds: Set<string> | undefined;
    const applyDownloads = (list: DownloadItem[]) => {
      if (!Array.isArray(list)) return;
      const nextIds = new Set(list.map(item => item.id));
      if (downloadIds && [...downloadIds].some(id => !nextIds.has(id))) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      if (!downloadIds) setDownloadsReady(true);
      downloadIds = nextIds;
      const previous = latestDownloads.current;
      latestDownloads.current = list;
      const completed = list.filter(task => task.status === 'completed' && task.filePath);
      const oldCompleted = previous.filter(task => task.status === 'completed' && task.filePath);
      if (completed.length !== oldCompleted.length || completed.some((task, i) =>
        task.fileName !== oldCompleted[i].fileName || task.url !== oldCompleted[i].url || task.filePath !== oldCompleted[i].filePath)) {
        setCompletedDownloads(completed);
      }
      // Home needs task membership/status. Byte and speed events belong to the visible task UI.
      const view = downloadViewRef.current;
      if (view === true || list.length !== previous.length || list.some((task, i) => {
        const old = previous[i];
        return task.id !== old.id || task.status !== old.status || task.filePath !== old.filePath ||
          (task.fileName === view && (task.downloadedBytes !== old.downloadedBytes || task.speedBytesPerSec !== old.speedBytesPerSec || task.progress !== old.progress));
      })) setDownloads(list);
    };
    if (DownloadEngine?.getDownloads) {
      DownloadEngine.getDownloads().then((list: DownloadItem[]) => {
        if (!downloadIds) applyDownloads(list);
      }).catch(() => {});
    }
    const dlSub = DeviceEventEmitter.addListener('onDownloadUpdate', applyDownloads);

    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' || nextState === 'background') {
        VideoPlayerManager?.setArchiveBridgeAppForeground?.(nextState === 'active');
      }
      if (nextState === 'active') void checkDownload(null);
      if (nextState === 'background') void titleCache.flush();
      if (nextState === 'active' && !currentProgress.current.profiled) { void legacyDocs.history.refresh(); void legacyDocs.myList.refresh(); }
      const activeFile = owner.current?.file;
      if ((nextState === 'background' || nextState === 'inactive') && playing.current && activeFile?.name && currentTimeRef.current > 0) {
        currentProgress.current.persistPlaybackProgress(activeFile.name, currentTimeRef.current, durationRef.current, true);
      }
    });

    let mounted = true;
    const initVaultAndFetch = async () => {
      try {
        if (SecurityVault?.getVaultConfig) {
          const cfg = await SecurityVault.getVaultConfig().catch(() => undefined);
          if (cfg?.s || cfg?.compromised) { setSecurityCompromised(true); setLoading(false); return; }
          vaultRef.current = {baseUrl: cfg?.a || cfg?.baseUrl || ''};
        }
        if (!vaultRef.current.baseUrl) {
          const key = await AsyncStorage.getItem('gdstream_last_root_dir_key_v1');
          const cached = key && JSON.parse(await AsyncStorage.getItem(key) || 'null');
          await Promise.all([titleCache.hydrate(), titleArtwork.hydrate(), episodeMetadata.hydrate()]);
          if (mounted && Array.isArray(cached?.files) && cached.files.length) {
            restorePosters(cached.files);
            setHomeFiles(cached.files);
            void restoreSeriesViews(key!, cached.files).catch(() => {});
          }
        }
        if (!mounted) return;
        setVaultReady(true);
        setNavigationReady(true);
        void fetchDirectory('/0:/');
      } catch {
        if (mounted) { setNavigationReady(true); setLoading(false); setSyncingCatalog(false); }
      }
    };
    initVaultAndFetch();
    return () => {
      mounted = false;
      void titleCache.flush();
      selectedFileRef.current = null;
      archiveOpenRequestRef.current++;
      directoryRequest.current++;
      dlSub.remove();
      appStateSub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pendingSave = useRef<{scope: string; name: string} | null>(null);
  const savePulse = useRef(new Animated.Value(1)).current;
  const toggleWatchlist = useCallback((fileName: string) => {
    const previous = myList.rows.find(row => row.mediaKey === fileName);
    if (!previous || previous.deleted) pendingSave.current = {scope, name: fileName};
    else if (pendingSave.current?.name === fileName) pendingSave.current = null;
    myList.update([{mediaKey: fileName, deleted: !!previous && !previous.deleted,
      updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1)}], true);
  }, [myList, scope]);

  const inlinePlayback = portrait || !!activeTrailer;
  const lockedLandscape = useRef(false);
  useEffect(() => {
    if (IS_TV) return;
    if (immersive && !lockedLandscape.current) Orientation.lockToLandscape();
    else if (!immersive && (inlinePlayback || lockedLandscape.current)) Orientation.lockToPortrait();
    lockedLandscape.current = immersive;
  }, [immersive, inlinePlayback]);
  useEffect(() => () => {
    if (lockedLandscape.current) Orientation.lockToPortrait();
  }, []);

  useEffect(() => {
    if (separateAudioPlayer && externalAudioRef.current) {
      const target = Math.max(0, currentTimeRef.current - audioDelay);
      externalAudioRef.current.seek(target);
      externalAudioTimeRef.current = target;
      lastAudioSyncMs.current = Date.now();
    }
  }, [audioDelay, separateAudioPlayer]);

  const loadSavedTimesForFiles = useCallback(async (items: any[]) => {
    await restoreAllSavedWatchHistory();
    if (!items.length) return;
    try {
      const timeKeys = items.map(f => `${scope}time_${f.name}`);
      const durKeys = items.map(f => `${scope}dur_${f.name}`);
      const miKeys = items.filter(f => !standaloneProbeCandidate(f)).map(f => `mediainfo_v9_${mediaInfoKey(f)}`);
      const [timePairs, durPairs, miPairs] = await Promise.all([
        profiled ? [] : readStoragePairs(timeKeys),
        profiled ? [] : readStoragePairs(durKeys),
        readStoragePairs(miKeys),
      ]);
      let changedTimes = false;
      timePairs.forEach(([k, val]) => {
        if (val) {
          const parsed = parseFloat(val);
          const fName = k.slice(scope.length + 5);
          if (parsed > 3 && !removedHistoryRef.current.has(fName) && !savedTimesRef.current[fName]) {
            savedTimesRef.current[fName] = parsed;
            changedTimes = true;
          }
        }
      });
      if (changedTimes) invalidateProgress();

      let changedDurs = false;
      durPairs.forEach(([k, val]) => {
        if (val) {
          const parsed = parseFloat(val);
          const fName = k.slice(scope.length + 4);
          if (parsed > 0 && !removedHistoryRef.current.has(fName) && !savedDurationsRef.current[fName]) {
            savedDurationsRef.current[fName] = parsed;
            changedDurs = true;
          }
        }
      });
      if (changedDurs) invalidateProgress();

      const nextMiMap: Record<string, RealMediaInfo> = {};
      miPairs.forEach(([k, val]) => {
        if (val) {
          try { nextMiMap[k.replace(/^mediainfo_v9_/, '')] = JSON.parse(val); } catch {}
        }
      });
      if (Object.keys(nextMiMap).length > 0) {
        setMediaInfoMap(prev => ({ ...prev, ...nextMiMap }));
      }
    } catch {}
  }, [restoreAllSavedWatchHistory]);

  const resetPlayerZoom = useCallback((immediate = false) => {
    zoomPctRef.current = 0;
    setZoomed(false);
    panXRef.current = 0;
    panYRef.current = 0;
    pinchActiveRef.current = false;
    if (immediate) {
      videoScaleAnim.setValue(1);
      videoPanXAnim.setValue(0);
      videoPanYAnim.setValue(0);
    } else {
      Animated.parallel([
        Animated.spring(videoScaleAnim, { toValue: 1, speed: 24, bounciness: 5, useNativeDriver: true }),
        Animated.spring(videoPanXAnim, { toValue: 0, speed: 24, bounciness: 5, useNativeDriver: true }),
        Animated.spring(videoPanYAnim, { toValue: 0, speed: 24, bounciness: 5, useNativeDriver: true }),
      ]).start();
    }
  }, [videoScaleAnim, videoPanXAnim, videoPanYAnim]);

  const playerVisible = !!session && playMode === 'internal';
  useEffect(() => {
    if (!immersive) return;
    VideoPlayerManager?.setPlayerWindowActive?.(true);
    return () => {
      VideoPlayerManager?.setPlayerWindowActive?.(false);
      VideoPlayerManager?.resetWindowBrightness?.();
    };
  }, [immersive]);

  useEffect(() => {
    if (isPaused && playerVisible && playerFile?.name)
      persistPlaybackProgress(playerFile.name, currentTimeRef.current, durationRef.current, true);
  }, [isPaused, playerVisible, playerFile, persistPlaybackProgress]);

  // Retain the UI owner and clock until commit, but retire its I/O before
  // *any* target lookup (including Continue Watching's archive listing).
  // Rapid Next taps share the same stop. Presentation changes never call this.
  const handoff = useRef<{from: Session; stopped: Promise<void>; restoring: boolean} | null>(null);
  const beginHandoff = () => {
    if (!session || owner.current !== session) return;
    const pending = handoff.current;
    if (pending?.from === session) {
      if (pending.restoring) handoff.current = {...pending, restoring: false};
      return pending.stopped;
    }
    activeTrackSession.current = {...trackSession, id: null};
    videoRef.current?.setSource?.();
    externalAudioRef.current?.setSource?.();
    const uri = playbackSource.uri;
    const stopped = Promise.all([
      VideoPlayerManager?.finishPlaybackHandoff?.(uri),
      isArchiveProxyUrl(uri) && SecurityVault?.stopArchivePlayback?.(uri),
    ]).then(() => {});
    handoff.current = {from: session, stopped, restoring: false};
    return stopped;
  };

  // Claim release synchronously. A stale onEnd or view callback must never
  // detach a newer surface or checkpoint against a different profile.
  const releaseSession = useCallback((cancelProxy = true) => {
    if (!session || owner.current !== session) return false;
    owner.current = null;
    activeTrackSession.current = {...trackSession, id: null};
    clearTimeout(singleTapTimer.current);
    clearTimeout(multiTapTimer.current);
    clearTimeout(gestureHideTimer.current);
    accumulatedSeek.current = 0;
    seekBaseTime.current = null;
    lastTapTime.current = 0;
    lastTapDirection.current = null;
    if (currentTimeRef.current > 0)
      persistPlaybackProgress(session.file.name, currentTimeRef.current, durationRef.current, true, session.file);
    if (handoff.current?.from !== session) {
      videoRef.current?.setSource?.();
      externalAudioRef.current?.setSource?.();
      if (cancelProxy && isArchiveProxyUrl(playbackSource.uri))
        void SecurityVault?.stopArchivePlayback?.(playbackSource.uri);
    }
    handoff.current = null;
    return true;
  }, [session, trackSession, persistPlaybackProgress, playbackSource.uri]);

  const closeInternalPlayer = useCallback((cancelProxy: unknown = true) => {
    if (!releaseSession(cancelProxy !== false)) return;
    cancelEpisode();
    awaitingSource.current = null;
    preparingFile.current = null;
    setSession(null);
    modeRef.current = initialWatchMode(IS_TV);
    setPresentation(initialWatchMode(IS_TV));
    playerBounds.current = null;
    setHudFrame(null);
    setFitHint(false);
    setIsPaused(true);
    setShowAudioBrowserModal(false);
    resetPlayerZoom(true);
    setIsLocked(false);
    isScrubbingRef.current = false;
    setIsScrubbing(false);
    menuOpener.current = '';
    setClosingPanel(false);
    setActiveMenu(null);
    setIsVideoBuffering(false);
    setPlayMode(null);
    if (fromContinueWatching.current && !docked && selectedFileRef.current === playerFile) {
      fromContinueWatching.current = false;
      selectedFileRef.current = null;
      setSelectedFile(null);
    }
  }, [releaseSession, docked, playerFile, resetPlayerZoom, cancelEpisode]);

  const teardown = useRef(closeInternalPlayer);
  React.useLayoutEffect(() => { teardown.current = closeInternalPlayer; });
  React.useLayoutEffect(() => () => {
    preparingFile.current = null;
    teardown.current();
  }, [scope]);

  // A failed lookup or Back can leave the previous title on screen. Reload
  // it at its saved clock, with a fresh grant if the old one was revoked.
  const restoreHandoff = async () => {
    const pending = handoff.current;
    if (!pending || pending.restoring || pending.from !== session || owner.current !== session) return;
    pending.restoring = true;
    try {
      await pending.stopped;
      if (handoff.current !== pending) return;
      const uri = playbackSource.uri;
      const restored = isArchiveProxyUrl(uri) ? await SecurityVault.prepareArchivePlayback(uri) : uri;
      if (handoff.current !== pending) {
        if (typeof restored === 'string' && isArchiveProxyUrl(restored))
          await SecurityVault.stopArchivePlayback(restored);
        return;
      }
      handoff.current = null;
      sourceStartMs.current = Math.round(currentTimeRef.current * 1000);
      hasRestoredResumeRef.current = false;
      awaitingSource.current = session;
      setPreparedUrl(typeof restored === 'string' ? restored : uri);
      setSourceRevision(k => k + 1);
      if (auxiliarySource.uri) externalAudioRef.current?.setSource?.(auxiliarySource);
    } catch {
      if (handoff.current === pending) teardown.current();
    }
  };

  const showMode = (next: WatchMode) => {
    if (next !== 'portrait') {
      cancelEpisode();
      void restoreHandoff();
    }
    clearTimeout(singleTapTimer.current);
    modeRef.current = next;
    setPresentation(next);
    resetPlayerZoom(true);
    setFitHint(false);
    setShowControls(next !== 'mini');
    lastPlayerActivityRef.current = Date.now();
  };
  const expandMini = () => {
    if (!session || owner.current !== session) return;
    expandedSession.current = session;
    floating.reverseDock();
    closeDetails();
    selectedFileRef.current = session.file;
    setSelectedFile(session.file);
    setVersionGroup(session.editions);
    // The browser owns the current folder, season and scroll position. Reopen
    // the playing item over that stack even if another series is now visible.
    showMode('portrait');
  };
  const expandFromDock = useRef(expandMini);
  React.useLayoutEffect(() => { expandFromDock.current = expandMini; });
  const expandDock = useCallback(() => {
    if (owner.current === session && modeRef.current === 'mini') expandFromDock.current();
  }, [session]);
  const toggleDock = useCallback(() => setIsPaused(paused => !paused), []);
  const expandPlaying = (item?: any, mediaKey?: string) => {
    if (!docked || !session || owner.current !== session) return false;
    const key = historyKey(session.file, session.path);
    const matches = (candidate: any) => candidate === session.file ||
      !!key && historyKey(candidate, item?._parentPath || currentPath) === key;
    if (!(mediaKey ? mediaKey === key : matches(item) || item?._versions?.some(matches))) return false;
    expandMini();
    return true;
  };
  const playerBack = (immediate = false, velocity = 0) => {
    if (owner.current !== session || !session) return;
    if (showAudioBrowserModal) { setShowAudioBrowserModal(false); return; }
    if (isLocked) { lockControl.current?.wake(); return; }
    if (activeMenu) { dismissPanel(); return; }
    const next = watchBack(modeRef.current, presentation, IS_TV);
    if (!next) return closeInternalPlayer();
    if (next === modeRef.current) return;
    if (next !== 'mini') return showMode(next);
    // Back wins over a pending source handoff, even before the spring settles.
    cancelEpisode();
    preparingFile.current = null;
    floating.collapse(() => {
      if (owner.current !== session || modeRef.current !== 'portrait') return;
      closeDetails();
      fromContinueWatching.current = false;
      showMode(next);
    }, immediate === true, velocity);
  };
  const latestBack = useRef(playerBack);
  React.useLayoutEffect(() => { latestBack.current = playerBack; });

  const isoProgressAtRef = useRef(0);
  const isIsoPlayback = playerFile?.archiveFormat === 'ISO';
  const isBluRayPlayback = isIsoPlayback && /\.(?:m2ts|ts)(?:$|[?#])/i.test(playbackSource.uri);
  const failIsoPlayback = useCallback((message: string) => {
    closeInternalPlayer();
    Alert.alert('Disc playback failed', message);
  }, [closeInternalPlayer]);

  useEffect(() => {
    if (!isIsoPlayback || playMode !== 'internal' || isPaused) return;
    isoProgressAtRef.current = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - isoProgressAtRef.current > 150000) {
        clearInterval(timer);
        failIsoPlayback('The disc stream stopped responding. Reopen the disc and try again.');
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [isIsoPlayback, playMode, isPaused, playerInstanceKey, failIsoPlayback]);

  const cancelPreparation = () => {
    preparingFile.current = null;
    if (fromContinueWatching.current) closeDetails();
    setPlayMode(null);
    fromContinueWatching.current = false;
  };
  useEffect(() => {
    if (hubOpen || profileNavigation.covered || profileNavigation.revealingHome) return;
    const backAction = () => {
      if (playMode === 'resuming') {
        cancelPreparation();
        return true;
      }
      if (filterSheet.visible) { filterSheet.close(); return true; }
      if (qualityPicker.visible) { qualityPicker.close(); return true; }
      if (specsPicker.visible) { specsPicker.close(); return true; }
      if (showHdrChoiceModal) { closeFormatModal(); return true; }
      if (activeTrailer) { trailerBack(); return true; }
      if (playMode === 'internal' && !docked) {
        latestBack.current();
        return true;
      } else if (downloadsOnTop) {
        cancelExternal();
        setActiveTab('catalog');
        return true;
      } else if (selectedFile) {
        dismissDetails();
        return true;
      } else if (searchOpen && pathStack.length === 1) {
        closeSearch();
        return true;
      } else if (pathStack.length > 1) {
        backFromFolder.current();
        return true;
      }
      return false;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [activeTrailer, trailerBack, docked, reduceChromeMotion, hubOpen, profileNavigation.covered, profileNavigation.revealingHome, playMode, selectedFile, pathStack, activeMenu, filterSheet.visible, filterSheet.close, qualityPicker.visible, qualityPicker.close, specsPicker.visible, specsPicker.close, showHdrChoiceModal, closeFormatModal, showAudioBrowserModal, isLocked, dismissPanel, downloadsOnTop, closeInternalPlayer, searchOpen, closeSearch]);

  // Native modals receive Back via onRequestClose. Register the exit handler only
  // while the authenticated root catalog is visible; nested screens own their Back.
  const canExitHome = Platform.OS === 'android' && updateHome && !profileNavigation.revealingHome && appInForeground && homeVisible !== false &&
    !securityCompromised && !updateModalOpen && !filterSheet.visible && !qualityPicker.visible && !specsPicker.visible && !showHdrChoiceModal;
  useEffect(() => {
    if (!canExitHome || (!updateBannerVisible && activeCategory === 'all')) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (updateBannerVisible) updates.dismiss();
      else selectCategory('all');
      return true;
    });
    return () => sub.remove();
  }, [canExitHome, updateBannerVisible, updates.dismiss, activeCategory, selectCategory]);

  const propagateShowMetadataToParent = useCallback((showMeta: MediaMetadata, showTitle: string) => {
    if (!showMeta.poster) return;
    // Only the selected folder owns this alias. E01 and ancestor directory
    // names can be shared by unrelated shows or by different adaptations.
    const candidateNames = new Set<string>();
    if (showTitle.trim()) candidateNames.add(showTitle.trim());
    if (inSeries && seriesFolderName && !seriesPath.startsWith('episodes:')) candidateNames.add(seriesFolderName);

    const updates: Record<string, MediaMetadata> = {};
    for (const name of candidateNames) {
      updates[name] = showMeta;
      const parentInfo = parseMediaFilename(name, true);
      titleCache.save(metadataCacheKey(parentInfo), showMeta);
    }
    if (Object.keys(updates).length > 0) {
      setMetadataMap(prev => mergeCatalogMetadata(prev, updates));
    }
  }, [inSeries, seriesFolderName, seriesPath, titleCache]);

  const fetchSingleMetadata = useCallback(async (info: ParsedMediaInfo, needLanguage = false, explicit = false, known?: MediaMetadata,
    onMatch?: (meta: MediaMetadata) => void): Promise<MediaMetadata | null> => {
    const isTvQuery = Boolean(info.seasonEpisode || info.seasonNum > 0 || info.isFolder);
    const cacheKey = metadataCacheKey(info);
    const metadataEnabled = Boolean(vaultRef.current.baseUrl);
    await titleCache.hydrate();
    const cached = titleCache.get(cacheKey);
    const compatible = isTvQuery && known?.mediaType === 'movie' ? undefined : known;
    const previous = isUsableCachedMetadata(cached, info) ? mergeTitleMetadata(cached, compatible) : compatible;
    if (isUsableCachedMetadata(previous, info) && (!metadataEnabled || (needLanguage ? previous?.originalLanguage !== undefined :
      previous?.poster && !needsTitleDetails(previous, explicit)))) return previous || null;

    const explicitYear = info.yearExplicit ? info.year : '';
    const infoYearNum = Number(explicitYear);
    if (metadataEnabled) {
      try {
        const result = await resolveTitleMetadata(isTvQuery ? 'tv' : 'movie', metadataEnabled, info.searchTitle, explicitYear,
          info.langCode, previous, needLanguage ? 'language' : explicit ? 'explicit' : 'background', titleCache, onMatch);
        if (result?.meta.tmdbId) {
          const {meta} = result;
          if (!needLanguage || result.details) {
            titleCache.save(cacheKey, meta);
          }
          return meta;
        }
      } catch {}
    }

    if (previous?.poster || previous?.tmdbId) return previous;
    // An untyped IMDb suggestion can be a namesake movie.
    if (needLanguage || isTvQuery) return null;
    try {
      const query = `${info.searchTitle} ${explicitYear}`.trim();
      const cleanQ = query.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
      const firstChar = cleanQ.charAt(0) || 'a';
      const imdbUrl = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(cleanQ.slice(0, 35))}.json`;
      const res = await catalogJson(imdbUrl);
      const list: any[] = res?.d || [];
      const validItems = list.filter((item: any) => item?.id && String(item.id).startsWith('tt') && item?.i?.imageUrl);
      const match =
        validItems.find((item: any) => infoYearNum > 0 && item.y && Math.abs(Number(item.y) - infoYearNum) <= 1) ||
        validItems[0];

      if (match && match.i?.imageUrl) {
        const rawImg: string = match.i.imageUrl;
        const meta: MediaMetadata = {
          title: match.l,
          mediaType: 'movie',
          poster: rawImg.replace(/\._V1_.*\.jpg$/i, '._V1_QL75_UX500_.jpg'),
          year: match.y ? String(match.y) : explicitYear,
          cast: match.s || undefined,
        };
        if (meta.poster) {
          titleCache.save(cacheKey, meta);
        }
        return meta;
      }
    } catch {}
    return null;
  }, []);

  // Resolve from this check's result. The native status event may reach React
  // one render later, so consulting completedDownloads again could reuse the dead URI.
  const checkedLocalUrl = useCallback(async (file: any, uri: string) => {
    if (await checkDownload(uri)) return uri;
    if (!file.localPath && !/^(file|content):/i.test(file.link || '') && !file._localDownload) {
      return getPlayableUrl(vaultRef.current.baseUrl, file._parentPath || currentPath, file.name, file.link);
    }
    // A local history entry has no catalog path. Only trust its exact saved source.
    const saved = latestDownloads.current.find(d => d.filePath && localDownloadUri(d.filePath) === uri);
    if (!file._localDownload && saved && /^https?:/i.test(saved.url) && !saved.url.includes('?offline=m2ts')) return saved.url;
    throw new MissingDownload(deletedMessage);
  }, [currentPath]);

  const standaloneSources = useRef(new Map<string, Promise<string>>());
  const resolvePlaybackUrl = useCallback(async (file: any, rejectedUrl?: string, signal?: AbortSignal) => {
    const checkCancelled = () => {
      if (signal?.aborted) throw new Error('Playback request cancelled');
    };
    if (file.archiveFormat === 'ISO' && file.link) {
      if (!file.outerUrl || !SecurityVault?.hasArchiveRegistration ||
          await SecurityVault.hasArchiveRegistration(file.link)) return file.link;
      checkCancelled();
      const rows = JSON.parse(await SecurityVault.listSavedIsoTitle(file.outerUrl, Number(file.outerSize || 0),
        file.playlistId || '', file.vobGroup || '', String(file.selectedTitleId || '')));
      if (rows.length !== 1 || !rows[0].link || (file.innerName && file.innerName !== rows[0].name))
        throw new Error('Could not restore the selected disc title.');
      return rows[0].link;
    }
    const candidate = getStreamUrl(file);
    const listedUrl = /^(file|content):/i.test(candidate) ? await checkedLocalUrl(file, candidate) : candidate;
    checkCancelled();
    if (isArchiveMember(file) && !/^(file|content):/i.test(listedUrl)) {
      return resolveArchiveMember(file, vaultRef.current.baseUrl, (source, size, path) => rejectedUrl
        ? SecurityVault.reregisterArchiveMember(source, size, path, rejectedUrl)
        : SecurityVault.listArchiveForMember
          ? SecurityVault.listArchiveForMember(source, size, path)
          : SecurityVault.listZipMediaEntries(source, size));
    }
    const signedDisc = !file?.isZipEntry && /\/download\.aspx(?:[?#]|$)/i.test(listedUrl) &&
      (/\.(m2ts|vob)$/i.test(file?.name || '') || /mp2t/i.test(file?.mimeType || ''));
    const url = signedDisc && vaultRef.current.baseUrl
      ? getPlayableUrl(vaultRef.current.baseUrl, file._parentPath || currentPath, file.name) : listedUrl;
    if (file?.isZipEntry || !/^(https?|file):/i.test(url) || !SecurityVault?.resolveStandaloneDisc) return url;
    const name = String(file?.name || '');
    // Opaque download endpoints sometimes have no extension in either the path or title.
    const namedDisc = /\.(m2ts|vob)(?:$|[?#&])/i.test(url) || /\.(m2ts|vob)$/i.test(name);
    if (!namedDisc && !/mp2t/i.test(file?.mimeType || '') && /\.(mkv|mp4|avi|mov|webm|m4v|iso)$/i.test(name)) return url;
    const meta = file?.metadata ?? metadataMap[name];
    const originalLanguage = meta?.originalLanguage ?? (name.toLowerCase().endsWith('.m2ts') || /mp2t/i.test(file?.mimeType || '')
      ? (await fetchSingleMetadata(parseMediaFilename(name), true))?.originalLanguage : '') ?? '';
    checkCancelled();
    const key = JSON.stringify([url, file?.size, name, originalLanguage]);
    let pending = standaloneSources.current.get(key);
    if (!pending) {
      pending = SecurityVault.resolveStandaloneDisc(url, name, Number(file?.size || 0), originalLanguage) as Promise<string>;
      standaloneSources.current.set(key, pending);
      // Only deduplicate concurrent probes. An idle handle can be evicted natively.
      const done = () => standaloneSources.current.delete(key);
      pending.then(done, done);
    }
    try { return await pending; } catch (error) {
      if (namedDisc) throw error;
      return url;
    }
  }, [getStreamUrl, checkedLocalUrl, currentPath, metadataMap, fetchSingleMetadata]);
  const [inspectedHeroFolders, setInspectedHeroFolders] = useState<any[] | null>(null);
  useEffect(() => {
    const rawList: any[] = Array.isArray(activeRawFiles) ? activeRawFiles : [];
    if (rawList.length === 0 || !vaultReady || !catalogActive) return;

    const pendingFolders = rawList.filter((f: any) => {
      if (!f?.mimeType?.includes('folder') || !f.name) return false;
      const subPath = folderPathForItem(f);
      return !checkedFolderPaths.current.has(subPath);
    });
    if (pendingFolders.length === 0) return;

    let cancelled = false;
    const classificationBatch = catalogBatch<FolderClassification>(publishFolders);
    const qLower = searchQuery.trim().toLowerCase();

    const applyClassified = (item: any, subPath: string, classified: FolderClassification, batch: Record<string, FolderClassification>) => {
      if (classified.kind === 'movie') {
        const movieInfo = parseMediaFilename(String(item.name), false);
        const enrichedInfo: ParsedMediaInfo = {
          ...movieInfo,
          year: movieInfo.year || classified.year,
          langCode: movieInfo.langCode || classified.langCode,
          langName: movieInfo.langName || classified.langName,
        };
        const staleKeys = [
          ...legacyMetadataCacheKeys(movieInfo),
          ...legacyMetadataCacheKeys(enrichedInfo),
        ];
        titleCache.remove(staleKeys);
        fetchedKeysRef.current.delete(String(item.name));
        setMetadataMap(prev => {
          if (prev[item.name]?.mediaType !== 'tv') return prev;
          const next = { ...prev };
          delete next[item.name];
          return next;
        });
      }
      batch[subPath] = classified;
    };

    const inspectFolders = async () => {
      const refreshAt = currentPath === '/0:/' ? seriesRefresh.current : undefined;
      const toFetch: any[] = [];
      const cachedBatch: Record<string, FolderClassification> = {};

      try {
        const snapshots = await readStoragePairs(pendingFolders.map(f => catalogScope + 'studio.catalog.' + folderPathForItem(f)));
        if (cancelled) return;
        snapshots.forEach(([, raw]) => {
          if (!raw) return;
          try {
            const snapshot = JSON.parse(raw);
            if (Array.isArray(snapshot.episodes) || Array.isArray(snapshot.catalogItems)) {
              if (snapshot.kind === 'collection' && (!snapshot.catalogItems?.length ||
                snapshot.catalogItems.filter(isCollectionMovie).length < 2 || snapshot.catalogItems.some((f: any) => f.mimeType?.includes('folder')))) snapshot.kind = 'folder';
              cachedBatch[snapshot.folderPath] = snapshot;
            }
          } catch {}
        });
        const dirKeys = pendingFolders.map(f => directoryKey(folderPathForItem(f)));
        const cachedPairs = await readStoragePairs(dirKeys);
        if (cancelled) return;
        for (let i = 0; i < pendingFolders.length; i++) {
          const item = pendingFolders[i];
          const subPath = folderPathForItem(item);
          const raw = cachedPairs[i]?.[1];
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed?.files)) {
                // Older parent snapshots store the selected season's episodes in files.
                const rows = Array.isArray(parsed.seasons) && parsed.seasons.length && parsed.displayPath !== subPath
                  ? parsed.seasons.map((season: SeasonFolderItem) => ({name: season.folderName, mimeType: 'folder'}))
                  : parsed.files;
                const classified = classifyFolderContents(String(item.name), rows, subPath, knownTvRef.current(item.name, item));
                if (!cachedBatch[subPath]) applyClassified(item, subPath, classified, cachedBatch);
                if (classified.kind === 'movie' && refreshAt === undefined) {
                  checkedFolderPaths.current.add(subPath);
                  continue;
                }
              }
            } catch {}
          }
          toFetch.push(item);
        }
      } catch {
        toFetch.push(...pendingFolders);
      }

      if (!cancelled && Object.keys(cachedBatch).length > 0) {
        publishFolders(cachedBatch);
      }
      if (cancelled || toFetch.length === 0) return;

      toFetch.sort((a, b) => {
        if (qLower) {
          const aMatch = String(a?.name || '').toLowerCase().includes(qLower) ? 1 : 0;
          const bMatch = String(b?.name || '').toLowerCase().includes(qLower) ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
        }
        const ma = a?.modifiedTime ? Date.parse(a.modifiedTime) || 0 : 0;
        const mb = b?.modifiedTime ? Date.parse(b.modifiedTime) || 0 : 0;
        return mb - ma;
      });

      let cursor = 0;
      const CONCURRENCY = 3;
      const runWorker = async () => {
        while (!cancelled && cursor < toFetch.length) {
          const item = toFetch[cursor++];
          if (!item?.name) continue;
          const subPath = folderPathForItem(item);
          if (checkedFolderPaths.current.has(subPath)) continue;
          try {
            const subFiles = await requestRawDirectory(subPath, refreshAt);
            if (cancelled || checkedFolderPaths.current.has(subPath) || !Array.isArray(subFiles)) continue;
            const classified = classifyFolderContents(String(item.name), subFiles, subPath, knownTvRef.current(item.name, item));
            if (classified.kind !== 'movie' && currentPath === '/0:/') {
              // Publish the folder immediately, even if a season listing is slow or offline.
              if (!cachedBatch[subPath]?.episodes && !cachedBatch[subPath]?.catalogItems) classificationBatch.add({[subPath]: classified});
              const complete = await indexCatalogFolder(classified, subFiles, child => requestRawDirectory(child, refreshAt), () => cancelled);
              if (cancelled) return;
              void AsyncStorage.setItem(catalogScope + 'studio.catalog.' + subPath, JSON.stringify(complete)).catch(() => {});
              checkedFolderPaths.current.add(subPath);
              classificationBatch.add({[subPath]: complete});
              continue;
            }
            const singleBatch: Record<string, FolderClassification> = {};
            applyClassified(item, subPath, classified, singleBatch);
            checkedFolderPaths.current.add(subPath);
            classificationBatch.add(singleBatch);
          } catch {
            // Allow retry on transient directory failure.
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, toFetch.length) }, () => runWorker()));
      classificationBatch.flush();
      if (!cancelled && seriesRefresh.current === refreshAt) seriesRefresh.current = undefined;
    };
    void inspectFolders().finally(() => {
      if (!cancelled && currentPath === '/0:/') setInspectedHeroFolders(rawList);
    });
    return () => { cancelled = true; classificationBatch.flush(); };
  }, [activeRawFiles, vaultReady, catalogActive, folderPathForItem, searchQuery]);

  const home = homeViewport.inputs;
  const folder = folderViewport.inputs;
  const collectionTitles = useMemo(() => new Map(Object.entries(collectionArt).flatMap(
    ([name, art]) => art ? [[name, art.name] as const] : [])), [collectionArt]);
  const rootCatalog = useMemo(() => prepareCatalogItems({rawList: home.files, isEpFolder: false,
    folderClassifications: home.folderClassifications, metadataMap: home.metadataMap, getFolderPath: rootPath}),
    [home.files, home.folderClassifications, home.metadataMap]);
  const allHome = useMemo(() => selectCatalogItems(rootCatalog, {isEpFolder: false, searchQuery: '', activeCategory: 'all',
    sortBy: 'newest'}), [rootCatalog]);
  // The grid holds its rows while scrolling. Hero selection always sees the latest Drive listing.
  const gridIsCurrent = home.files === homeFiles && home.folderClassifications === folderClassifications && home.metadataMap === identities;
  const currentHomeItems = useMemo(() => gridIsCurrent ? allHome : allRootItems(homeFiles, folderClassifications, identities),
    [gridIsCurrent, allHome, homeFiles, folderClassifications, identities]);
  const library = useMemo(() => studioLibrary(currentHomeItems, folderClassifications, identities),
    [currentHomeItems, folderClassifications, identities]);
  const filteredCollections = useMemo(() => {
    if (!homeFilters.collections) return undefined;
    return new Set<string>(rootCatalog.filter(({item, classified}) => isCollectionCard(item, classified,
      collectionTitles.has(item.name), knownTvRef.current)).map(entry => entry.rawName));
  }, [homeFilters.collections, rootCatalog, collectionTitles]);
  const homeQuality = homeFilters.dv ? home.mediaInfoMap : undefined;
  const homeFavorites = activeCategory === 'watchlist' ? watchlist : undefined;
  const homeDisplayedFiles = useMemo(() => {
    if (activeCategory === 'all' && !hasFilters(homeFilters) && !searchQuery) return allHome;
    const results = selectCatalogItems(rootCatalog, {isEpFolder: false, searchQuery, activeCategory, sortBy, collectionTitles,
      mediaInfoMap: homeQuality, watchlist: homeFavorites, collectionFilter: filteredCollections, dolbyVisionOnly: homeFilters.dv});
    if (!voiceResult?.keys.length || voiceResult.query !== searchQuery) return results;
    // Include metadata-only titles and indexed collection members even when
    // the file name filter misses them. Resolve fresh objects after sync.
    const entries = new Map(library.map(entry => [entry.key, entry.item]));
    const first = voiceResult.keys.map(key => entries.get(key)).filter(Boolean);
    const seen = new Set(first.map(catalogItemKey));
    return first.concat(results.filter(item => !seen.has(catalogItemKey(item))));
  }, [voiceResult, library, allHome, rootCatalog, homeQuality, homeFavorites, searchQuery, activeCategory, sortBy, collectionTitles, homeFilters, filteredCollections]);
  const isEpisodeFolder = useMemo(() => seasonFolders.length > 0 ||
    (folder.files.length > 1 && folder.files.every(f => parseMediaFilename(f.name).episodeNum > 0)), [folder.files, seasonFolders.length]);
  const folderCatalog = useMemo(() => isInsideFolder ? prepareCatalogItems({rawList: folder.files, isEpFolder: isEpisodeFolder,
    metadataMap: folder.metadataMap, folderClassifications: folder.folderClassifications,
    getFolderPath: item => currentPath + encodeLibraryName(item.name) + '/'}) : [],
    [isInsideFolder, isEpisodeFolder, folder.files, folder.folderClassifications, folder.metadataMap, currentPath]);
  const folderFavorites = activeCategory === 'watchlist' ? folder.watchlist : undefined;
  const folderDisplayedFiles = useMemo(() => selectCatalogItems(folderCatalog, {isEpFolder: isEpisodeFolder,
    searchQuery: inSeries ? '' : searchQuery, activeCategory: inSeries ? 'all' : activeCategory, sortBy, watchlist: folderFavorites}),
    [folderCatalog, isEpisodeFolder, folderFavorites, searchQuery, activeCategory, sortBy, inSeries]);
  const indexedCollections = useMemo(() => {
    const result = new Map<string, any[]>();
    for (const folderInfo of Object.values(folderClassifications)) {
      if (folderInfo.kind === 'collection' && folderInfo.catalogItems)
        result.set(folderInfo.folderPath, ownedCollectionFiles(folderInfo.catalogItems, folderInfo.folderPath, identities));
    }
    return result;
  }, [folderClassifications, identities]);
  const moviesInFolder = useMemo(() => {
    if (!inCollection) return [];
    const files = indexedCollections.get(currentPath) || (folderLoading ? [] :
      ownedCollectionFiles(folderCatalog.map(entry => entry.item), currentPath, identities));
    const progress = collectionProgressLookup(historyRows, savedTimesMap, savedDurationsMap);
    return collectionMovies(files, metadataMap, mediaInfoMap, progress);
  }, [inCollection, indexedCollections, currentPath, identities, folderLoading, folderCatalog, metadataMap, mediaInfoMap, historyRows, savedTimesMap, savedDurationsMap]);
  const displayedFiles = isInsideFolder ? folderDisplayedFiles : homeDisplayedFiles;
  const ahead = searchQuery ? 12 : 16;
  const heroFiles = useRef<any[]>([]);
  const reportHeroFiles = useCallback((files: any[]) => { heroFiles.current = files; }, []);
  const [position] = useState(() => new PlayerValue<PosterPosition>({scope: scanScope, first: 0, visible: []}));
  const viewScope = useRef(scanScope);
  viewScope.current = scanScope;
  const onPosterView = useCallback(({viewableItems}: {viewableItems: Array<{index?: number | null}>}) => {
    const visible = viewableItems.flatMap(({index}) => index == null ? [] : [index]);
    const scope = viewScope.current;
    const previous = position.current;
    if (previous.scope !== scope || previous.visible.length !== visible.length || visible.some((index, i) => index !== previous.visible[i]))
      position.set({scope, first: visible[0] ?? previous.first, visible});
  }, [position]);
  const insideRef = useRef(isInsideFolder);
  insideRef.current = isInsideFolder;
  const onHomePosterView = useCallback((event: Parameters<typeof onPosterView>[0]) => {
    if (!insideRef.current) onPosterView(event);
  }, [onPosterView]);
  // Keep the title scan stable during a fling. Only the small image prefetch window follows scrolling.
  const firstNames = useMemo(() => JSON.stringify(displayedFiles.slice(0, ahead).flatMap(item =>
    [item.name, item._folderName, ...(item._versions || []).map((v: any) => v.name)].filter(Boolean))), [displayedFiles, ahead]);
  React.useLayoutEffect(() => { firstCatalogNames.current = new Set(JSON.parse(firstNames)); }, [firstNames]);
  const catalogFlights = useRef(new Map<string, Promise<MediaMetadata | null>>());
  useEffect(() => {
    if (catalogActive && vaultReady && activeRawFiles.length) void loadSavedTimesForFiles(activeRawFiles);
  }, [activeRawFiles, catalogActive, vaultReady, loadSavedTimesForFiles]);

  useEffect(() => {
    if (!vaultReady || !catalogActive) return;
    let cancelled = false;
    const first = new Set(firstCatalogNames.current);
    if (!isInsideFolder && !searchOpen && !searchQuery && activeCategory === 'all') {
      for (const file of heroFiles.current) {
        first.add(file.name);
        if (file._folderName) first.add(file._folderName);
      }
    }
    const priorityOrder = new Map(Array.from(first, (name, i) => [name, i]));
    const visibleBatch = catalogBatch<MediaMetadata>(publishMetadata, 100);
    const backgroundBatch = catalogBatch<MediaMetadata>(publishMetadata);
    type Job = {itemKey: string; info: ParsedMediaInfo; cacheKey: string; known: MediaMetadata; versions?: any[]; reuseMetadata: boolean; repair?: BackdropRepair};
    const visible: Job[] = [], recent: Job[] = [], background: Job[] = [];
    const heroYear = !isInsideFolder && !searchQuery && activeCategory === 'all' ? localReleaseDay().slice(0, 4) : undefined;
    const restored: Record<string, MediaMetadata> = {};
    const catalogItems = activeRawFiles.flatMap(item => [item, ...(folderClassifications[folderPathForItem(item)]?.catalogItems || [])]);
    for (const item of catalogItems) {
      if (!item?.name) continue;
      const itemKey = item.name;
      const classified: FolderClassification | undefined = item._studioInfo || (item.mimeType?.includes('folder') ? folderClassifications[folderPathForItem(item)] : undefined);
      if (isAmbiguousDriveFolder(item) && (!classified || classified.kind === 'collection' || classified.kind === 'folder')) continue;
      const isFolder = isSeriesContainerItem(item, classified);
      const parsed = parseMediaFilename(itemKey, isFolder);
      if (inSeries && !isFolder && !parsed.seasonEpisode) continue;
      // The season plan owns episode-only names, which recur across folders.
      if (parsed.episodeNum && /^(?:s\d+\s*)?(?:e|ep|episode)\s*\d+$/i.test(parsed.searchTitle)) continue;
      const raw = item._folderName && isQualityOnlyTitle(parsed.cleanTitle) ? parseMediaFilename(item._folderName, isFolder) : parsed;
      const info = classified?.kind === 'movie' ? {...raw, year: raw.year || classified.year,
        yearExplicit: raw.yearExplicit || Boolean(classified.year), langCode: raw.langCode || classified.langCode,
        langName: raw.langName || classified.langName} : raw;
      const cacheKey = metadataCacheKey(info);
      const saved = titleCache.get(cacheKey);
      const cached = isUsableCachedMetadata(saved, info) ? saved : undefined;
      const tv = !!(isFolder || info.seasonEpisode || info.seasonNum);
      const known = mergeTitleMetadata(cached, titleMeta(item, metadataMap, tv));
      const versions = classified?.kind === 'movie' ? classified.versions : undefined;
      if (cached && cached !== metadataMap[itemKey] && !fetchedKeysRef.current.has(itemKey)) {
        restored[itemKey] = known;
        for (const v of versions || []) if (!isQualityOnlyTitle(parseMediaFilename(v.name).cleanTitle)) restored[v.name] = known;
      }
      const explicit = !!refreshAttempts && !refreshAttempts.checked.has(cacheKey);
      if (!explicit && Date.now() < (retryMetadataAfter.current.get(itemKey) || 0)) continue;
      let repair: BackdropRepair | undefined;
      if (explicit && refreshAttempts.home && !isInsideFolder && vaultReady) {
        const target = artworkTarget(known, tv, info.searchTitle, info.year);
        const series = known.mediaType === 'tv' && episodeMetadata.backdrop(known.tmdbId);
        const missingSeriesImage = series && !series.english && !series.neutral && !series.regional && !metadataBackdrop(known);
        const reason = titleArtwork.backdropRepairReason(target, known) || (missingSeriesImage ? 'missing' : undefined);
        if (reason) repair = {at: refreshAttempts.at, reason};
      }
      // A manual artwork repair already fetches the worldwide backdrops.
      // Reuse complete credits even when that title is missing a landscape.
      const reuseMetadata = isUsableCachedMetadata(known, info) && (!vaultReady || Boolean(known.poster &&
        (explicit ? !incompleteTitle(known, !repair) : !needsTitleDetails(known))));
      if (reuseMetadata && !repair) {
        fetchedKeysRef.current.add(itemKey);
        continue;
      }
      const priority = first.has(itemKey) || first.has(item._folderName) || versions?.some(version => first.has(version.name));
      // The Hero index needs a TMDB ID. Resolve current-year titles anywhere in
      // the catalog immediately after the viewport, before older background jobs.
      const missing = heroYear && (info.year === heroYear || known.year === heroYear) &&
        (!validTmdbId(known.tmdbId) || !known.effectiveReleaseDate);
      (priority ? visible : missing ? recent : background).push({itemKey, info, cacheKey, known, versions, reuseMetadata, repair});
    }
    visible.sort((a, b) => (priorityOrder.get(a.itemKey) ?? first.size) - (priorityOrder.get(b.itemKey) ?? first.size));
    if (Object.keys(restored).length) publishMetadata(restored);
    if (visible.length || background.length) setIsEnrichingMetadata(true);

    const load = async (job: Job, priority: boolean) => {
      const {cacheKey, itemKey, info, known, versions} = job;
      const explicit = !!refreshAttempts && !refreshAttempts.checked.has(cacheKey);
      const flightKey = explicit ? cacheKey + '/repair/' + refreshAttempts.at : cacheKey;
      let request = catalogFlights.current.get(flightKey);
      if (!request) {
        request = (job.reuseMetadata ? Promise.resolve(known) : fetchSingleMetadata(info, false, explicit, known, meta => {
          if (!cancelled && priority) visibleBatch.add({[itemKey]: meta});
        })).then(async meta => {
          if (!job.repair) return meta;
          meta ??= known;
          const target = artworkTarget(meta, !!(info.isFolder || info.seasonNum || info.seasonEpisode), info.searchTitle, info.year);
          let retiredId: number | undefined;
          const art = await titleArtwork.load(target, vaultReady, false, {
            ...job.repair, onRetiredId: id => { retiredId = id; },
          });
          const kind = meta.mediaType || (info.isFolder || info.seasonNum || info.seasonEpisode ? 'tv' : 'movie');
          // An old IMDb suggestion can supply a better search title than the filename.
          // If artwork found the ID first, fetch credits and rating during this same repair.
          if (!validTmdbId(meta.tmdbId)) {
            const id = titleArtwork.resolvedId(kind, meta.title || info.searchTitle, meta.year || info.year);
            if (id) {
              const match = await resolveTitleMetadata(kind, vaultReady, meta.title || info.searchTitle,
                meta.year || info.year, info.langCode, {...meta, mediaType: kind, tmdbId: id}, 'explicit', titleCache);
              if (match) {
                meta = match.meta;
                titleCache.save(cacheKey, meta);
                if (meta.tmdbId !== id) return meta;
              }
            }
          }
          const backdrop = distinctBackdrop(art?.heroBackdropUrl, art?.posterUrl, meta.poster);
          // A manual artwork refresh can discover a retired ID even when
          // cached credits are complete. Don't repeat the failed request.
          if (retiredId && retiredId === meta.tmdbId) {
            const resolved = await resolveTitleMetadata(kind, vaultReady, info.searchTitle, info.year,
              info.langCode, meta, 'retired', titleCache);
            if (resolved?.meta.tmdbId) {
              titleCache.save(cacheKey, resolved.meta);
              return resolved.meta;
            }
          }
          if (!art || !backdrop) return meta;
          const id = meta.tmdbId;
          const updated = {...meta, mediaType: kind, backdrop, detailBackdrops: art.detailBackdrops, backdropCheckedAt: job.repair.at};
          titleCache.repairBackdropAliases(updated);
          titleCache.save(cacheKey, updated);
          const path = tmdbImagePath(backdrop);
          if (id && path) heroReleases.rememberBackdrop(kind + '/' + id, path);
          await repairDetailsBackdrop(updated, titleCache);
          return updated;
        }).finally(() => catalogFlights.current.delete(flightKey));
        catalogFlights.current.set(flightKey, request);
      }
      const meta = await request;
      // A completed manual repair still belongs to this title if Details opened during the request.
      if (cancelled && !(job.repair && meta?.backdropCheckedAt === job.repair.at)) return;
      refreshAttempts?.checked.add(cacheKey);
      if (!meta || needsTitleDetails(meta) || !meta.poster) retryMetadataAfter.current.set(itemKey, Date.now() + 15 * 60000);
      if (!meta) return;
      fetchedKeysRef.current.add(itemKey);
      const entries = {[itemKey]: meta};
      for (const [name, key] of editionCacheKeys(versions || [])) {
        entries[name] = meta;
        if (key !== cacheKey && (meta.detailsFetchedAt || meta.backdropCheckedAt)) titleCache.save(key, meta);
      }
      if (cancelled) publishMetadata(entries);
      else (priority ? visibleBatch : backgroundBatch).add(entries);
    };
    void hydrateInWaves(visible, [...recent, ...background], load, () => {
      visibleBatch.flush();
      setVisibleDone(scanScope);
    }, () => cancelled).finally(() => {
      if (!cancelled) { backgroundBatch.flush(); setIsEnrichingMetadata(false); }
    });
    return () => {
      cancelled = true;
      visibleBatch.flush();
      backgroundBatch.flush();
      setIsEnrichingMetadata(false);
    };
  }, [scanScope, firstNames, vaultReady, catalogActive, refreshAttempts, fetchSingleMetadata, folderClassifications, folderPathForItem, searchOpen, inSeries]);

  const searchResultsCount = useRef(0);
  React.useLayoutEffect(() => { searchResultsCount.current = homeDisplayedFiles.length; }, [homeDisplayedFiles]);

  const homeRails = activeCategory === 'all' && !homeFilters.dv && !homeFilters.collections;
  const hasFeatured = !searchQuery && homeRails && library.length > 0;
  // Hide the history rail immediately. Only the editor's debounced query
  // (or explicit submit) can invalidate the memoized catalog selection.
  const rootHistoryVisible = !searchOpen && !searchQuery && homeRails;
  const historyRailHeight = useRef(0);

  const byMediaKey = useMemo(() => new Map(historyRows.map(row => [row.mediaKey, row])), [historyRows]);
  const episodeHistory = useCallback((versions: any[], path: string) => {
    let latest: WatchEntry | undefined;
    for (const version of versions) {
      const row = byMediaKey.get(historyKey(version, path) || '');
      if (row && (!latest || row.updatedAt > latest.updatedAt)) latest = row;
    }
    return latest;
  }, [byMediaKey]);
  const progressFor = useCallback((file: any) => {
    const row = file._episodeScope && file._editionGroup ? episodeHistory(file._editionGroup, currentPath)
      : byMediaKey.get(historyKey(file, currentPath) || '');
    if (!row && file._episodeScope && file._editionGroup) {
      const saved = file._editionGroup.find((version: any) => savedTimesMap[version.name] > 0);
      if (saved) return {seconds: savedTimesMap[saved.name], duration: savedDurationsMap[saved.name] || 0};
    }
    return row ? {seconds: row.deleted || row.progressPct >= 95 ? 0 : row.positionMs / 1000, duration: row.durationMs / 1000}
      : {seconds: savedTimesMap[file.name] || 0, duration: savedDurationsMap[file.name] || 0};
  }, [byMediaKey, currentPath, savedTimesMap, savedDurationsMap, episodeHistory]);

  // Migrate old name-only progress as soon as the directory supplies a reconstructible path.
  useEffect(() => {
    if (!vaultReady) return;
    const migrated: WatchEntry[] = [];
    for (const [files, parent] of [[homeFiles, '/0:/'], [folderFiles, currentPath]] as const) {
      for (const file of files) {
        const sec = savedTimesMap[file.name];
        if (!(sec > 3) || file.mimeType?.includes('folder') || removedHistoryRef.current.has(file.name)) continue;
        if (history.rows.some(existing => existing.fileName === file.name)) continue;
        const row = watchRecord(file, parent, vaultRef.current.baseUrl, metadataMap[file.name],
          sec, savedDurationsMap[file.name] || 0, 1);
        if (row && !history.rows.some(existing => existing.mediaKey === row.mediaKey)) migrated.push(row);
      }
    }
    history.update(migrated);
  }, [vaultReady, homeFiles, folderFiles, currentPath, savedTimesMap, savedDurationsMap, history, metadataMap]);

  const playableFolderEpisodes = useMemo(() => inSeries && selectedFile?._episodeScope ? folderFiles :
    sameShowEpisodes(selectedFile, selectedFile?._archiveSiblings || displayedFiles, parseMediaFilename),
    [displayedFiles, selectedFile, inSeries, folderFiles]);
  const [resumeEpisodes, setResumeEpisodes] = useState<{session: string; files: any[]}>();
  const playerEpisodes = session?.siblings ?? playableFolderEpisodes;


  const zipParentBackupRef = React.useRef<{
    pathStack: string[];
    folderFiles: any[];
    currentPath: string;
    seriesParentTitle: string;
    seasonFolders: any[];
    activeSeason: any;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!catalogActive) return;
    const isoFiles = [...homeFiles, ...folderFiles].filter((file: any) => /\.iso$/i.test(file.name || ''));
    if (!isoFiles.length) return;
    const keys = isoFiles.map(file => `iso_card_v3_${file.name}|${file.size || 0}`);
    void AsyncStorage.getMany(keys).then(rows => {
      if (cancelled) return;
      const cached: Record<string, RealMediaInfo> = {};
      isoFiles.forEach((file, index) => {
        const raw = rows[keys[index]];
        if (raw) { try { cached[file.name] = JSON.parse(raw); } catch {} }
      });
      if (Object.keys(cached).length) setMediaInfoMap(prev => ({...prev, ...cached}));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [homeFiles, folderFiles, catalogActive]);

  const archiveOpenRequestRef = useRef(0);
  const [openingIso, setOpeningIso] = useState(false);
  const [isoInspectionError, setIsoInspectionError] = useState(false);
  const retryInspection = useRef<(() => void) | null>(null);
  const dismissDetails = () => {
    if (detailRoute) detailMotion.dismiss(closeDetails);
    else if (posterBridge.dismiss) posterBridge.dismiss(closeDetails);
    else closeDetails();
  };
  const resetDetails = () => {
    setTrailer(null);
    cancelEpisode();
    void restoreHandoff();
    preparingFile.current = null;
    cancelExternal();
    archiveOpenRequestRef.current++;
    setOpeningIso(false);
    setIsoInspectionError(false);
    if (archiveListing.current) setLoading(false);
    retryInspection.current = null;
  };
  const clearDetailsSelection = () => {
    selectedFileRef.current = null;
    setSelectedFile(null);
    setVersionGroup([]);
  };
  const closeDetails = () => {
    resetDetails();
    clearDetailsSelection();
  };

  const openZipArchiveFile = async (zipItem: any, basePathOverride?: string, playOnOpen = false, editions: any[] = [], live?: Session) => {
    cancelExternal();
    directoryRequest.current++;
    const requestId = ++archiveOpenRequestRef.current;
    lastFolderCardIdRef.current = 'fcard_0';
    const effectiveBasePath = basePathOverride || zipItem?._parentPath || (currentPath.startsWith('/0:/') ? currentPath : '/0:/');
    const prevBackup = {
      pathStack: [...pathStack],
      folderFiles: [...folderFiles],
      currentPath: inCollection ? currentPath : effectiveBasePath,
      seriesParentTitle,
      seasonFolders: [...seasonFolders],
      activeSeason,
    };

    try {
      const info = parseMediaFilename(zipItem.name, false);
      const candidate = getStreamUrl(zipItem);
      const source = /^(file|content):/i.test(candidate) ? await checkedLocalUrl(zipItem, candidate) : candidate;
      if (requestId !== archiveOpenRequestRef.current) return;
      const rawZipUrl = archiveSourceUrl(String(zipItem.name || ''), vaultRef.current.baseUrl, effectiveBasePath, source);
      const zipUrl = zipItem?.name ? `${rawZipUrl.split("#")[0]}#name=${encodeURIComponent(zipItem.name)}` : rawZipUrl;
      const sizeHint = Number(zipItem.size || 0);
      const virtualZipPath = `${effectiveBasePath}${encodeLibraryName(zipItem.name)}/`;

      const isIso = /\.iso$/i.test(zipItem.name);
      const choosingEdition = editions.length > 1;
      setOpeningIso(isIso || choosingEdition);
      setIsoInspectionError(false);
      if (!live && (isIso || choosingEdition)) {
        retryInspection.current = () => { void openZipArchiveFile(zipItem, effectiveBasePath, playOnOpen, editions); };
        const pending = { ...zipItem, isoPending: true };
        setVersionGroup(choosingEdition ? editions : [pending]);
        openFile(pending); // No await: render the card's artwork and metadata immediately.
      }
      const enterArchiveFolder = () => {
        zipParentBackupRef.current = prevBackup;
        const pack = warmPacks.get(directoryKey(virtualZipPath));
        const warm = pack?.archive.url === zipUrl && pack.archive.size === sizeHint ? pack : undefined;
        archiveListing.current = warm?.archive || null;
        setFolderLoading(!warm);
        setFolderFiles(warm?.files || []);
        setSeasonFolders([]);
        setActiveSeason(null);
        setSeriesParentTitle(info.cleanTitle || zipItem.name.replace(/\.(zip|rar|iso)$/i, ''));
        captureSeriesOrigin(virtualZipPath, zipItem);
        setCurrentPath(virtualZipPath);
        // CRITICAL FIX: Push onto pathStack so isInsideFolder (pathStack.length > 1) becomes true IMMEDIATELY!
        setPathStack(prev => [...prev, virtualZipPath]);
      };
      if (!isIso && !choosingEdition) enterArchiveFolder();

      if (SecurityVault?.listZipMediaEntries) {
        if (playOnOpen && owner.current) {
          await beginHandoff();
          if (requestId !== archiveOpenRequestRef.current) return;
        }
        if (!live && !playOnOpen) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          if (requestId !== archiveOpenRequestRef.current) return;
        }
        const rawJson = await fetchZipRawJsonFast(zipUrl, sizeHint);
        if (requestId !== archiveOpenRequestRef.current) return;
        const rawEntries = rawJson ? JSON.parse(rawJson) : [];
        const cleanDiscBase = zipItem.name.replace(/\.(iso|zip|rar)$/i, '');
        const entries = Array.isArray(rawEntries)
          ? rawEntries.map((ent: any) =>
              ent?.name && /^download\.aspx/i.test(String(ent.name))
                ? { ...ent, name: String(ent.name).replace(/^download\.aspx/i, cleanDiscBase) }
                : ent
            )
          : [];
        const registered = archiveRows(entries, zipItem, effectiveBasePath, zipUrl);
        const movie = isoMovieDetails({ ...zipItem, _parentPath: effectiveBasePath, outerUrl: zipUrl, outerSize: sizeHint, metadata: zipItem.metadata || metadataMap[zipItem.name] }, registered);
        if (movie) {
          if (movie.mediaInfo) {
            setMediaInfoMap(prev => ({ ...prev, [movie.name]: movie.mediaInfo }));
            void AsyncStorage.setItem(`iso_card_v3_${zipItem.name}|${zipItem.size || 0}`, JSON.stringify(movie.mediaInfo)).catch(() => {});
          }
          historyAliasesRef.current[movie.name] = [...new Set([
            ...(historyAliasesRef.current[movie.name] || []), ...watchAliases(movie),
          ])];
          queueHistoryWrite(async () => { await writeHistorySnapshot(); });
          // Migrate progress saved against PR 8/9's generated inner-entry name.
          const previousName = entries[0].name;
          if (!removedHistoryRef.current.has(movie.name) && !removedHistoryRef.current.has(previousName) &&
              !savedTimesRef.current[movie.name] && savedTimesRef.current[previousName]) {
            persistPlaybackProgress(movie.name, savedTimesRef.current[previousName], movie.durationSec || savedDurationsRef.current[previousName] || 0);
          }
          if (live) return switchInlineSource(movie, editions, live, 'quality');
          setVersionGroup(choosingEdition ? editions : [movie]);
          selectedFileRef.current = movie;
          setSelectedFile(movie);
          if (playOnOpen) handlePlayInAppPress(movie, undefined, editions);
          return;
        }
        if (entries.length > 0 && !isIso) {
          if (choosingEdition && registered.length === 1 && registered[0].zipCompression !== 'RAR_COMPRESSED') {
            if (live) return switchInlineSource(registered[0], editions, live, 'quality');
            openFile(registered[0]);
            if (playOnOpen) handlePlayInAppPress(registered[0], undefined, editions);
            return;
          }
          if (live) throw new Error('Ambiguous archive edition');
          if (choosingEdition) {
            setSelectedFile(null);
            selectedFileRef.current = null;
            enterArchiveFolder();
          }
          if (registered.some(file => episodeIdentity(file, info.cleanTitle))) {
            // A series pack promoted out of a Drive folder must return to the screen
            // that opened it, even when its files live at a different base path.
            prevBackup.currentPath = currentPath;
            if (!isInsideFolder && searchOpen) {
              Keyboard.dismiss();
              searchReturnCard.current = catalogItemKey(zipItem);
            }
          }
          archiveListing.current = { path: virtualZipPath, url: zipUrl, size: sizeHint };
          setFolderFiles(choosingEdition ? registered.map(file => ({...file, _editionGroup: editions})) : registered);
          setFolderLoading(false);
          return;
        }
      }

      if (choosingEdition && !isIso) throw new Error('No playable files were found in this archive.');
      if (isIso) throw new Error('No playable Blu-ray feature was found. Tap Retry to inspect the disc again.');
      // Restore previous view cleanly if archive had no playable video files
      zipParentBackupRef.current = null;
      setFolderLoading(false);
      setPathStack(prevBackup.pathStack);
      setCurrentPath(prevBackup.currentPath);
      setFolderFiles(prevBackup.folderFiles);
      setSeriesParentTitle(prevBackup.seriesParentTitle);
      setSeasonFolders(prevBackup.seasonFolders);
      setActiveSeason(prevBackup.activeSeason);
      Alert.alert('Archive / Disc Info', 'Indha .zip / .rar / .iso file-kulla playable video streams edhuvum kidaikala.');
    } catch (e: any) {
      if (requestId !== archiveOpenRequestRef.current) return;
      if (live) {
        ToastAndroid.show('Could not open this archive version.', ToastAndroid.SHORT);
        return;
      }
      if (e instanceof MissingDownload) {
        ToastAndroid.show(deletedMessage, ToastAndroid.SHORT);
        if (zipItem._localDownload) closeDetails();
        return;
      }
      if (editions.length > 1 || /\.iso$/i.test(zipItem.name)) {
        setIsoInspectionError(true);
        writeDebugLog('APP_ARCHIVE_ERR', `${zipItem.name}: ${e?.message || e}`);
        return;
      }
      zipParentBackupRef.current = null;
      setFolderLoading(false);
      setPathStack(prevBackup.pathStack);
      setCurrentPath(prevBackup.currentPath);
      setFolderFiles(prevBackup.folderFiles);
      setSeriesParentTitle(prevBackup.seriesParentTitle);
      setSeasonFolders(prevBackup.seasonFolders);
      setActiveSeason(prevBackup.activeSeason);
      writeDebugLog('APP_ARCHIVE_ERR', `${zipItem?.name || ''}: ${e?.message || e}`);
      Alert.alert('Archive Error', String(e?.message || 'Indha archive file-a open panna mudiyala.'));
    } finally {
      if (requestId === archiveOpenRequestRef.current) {
        setOpeningIso(false);
        if (playOnOpen && !preparingFile.current) void restoreHandoff();
      }
    }
  };


  useEffect(() => {
    if (!portrait && browseMode === null && selectedFile && !selectedFile.isZipEntry &&
        (/\.m2ts$/i.test(selectedFile.name) || /mp2t/i.test(selectedFile.mimeType || ''))) {
      void resolvePlaybackUrl(selectedFile).catch(() => {});
    }
  }, [portrait, selectedFile, browseMode, resolvePlaybackUrl]);

  const currentEntry = useMemo(() => library.find(entry => currentTitle(entry, playerFile)), [library, playerFile]);
  const playerGroups = useMemo(() => {
    if (!session || !episodeIdentity(session.file, session.show, session.season?.seasonNum, session.path)) return [];
    const cold = resumeEpisodes?.session === playbackIdentity ? resumeEpisodes.files : [];
    const candidates = [...session.siblings, ...(session.file._archiveSiblings || []), ...(currentEntry?.episodes || []), ...cold, session.file];
    return groupEpisodeVersions(candidates, session.show, session.season?.seasonNum, session.path, episodePreferences, mediaInfoMap);
  }, [session, currentEntry, resumeEpisodes, playbackIdentity, episodePreferences, mediaInfoMap]);
  const qualityVersions = useMemo(() => {
    if (previewing) return previewing.editions;
    if (!inlineSession) return versionGroup;
    const {file, path, editions, siblings, show} = inlineSession;
    const episode = playerGroups.find(group => editionIndex(group.versions, file, path) >= 0);
    if (episode && episode.versions.length > 1) return episode.versions;
    return playbackEditions(file, path,
      [editions, versionGroup, file._editionGroup, file._versions, currentEntry?.item._versions],
      [...siblings, ...(currentEntry?.episodes || [])], show);
  }, [inlineSession, versionGroup, currentEntry, previewing, playerGroups]);

  // The visible file owns its own inspection, across preview -> playback.
  // Changing player generations or unrelated catalog metadata must not restart it.
  const inspectionGroup = watchingSelection ? null : versionGroup;
  // Only a frame from the committed source can release the visible episode's
  // probe. A preview may already show the next episode while the old ID is ready.
  const frameReady = watchingSelection && !previewing && playbackIdentity !== null &&
    displayedPlayer === playbackIdentity;
  const waitingProbe = useRef<{file: any; release: () => void} | null>(null);
  React.useLayoutEffect(() => {
    const waiting = waitingProbe.current;
    if (frameReady && waiting?.file === selectedFile) waiting?.release();
  }, [frameReady, selectedFile]);
  const inspectionInputs = useRef({mediaInfoMap, metadataMap, getStreamUrl, resolvePlaybackUrl});
  React.useLayoutEffect(() => {
    inspectionInputs.current = {mediaInfoMap, metadataMap, getStreamUrl, resolvePlaybackUrl};
  });
  useEffect(() => {
    if (!selectedFile || selectedFile.isoPending || inspectionMode !== null) return;
    const inline = inspectionGroup === null;
    if (inline && selectedFile.mediaInfo) return;
    const targets = inline ? [selectedFile] : [selectedFile, ...inspectionGroup.filter(file => file !== selectedFile && file.name !== selectedFile.name)];
    const inspection = new AbortController();
    mediaInspection.current = inspection;
    const { signal } = inspection;

    // Cache reads bypass this gate. Keep browsing's 350ms debounce, but yield
    // uncached player probes until the first frame or a bounded safety deadline.
    let timer: ReturnType<typeof setTimeout>;
    const settled = new Promise<void>(resolve => {
      if (inline) {
        waitingProbe.current = {file: selectedFile, release: resolve};
        if (frameReady) resolve();
      }
      timer = setTimeout(resolve, inline ? 2500 : 350);
    });
    const runMultiMediaInfo = async () => {
      for (const fileObj of targets) {
        if (signal.aborted || !fileObj?.name) break;
        const {mediaInfoMap, metadataMap, getStreamUrl, resolvePlaybackUrl} = inspectionInputs.current;
        const fName = fileObj.name;
        const specKey = mediaInfoKey(fileObj);
        // An outer archive has no video track. Probe the registered member selected in Details.
        if (!fileObj.isZipEntry && /\.(iso|zip|rar)$/i.test(fName)) continue;
        if (fileObj.archiveFormat === 'ISO' && fileObj.mediaInfo) {
          if (mediaInfoMap[specKey] !== fileObj.mediaInfo) setMediaInfoMap(prev => ({ ...prev, [specKey]: fileObj.mediaInfo }));
          continue;
        }
        if (mediaInfoMap[specKey] && (mediaInfoMap[specKey].durationSec > 0 || mediaInfoMap[specKey].width > 0 || (mediaInfoMap[specKey].audioTracks && mediaInfoMap[specKey].audioTracks.length > 0))) {
          if (mediaInfoMap[specKey].durationSec > 0) {
            savedDurationsRef.current[fName] = mediaInfoMap[specKey].durationSec;
            invalidateProgress();
          }
          continue;
        }
        const discProbe = standaloneProbeCandidate(fileObj);
        const cacheKey = discProbe ? `mediainfo_v12_${getStreamUrl(fileObj)}_${fileObj.size || 0}` : `mediainfo_v9_${specKey}`;
        try {
          const cached = await AsyncStorage.getItem(cacheKey);
          if (cached) {
            const parsed: RealMediaInfo = JSON.parse(cached);
            if (!signal.aborted) {
              setMediaInfoMap(prev => ({ ...prev, [specKey]: parsed }));
              if (parsed.durationSec > 0) {
                savedDurationsRef.current[fName] = parsed.durationSec;
                invalidateProgress();
              }
            }
            continue;
          }
        } catch {}

        await settled;
        if (signal.aborted) break;
        // Play from PiP can still have a static Details visit until commit.
        // Its replacement starts its own frame gate. Bound the wait on failure.
        if (!inline && (preparingFile.current || handoff.current)) {
          await new Promise<void>(resolve => { timer = setTimeout(resolve, 2500); });
          if (signal.aborted) break;
        }
        if (!MediaInfoModule?.inspectMedia) {
          if (fName === selectedFile.name) setSpecProbe({file: selectedFile, phase: 'finished'});
          continue;
        }
        if (fName === selectedFile.name) setSpecProbe({file: selectedFile, phase: 'scanning'});
        try {
          const primary = await resolvePlaybackUrl(fileObj, undefined, signal);
          if (signal.aborted) break;
          // The local proxy deliberately rejects scans on a player-owned ID.
          // Use the existing independent probe registration for live ZIP/RAR.
          const separate = inline && !!isArchiveMember(fileObj) && isArchiveProxyUrl(primary);
          const streamUrl = separate ? await resolvePlaybackUrl(fileObj, primary, signal) : primary;
          if (signal.aborted) break;
          const originalLanguage = discProbe ? fileObj.metadata?.originalLanguage ?? metadataMap[fName]?.originalLanguage ?? '' : '';
          const probeKey = JSON.stringify([scope, cacheKey, fileObj.outerPath || streamUrl, originalLanguage, separate]);
          const cacheable = (value: RealMediaInfo | null) => !!value && value.totalBytes > 0 && !!value.audioTracks?.length;
          const res = await mediaProbes.inspect(probeKey, async () => {
            const inspect = (url: string): Promise<RealMediaInfo | null> => MediaInfoModule.inspectMedia(url, fName, originalLanguage);
            const info = isArchiveMember(fileObj) && !separate
              ? await inspectRegisteredMember(streamUrl, inspect, rejected => resolvePlaybackUrl(fileObj, rejected))
              : await inspect(streamUrl);
            if (cacheable(info)) await AsyncStorage.setItem(cacheKey, JSON.stringify(info)).catch(() => {});
            return info;
          }, cacheable);
          if (res && !signal.aborted && (res.width > 0 || res.audioTracks?.length > 0 || (res.durationSec > 0 && (res.totalBytes > 0 || !!res.videoCodec)))) {
            setMediaInfoMap(prev => ({ ...prev, [specKey]: res }));
            if (res.durationSec > 0) {
              savedDurationsRef.current[fName] = res.durationSec;
              invalidateProgress();
              if (!profiled) AsyncStorage.setItem(`${scope}dur_${fName}`, res.durationSec.toString()).catch(() => {});
            }
          }
        } catch {
          // A failed scan ends this visit. Reopening Details can retry.
        } finally {
          if (!signal.aborted && fName === selectedFile.name) setSpecProbe({file: selectedFile, phase: 'finished'});
        }
      }
    };
    // Bound the loading UI even if the native bridge never settles. A valid
    // late result can still replace unavailable specs for this file.
    const deadline = setTimeout(() => {
      if (!signal.aborted) setSpecProbe({file: selectedFile, phase: 'finished'});
    }, 45000);
    void runMultiMediaInfo().catch(() => {
      if (!signal.aborted) setSpecProbe({file: selectedFile, phase: 'finished'});
    }).finally(() => clearTimeout(deadline));
    return () => {
      inspection.abort();
      mediaInspection.current = null;
      if (inline) waitingProbe.current = null;
      clearTimeout(timer);
      clearTimeout(deadline);
      setSpecProbe(null);
    };
  }, [inspectionGroup, selectedFile, inspectionMode, mediaProbes, scope]);

  const seekBothPlayers = useCallback((targetTime: number) => {
    activeTrackSession.current.pendingStart = 0;
    if (isIsoPlayback) SecurityVault.seekIsoPlayback(playbackSource.uri, targetTime);
    videoRef.current?.seek(targetTime);
    currentTimeRef.set(targetTime);
    if (playerFile?.name && targetTime > 3) {
      persistPlaybackProgress(playerFile.name, targetTime, durationRef.current);
    }
    if (separateAudioPlayer && externalAudioRef.current) {
      const audioTarget = Math.max(0, targetTime - audioDelay);
      externalAudioRef.current.seek(audioTarget);
      externalAudioTimeRef.current = audioTarget;
      lastAudioSyncMs.current = Date.now();
    }
  }, [isIsoPlayback, playbackSource.uri, separateAudioPlayer, audioDelay, playerFile, persistPlaybackProgress]);

  const seekbarPanResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: evt => {
      const dur = durationRef.current;
      if (dur <= 0) return;
      lastPlayerActivityRef.current = Date.now();
      isScrubbingRef.current = true;
      setIsScrubbing(true);
      const calcAndApply = (px: number, barX: number, barW: number) => {
        if (barW <= 0) return;
        const ratio = Math.max(0, Math.min(1, (px - barX) / barW));
        const target = ratio * dur;
        scrubTimeRef.set(target);
      };
      const pageX = evt.nativeEvent.pageX;
      lastScrubPageXRef.current = pageX;
      calcAndApply(pageX, progressBarMetrics.current.pageX, progressBarMetrics.current.width);
      if (progressBarRef.current?.measureInWindow) {
        progressBarRef.current.measureInWindow((x: number, _y: number, w: number) => {
          if (w > 0) progressBarMetrics.current = { pageX: x, width: w };
          if (isScrubbingRef.current) calcAndApply(lastScrubPageXRef.current, x, w);
        });
      }
    },
    onPanResponderMove: evt => {
      const dur = durationRef.current;
      const { pageX: barX, width: barW } = progressBarMetrics.current;
      if (dur <= 0 || barW <= 0) return;
      const curPageX = evt.nativeEvent.pageX;
      if (lastScrubPageXRef.current >= 0 && Math.abs(curPageX - lastScrubPageXRef.current) < 5) return;
      lastScrubPageXRef.current = curPageX;
      lastPlayerActivityRef.current = Date.now();
      const ratio = Math.max(0, Math.min(1, (curPageX - barX) / barW));
      const target = ratio * dur;
      scrubTimeRef.set(target);
    },
    onPanResponderRelease: () => {
      if (isScrubbingRef.current) {
        seekBothPlayers(scrubTimeRef.current);
      }
      isScrubbingRef.current = false;
      setIsScrubbing(false);
      lastScrubPageXRef.current = -1;
      lastPlayerActivityRef.current = Date.now();
    },
    onPanResponderTerminate: () => {
      isScrubbingRef.current = false;
      setIsScrubbing(false);
    },
  }), [seekBothPlayers]);

  const triggerStepSeek = useCallback((isForward: boolean) => {
    lastPlayerActivityRef.current = Date.now();
    clearTimeout(multiTapTimer.current);
    if (seekBaseTime.current === null) {
      seekBaseTime.current = currentTimeRef.current;
      accumulatedSeek.current = 0;
    }
    accumulatedSeek.current += 10;
    const totalSeek = accumulatedSeek.current;

    showSeek(isForward, totalSeek);

    multiTapTimer.current = setTimeout(() => {
      const base = seekBaseTime.current ?? currentTimeRef.current;
      const rawTarget = isForward ? base + totalSeek : base - totalSeek;
      const dur = durationRef.current;
      const clampedTarget = dur > 0 ? Math.max(0, Math.min(dur, rawTarget)) : Math.max(0, rawTarget);
      lastPlayerActivityRef.current = Date.now();
      seekBothPlayers(clampedTarget);
      seekBaseTime.current = null;
      accumulatedSeek.current = 0;
      lastTapDirection.current = null;
    }, 300);
  }, [seekBothPlayers, showSeek]);


  const selectedFileInfo = useMemo(() => selectedFile ? parseMediaFilename(selectedFile.name) : null, [selectedFile]);
  const playingInfo = useMemo(() => playerFile ? parseMediaFilename(playerFile.name) : null, [playerFile]);
  const noticeMeta = playerFile && (metadataMap[playerFile.name] || playerFile.metadata);
  usePlaybackNotice({
    id: playerVisible && loadedPlayer === playbackIdentity && !isLocked && appInForeground && !securityCompromised
      ? playbackIdentity : null,
    title: playingInfo ? catalogTitle(noticeMeta?.title, playingInfo.cleanTitle) : '',
    image: tmdbImagePath(noticeMeta?.poster || noticeMeta?.backdrop || '')?.split(/[?#]/)[0] || '',
    paused: isPaused, buffering: isVideoBuffering, duration: durationRef, rate: playbackRate,
    clock: currentTimeRef, setPaused: setIsPaused, seek: seekBothPlayers,
  });
  const selectedProbe: RealMediaInfo | undefined = selectedFile?.mediaInfo ?? mediaInfoMap[mediaInfoKey(selectedFile)] ?? selectedFile?._resumeSpecs;
  const metrics = useMemo(() => videoMetrics(selectedProbe || {}), [selectedProbe]);
  const topChips = useMemo(() => {
    const info = selectedFileInfo;
    if (!info) return [];
    const realMi = selectedProbe;
    const effectiveHasDV = realMi ? realMi.hasDV : info.hasDV;
    const effectiveHasHDR = hasHdr10Base(realMi ?? info);
    const chips: string[] = [];
    if (effectiveHasDV) chips.push('Dolby Vision');
    if (effectiveHasHDR) chips.push(realMi?.hasHDR10Plus || info.hasHDR10Plus ? 'HDR10+' : 'HDR10');
    else if ((realMi ?? info).hasHLG) chips.push('HLG');
    if (realMi?.hasAtmos || info.badges.includes('Atmos')) chips.push('Atmos');
    if (metrics.codec) chips.push(metrics.codec.includes('HEVC') ? 'HEVC' : metrics.codec);
    else if (info.badges.includes('HEVC')) chips.push('HEVC');
    info.badges.forEach(b => {
      if (b !== 'DV' && b !== 'HDR' && b !== 'Atmos' && b !== 'HEVC' && !chips.includes(b)) chips.push(b);
    });
    return chips;
  }, [selectedFileInfo, selectedProbe, metrics.codec]);
  const specTracks = useMemo(() => describeSpecTracks(selectedProbe), [selectedProbe]);
  const selectedHdrRoute = useMemo(() => hdrPlaybackRoute(selectedFile?.mediaInfo ??
    mediaInfoMap[mediaInfoKey(selectedFile)] ?? (selectedFile ? parseMediaFilename(selectedFile.name) : {}), hdrCaps),
    [selectedFile, mediaInfoMap, hdrCaps]);
  const hdrBlocked = selectedHdrRoute.mode === 'blocked' || selectedHdrRoute.mode === 'wait';
  const detailFocusId = hdrBlocked && !isoInspectionError ? 'detail_ext_btn' : 'detail_play_btn';

  const selectedVersionIndex = qualityVersions.length < 2 ? -1 :
    editionIndex(qualityVersions, selectedFile, inlineSession?.path || currentPath);
  const playingIndex = inlineSession && frameReady ? selectedVersionIndex : undefined;
  const versionOption = useCallback((file: any, index: number, selected?: any) => {
    const selectedProbe = selected && (selected.mediaInfo ?? mediaInfoMap[mediaInfoKey(selected)]);
    const probe = selectedProbe ?? file.mediaInfo ?? mediaInfoMap[mediaInfoKey(file)];
    const bytes = Number(probe?.totalBytes || file.size);
    const presentation = versionPresentation(file.name, probe, bytes > 0 ? formatBytes(bytes) : '', index);
    if (file._episodeProfile) {
      const track = probe?.audioTracks?.[0];
      const audio = track?.codec || parseSeasonFolderSpecs(file.name).find(tag => /^(DDP|TrueHD|DTS|Atmos)/.test(tag));
      const group = file.name.match(/-([a-z0-9]+)\.[^.]+$/i)?.[1];
      presentation.detail = [presentation.detail, audio || file.name.match(/\bAAC/i)?.[0]?.toUpperCase(),
        group && !/^dl$/i.test(group) && group].filter(Boolean).join(' • ');
    }
    return {key: file._episodeProfile || file.id || JSON.stringify([file._parentPath, mediaInfoKey(file)]), ...presentation};
  }, [mediaInfoMap]);
  const versionOptions = useMemo(() => selectedVersionIndex < 0 ? [] :
    qualityVersions.map((file, index) => versionOption(file, index, index === selectedVersionIndex ? selectedFile : undefined)),
  [selectedFile, selectedVersionIndex, qualityVersions, versionOption]);

  const currentActiveLayer = profileNavigation.covered ? 'profiles' : qualityPicker.visible ? 'quality' : specsPicker.visible ? 'specs' : updateModalOpen ? 'updateModal' : diagnostics || hubOpen ? 'diagnostics' : showHdrChoiceModal
    ? 'hdrModal'

    : (playMode === 'internal' && !docked) || playMode === 'resuming'
    ? (isLocked ? 'playerLock' : activeMenu ? 'playerMenu' : 'player')
    : downloadsOnTop
    ? 'downloads'
    : selectedFile
    ? 'detail'
    : filterSheet.visible ? 'catalogFilters' : inSeries ? 'series' : inCollection ? 'collection'
    : isInsideFolder
    ? 'folder'
    : 'home';

  // Run initial focus ONLY ONCE when entering a new screen (never re-runs while moving D-Pad on that screen!)
  useEffect(() => {
    if (!IS_TV) return;

    if (currentActiveLayer === 'profiles') {
      pendingInitialFocusId = '';
      lastFocusedScreenKeyRef.current = 'profiles';
      return;
    }
    if (currentActiveLayer === 'catalogFilters') {
      if (lastFocusedScreenKeyRef.current === 'catalogFilters') return;
      lastFocusedScreenKeyRef.current = 'catalogFilters';
      requestInitialScreenFocus('filter_' + sortBy);
      return;
    }
    if (currentActiveLayer === 'home') {
      if (lastFocusedScreenKeyRef.current === 'catalogFilters') {
        lastFocusedScreenKeyRef.current = 'home';
        setHeaderFocusUnlocked(true);
        requestInitialScreenFocus('dock_filter');
        return;
      }
      if (searchOpen) {
        if (searchReturnCard.current && /^(collection|series):/.test(lastFocusedScreenKeyRef.current)) {
          const i = homeDisplayedFiles.findIndex(item => catalogItemKey(item) === searchReturnCard.current);
          if (i >= 0) requestInitialScreenFocus('card_' + i);
          searchReturnCard.current = undefined;
        }
        setHeaderFocusUnlocked(true);
        lastFocusedScreenKeyRef.current = 'home';
        return;
      }
      if (loading || homeDisplayedFiles.length === 0) {
        setHeaderFocusUnlocked(!loading || continueWatchingItems.length > 0);
        return;
      }
      const screenKey = 'home';
      if (lastFocusedScreenKeyRef.current === screenKey) { setHeaderFocusUnlocked(true); return; }
      lastFocusedScreenKeyRef.current = screenKey;

      setHeaderFocusUnlocked(false);
      const rawTarget = lastHomeCardIdRef.current || 'card_0';
      const targetIdx = parseInt(rawTarget.replace('card_', ''), 10);
      const validId = rootHistoryVisible && /^cw_play_\d+$/.test(rawTarget) && Number(rawTarget.slice(8)) < continueWatchingItems.length ? rawTarget :
        rawTarget === 'featured_details' && hasFeatured ? rawTarget :
        (!isNaN(targetIdx) && targetIdx < homeDisplayedFiles.length) ? rawTarget : 'card_0';

      requestInitialScreenFocus(validId);
      const t1 = setTimeout(() => { if (pendingInitialFocusId === validId) focusById(validId); }, 60);
      const t2 = setTimeout(() => {
        if (pendingInitialFocusId === validId) focusById(validId);
        setHeaderFocusUnlocked(true);
      }, 180);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }

    if (currentActiveLayer === 'series') {
      const key = 'series:' + seriesPath;
      if (lastFocusedScreenKeyRef.current !== key) {
        const returning = lastFocusedScreenKeyRef.current.startsWith('detail:');
        lastFocusedScreenKeyRef.current = key;
        setHeaderFocusUnlocked(true);
        requestInitialScreenFocus(returning ? lastFolderCardIdRef.current : 'f_back');
      }
      return;
    }
    if (currentActiveLayer === 'collection') {
      const screenKey = 'collection:' + currentPath;
      if (lastFocusedScreenKeyRef.current === screenKey) return;
      const returning = lastFocusedScreenKeyRef.current.startsWith('detail:');
      const target = moviesInFolder.length ? (returning ? lastFolderCardIdRef.current : 'collection_start') : 'f_back';
      if (moviesInFolder.length || !folderLoading) lastFocusedScreenKeyRef.current = screenKey;
      setHeaderFocusUnlocked(true);
      requestInitialScreenFocus(target);
      return;
    }

    if (currentActiveLayer === 'folder') {
      if (folderLoading) {
        setHeaderFocusUnlocked(false);
        return;
      }
      const screenKey = `folder:${currentPath}`;
      if (lastFocusedScreenKeyRef.current === screenKey) { setHeaderFocusUnlocked(true); return; }
      lastFocusedScreenKeyRef.current = screenKey;

      if (folderDisplayedFiles.length === 0) {
        setHeaderFocusUnlocked(true);
        requestInitialScreenFocus('f_back');
        return;
      }
      setHeaderFocusUnlocked(false);
      const rawTarget = lastFolderCardIdRef.current || 'fcard_0';
      const targetIdx = parseInt(rawTarget.replace('fcard_', ''), 10);
      const validId = (!isNaN(targetIdx) && targetIdx < folderDisplayedFiles.length) ? rawTarget : 'fcard_0';

      requestInitialScreenFocus(validId);
      const t1 = setTimeout(() => { if (pendingInitialFocusId === validId) focusById(validId); }, 60);
      const t2 = setTimeout(() => {
        if (pendingInitialFocusId === validId) focusById(validId);
        setHeaderFocusUnlocked(true);
      }, 180);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }

    if (currentActiveLayer === 'quality') {
      if (lastFocusedScreenKeyRef.current !== 'quality') {
        lastFocusedScreenKeyRef.current = 'quality';
        requestInitialScreenFocus('detail_ver_' + selectedVersionIndex);
      }
      return;
    }
    if (currentActiveLayer === 'specs') {
      lastFocusedScreenKeyRef.current = 'specs';
      requestInitialScreenFocus('specs_close');
      return;
    }
    if (currentActiveLayer === 'detail' && selectedFile) {
      const screenKey = `detail:${selectedFile._detailEntryKey || selectedFile._parentPath || ''}:${selectedFile.name}:${detailFocusId}`;
      if (lastFocusedScreenKeyRef.current === screenKey) return;
      const target = lastFocusedScreenKeyRef.current === 'quality' && selectedVersionIndex >= 0 ? 'detail_quality_btn'
        : lastFocusedScreenKeyRef.current === 'savedDownloads' ? 'detail_dl_btn'
        : lastFocusedScreenKeyRef.current === 'specs' ? 'detail_specs_btn' : detailFocusId;
      lastFocusedScreenKeyRef.current = screenKey;

      requestInitialScreenFocus(target);
      const t1 = setTimeout(() => {
        if (pendingInitialFocusId === target) focusById(target);
      }, 70);
      return () => clearTimeout(t1);
    }

    if (currentActiveLayer === 'downloads') {
      const screenKey = downloadsOverDetail ? 'savedDownloads' : 'downloads';
      if (lastFocusedScreenKeyRef.current === screenKey) return;
      lastFocusedScreenKeyRef.current = screenKey;

      const targetDlId = downloads.length > 0 ? 'dl_item_0' : 'dl_back_btn';
      requestInitialScreenFocus(targetDlId);
      return;
    }

    if (currentActiveLayer === 'hdrModal') {
      lastFocusedScreenKeyRef.current = 'hdrModal';
      requestInitialScreenFocus('hdr_dv_btn');
      return;
    }
  }, [
    currentActiveLayer, seriesPath, sortBy,
    detailFocusId,
    selectedVersionIndex,
    searchOpen,
    currentPath,
    loading,
    folderLoading,
    hasFeatured,
    rootHistoryVisible, home.hasHistory, continueWatchingItems.length,
    homeDisplayedFiles.length,
    folderDisplayedFiles.length, moviesInFolder.length,
    selectedFile,
    downloads.length,
    seasonFolders,
    activeSeason,
  ]);

  // One idle deadline for the entire HUD. Keep the longer landscape/TV window.
  useEffect(() => {
    if (playMode !== 'internal') {
      onGlobalTvActivity = null;
      return;
    }
    lastPlayerActivityRef.current = Date.now();
    onGlobalTvActivity = () => {
      lastPlayerActivityRef.current = Date.now();
    };
    const delay = IS_TV ? 7000 : 2800;
    const eligible = !streamLoading && showControls && !isPaused && !isVideoBuffering && !activeMenu && !watchPreview && !isLocked && !isScrubbing;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hideWhenIdle = () => {
      const remaining = delay - (Date.now() - lastPlayerActivityRef.current);
      if (remaining > 0) timer = setTimeout(hideWhenIdle, remaining);
      else setShowControls(false);
    };
    if (eligible) timer = setTimeout(hideWhenIdle, delay);
    return () => {
      clearTimeout(timer);
      onGlobalTvActivity = null;
    };
  }, [playMode, portrait, streamLoading, showControls, isPaused, isVideoBuffering, activeMenu, watchPreview, isLocked, isScrubbing]);

  useEffect(() => {
    if (!docked && !streamLoading && playMode === 'internal' && showControls && !activeMenu && !isLocked) {
      lastPlayerActivityRef.current = Date.now();
      const returnTo = menuOpener.current || 'player_play_btn';
      menuOpener.current = '';
      const t = setTimeout(() => focusById(returnTo), 45);
      return () => clearTimeout(t);
    }
  }, [docked, streamLoading, playMode, showControls, activeMenu, isLocked]);

  // Let Android handle focus within each row. Route the boundaries between catalog sections.
  useEffect(() => {
    if (!IS_TV || currentActiveLayer === 'profiles' || currentActiveLayer === 'catalogFilters' || currentActiveLayer === 'updateModal' || currentActiveLayer === 'diagnostics' || currentActiveLayer === 'playerLock') return;
    const sub = DeviceEventEmitter.addListener('onTVRemoteKey', event => {
      const keyCode = event?.keyCode;
      if (keyCode !== 19 && keyCode !== 20 && keyCode !== 21 && keyCode !== 22) return;

      // Clear any pending initial focus the moment the user presses a D-Pad arrow key!
      pendingInitialFocusId = '';

      const justChanged = (Date.now() - lastFocusChangeTime) < 80;
      const sourceId = justChanged ? previousFocusedId : currentFocusedId;

      if (currentActiveLayer === 'home' || currentActiveLayer === 'folder') {
        const folder = currentActiveLayer === 'folder';
        if (!folder && searchInputRef.current?.isFocused()) return;
        const target = catalogFocusTarget(sourceId, keyCode, {
          bannerReturn: updateBannerVisible ? bannerReturnFocus.current : undefined,
          folder, searchOpen, hasFeatured, category: activeCategory, columns: numColumns,
          returnCard: tvFocusRegistry[lastHomeCardIdRef.current] ? lastHomeCardIdRef.current : undefined,
          hasSeasons: folder && seasonFolders.length > 0 && !!activeSeason,
          recentCount: rootHistoryVisible && home.hasHistory ? continueWatchingItems.length : 0,
          cardCount: folder ? folderDisplayedFiles.length : homeDisplayedFiles.length,
        });
        if (target) setTimeout(() => focusById(target), 5);
      }

      // Below Back, Android routes between the visible Details rows and rails.
      if (currentActiveLayer === 'detail') {
        if (keyCode === 19 && (sourceId === 'detail_back_btn')) {
          setTimeout(() => focusById(sourceId), 5);
        } else if (keyCode === 20 && (sourceId === 'detail_back_btn')) {
          setTimeout(() => {
            if (selectedVersionIndex >= 0) focusById('detail_quality_btn');
            else focusById(detailFocusId);
          }, 5);
        }
      }

      // Anti-Disappear Watchdog: Only rescues focus if currentFocus became null!
      setTimeout(() => {
        const fallback = currentFocusedId || (
          currentActiveLayer === 'detail' ? detailFocusId :
          currentActiveLayer === 'folder' ? (lastFolderCardIdRef.current || 'fcard_0') :
          currentActiveLayer === 'home' ? (lastHomeCardIdRef.current || 'card_0') : ''
        );
        if (fallback && VideoPlayerManager?.ensureValidFocus) {
          VideoPlayerManager.ensureValidFocus(fallback);
        }
      }, 75);
    });
    return () => sub.remove();
  }, [
    searchOpen, updateBannerVisible,
    currentActiveLayer,
    detailFocusId,
    numColumns,
    hasFeatured,
    folderDisplayedFiles.length,
    homeDisplayedFiles.length,
    searchQuery,
    activeCategory,
    rootHistoryVisible, home.hasHistory, continueWatchingItems.length,
    seasonFolders.length,
    activeSeason,
    selectedVersionIndex,
  ]);

  useEffect(() => {
    if (playMode !== 'internal' || updateModalOpen) return;
    const sub = DeviceEventEmitter.addListener('onTVRemoteKey', event => {
      const keyCode = event?.keyCode;
      if (isLockedRef.current) {
        // Select is paired on key-up by the display. Other remote keys can wake the orb.
        if (!IS_TV || ![23, 66, 62].includes(keyCode)) lockControl.current?.wake();
        return;
      }
      if (keyCode === 85 || keyCode === 126 || keyCode === 127) { setIsPaused(p => keyCode === 85 ? !p : keyCode === 127); return; }
      if (keyCode === 89) { triggerStepSeek(false); return; }
      if (keyCode === 90) { triggerStepSeek(true); return; }
      if (activeMenu) return;
      if (modeRef.current === 'fullscreen' && showControls && keyCode === 20 && ['player_play_btn', 'player_watch', 'player_menu_episodes', 'player_next'].includes(currentFocusedId)) {
        openTray(currentFocusedId === 'player_menu_episodes' ? 'episodes' : currentFocusedId === 'player_watch' ? 'watch' : trayTab);
        return;
      }
      if (!showControls) {
        if (keyCode === 21) triggerStepSeek(false);
        else if (keyCode === 22) triggerStepSeek(true);
        else if ((!IS_TV && (keyCode === 23 || keyCode === 66)) || keyCode === 19 || keyCode === 20) setShowControls(true);
      }
    });
    return () => sub.remove();
  }, [playMode, showControls, activeMenu, openTray, trayTab, triggerStepSeek, isLocked, updateModalOpen]);

  const directoryKey = (path: string) =>
    JSON.stringify(['directory_v1', vaultRef.current.baseUrl, '', path]);

  const catalogMounted = useRef(true);
  useEffect(() => { catalogMounted.current = true; return () => { catalogMounted.current = false; }; }, []);

  const requestDirectoryPage = (path: string, refreshAt?: number) => {
    const key = uid + ':' + directoryKey(path) + (refreshAt === undefined ? '' : '/refresh');
    return catalogRequest(key, async signal => {
      if (!catalogMounted.current) throw new Error('Catalog closed');
      const id = String(++directoryAttempt);
      const abort = () => SecurityVault.cancelDirectoryRequest(id);
      signal.addEventListener('abort', abort);
      try {
        const url = refreshAt === undefined ? path : `${path}${path.includes('?') ? '&' : '?'}_t=${refreshAt}`;
        const raw = await SecurityVault.securePostDirectory(url, 0, id);
        const page = JSON.parse(raw);
        const files = page?.data?.files;
        if (!Array.isArray(files)) throw new Error('Invalid folder listing');
        return {
          files: files.map(file => ({...file, _parentPath: path})),
          complete: page.listingComplete === true && !page.error && !page.data.error &&
            !page.incompleteSearch && !page.data.incompleteSearch,
        };
      } finally {
        signal.removeEventListener('abort', abort);
      }
    });
  };

  const requestRawDirectory = async (path: string, refreshAt?: number) =>
    (await requestDirectoryPage(path, refreshAt)).files;

  const [freshCatalog, setFreshCatalog] = useState<{at: number; missing: ReturnType<typeof historyCatalog>}>();
  useEffect(() => {
    const missing = freshCatalog?.missing;
    if (!missing || !downloadsReady) return;
    const candidates = historyRows.filter(row => isContinuable(row) && row.updatedAt <= freshCatalog.at);
    if (!candidates.length) return;
    let cancelled = false;
    const saved = new Set(completedDownloads.map(task => encodeLibraryName(task.fileName)));
    void Promise.all(candidates.map(row => missing(row, saved))).then(absent => {
      if (cancelled) return;
      // Use the normal local/cloud merge path. A newer watch always wins over
      // an in-flight folder lookup, even if it finishes before React rerenders.
      const stale = candidates.filter((row, i) => absent[i] && history.rows.includes(row));
      if (stale.length) history.update(stale.map(row => ({...row, deleted: true,
        updatedAt: Math.max(Date.now(), row.updatedAt + 1)})), true);
    }).catch(() => { /* Uncertain catalog data must never remove progress. */ });
    return () => { cancelled = true; };
  }, [freshCatalog, historyRows, history, downloadsReady, completedDownloads]);

  const [bitmapOnlyDisc, setBitmapOnlyDisc] = useState('');
  const pgsHint = bitmapOnlyDisc && bitmapOnlyDisc === selectedFile?.link && !externalSubtitle
    ? <Text style={styles.pgsHint}>Blu-ray PGS subtitles are supported in In-App Player</Text> : null;
  const subtitleDiscovery = useRef<{url: string; ready: Promise<boolean>} | null>(null);
  const discoverDiscSubtitles = (file: any): Promise<boolean> => {
    const url = file?.link;
    if (typeof url !== 'string' || file.archiveFormat !== 'ISO' || !SecurityVault?.registerFolderSubtitles ||
        !/\.m2ts(?:$|[?#])/i.test(file.innerName || url)) return Promise.resolve(false);
    const existing = subtitleDiscovery.current;
    if (existing?.url === url) return existing.ready;
    const ready = (async () => {
      const parent = file._parentPath || currentPath;
      let rows = parent === '/0:/' ? homeFiles : parent === currentPath ? folderFiles : [];
      if (!file.outerUrl?.startsWith('file:') && !rows.some((item: any) => item.name === file.name)) {
        rows = await requestRawDirectory(parent).catch(() => []);
      }
      const candidates = rows.filter((item: any) => /\.(srt|vtt)$/i.test(item.name)).map((item: any) => ({
        name: item.name, url: getPlayableUrl(vaultRef.current.baseUrl, parent, item.name, /^\/\d+:\//.test(parent) ? undefined : item.link),
      }));
      return Boolean(await SecurityVault.registerFolderSubtitles(url, candidates));
    })().catch(() => {
      if (subtitleDiscovery.current?.url === url) subtitleDiscovery.current = null;
      return false;
    });
    subtitleDiscovery.current = { url, ready };
    return ready;
  };
  useEffect(() => {
    let active = true;
    if (selectedFile?.archiveFormat === 'ISO' && !selectedFile.isoPending) {
      discoverDiscSubtitles(selectedFile).then(onlyPgs => {
        if (active) setBitmapOnlyDisc(onlyPgs ? selectedFile.link : '');
      });
    }
    return () => { active = false; };
  }, [selectedFile]);

  const restoreSeriesViews = async (key: string, files: any[]) => {
    const [, base, user] = key.startsWith('[') ? JSON.parse(key) : [];
    const folders: string[] = files.filter((file: any) => file.mimeType?.includes('folder') &&
      episodeMetadata.series({title: parseMediaFilename(file.name, true).searchTitle})).map((file: any) =>
      JSON.stringify(['directory_v1', base, user, (file._parentPath || '/0:/') + encodeLibraryName(file.name) + '/']));
    for (let i = 0; i < folders.length; i += 24) {
      const pairs = await readStoragePairs(folders.slice(i, i + 24));
      if (!catalogMounted.current) return;
      for (const [key, value] of pairs) {
        if (!value) continue;
        try {
          const view = JSON.parse(value);
          if (hasEpisodeRows(view)) seriesViews.set(key, view);
        } catch {}
      }
    }
  };

  const fetchDirectory = async (path: string, isPullRefresh = false, isSeasonSwitch = false, sourceFolder?: any) => {
    const { baseUrl } = vaultRef.current;
    if (!baseUrl) { setLoading(false); setFolderLoading(false); return; }
    const isRoot = path === '/0:/';
    if (isRoot) setFreshCatalog(undefined);
    const generation = ++directoryRequest.current;
    const current = () => generation === directoryRequest.current;
    const key = directoryKey(path);
    const pack = warmPacks.get(key);
    archiveListing.current = pack?.archive || null;
    let showingCache = false;
    const remember = (files: any[], displayPath = path, seasons: SeasonFolderItem[] = [],
      season: SeasonFolderItem | null = null, title = '') => {
      const view = {files, displayPath, seasons, season, title};
      if (!isRoot && hasEpisodeRows(view)) {
        warmPacks.delete(key);
        seriesViews.set(key, view);
      } else seriesViews.delete(key);
      void AsyncStorage.setItem(key, JSON.stringify(view)).catch(() => {});
      if (isRoot) {
        void AsyncStorage.setItem('gdstream_last_root_dir_key_v1', key).catch(() => {});
      }
    };

    if (isPullRefresh) {
      setRefreshing(true);
      setSyncingCatalog(true);
      if (isRoot) seriesRefresh.current = Date.now();
      setRefreshAttempts(previous => ({checked: new Set(), home: isRoot, at: Math.max(Date.now(), (previous?.at || 0) + 1)}));
      retryMetadataAfter.current.clear();
      for (const k of Array.from(checkedFolderPaths.current)) {
        if (k.startsWith(path)) checkedFolderPaths.current.delete(k);
      }
    } else if (isRoot) {
      if (homeFilesRef.current.length > 0) setSyncingCatalog(true);
      else setLoading(true);
    }
    else setFolderLoading(!pack && !seriesViews.has(key));

    try {
      if (sourceFolder) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (!current() || !catalogMounted.current) return;
      }
      const startedAt = Date.now();
      const refreshAt = isPullRefresh ? startedAt : undefined;
      let previousFiles = isRoot ? homeFilesRef.current : [];
      const listing = requestDirectoryPage(path, refreshAt).catch(error => ({error}));
      const [raw] = await Promise.all([
        pack || seriesViews.has(key) || (isPullRefresh && isRoot && homeFilesRef.current.length) ? null : AsyncStorage.getItem(key).catch(() => null),
        titleCache.hydrate(), titleArtwork.hydrate(), episodeMetadata.hydrate(), heroReleases.hydrate(),
      ]);
      try {
        const cache = pack || seriesViews.get(key) || JSON.parse(raw || 'null');
        if (!current()) return;
        if (Array.isArray(cache?.files)) {
          previousFiles = cache.files;
          restorePosters(cache.files);
          if (isRoot) {
            setHomeFiles(cache.files);
            void restoreSeriesViews(key, cache.files).catch(() => {});
          }
          else {
            setFolderFiles(cache.files);
            if (hasEpisodeRows(cache)) seriesViews.set(key, cache);
          }
          if (!isSeasonSwitch) {
            setSeasonFolders(cache.seasons || []);
            setActiveSeason(cache.season || null);
            setSeriesParentTitle(cache.title || '');
          }
          setCurrentPath(cache.displayPath || path);
          setLoading(false);
          const cachedSeasonPack = (isSeasonSwitch || cache.seasons?.length > 0 || folderClassifications[path]?.kind === 'series') &&
            cache.files.length === 1 && /\.(zip|rar)$/i.test(cache.files[0]?.name);
          setFolderLoading(!!cachedSeasonPack);
          setSyncingCatalog(true);
          showingCache = true;
        }
      } catch {}
      if (!current()) return;
      const result = await listing;
      if ('error' in result) throw result.error;
      const incomingFiles = result.files;
      if (!current()) return;

      const changed = titleCache.reconcileFolders(previousFiles, incomingFiles);
      if (changed.size) {
        const paths = Array.from(changed, name => path + encodeLibraryName(name) + '/');
        for (const name of changed) {
          const {searchTitle: title, year} = parseMediaFilename(name, true);
          episodeMetadata.forgetAlias({title, year});
          titleArtwork.forgetAlias('tv', title, year);
          titleArtwork.forgetAlias('movie', title, year);
          fetchedKeysRef.current.delete(name);
          retryMetadataAfter.current.delete(name);
        }
        for (const folder of paths) {
          checkedFolderPaths.current.delete(folder);
          seriesViews.delete(directoryKey(folder));
          warmPacks.delete(directoryKey(folder));
        }
        setFolderClassifications(previous => {
          const next = {...previous};
          for (const folder of paths) delete next[folder];
          return next;
        });
        setMetadataMap(previous => {
          const next = {...previous};
          for (const name of changed) delete next[name];
          return next;
        });
        void AsyncStorage.removeMany(paths.flatMap(folder =>
          [directoryKey(folder), catalogScope + 'studio.catalog.' + folder])).catch(() => {});
      }
      restorePosters(incomingFiles);
      const archiveFiles = incomingFiles.filter(f => /\.(zip|rar|iso)$/i.test(f.name));
      const inspectArchive = !isRoot && archiveFiles.length === 1 && SecurityVault?.listZipMediaEntries &&
        incomingFiles.every(f => f === archiveFiles[0] || f.mimeType?.includes('folder'));
      const inspectEpisodePack = inspectArchive && /\.(zip|rar)$/i.test(archiveFiles[0].name);
      if (!isSeasonSwitch && !isRoot) {
        // Navigation has the complete parent listing, even when the screen will show just one season.
        const folderName = decodeURIComponent(path.split('/').filter(Boolean).pop() || '');
        const classified = classifyFolderContents(folderName, incomingFiles, path, knownTvRef.current(folderName, sourceFolder));
        if (classified.kind === 'movie' && !inspectEpisodePack) folderFromSearch.current = null;
        if (classified.kind === 'collection' || classified.kind === 'folder') {
          // A navigation request can overtake Home's background folder index.
          void indexCatalogFolder(classified, incomingFiles, child => requestRawDirectory(child, refreshAt), () => !current())
            .then(index => {
              if (!current()) return;
              setFolderClassifications(prev => ({...prev, [path]: index}));
              if (index.kind === 'folder' && !inspectEpisodePack && folderFromSearch.current !== null) {
                folderFromSearch.current = null;
                clearSearchQuery();
              }
              void AsyncStorage.setItem(catalogScope + 'studio.catalog.' + path, JSON.stringify(index)).catch(() => {});
            }).catch(() => {});
        }
        if (classified.kind !== 'series') checkedFolderPaths.current.add(path);
        setFolderClassifications(prev => ({...prev, [path]: classified.kind === 'folder' && prev[path]?.kind === 'collection'
          ? prev[path] : classified.kind === 'series' && prev[path]?.kind === 'series'
            ? {...prev[path], ...classified} : classified}));
        const subFolders = incomingFiles.filter((f: any) => f.mimeType?.includes('folder'));
        const videoFiles = incomingFiles.filter((f: any) => !f.mimeType?.includes('folder'));
        const detectedSeasons: SeasonFolderItem[] = [];

        for (const sf of subFolders) {
          const sNum = extractSeasonNumberFromFolder(sf.name);
          if (sNum !== null) {
            detectedSeasons.push({
              seasonNum: sNum,
              label: `Season ${sNum}`,
              folderName: sf.name,
              path: `${path}${encodeLibraryName(sf.name)}/`,
            });
          }
        }

        if (detectedSeasons.length > 0 && videoFiles.length === 0) {
          detectedSeasons.sort((a, b) => a.seasonNum - b.seasonNum);
          const previousSeason = isPullRefresh ? activeSeason : pack?.season;
          const targetSeason = previousSeason
            ? (detectedSeasons.find(s => s.seasonNum === previousSeason.seasonNum) || detectedSeasons[0])
            : detectedSeasons[0];

          const rawFolderTitle = decodeURIComponent(path.split('/').filter(Boolean).pop() || '');
          const cleanSeriesName = parseMediaFilename(rawFolderTitle, true).cleanTitle;

          const seasonEpisodes = await requestRawDirectory(targetSeason.path, refreshAt);
          if (!current()) return;
          remember(seasonEpisodes, targetSeason.path, detectedSeasons, targetSeason, cleanSeriesName);
          setSeriesParentTitle(cleanSeriesName);
          setSeasonFolders(detectedSeasons);
          setActiveSeason(targetSeason);

          if (seasonEpisodes.length === 1 && /\.(zip|rar)$/i.test(seasonEpisodes[0].name)) {
            // Use the same archive listing path as subsequent season selections.
            setCurrentPath(targetSeason.path);
            await fetchDirectory(targetSeason.path, false, true);
            return;
          }
          restorePosters(seasonEpisodes);
          setFolderFiles(seasonEpisodes);
          setCurrentPath(targetSeason.path);
          if (!isPullRefresh && folderFromSearch.current === null) clearSearchQuery();
          return;
        }
      }

      if (isRoot) {
        setSeasonFolders([]);
        setActiveSeason(null);
        setSeriesParentTitle('');
        setHomeFiles(incomingFiles);
        setFreshCatalog({at: startedAt, missing: historyCatalog(result, child => requestDirectoryPage(child, refreshAt))});
      } else {
        if (inspectArchive) {
          try {
            const archItem = archiveFiles[0];
            const listedUrl = getPlayableUrl(baseUrl, path, archItem.name, archItem.link);
            const archUrl = archiveSourceUrl(archItem.name, baseUrl, path, listedUrl);
            const namedArchiveUrl = `${archUrl.split('#')[0]}#name=${encodeURIComponent(archItem.name)}`;
            const rawJson = await fetchZipRawJsonFast(namedArchiveUrl, Number(archItem.size || 0));
            if (!current()) return;
            const entries = rawJson ? JSON.parse(rawJson) : [];
            if (Array.isArray(entries) && entries.length > 0) {
              const rawFolderTitle = decodeURIComponent(path.split('/').filter(Boolean).pop() || '');
              archiveListing.current = { path, url: namedArchiveUrl, size: Number(archItem.size || 0) };
              remember(incomingFiles); // Archive proxy URLs are scoped to the running process.
              if (!isSeasonSwitch) setSeriesParentTitle(parseMediaFilename(rawFolderTitle, true).cleanTitle);
              const rows = archiveRows(entries, archItem, path, namedArchiveUrl);
              if (inspectEpisodePack && !isSeasonSwitch) {
                if (rows.some(file => episodeIdentity(file, rawFolderTitle))) {
                  setFolderClassifications(prev => ({...prev, [path]: classifyFolderContents(rawFolderTitle, rows, path, true)}));
                } else {
                  folderFromSearch.current = null;
                }
              }
              setFolderFiles(rows);
              setCurrentPath(path);
              if (!isPullRefresh && folderFromSearch.current === null) clearSearchQuery();
              return;
            }
          } catch (_archErr) {}
          if (inspectEpisodePack && !isSeasonSwitch) folderFromSearch.current = null;
        }
        if (!current()) return;
        if (pack && inspectEpisodePack) return; // revalidation failed, keep the usable rows
        warmPacks.delete(key);
        setFolderFiles(incomingFiles);
      }
      remember(incomingFiles);
      setCurrentPath(path);
      if (!isPullRefresh && !isRoot && folderFromSearch.current === null) clearSearchQuery();
    } catch (error) {
      if (current() && !showingCache) Alert.alert('Error', `Folder load aagala! (${(error as any)?.message || 'Network'})`);
    } finally {
      if (current()) {
        setLoading(false);
        setFolderLoading(false);
        setRefreshing(false);
        setSyncingCatalog(false);
      }
    }
  };

  // An opened archive has a virtual directory. Refresh its episode listing at the
  // original archive URL; the Drive directory endpoint only accepts real folders.
  const refreshSeriesArchive = async () => {
    const archive = archiveListing.current;
    const first = folderFiles[0];
    if (!archive || !first?.outerName || refreshing) return;
    const request = ++directoryRequest.current;
    setRefreshing(true);
    try {
      const raw = await inCatalogSlot(() => SecurityVault.listZipMediaEntries(archive.url, archive.size) as Promise<string>);
      if (directoryRequest.current !== request) return;
      const entries = JSON.parse(raw);
      if (Array.isArray(entries) && entries.length) {
        const outer = {name: first.outerName, size: archive.size};
        setFolderFiles(archiveRows(entries, outer, first._parentPath, archive.url)
          .map(file => ({...file, outerPath: first.outerPath, _editionGroup: first._editionGroup})));
      }
    } catch { /* Keep the last playable episode listing when reloading fails. */ }
    finally { if (directoryRequest.current === request) setRefreshing(false); }
  };

  const handleSelectSeason = (path: string) => {
    if (IS_TV) focusById('f_season');
    const season = seasonFolders.find(option => option.path === path);
    if (!season || season.path === activeSeason?.path) return;
    setActiveSeason(season);
    setFolderFiles((warmPacks.get(directoryKey(season.path)) || seriesViews.get(directoryKey(season.path)))?.files || []);
    setCurrentPath(season.path);
    void fetchDirectory(season.path, false, true);
  };

  const handleRefresh = useCallback(() => {
    resetCatalog();
    if (seasonFolders.length > 0 && activeSeason) {
      fetchDirectory(activeSeason.path, true, true);
    } else {
      fetchDirectory(currentPath, true, false);
    }
  }, [currentPath, seasonFolders, activeSeason, resetCatalog]);

  const getRemoteDownloadUrl = (file: any) => {
    if (!file) return '';
    const baseUrl = vaultRef.current.baseUrl;
    return getPlayableUrl(baseUrl, file._parentPath || currentPath, file.name, file.link);
  };

  const resetPlayback = (file: any, position = 0) => {
    switchingEpisode.current = false;
    lastCheckpointMs.current = -Infinity;
    hasRestoredResumeRef.current = false;
    setSelectedAudio(undefined);
    setAudioTracks([]);
    setSelectedText({ type: 'disabled' });
    setTextTracks([]);
    currentTimeRef.set(position);
    const knownDuration = playbackDuration(file, 0);
    durationRef.set(knownDuration);
    setResizeMode('contain');
    resetPlayerZoom(true);
    setShowAudioBrowserModal(false);
    setSubtitleDelay(0);
    setAudioDelay(0);
    setPlaybackRate(1.0);
    setIsLocked(false);
    setExternalSubtitle(null);
    setExternalAudio(null);
    setHybridMkvUrl(null);
    hdrResume.current = null;
  };

  const openFile = (file: any) => {
    setTrailer(null);
    cancelEpisode();
    cancelExternal();
    preparingFile.current = null;
    if (!owner.current) resetPlayback(file);
    requestedResume.current = null;
    selectedFileRef.current = file;
    if (posterBridge.source && !file._fromRelated && !parseMediaFilename(file.name).episodeNum) {
      // Derive the landing slot from the Details layout before it mounts.
      const viewport = width > 0 && height > 0 ? feedSize : Dimensions.get('window');
      const {maxWidth, paddingHorizontal, marginTop} = styles.detailContent;
      const slot = styles.detailPosterSlot;
      posterBridge.launch(catalogItemKey(file), {
        x: Math.max(0, (viewport.width - maxWidth) / 2) + paddingHorizontal,
        y: detailHeroHeight(viewport.width, viewport.height) + marginTop,
        width: slot.width, height: slot.width / slot.aspectRatio,
      }, reduceChromeMotion);
    }
    setSelectedFile(file);
  };

  const savedPlaybackSeconds = async (file: any, record: WatchEntry | undefined, durationSec: number, explicit: number | null) => {
    let seconds = explicit ?? (record ? (record.deleted || record.progressPct >= 95 ? 0 : record.positionMs / 1000)
      : savedTimesMap[file?.name] || 0);
    if (!profiled && explicit === null && !record && seconds <= 3 && file?.name) {
      const legacy = await AsyncStorage.getItem(`${scope}time_${file.name}`).catch(() => null);
      if (legacy) seconds = Number(legacy);
    }
    return Number.isFinite(seconds) && seconds > 0 && (explicit !== null || progressPercent(seconds, durationSec) < 95) ? seconds : 0;
  };

  const prepareTrackSelection = (file: any) => {
    const saved = trackStore.resolve(trackSubject(file, currentPath, seriesParentTitle));
    setAudioTracks([]);
    setTextTracks([]);
    setSelectedAudio((old: any) => old?.type === 'external' ? old : undefined);
    setSelectedText((old: any) => old?.type === 'external' ? old :
      saved.subtitlePref && !saved.subtitlePref.subtitleDisabled ? undefined : DISABLED_TRACK);
  };

  const startPlaybackWithMode = async (mode: 'dv' | 'hdr' | 'sdr', file = selectedFile,
    editions = versionGroup, transition?: InlineSwitch) => {
    const live = transition?.from;
    const changingQuality = transition?.kind === 'quality';
    cancelExternal();
    if (!file || file.isoPending || transition?.signal?.aborted || preparingFile.current?.file === file) return;
    const generation = ++loadRequestId.current;
    playbackOwner.current = scope;
    stopIntroSound();
    const replacing = owner.current;
    const request = {file};
    preparingFile.current = request;
    const current = () => generation === loadRequestId.current && !transition?.signal?.aborted &&
      preparingFile.current === request && selectedFileRef.current === (live?.file ?? file) &&
      (!live || (owner.current === live && modeRef.current === 'portrait'));
    if (!owner.current) {
      setLaunchFromSeries(inSeries && !selectedFile);
      setPlayMode('resuming');
    }
    closeFormatModal();
    if (removedHistoryRef.current.delete(file.name)) {
      void queueHistoryWrite(async () => {
        await new Promise<void>(resolve => {
          const runtime = globalThis as typeof globalThis & {
            requestIdleCallback?: (task: () => void, options: {timeout: number}) => number;
          };
          if (runtime.requestIdleCallback) runtime.requestIdleCallback(resolve, {timeout: 500});
          else setTimeout(resolve, 0);
        });
        await writeHistorySnapshot();
      }).catch(() => {});
    }
    let unclaimed: string | undefined;
    try {
      if (replacing) {
        if (replacing !== session) return;
        await beginHandoff();
        if (!current()) return;
      }
      const source = await resolvePlaybackUrl(file, undefined, transition?.signal);
      if (!current()) return;
      const url = /\.vob$/i.test(source) && SecurityVault?.dvdPlaybackUrl ? await SecurityVault.dvdPlaybackUrl(source) : source;
      if (!current()) return;
      let startMs = 0;
      if (!changingQuality) {
        // Start at the saved position in Media3. A JS seek issued from onLoad
        // is too late on Android, which can deliver display-ready first.
        const key = historyKey(file, file._parentPath || live?.path || currentPath);
        const record = file._episodeScope && editions.length > 1 ? episodeHistory(editions, file._parentPath || currentPath)
          : history.rows.find(row => row.mediaKey === key);
        const durationSec = playbackDuration(file, 0, (record?.durationMs || 0) / 1000 || savedDurationsMap[file.name]);
        const legacyPosition = !record && file._episodeScope && file._editionGroup && progressFor(file).seconds;
        const explicit = (live ? null : requestedResume.current) ?? (legacyPosition || null);
        startMs = Math.round(await savedPlaybackSeconds(file, record, durationSec, explicit) * 1000);
      }
      if (!current()) return;
      const prepared = await SecurityVault?.prepareArchivePlayback?.(url);
      if (typeof prepared === 'string' && isArchiveProxyUrl(prepared)) unclaimed = prepared;
      if (!current()) return;
      await VideoPlayerManager?.setPreferredHdrMode?.(mode);
      if (!current()) return;
      // Only encodes of the same episode share the outgoing clock.
      if (changingQuality) startMs = Math.round(currentTimeRef.current * 1000);
      const next: Session = live ? {
        ...live, file, editions, path: file._parentPath || live.path,
        listKey: !changingQuality && live.listKey === live.file.name ? file.name : live.listKey,
      } : {
        file, path: file._parentPath || currentPath, show: file._discoveryTitle || seriesParentTitle,
        season: activeSeason, seasons: seasonFolders,
        siblings: file._episodeSiblings || (inSeries && file._episodeScope && (!file._parentPath || file._parentPath === currentPath) ? folderFiles :
          sameShowEpisodes(file, file._archiveSiblings || displayedFiles, parseMediaFilename)),
        editions: editionIndex(editions, file, file._parentPath || currentPath) >= 0 ? editions : file._editionGroup || file._versions || [file],
        listKey: inSeries ? seriesListKey : file.name,
        series: inSeries && (!selectedFile || session?.series && !docked)
          ? {path: seriesPath, displayPath: currentPath} : undefined,
      };
      const nextUrl = typeof prepared === 'string' ? prepared : url;
      if (replacing && !releaseSession()) return;
      if (live) {
        selectedFileRef.current = file;
        setSelectedFile(file);
        setVersionGroup(editions);
        requestedResume.current = null;
      }
      if (replacing) {
        resetPlayback(file, startMs / 1000);
        setActiveMenu(null);
        setClosingPanel(false);
      } else currentTimeRef.set(startMs / 1000);
      awaitingSource.current = live ? next : null;
      owner.current = next;
      setSession(next);
      showMode(replacing && immersive ? 'fullscreen' : initialWatchMode(IS_TV));
      sourceStartMs.current = startMs;
      setPreparedUrl(nextUrl);
      unclaimed = undefined;
    } catch (error) {
      if (!current()) return;
      if (!owner.current) setPlayMode(null);
      if (error instanceof MissingDownload) {
        if (!live && file._localDownload) closeDetails();
        ToastAndroid.show(deletedMessage, ToastAndroid.SHORT);
        return;
      }
      if ((error as any)?.code === 'DVD_MPEG2_UNSUPPORTED') { showDvdFallback(file); return; }
      Alert.alert('Playback error', playbackErrorMessage(error, error instanceof Error ? error.message : 'Could not open the stream.'));
      return;
    } finally {
      if (unclaimed) {
        // The next queued episode must not race a late proxy unreserve.
        await SecurityVault?.stopArchivePlayback?.(unclaimed).catch(() => {});
      }
      if (preparingFile.current === request) {
        preparingFile.current = null;
        if (replacing && owner.current === replacing) void restoreHandoff();
      }
    }
    hasRestoredResumeRef.current = false;
    setActiveHdrMode(mode);
    switchingEpisode.current = false;
    setShowControls(true);
    lastPlayerActivityRef.current = Date.now();
    prepareTrackSelection(file);
    // Keep the video view mounted but invalidate callbacks for the old source.
    if (live) setSourceRevision(k => k + 1);
    else setPlayerInstanceKey(k => k + 1);
    setIsPaused(false);
    setIsVideoBuffering(true);
    setPlayMode('internal');
    return true;
  };

  const resolveHistoryFile = async (row: WatchEntry) => {
    const file = await resolveContinueWatching(row, vaultRef.current.baseUrl, (url, size) =>
      withArchiveTimeout((row.playlistId || row.vobGroup || row.selectedTitleId) && SecurityVault.listSavedIsoTitle
        ? SecurityVault.listSavedIsoTitle(url, size, row.playlistId || '', row.vobGroup || '', String(row.selectedTitleId || ''))
        : SecurityVault.listZipMediaEntries(url, size)));
    file._historyHdrFlags = row.hdrFlags;
    file.metadata = {title: row.title, poster: row.posterUrl, backdrop: row.backdropUrl};
    return file;
  };

  // Reuse only display data. The playable URL and archive grant must still
  // come from resolveHistoryFile, even if a matching catalog entry is warm.
  const resumePreview = (row: WatchEntry) => {
    const parent = row.filePath.slice(0, row.filePath.lastIndexOf('/') + 1);
    const subject = {name: row.fileName, id: row.trackFileId, _parentPath: parent};
    const entry = library.find(candidate => currentTitle(candidate, subject));
    const versions = entry?.series ? entry.episodes : entry?.item._versions || [entry?.item];
    const exact = row.mediaType === 'direct' && versions.find((file: any) =>
      file && (historyKey(file, entry?.item._parentPath || '/0:/') === row.mediaKey ||
        (row.trackFileId && file.id === row.trackFileId)));
    const saved = {title: row.title, poster: row.posterUrl, backdrop: row.backdropUrl};
    const cached = titleCache.forFiles([subject, entry?.item]);
    const catalog = entry ? mergeTitleMetadata(titleMeta(entry.item, cached, entry.series), titleMeta(entry.item, metadataMap, entry.series)) :
      row.isSeries ? metadataMap[row.title] : undefined;
    const meta = mergeTitleMetadata(mergeTitleMetadata(saved, catalog),
      mergeTitleMetadata(cached[row.fileName], metadataMap[row.fileName]));
    return {name: row.fileName, _historyKey: row.mediaKey, _parentPath: parent,
      isoPending: true, metadata: meta, _resumeArt: meta, _resumeSpecs: exact?.mediaInfo};
  };

  // The saved clock belongs to the episode. Only change its physical source
  // for an explicit season choice, using this account's Drive listing.
  const preferredResume = async (saved: any, row: WatchEntry) => {
    const path = saved._parentPath;
    if (!path || !row.isSeries || !/^\/\d+:\//.test(path)) return saved;
    const ep = episodeIdentity(saved, row.title, 1, path);
    if (!ep || !episodePreferences[seasonKey(saved, ep.season, path)]) return saved;
    const entry = library.find(candidate => candidate.series && currentTitle(candidate, saved));
    let listing = saved._archiveSiblings || seriesViews.get(directoryKey(path))?.files || entry?.episodes;
    if (!listing?.length && row.mediaType === 'direct') {
      const cached = await AsyncStorage.getItem(directoryKey(path)).catch(() => null);
      try { listing = cached && JSON.parse(cached).files; } catch {}
    }
    if (!Array.isArray(listing)) return saved;
    const siblings = listing.filter(file => (file._parentPath || path) === path &&
      (path !== '/0:/' || seasonKey(file, ep.season, path) === seasonKey(saved, ep.season, path)));
    const group = groupEpisodeVersions(siblings, row.title, ep.season, path, episodePreferences, mediaInfoMap)
      .find(g => g.season === ep.season && g.episode === ep.episode);
    if (!group) return saved;
    const selected = group.file;
    const exact = historyKey(selected, path) === row.mediaKey;
    // Never inherit a different file's history key, grant, probe or HDR flags.
    const file = exact ? {...selected, ...saved} : {...selected, _parentPath: path, _archiveSiblings: saved._archiveSiblings};
    return {...file, _episodeSiblings: siblings};
  };

  const resumeFromHistory = async (row: WatchEntry, fromRail = false) => {
    if (expandPlaying(undefined, row.mediaKey)) return;
    if (fromRail) {
      posterBridge.interrupt();
      posterBridge.source = null;
      historyPush.start();
    }
    stopIntroSound();
    const request = ++archiveOpenRequestRef.current;
    fromContinueWatching.current = true;
    if (!owner.current) {
      setLaunchFromSeries(inSeries && !selectedFile);
      setPlayMode('resuming');
    }
    // A bare E01 filename has no season until the archive entry resolves.
    // Keep the interim image out of episode discovery and its hydration queue.
    const previewFile = {...resumePreview(row), _fromHistoryRail: fromRail};
    openFile(previewFile);
    try {
      if (owner.current) {
        await beginHandoff();
        if (request !== archiveOpenRequestRef.current) return;
      }
      const saved = await resolveHistoryFile(row);
      if (request !== archiveOpenRequestRef.current) return;
      const file = row.isSeries ? await preferredResume(saved, row) : saved;
      if (request !== archiveOpenRequestRef.current) return;
      file._fromHistoryRail = fromRail;
      file.metadata = previewFile.metadata;
      if (file._historyKey === row.mediaKey) file._resumeSpecs = previewFile._resumeSpecs;
      const editions = file._editionGroup || [file];
      setVersionGroup(editions);
      openFile(file);
      requestedResume.current = row.positionMs / 1000;
      const caps = hdrCaps === undefined ? await VideoPlayerManager?.getDeviceHdrCapabilities?.() ?? null : hdrCaps;
      if (request !== archiveOpenRequestRef.current) return;
      const route = hdrPlaybackRoute(file.mediaInfo ?? file._historyHdrFlags ?? mediaInfoMap[mediaInfoKey(file)] ?? parseMediaFilename(file.name), caps);
      if (route.mode === 'blocked' || route.mode === 'wait') throw new Error(route.notice || 'Display capabilities unavailable.');
      const mode = route.mode === 'choose' ? (row.hdrMode === 'hdr' ? 'hdr' : 'dv') : route.mode;
      if (await startPlaybackWithMode(mode, file, editions)) return;
    } catch (err) {
      if (request === archiveOpenRequestRef.current)
        Alert.alert('Continue Watching', playbackErrorMessage(err, err instanceof Error ? err.message : 'Could not reopen this title.'));
    }
    if (request === archiveOpenRequestRef.current) {
      fromContinueWatching.current = false;
      closeDetails();
      if (!owner.current) setPlayMode(null);
    }
  };

  const handlePlayInAppPress = (fileToPlay = selectedFile, episodeMode?: typeof activeHdrMode, editions = versionGroup) => {
    setTrailer(null);
    cancelExternal();
    if (!fileToPlay || fileToPlay.isoPending) return;
    if (session && owner.current === session && (fileToPlay === session.file ||
        (fileToPlay.name === session.file.name && historyKey(fileToPlay, currentPath) &&
          historyKey(fileToPlay, currentPath) === historyKey(session.file, session.path) &&
          fileToPlay.localPath === session.file.localPath))) {
      if (docked) expandMini();
      setIsPaused(false);
      setShowControls(true);
      return;
    }
    if (/\.iso$/i.test(fileToPlay.name || '') && !fileToPlay.isZipEntry) { void openZipArchiveFile(fileToPlay); return; }
    const info = parseMediaFilename(fileToPlay.name, false);
    const realMi: RealMediaInfo | undefined = fileToPlay.mediaInfo ?? mediaInfoMap[mediaInfoKey(fileToPlay)];
    const route = hdrPlaybackRoute(realMi ?? info, hdrCaps);
    if (route.mode === 'choose') {
      if (episodeMode === 'dv' || episodeMode === 'hdr') void startPlaybackWithMode(episodeMode, fileToPlay, editions);
      else openFormatModal();
    } else if (route.mode !== 'blocked' && route.mode !== 'wait') void startPlaybackWithMode(route.mode, fileToPlay, editions);
  };

  const toggleLiveHdrModeInPlayer = async () => {
    const nextMode = activeHdrMode === 'hdr' ? 'dv' : 'hdr';
    const modePosition = currentTimeRef.current;
    if (currentTimeRef.current > 0 && playerFile?.name) {
      persistPlaybackProgress(playerFile.name, currentTimeRef.current, durationRef.current, true);
    }
    try { await VideoPlayerManager?.setPreferredHdrMode?.(nextMode); } catch { return; }
    if (activeTrackSession.current !== trackSession || owner.current !== session) return;
    hasRestoredResumeRef.current = false;
    setActiveHdrMode(nextMode);
    sourceStartMs.current = isIsoPlayback ? Math.round(modePosition * 1000) : 0;
    hdrResume.current = { uri: playbackSource.uri, time: modePosition };
    prepareTrackSelection(playerFile);
    setPlayerInstanceKey(k => k + 1);
  };

  const handleEnterPiP = async () => {
    try {
      setActiveMenu(null);
      setShowControls(false);
      await VideoPlayerManager?.enterPiP?.();
    } catch {}
  };

  const restartDownload = async (id: string) => {
    try { await DownloadEngine.redownload(id); } catch {
      ToastAndroid.show('Could not restart download', ToastAndroid.SHORT);
    }
  };

  const handleStartDownload = async (file: any) => {
    if (!file || file.isoPending) return;
    const info = parseMediaFilename(file.name, false);
    const meta = metadataMap[file.name];
    const movie = file.archiveFormat === 'ISO' && /\.m2ts$/i.test(file.innerName || '');
    try {
      const url = movie
        ? `${await resolvePlaybackUrl(file)}?offline=m2ts#${file.outerSize || 0}:${encodeURIComponent(file.outerUrl)}`
        : getRemoteDownloadUrl(file);
      await DownloadEngine?.startDownload(url, file.innerName || file.name, info.cleanTitle, displayArtwork(meta?.poster, 'poster') || '');
    } catch {
      Alert.alert('Error', 'Could not start download!');
    }
  };

  const handleOpenDownloadFolder = async () => {
    try { await DownloadEngine?.openDownloadFolder?.(); } catch {
      Alert.alert('Folder Path', 'Internal Storage / Download / GDStream');
    }
  };

  const switchInlineSource = async (file: any, editions: any[], live: Session, kind: InlineSwitch['kind'], signal?: AbortSignal) => {
    if (owner.current !== live || modeRef.current !== 'portrait' || selectedFileRef.current !== live.file) return;
    const route = hdrPlaybackRoute(file.mediaInfo ?? mediaInfoMap[mediaInfoKey(file)] ?? parseMediaFilename(file.name), hdrCaps);
    if (route.mode === 'blocked' || route.mode === 'wait') {
      ToastAndroid.show(route.notice || 'This quality is unavailable on this display.', ToastAndroid.SHORT);
      return;
    }
    const mode = route.mode === 'choose' ? (activeHdrMode === 'hdr' ? 'hdr' : 'dv') : route.mode;
    const target = file._parentPath || currentPath === live.path ? file : {...file, _parentPath: live.path};
    await startPlaybackWithMode(mode, target, editions, {from: live, kind, signal});
  };

  const previewEpisode = (file: any, editions: any[], from: Session) => {
    loadRequestId.current++;
    preparingFile.current = null;
    archiveOpenRequestRef.current++;
    const target = file._parentPath || currentPath === from.path ? file : {...file, _parentPath: from.path};
    // Observe a possible bridge rejection now and handle it in the queued load.
    void beginHandoff()?.catch(() => {});
    queueEpisode({file: target, editions, from}, async signal => {
      try {
        await switchInlineSource(target, editions, from, 'episode', signal);
      } catch (error) {
        if (!signal.aborted && owner.current === from)
          Alert.alert('Playback error', playbackErrorMessage(error, 'Could not open the episode.'));
      } finally {
        if (!signal.aborted && owner.current === from) void restoreHandoff();
      }
    });
  };

  const chooseQuality = (index: number) => {
    const option = qualityVersions[index];
    if (!option || index === selectedVersionIndex) return;
    rememberEpisodeQuality(option);
    const file = option._episodeScope ? {...option, _editionGroup: qualityVersions} : option;
    if (!inlineSession) return selectEdition(file, qualityVersions);
    if (previewing) return previewEpisode(file, qualityVersions, inlineSession);
    preparingFile.current = null;
    archiveOpenRequestRef.current++;
    const request = {from: inlineSession};
    setQualityPending(request);
    const archive = !file.isZipEntry && /\.(iso|zip|rar)$/i.test(file.name);
    if (!archive) setOpeningIso(false);
    const preparation = archive
      ? openZipArchiveFile(file, file._parentPath || inlineSession.path, true, qualityVersions, inlineSession)
      : switchInlineSource(file, qualityVersions, inlineSession, 'quality');
    void preparation.finally(() => setQualityPending(current => current === request ? null : current));
  };

  const selectEdition = (file: any, editions: any[], play = false) => {
    if (expandPlaying(file)) return;
    cancelExternal();
    if (!file.isZipEntry && /\.(iso|zip|rar)$/i.test(file.name)) {
      void openZipArchiveFile(file, file._parentPath, play, editions);
      return;
    }
    archiveOpenRequestRef.current++;
    setOpeningIso(false);
    setIsoInspectionError(false);
    setVersionGroup(editions);
    openFile(file);
    if (play) handlePlayInAppPress(file, undefined, editions);
  };

  const openCatalogFolder = (item: any, parents = pathStack, forceSeries = false) => {
    zipParentBackupRef.current = null;
    const folderPath = (item._parentPath || currentPath) + encodeLibraryName(item.name) + '/';
    captureSeriesOrigin(folderPath, item);
    const kind = folderClassifications[folderPath]?.kind;
    if (kind !== 'series' && (forceSeries || knownTvRef.current(item.name, item) || item.metadata?.mediaType === 'tv'))
      setFolderClassifications(prev => ({...prev, [folderPath]: classifyFolderContents(item.name, [], folderPath, true)}));
    if (!isInsideFolder && searchOpen) {
      folderFromSearch.current = searchQuery;
      searchReturnCard.current = catalogItemKey(item);
      Keyboard.dismiss();
    }
    const cachedSeries = warmPacks.get(directoryKey(folderPath)) || seriesViews.get(directoryKey(folderPath));
    // Home may have indexed the releases before the first Series visit.
    // Use the first season immediately while its listing is revalidated.
    const index = item._studioInfo || folderClassifications[folderPath];
    const indexed: any[] = !cachedSeries && index?.kind === 'series' ? index.episodes || [] : [];
    const firstPath = indexed.reduce((first, file) => !first || file._seriesSeason < first._seriesSeason ? file : first,
      undefined)?._parentPath;
    setFolderFiles(cachedSeries?.files || indexed.filter(file => file._parentPath === firstPath));
    setSeasonFolders(cachedSeries?.seasons || []);
    setActiveSeason(cachedSeries?.season || null);
    setSeriesParentTitle(cachedSeries?.title || '');
    lastFolderCardIdRef.current = 'fcard_0';
    setPathStack([...parents, folderPath]);
    setCurrentPath(cachedSeries?.displayPath || folderPath);
    fetchDirectory(folderPath, false, false, item);
  };

  // Hero and recommendations represent the show, even if the representative
  // item is an episode. Resolve its parent from the catalog, not the open season.
  const openSeriesList = (entry: StudioEntry, related = false) => {
    const item = related ? {...entry.item, _relatedSeries: true} : entry.item;
    const parent = item._parentPath || '/0:/';
    if (item.mimeType?.includes('folder')) {
      openCatalogFolder({...item, _parentPath: parent}, ['/0:/'], true);
      return;
    }
    if (!item.isZipEntry && /\.(zip|rar)$/i.test(item.name)) {
      void openZipArchiveFile(item, parent);
      return;
    }
    directoryRequest.current++;
    zipParentBackupRef.current = null;
    archiveListing.current = null;
    setFolderLoading(false);
    setRefreshing(false);
    setSeasonFolders([]);
    setActiveSeason(null);
    const title = parseMediaFilename(item.name).searchTitle;
    looseSeriesListKey.current = detailsTarget(entry)?.name || item.name;
    setSeriesParentTitle(title);
    setCurrentPath(parent);
    const path = 'episodes:' + encodeLibraryName(title);
    captureSeriesOrigin(path, item);
    setPathStack(['/0:/', path]);
    setFolderFiles(entry.episodes.map(ep => ({...ep, _parentPath: ep._parentPath || parent})));
    lastFolderCardIdRef.current = 'fcard_0';
  };

  const handlePress = (item: any) => {
    if (expandPlaying(item)) return;
    if (portrait && owner.current) {
      const key = historyKey(item, currentPath);
      if (item === session.file || (key && key === historyKey(session.file, session.path))) return;
      latestBack.current(true);
    }
    if (item?._versions?.length > 1 || (item?._movieFolder && item?._versions?.length)) {
      const editions = item._versions;
      selectEdition(editions.find((file: any) => progressFor(file).seconds > 3) || editions[0], editions);
      return;
    }
    if (item?.name && /\.(zip|rar|iso)$/i.test(String(item.name)) && !item?.isZipEntry) {
      openZipArchiveFile(item, item._parentPath);
      return;
    }
    if (item?.isZipEntry && item?.zipCompression === 'RAR_COMPRESSED') {
      Alert.alert(
        'Compressed RAR Detected',
        'Indha episode RAR compression-la irukku. Google Drive-la irundhu direct instant streaming panna .ZIP format alladhu Store (Uncompressed) .RAR format use pannunga!'
      );
      return;
    }
    if (item.mimeType?.includes('folder')) {
      openCatalogFolder(item);
    } else {
      const vers = item._versions && item._versions.length > 1 ? item._versions : [item];
      setVersionGroup(item._editionGroup || vers);
      const resumedVer = vers.find((v: any) => progressFor(v).seconds > 3) || vers[0];
      openFile(resumedVer);
    }
  };

  // Instant Back from Series to Homepage: Home FlatList stays mounted at exact scroll position!
  const goBack = () => {
    directoryRequest.current++;
    setRefreshing(false);
    setFolderLoading(false);
    archiveOpenRequestRef.current++;
    if (zipParentBackupRef.current) {
      const prev = zipParentBackupRef.current;
      zipParentBackupRef.current = null;
      setPathStack(prev.pathStack.length > 0 ? prev.pathStack : ['/0:/']);
      setCurrentPath(prev.currentPath || '/0:/');
      setFolderFiles(prev.folderFiles);
      setSeriesParentTitle(prev.seriesParentTitle);
      setSeasonFolders(prev.seasonFolders);
      setActiveSeason(prev.activeSeason);
      setFolderLoading(false);
      return;
    }
    if (pathStack.length > 1) {
      const newStack = pathStack.slice(0, -1);
      const targetPath = newStack[newStack.length - 1];
      setPathStack(newStack);
      setCurrentPath(targetPath);
      setSeasonFolders([]);
      setActiveSeason(null);
      setSeriesParentTitle('');
      if (targetPath === '/0:/' && homeFiles.length > 0) {
        setCurrentPath('/0:/');
        setFolderFiles([]);
        if (folderFromSearch.current === null) clearSearchQuery();
        else setSearchQuery(folderFromSearch.current);
        folderFromSearch.current = null;
      } else {
        fetchDirectory(targetPath, false, false);
      }
    }
  };

  const openInExternalPlayer = async (targetFile = selectedFile, vlc = false) => {
    if (!targetFile || targetFile.isoPending) return;
    cancelExternal();
    const ticket = externalRequest.current;
    const stale = () => ticket !== externalRequest.current;
    stopIntroSound();
    mediaInspection.current?.abort();
    closeInternalPlayer(false);
    setPlayMode('external');
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    try {
      if (stale()) return;
      await SecurityVault?.stopArchivePlayback?.(playbackSource.uri);
      if (stale()) return;
      const url = await resolvePlaybackUrl(targetFile);
      if (stale()) return;
      await discoverDiscSubtitles(targetFile.archiveFormat === 'ISO' ? {...targetFile, link: url} : targetFile);
      if (stale()) return;
      const picked = session && targetFile === playerFile ? externalSubtitle : null;
      await SecurityVault?.setExternalSubtitle?.(url, picked?.name ?? null, picked?.content ?? null);
      if (stale()) return;
      const launched = vlc ? await VideoPlayerManager.playVideoInVlc(url)
        : await VideoPlayerManager.playVideo(url, 'Open with external player');
      if (!stale() && launched === false) setPlayMode(null);
    } catch (error) {
      if (stale()) return;
      setPlayMode(null);
      if (error instanceof MissingDownload) {
        ToastAndroid.show(deletedMessage, ToastAndroid.SHORT);
        return;
      }
      if ((error as any)?.code === 'DVD_MPEG2_UNSUPPORTED') { showDvdFallback(targetFile); return; }
      Alert.alert('External player error', playbackErrorMessage(error, error instanceof Error ? error.message : 'Could not open the player.'));
    }
  };

  const showDvdFallback = (file: any) => {
    Alert.alert('DVD playback', 'This device cannot decode MPEG-2 video.', [
      { text: 'Close', style: 'cancel' },
      { text: 'Open in VLC', onPress: () => openInExternalPlayer(file, true) },
    ]);
  };

  useEffect(() => {
    if (playMode !== 'internal') return;
    const sub = DeviceEventEmitter.addListener('MKV_HDR10_BASE_LAYER', (uri: string) => {
      if (uri === playbackSource.uri) {
        setHybridMkvUrl(uri);
        setActiveHdrMode(mode => mode === 'sdr' ? (hdrCaps && !hdrCaps.dv && (hdrCaps.hdr10 || hdrCaps.hdr10Plus) ? 'hdr' : 'dv') : mode);
      }
    });
    return () => sub.remove();
  }, [playMode, playbackSource.uri, hdrCaps]);

  useEffect(() => {
    if (playMode !== 'internal' || !externalAudio) return;
    const sub = DeviceEventEmitter.addListener('EXTERNAL_AUDIO_FALLBACK', (uri: string) => {
      if (uri === externalAudio.uri) {
        setExternalAudio(null);
        setSelectedAudio((track: any) => track?.type === 'external' ? undefined : track);
      }
    });
    return () => sub.remove();
  }, [playMode, externalAudio]);

  useEffect(() => {
    if (!isIsoPlayback || playMode !== 'internal') return;
    const sub = DeviceEventEmitter.addListener('ISO_AUDIO_FALLBACK', (url: string) => {
      if (url === playbackSource.uri) {
        trackSession.audio = true;
        setSelectedAudio((track: any) => track?.type === 'index' ? undefined : track);
      }
    });
    return () => sub.remove();
  }, [isIsoPlayback, playMode, playbackSource.uri, trackSession]);

  useEffect(() => {
    if (playMode !== 'internal') return;
    const sub = DeviceEventEmitter.addListener('DVD_MPEG2_UNSUPPORTED', (url: string) => {
      if (url !== playbackSource.uri) return;
      closeInternalPlayer();
      showDvdFallback(playerFile);
    });
    return () => sub.remove();
  }, [playMode, playbackSource.uri, playerFile, closeInternalPlayer]);

  const handleSelectTextTrack = (track: any, choice?: PlayerTrack, ordinal = 0) => {
    rememberTrack('subtitle', choice, ordinal);
    setSelectedText(track.type === 'disabled' ? DISABLED_TRACK : track);
    dismissPanel();
  };

  const handlePickSubtitleFile = async () => {
    try {
      const res = await SubtitleFileModule.pickSubtitleFile();
      if (!res) return;
      const cues = parseSubtitleFile(res.content || '');
      if (!cues.length) { Alert.alert('Error', 'Could not read any subtitles from that file!'); return; }
      if (activeTrackSession.current !== trackSession) return;
      trackSession.subtitle = true;
      setExternalSubtitle({ name: res.name, content: res.content });
      setSelectedText({ type: 'external', value: res.name });
      dismissPanel();
    } catch {
      Alert.alert('Error', 'Could not load subtitle file!');
    }
  };

  const handlePickAudioFile = async () => {
    try {
      const res = await SubtitleFileModule.pickAudioFile();
      if (!res || !res.uri) return;
      if (activeTrackSession.current !== trackSession) return;
      trackSession.audio = true;
      setExternalAudio({ name: res.name || 'External Audio', uri: res.uri });
      setSelectedAudio({ type: 'external', value: res.name || 'External Audio' });
      setActiveMenu(null);
    } catch {
      Alert.alert('Error', 'Could not load audio file!');
    }
  };

  const lockPlayer = useCallback(() => {
    if (isLockedRef.current || isScrubbingRef.current || pinchActiveRef.current) return;
    isLockedRef.current = true;
    clearTimeout(singleTapTimer.current);
    clearTimeout(multiTapTimer.current);
    accumulatedSeek.current = 0;
    seekBaseTime.current = null;
    lastTapTime.current = 0;
    lastTapDirection.current = null;
    clearSeek();
    setIsLocked(true);
    setShowControls(false);
    pulseLockHaptic();
  }, [clearSeek]);

  const handleZoneTap = useCallback((isForward: boolean) => {
    if (isLocked) { lockControl.current?.wake(); return; }
    const now = Date.now();
    const DOUBLE_PRESS_DELAY = 280;
    if (now - lastTapTime.current < DOUBLE_PRESS_DELAY && (lastTapDirection.current === null || lastTapDirection.current === isForward)) {
      clearTimeout(singleTapTimer.current);
      triggerStepSeek(isForward);
    } else {
      lastTapDirection.current = isForward;
      singleTapTimer.current = setTimeout(() => {
        setShowControls(prev => !prev);
        setActiveMenu(null);
        lastTapDirection.current = null;
      }, DOUBLE_PRESS_DELAY);
    }
    lastTapTime.current = now;
  }, [isLocked, triggerStepSeek]);

  const panningZoom = useRef(false);
  const controlsVisible = useRef(showControls);
  React.useLayoutEffect(() => { controlsVisible.current = showControls; }, [showControls]);
  const canDock = portrait && !zoomed && !isLocked && !isScrubbing && !activeMenu && !watchPreview && !updateModalOpen && !showHdrChoiceModal;
  const commitDock = useCallback((velocity: number) => {
    if (owner.current === session && modeRef.current === 'portrait') latestBack.current(false, velocity);
  }, [session]);
  const closeDock = useCallback(() => {
    if (owner.current !== session) return;
    if (modeRef.current === 'portrait' && floating.committed.value) {
      closeDetails();
      closeInternalPlayer();
    } else if (modeRef.current === 'mini') closeInternalPlayer();
  }, [session, floating.committed, closeInternalPlayer]);
  const expandPortrait = useCallback(() => {
    if (session && owner.current === session && modeRef.current === 'portrait') showMode('fullscreen');
  }, [session]);
  const portraitPan = usePortraitPan(floating, canDock, commitDock, expandPortrait);
  const playerPanResponder = useMemo(() => {
    let touchStartX = 0;
    const centerStart = () => {
      const width = (playerBounds.current ?? Dimensions.get('window')).width;
      return touchStartX >= width * 0.22 && touchStartX <= width * 0.78;
    };
    const getPinchDistance = (touches: readonly any[]) => {
      const dx = (touches[0]?.pageX || 0) - (touches[1]?.pageX || 0);
      const dy = (touches[0]?.pageY || 0) - (touches[1]?.pageY || 0);
      return Math.max(12, Math.sqrt(dx * dx + dy * dy));
    };

    const clampPan = (pct: number, rawX: number, rawY: number) => {
      if (pct <= 0) return { x: 0, y: 0 };
      const { width: sw, height: sh } = (playerBounds.current ?? Dimensions.get('window'));
      const s = zoomPctToScale(pct);
      const maxX = Math.max(0, ((s - 1) * (sw || 800)) / 2);
      const maxY = Math.max(0, ((s - 1) * (sh || 400)) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, rawX)),
        y: Math.max(-maxY, Math.min(maxY, rawY)),
      };
    };

    function finishGesture() {
      if (pinchActiveRef.current) setZoomed(zoomPctRef.current !== 0);
      pinchActiveRef.current = false;
      panningZoom.current = false;
    }

    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: evt => {
        touchStartX = evt.nativeEvent.touches[0]?.pageX ?? 0;
        return false;
      },
      onMoveShouldSetPanResponder: (evt, gestureState) => {
        if (isLockedRef.current) return false;
        const touchCount = evt.nativeEvent.touches?.length || 0;
        if (touchCount >= 2) return true;
        // Single-finger drags outside a zoomed picture belong to RNGH.
        return touchCount === 1 && (modeRef.current === 'portrait' || !controlsVisible.current) &&
          centerStart() && zoomPctRef.current > 0 &&
          (Math.abs(gestureState.dx) > 8 || Math.abs(gestureState.dy) > 8);
      },
      onPanResponderGrant: evt => {
        const touches = evt.nativeEvent.touches || [];
        if (touches.length >= 2) {
          pinchActiveRef.current = true;
          pinchStartDistRef.current = getPinchDistance(touches);
          pinchStartZoomRef.current = zoomPctRef.current;
          clearTimeout(singleTapTimer.current);
          clearTimeout(multiTapTimer.current);
          return;
        }
        pinchActiveRef.current = false;
        clearTimeout(singleTapTimer.current);
        clearTimeout(multiTapTimer.current);
        panStartRef.current = { x: panXRef.current, y: panYRef.current };
        panningZoom.current = zoomPctRef.current > 0 && centerStart();
      },
      onPanResponderMove: (evt, gestureState) => {
        if (isLockedRef.current) return;
        const touches = evt.nativeEvent.touches || [];
        if (touches.length >= 2) {
          clearTimeout(singleTapTimer.current);
          clearTimeout(multiTapTimer.current);
          if (!pinchActiveRef.current) {
            pinchActiveRef.current = true;
            pinchStartDistRef.current = getPinchDistance(touches);
            pinchStartZoomRef.current = zoomPctRef.current;
            panningZoom.current = false;
          }
          const dist = getPinchDistance(touches);
          const ratio = dist / Math.max(12, pinchStartDistRef.current);
          const baseScale = zoomPctToScale(pinchStartZoomRef.current);
          const targetScale = Math.max(0.25, Math.min(4.0, baseScale * ratio));
          const nextPct = targetScale >= 1
            ? Math.round((targetScale - 1) * 100)
            : Math.round(((targetScale - 1) / 0.75) * 100);
          const clampedPct = Math.max(-100, Math.min(300, nextPct));
          const snappedPct = Math.abs(clampedPct) <= 3 ? 0 : clampedPct;
          const nextScale = zoomPctToScale(snappedPct);
          const clampedPan = clampPan(snappedPct, panXRef.current, panYRef.current);

          zoomPctRef.current = snappedPct;
          panXRef.current = clampedPan.x;
          panYRef.current = clampedPan.y;
          videoScaleAnim.setValue(nextScale);
          videoPanXAnim.setValue(clampedPan.x);
          videoPanYAnim.setValue(clampedPan.y);

          return;
        }

        if (pinchActiveRef.current) return;
        const { dy, dx } = gestureState;

        if (touches.length === 1 && panningZoom.current) {
          const clamped = clampPan(
            zoomPctRef.current,
            panStartRef.current.x + dx,
            panStartRef.current.y + dy,
          );
          panXRef.current = clamped.x;
          panYRef.current = clamped.y;
          videoPanXAnim.setValue(clamped.x);
          videoPanYAnim.setValue(clamped.y);
          return;
        }
      },
      onPanResponderRelease: finishGesture,
      onPanResponderTerminate: finishGesture,
    });
  }, [videoScaleAnim, videoPanXAnim, videoPanYAnim]);

  const handleVideoLoad = (meta: any) => {
    if (dvdPlayerUrl && meta?.naturalSize?.height > 0) setDvdAspect(meta.naturalSize.width / meta.naturalSize.height);
    const key = historyKey(playerFile, playerPath);
    const record = history.rows.find(row => row.mediaKey === key);
    const knownDuration = (record?.durationMs || 0) / 1000 || savedDurationsRef.current[playerFile?.name] || 0;
    const loadedDur = playbackDuration(playerFile, Number(meta?.duration), knownDuration);
    if (loadedDur > 0) {
      durationRef.set(loadedDur);
      if (playerFile?.name) {
        savedDurationsRef.current[playerFile.name] = loadedDur;
        invalidateProgress();
        if (!profiled) AsyncStorage.setItem(`${scope}dur_${playerFile.name}`, loadedDur.toString()).catch(() => {});
      }
    }
    if (Array.isArray(meta.audioTracks) && meta.audioTracks.length) setAudioTracks(meta.audioTracks);
    if (Array.isArray(meta.textTracks) && meta.textTracks.length) setTextTracks(meta.textTracks);
    if (hasRestoredResumeRef.current) return;
    hasRestoredResumeRef.current = true;
    const modeSeek = hdrResume.current;
    hdrResume.current = null;
    if (!isIsoPlayback && modeSeek && modeSeek.uri === playbackSource.uri) {
      seekBothPlayers(modeSeek.time);
    }
    if (resumePositionReached(trackSession.pendingStart, meta.currentTime)) setClockReady(playbackIdentity);
  };

  const knownNext = useMemo(() => {
    const current = playerGroups.find(group => editionIndex(group.versions, playerFile, playerPath) >= 0);
    return followingEpisode(current?.file || playerFile, playerGroups.map(group => group.file));
  }, [playerGroups, playerFile, playerPath]);
  const [seasonSuccessor, setSeasonSuccessor] = useState<{from: any; file: any} | null>(null);
  useEffect(() => {
    if (playMode !== 'internal' || !playerFile || knownNext || !playerSeason || !playerSeasons.length) return;
    const current = playerSeasons.find(f => f.path === playerFile._parentPath) || playerSeason;
    const next = playerSeasons.filter(f => f.seasonNum > current.seasonNum).sort((a,b) => a.seasonNum - b.seasonNum)[0];
    if (!next || !parseMediaFilename(playerFile.name, false).episodeNum) return;
    let cancelled = false;
    void requestRawDirectory(next.path).then(files => {
      const first = groupEpisodeVersions(files, playerShow, next.seasonNum, next.path, episodePreferences, mediaInfoMap)
        .find(group => group.episode === 1)?.file;
      if (!cancelled && first) setSeasonSuccessor({from: playerFile, file: {...first, _parentPath: next.path, _seriesSeason: next.seasonNum}});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [playMode, playerFile, knownNext, playerSeason, playerSeasons, playerShow, episodePreferences, mediaInfoMap]);
  const nextEpisodeFile = knownNext || (seasonSuccessor?.from === playerFile ? seasonSuccessor?.file : null);
  const [recommendations, setRecommendations] = useState<{session: string; entries: StudioEntry[]} | null>(null);
  // Avoid shuffling the library and mounting poster views during surface creation.
  // An explicit tray gesture still works before the first frame.
  const trayReady = !docked && !!playbackIdentity && (loadedPlayer === playbackIdentity || activeMenu === 'watch' || watchPreview);
  useEffect(() => {
    if (!trayReady || !playbackIdentity || !library.length) return;
    if (recommendations?.session === playbackIdentity &&
        (recommendations.entries.length || !library.some(entry => !currentTitle(entry, playerFile)))) return;
    setRecommendations({session: playbackIdentity, entries: watchNext(library, playerFile)});
  }, [trayReady, playbackIdentity, library, playerFile, recommendations]);

  const playEpisode = (file: any, previewFirst = false) => {
    if (playingEpisode) file = {...file, _discoveryTitle: playingEpisode.show.title};
    if (playerFile?._archiveSiblings) file = {...file, _archiveSiblings: playerFile._archiveSiblings};
    if (inlineSession) {
      const editions = playbackEditions(file, file._parentPath || inlineSession.path,
        [file._editionGroup, file._versions], inlineSession.siblings, inlineSession.show);
      if (previewFirst) previewEpisode(file, editions, inlineSession);
      else void switchInlineSource(file, editions, inlineSession, 'episode');
      return;
    }
    setActiveMenu(null);
    setClosingPanel(false);
    openFile(file);
    handlePlayInAppPress(file, activeHdrMode, file._editionGroup || [file]);
  };

  const playNextEpisode = () => {
    if (!nextEpisodeFile) return;
    playEpisode(nextEpisodeFile);
  };

  const handleVideoEnd = async () => {
    if (switchingEpisode.current) return;
    switchingEpisode.current = true;
    if (playerFile?.name) {
      removeContinueWatchingItem(playerFile);
    }
    if (nextEpisodeFile && !docked) {
      playEpisode(nextEpisodeFile);
      return;
    }
    closeInternalPlayer();
  };

  const renderHdrChoiceModal = () => {
    if (!showHdrChoiceModal) return null;
    return <ChoiceModal control={formatPicker} cardStyle={styles.formatCard} instant={reduceChromeMotion}>
      <FocusLayerContext.Provider value="hdrModal">
        <View style={styles.formatHeader}>
          <Text accessibilityRole="header" style={styles.formatTitle}>Play Format</Text>
          <FocusableButton catalog touchScaleOnly focusId="hdr_close_btn" accessibilityRole="button"
            accessibilityLabel="Close format picker" activeScale={0.92} glowBorderRadius={18} hitSlop={4}
            style={styles.formatClose} onPress={closeFormatModal}>
            <Icon name="close" size={20} color="#FFFFFF"/>
          </FocusableButton>
        </View>
        <View testID="format-tiles" style={styles.formatTiles}>
          {(['dv', 'hdr'] as const).map(mode => {
            const dv = mode === 'dv';
            return <FocusableButton key={mode} catalog touchScaleOnly focusId={dv ? 'hdr_dv_btn' : 'hdr_10_btn'}
              accessibilityRole="button" activeScale={0.97} glowBorderRadius={14} disabled={formatPicker.closing}
              style={[styles.formatOption, dv ? styles.formatViolet : styles.formatAmber]}
              onPress={() => startPlaybackWithMode(mode)}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={styles.formatName}>{dv ? 'Dolby Vision' : 'HDR10'}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.formatDesc, {color: dv ? '#D7C4FF' : '#F4CF91'}]}>
                {dv ? 'Dynamic HDR' : 'Standard HDR'}
              </Text>
            </FocusableButton>;
          })}
        </View>
      </FocusLayerContext.Provider>
    </ChoiceModal>;
  };

  useEffect(() => {
    if (!vaultReady || !catalogActive || !Array.isArray(activeRawFiles) || activeRawFiles.length === 0) return;
    const archives = activeRawFiles.filter(
      (f: any) => f && !f.isZipEntry && /\.(zip|rar)$/i.test(String(f.name || ''))
    );
    if (archives.length === 0) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      const queue = archives.flatMap((a: any) => {
        const sUrl = getStreamUrl(a);
        const k = JSON.stringify([sUrl.split('#')[0], Number(a.size) || 0]);
        return zipPrewarmQueuedRef.current.has(k) ? [] : [{file: a, url: sUrl, key: k}];
      }).slice(0, 35);

      if (queue.length === 0) return;
      let cursor = 0;

      const worker = async () => {
        while (!cancelled && cursor < queue.length) {
          const {file, url, key} = queue[cursor++];
          try {
            if (url && !zipPrewarmQueuedRef.current.has(key)) {
              zipPrewarmQueuedRef.current.add(key);
              await fetchZipRawJsonFast(url, Number(file.size || 0));
            }
          } catch { zipPrewarmQueuedRef.current.delete(key); }
          await new Promise<void>(r => setTimeout(r, 150));
        }
      };

      worker();
      worker();
    }, 900);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeRawFiles, vaultReady, catalogActive, getStreamUrl, fetchZipRawJsonFast]);

  const seriesArt = useMemo(() => titleMeta(currentEntry?.item, metadataMap, currentEntry?.series), [currentEntry, metadataMap]);
  const playingArt = useMemo(() => titleMeta(playerFile, metadataMap), [playerFile, metadataMap]);
  const describeEpisode = useCallback((file: any, folderTitle = '', folderNumber = 1, parent = '') => {
    const ep = episodeIdentity(file, folderTitle, folderNumber, parent);
    if (!ep) return;
    // Bind both the request and its rows to the browsed show. Child files
    // may still carry a previous folder name or a different adaptation's ID.
    if (seriesRoot && parent === currentPath && !file._discoveryTitle &&
        (seriesRoot.file.mimeType?.includes('folder') || seriesRoot.id)) {
      ep.show = {...ep.show, title: seriesRoot.title || ep.show.title,
        year: seriesRoot.year || ep.show.year, tmdbId: seriesRoot.id};
      return ep;
    }
    const namedArt = metadataMap[file.name];
    const art = metadataMap[ep.show.title] || metadataMap[file.outerName] || file.metadata ||
      (namedArt?.title && normalizeSeriesTitle(namedArt.title) === normalizeSeriesTitle(ep.show.title) ? namedArt : undefined);
    if (art?.mediaType === 'tv' && art.tmdbId) ep.show.tmdbId = art.tmdbId;
    return ep;
  }, [metadataMap, seriesRoot, currentPath]);
  const selectedEpisode = useMemo(() => {
    if (selectedFile?.isoPending) return;
    const ep = describeEpisode(selectedFile, selectedFile?._discoveryTitle || (isInsideFolder ? seriesParentTitle : ''),
      activeSeason?.seasonNum, currentPath);
    if (ep && !seriesRoot?.id && selectedFile === playerFile && currentEntry?.item.mimeType?.includes('folder') && seriesArt.mediaType === 'tv' && seriesArt.tmdbId) ep.show.tmdbId = seriesArt.tmdbId;
    return ep;
  }, [playerFile, selectedFile, describeEpisode, isInsideFolder, seriesParentTitle, activeSeason, currentPath, currentEntry, seriesArt.mediaType, seriesArt.tmdbId]);
  // A display-only resume preview has a title but no verified archive path.
  // Do not infer season 1 from a bare E01 before its real entry resolves.
  const playingEpisode = useMemo(() => playerFile?.isoPending ? undefined :
    describeEpisode(playerFile, playerShow, playerSeason?.seasonNum, playerPath),
    [describeEpisode, playerFile, playerShow, playerSeason, playerPath]);
  const fileArt = titleMeta(selectedFile, metadataMap, !!selectedEpisode);
  const inspectedArt = selectedEpisode?.show.tmdbId && fileArt.tmdbId && selectedEpisode.show.tmdbId !== fileArt.tmdbId
    ? seriesRoot?.meta || {} : fileArt;
  const cachedShow = selectedEpisode && episodeMetadata.series(selectedEpisode.show);
  const detailActive = (portrait || currentActiveLayer === 'detail') && browseMode === null && appInForeground && homeVisible !== false;
  const artworkEnabled = vaultReady;
  const detailFile = browseMode === null || browseMode === 'external' ? selectedFile : null;
  const detailInfo = useMemo(() => detailFile && parseMediaFilename(detailFile.outerName || detailFile.name), [detailFile]);
  const detailTarget = detailFile ? artworkTarget(selectedEpisode ? {
    mediaType: 'tv', title: selectedEpisode.show.title, tmdbId: selectedEpisode.show.tmdbId || cachedShow?.id,
    year: selectedEpisode.show.year, originalLanguage: cachedShow?.original_language,
    ...(inspectedArt.mediaType === 'tv' ? inspectedArt : {}),
  } : inspectedArt, !!selectedEpisode, detailInfo?.searchTitle, detailInfo?.year) : '';
  const detailArt = useTitleArtwork(detailTarget, artworkEnabled, false, detailActive, false, true);
  const trayArt = seriesArt.backdrop || playingArt.backdrop || displayArtwork(cachedShow?.backdrop_path, 'hero')
    || seriesArt.poster || playingArt.poster;
  const selectedSeason = selectedEpisode && episodeMetadata.season(selectedEpisode.show, selectedEpisode.season);
  const selectedMeta = selectedEpisode && selectedSeason?.episodes[selectedEpisode.episode];

  // A cold resume can beat the background Home index. Read only the series' directory and season folders.
  const parent = playerFile?._parentPath || playerPath;
  const indexedFolder = currentEntry?.item.mimeType?.includes('folder') && currentEntry.episodes.length > 0;
  const selectedShowTitle = playingEpisode?.show.title;
  useEffect(() => {
    if (!playbackIdentity || !selectedShowTitle || indexedFolder || playerFile?.isZipEntry ||
        !/^\/\d+:\//.test(parent) || parent === '/0:/') return;
    let cancelled = false;
    const read = async () => {
      const clean = parent.replace(/\/$/, '');
      const leaf = decodeURIComponent(clean.slice(clean.lastIndexOf('/') + 1));
      const ancestor = clean.slice(0, clean.lastIndexOf('/') + 1);
      const root = extractSeasonNumberFromFolder(leaf) !== null && ancestor !== '/0:/' ? ancestor : parent;
      const rows = await requestRawDirectory(root);
      const seasonDirs = rows.filter(f => f.mimeType?.includes('folder') && extractSeasonNumberFromFolder(f.name) !== null);
      const files = rows.filter(f => !f.mimeType?.includes('folder'));
      for (const dir of seasonDirs) {
        if (cancelled) return;
        try {
          const children = await requestRawDirectory(root + encodeLibraryName(dir.name) + '/');
          files.push(...children);
        } catch { /* Other season directories may still be available. */ }
      }
      if (!cancelled) setResumeEpisodes({session: playbackIdentity, files});
    };
    void read().catch(() => {});
    return () => { cancelled = true; };
  }, [playbackIdentity, parent, selectedShowTitle, playerFile?.isZipEntry, indexedFolder]);

  const episodeFiles = useMemo(() => {
    const files = new Map<string, any>();
    if (!playbackIdentity || !selectedShowTitle) return files;
    const siblings = new Set([...(currentEntry?.episodes || []), ...(playerFile?._archiveSiblings || []),
      ...(resumeEpisodes?.session === playbackIdentity ? resumeEpisodes.files : []), playerFile]);
    const candidates = [...siblings, ...playerEpisodes, ...(isInsideFolder ? folderFiles : homeFiles), nextEpisodeFile];
    for (const file of candidates) {
      if (!file || /\.(?:rar|zip|iso)$/i.test(file.name) || file.zipCompression === 'RAR_COMPRESSED') continue;
      const sameArchive = file.outerPath && file.outerPath === playerFile.outerPath;
      const hint = siblings.has(file) || sameArchive ? selectedShowTitle : '';
      const ep = episodeIdentity(file, hint, playerSeason?.seasonNum, playerPath);
      if (!ep || normalizeSeriesTitle(ep.show.title) !== normalizeSeriesTitle(selectedShowTitle)) continue;
      const key = historyKey(file, playerPath) || file.link || file.name;
      if (!files.has(key)) files.set(key, file);
    }
    const unique = new Map<string, any>();
    for (const group of groupEpisodeVersions([...files.values()], selectedShowTitle, playerSeason?.seasonNum,
        playerPath, episodePreferences, mediaInfoMap)) {
      const file = editionIndex(group.versions, playerFile, playerPath) >= 0 ? playerFile : group.file;
      unique.set(historyKey(file, playerPath) || file.link || file.name, file);
    }
    return unique;
  }, [playbackIdentity, playerFile, selectedShowTitle, currentEntry, playerEpisodes, nextEpisodeFile, playerPath, episodePreferences, mediaInfoMap,
    isInsideFolder, folderFiles, homeFiles, resumeEpisodes, playerSeason]);

  const playerPlan = useMemo(() => {
    const episodes = [selectedEpisode, playingEpisode];
    if (playingEpisode) {
      for (const file of episodeFiles.values()) {
        const ep = episodeIdentity(file, selectedShowTitle, playerSeason?.seasonNum, playerPath);
        if (ep) episodes.push({...ep, show: playingEpisode.show});
      }
    }
    return episodePlan(episodes);
  }, [playingEpisode, selectedEpisode, episodeFiles, selectedShowTitle, playerSeason?.seasonNum, playerPath]);
  useEpisodePlan(playerPlan, vaultReady, 0, !!selectedFile && !watchingSelection);

  // A floating player still owns playMode and may belong to a different show.
  // Use the same identities for the browsed season's fetch and its rendered rows.
  const folderHint = useMemo(() => seriesParentTitle || seriesIndex?.title ||
    (seriesFolderName ? parseMediaFilename(seriesFolderName, true).cleanTitle : ''),
    [seriesParentTitle, seriesIndex?.title, seriesFolderName]);
  const folderEpisodes = useMemo(() => isInsideFolder ? folderFiles.map(file =>
    describeEpisode(file, folderHint, activeSeason?.seasonNum, currentPath)) : [],
    [isInsideFolder, folderFiles, folderHint, activeSeason?.seasonNum, currentPath, describeEpisode]);
  React.useLayoutEffect(() => {
    const archive = archiveListing.current;
    if (!archive || archive.path !== currentPath || !inSeries || !folderFiles[0]?.isZipEntry ||
        !folderEpisodes.some(Boolean)) return;
    const pack = {archive, displayPath: currentPath, files: folderFiles, seasons: seasonFolders,
      season: activeSeason, title: seriesParentTitle};
    for (const path of new Set([seriesPath, currentPath])) {
      const key = directoryKey(path);
      warmPacks.delete(key);
      warmPacks.set(key, pack);
      if (warmPacks.size > 12) warmPacks.delete(warmPacks.keys().next().value!);
    }
  }, [inSeries, currentPath, seriesPath, folderFiles, folderEpisodes, seasonFolders, activeSeason, seriesParentTitle, warmPacks]);
  const folderPlan = useMemo(() => episodePlan(folderEpisodes), [folderEpisodes]);
  const folderPending = useEpisodePlan(folderPlan, vaultReady && !browseMode && !selectedFile, 5000, true);

  const episodeCards = useMemo(() => {
    // The hidden landscape tray needs no card formatting while browsing in PiP.
    if (docked) return [];
    const currentKey = historyKey(playerFile, playerPath) || playerFile?.link || playerFile?.name;
    return Array.from(episodeFiles, ([key, file]) => {
      const {season, episode, title: filenameTitle} = episodeIdentity(file, selectedShowTitle, playerSeason?.seasonNum, playerPath)!;
      const current = key === currentKey;
      const seasonData = playingEpisode && episodeMetadata.season(playingEpisode.show, season);
      const meta = seasonData?.episodes[episode];
      const title = meta?.episodeTitle || filenameTitle;
      const art = titleMeta(file, metadataMap);
      const mi = file.mediaInfo || mediaInfoMap[mediaInfoKey(file)];
      const saved = progressFor(file);
      const runtime = meta?.runtime || file.runtimeMinutes || (mi?.durationSec || saved.duration) / 60;
      const tags = episodeTrayTags(season, episode, meta?.airDate || file.airDate, runtime);
      return {key, season, episode, title, tags, quality: fileTrayQuality(file, mediaInfoMap), image: meta?.stillUrl || file.stillUrl,
        fallbackImage: (seasonData || !vaultReady) ? art.backdrop || trayArt || art.poster : undefined, synopsis: meta?.overview || file.overview || file.description,
        current, badge: current ? 'Now Playing' : undefined, progress: progressPercent(saved.seconds, saved.duration)};
    }).sort((a, b) => a.season - b.season || a.episode - b.episode || a.title.localeCompare(b.title));
  }, [docked, episodeFiles, playerFile, playerPath, episodeRevision, selectedShowTitle, playingEpisode, playerSeason, metadataMap, mediaInfoMap, progressFor, trayArt]);

  const chooseTrayCard = (card: TrayCard) => {
    if (card.current) return dismissPanel();
    if (card.key === 'browse-episodes') {
      if (IS_TV) focusById('tray_tab_episodes');
      setTrayTab('episodes');
      return;
    }
    if (card.key === 'up-next') return playNextEpisode();
    const episode = episodeFiles.get(card.key);
    if (episode) {
      playEpisode(episode);
    } else {
      const entry = recommendations?.entries.find(item => item.key === card.key);
      if (entry) studioCard(entry, true).play();
    }
  };

  const chooseTrayRef = useRef(chooseTrayCard);
  React.useLayoutEffect(() => { chooseTrayRef.current = chooseTrayCard; });
  const onChooseTrayCard = useCallback((card: TrayCard) => chooseTrayRef.current(card), []);

  const renderSettings = (canSwitchDvHdr: boolean, settingsScroll?: React.ComponentProps<typeof ScrollView>) => {
    if (activeMenu !== 'settings') return null;
    const {onLayout: onListLayout, ...scroll} = settingsScroll || {};
    const rowStyle = (active: boolean, external = false) => portrait ? styles.compactTrack
      : [styles.menuItem, external && styles.externalOption, active && styles.trackActive];
    const rowLabel = (active: boolean) => [styles.menuItemText, active && styles.chosenText,
      portrait && active && {fontFamily: 'PlusJakartaSans-Bold'}];
    const column = (isAudio: boolean) => {
      const tracks = isAudio ? audioTracks : dvdTracks.length ? [] : textTracks;
      const isSubtitleDisabled = !isExternalSubtitleSelected && (selectedText?.type === 'disabled' || (!selectedText && !textTracks.some(t => t.selected)));
      const externalRows = <>
        {!isAudio && (
          <FocusableButton catalog touchScaleOnly style={rowStyle(isExternalSubtitleSelected, true)} onPress={handlePickSubtitleFile}>
            <Icon name={isExternalSubtitleSelected ? 'check' : 'folder-open'} size={20} color="white" />
            <Text style={portrait ? rowLabel(isExternalSubtitleSelected) : styles.menuItemText} numberOfLines={portrait ? undefined : 1}>
              {externalSubtitle ? `File: ${externalSubtitle.name}` : 'Load External Subtitle (.srt / .vtt)'}
            </Text>
          </FocusableButton>
        )}
        {isAudio && (
          <FocusableButton catalog touchScaleOnly
            style={rowStyle(isExternalAudioSelected, true)}
            onPress={() => {
              setActiveMenu(null);
              setShowAudioBrowserModal(true);
            }}>
            <Icon name={isExternalAudioSelected ? "check" : "folder-open"} size={20} color="white" />
            <Text style={portrait ? rowLabel(isExternalAudioSelected) : styles.menuItemText} numberOfLines={portrait ? undefined : 1}>
              {externalAudio ? `File: ${externalAudio.name}` : 'Load External Audio File'}
            </Text>
          </FocusableButton>
        )}
      </>;
      const rows = <>
        {!portrait && <Text style={styles.trackHeading}>{isAudio ? 'AUDIO' : 'SUBTITLES'}</Text>}
        {!isAudio && pgsHint}
        {!isAudio && (
          <FocusableButton catalog touchScaleOnly style={rowStyle(isSubtitleDisabled)} onPress={() => handleSelectTextTrack({ type: 'disabled' })}>
            <Icon name="check" size={20} color="#FFFFFF" style={{ opacity: isSubtitleDisabled ? 1 : 0 }} />
            <Text style={rowLabel(isSubtitleDisabled)}>Off</Text>
          </FocusableButton>
        )}
        {!isAudio && VideoPlayerManager?.supportsLiveCaptions && (
          <CaptionMenu key={playbackIdentity} Button={FocusableButton} track={captionTrack}
            active={liveSelected ? captionCode : undefined} prompt={selectedText?.captionPrompt}
            disable={() => setSelectedText(DISABLED_TRACK)}
            select={(value, followAudio, rows) => {
              if (activeTrackSession.current !== trackSession) return;
              trackSession.subtitle = true;
              setSelectedText({type: 'live', value, followAudio, rows});
              dismissPanel();
            }} />
        )}
        {!portrait && externalRows}
        {!isAudio && dvdTracks.map((label, index) => (
          <FocusableButton catalog touchScaleOnly key={`dvd-${index}`} style={rowStyle(dvdSelected && selectedText.value === index)}
            onPress={() => handleSelectTextTrack({ type: 'dvd', value: index }, dvdChoices[index], index)}>
            <Icon name="check" size={20} color="#FFFFFF" style={{ opacity: dvdSelected && selectedText.value === index ? 1 : 0 }} />
            <Text style={rowLabel(dvdSelected && selectedText.value === index)}>{label} • DVD Subpicture</Text>
          </FocusableButton>
        ))}
        {tracks.map((track, index) => {
          const indexStr = String(track.index ?? index);
          const info = playerFile?.mediaInfo ?? mediaInfoMap[mediaInfoKey(playerFile)];
          const label = playerTrackLabel(track, index, isAudio, isAudio ? info?.audioTracks : info?.subtitleTracks);
          const selection = isAudio ? selectedAudio : selectedText;
          const useNativeSelection = isBluRayPlayback || !selection;
          const isSelected = useNativeSelection
            ? !!track.selected && (isAudio ? !isExternalAudioSelected : subtitlesActive)
            : selection?.type === 'index' && String(selection.value) === indexStr;
          return (
            <FocusableButton catalog touchScaleOnly
              key={index}
              style={rowStyle(isSelected)}
              onPress={() => {
                if (isAudio) {
                  rememberTrack('audio', track, index);
                  const pendingOther = selectedAudio?.type === 'index' && selectedAudio.value !== indexStr;
                  if (!track.selected || isExternalAudioSelected || pendingOther) setSelectedAudio({type: 'index', value: indexStr});
                  dismissPanel();
                } else handleSelectTextTrack({type: 'index', value: indexStr}, track, index);
              }}>
              <Icon name="check" size={20} color="#FFFFFF" style={{ opacity: isSelected ? 1 : 0 }} />
              <Text style={rowLabel(isSelected)} numberOfLines={portrait ? undefined : 2}>{label}</Text>
              {(track.isDefault || /(?:^|•)\s*default\s*(?:$|•)/i.test(track.title || '')) && <Text style={styles.defaultTrackBadge}>Default</Text>}
            </FocusableButton>
          );
        })}
        {portrait && externalRows}
      </>;
      if (portrait) return rows;
      return <ScrollView style={[{flex: 1, paddingHorizontal: 10}, !isAudio && styles.columnDivider]}
        showsVerticalScrollIndicator={false}>{rows}</ScrollView>;
    };
    const listStyle = portrait ? [styles.settingsList, {paddingBottom: dockInsets.bottom + 24}] : styles.settingsList;
    const changeBoost = (delta: number) => {
      if (delta < 0 && volumeLevel <= 1) return;
      const next = Math.max(1, Math.min(2, Math.round((Math.max(1, volumeLevel) + delta) * 10) / 10));
      volumeRef.set(next);
      setVolumeLevel(next);
      VideoPlayerManager?.setSystemVolume?.(next);
    };
    const stepper = (label: string, value: string, decrease: () => void, increase: () => void) =>
      <View style={styles.adjustRow}><Text style={styles.adjustLabel}>{label}</Text>
        <View style={styles.stepper}>
          <FocusableButton catalog touchScaleOnly accessibilityLabel={'Decrease ' + label} style={styles.adjustBtn} onPress={decrease}><Icon name="remove" size={20} color="white" /></FocusableButton>
          <Text style={styles.adjustValue}>{value}</Text>
          <FocusableButton catalog touchScaleOnly accessibilityLabel={'Increase ' + label} style={styles.adjustBtn} onPress={increase}><Icon name="add" size={20} color="white" /></FocusableButton>
        </View>
      </View>;
    return <FocusLayerContext.Provider value="playerMenu">
      <StudioSettings onListLayout={onListLayout} portrait={portrait} Button={FocusableButton} tab={settingsTab} select={setSettingsTab} closing={closingPanel} closed={finishPanel} dismiss={dismissPanel}>
        {settingsTab === 'tracks' && <View style={{flex: 1, flexDirection: 'row'}}>{column(true)}{column(false)}</View>}
        {(settingsTab === 'audio' || settingsTab === 'subtitles') &&
          <ScrollView {...scroll} key={settingsTab} testID="portrait-tracks" contentContainerStyle={listStyle} showsVerticalScrollIndicator={false}>
            {column(settingsTab === 'audio')}
          </ScrollView>}
        {settingsTab === 'sound' && <ScrollView {...scroll} showsVerticalScrollIndicator={false} contentContainerStyle={listStyle}>
          {canSwitchDvHdr && <FocusableButton catalog style={styles.menuItem} onPress={toggleLiveHdrModeInPlayer}>
            <Text style={styles.menuItemText}>Display format • {activeHdrMode === 'dv' ? 'Dolby Vision' : 'HDR10'}</Text></FocusableButton>}
          {stepper('Sound Boost', Math.round(Math.max(1, volumeLevel) * 100) + '%', () => changeBoost(-0.2), () => changeBoost(0.2))}
          {stepper('Audio Sync', audioDelay.toFixed(2) + 's', () => setAudioDelay(d => d - 0.25), () => setAudioDelay(d => d + 0.25))}
          {stepper('Subtitle Delay', subtitleDelay.toFixed(1) + 's', () => setSubtitleDelay(d => d - 0.5), () => setSubtitleDelay(d => d + 0.5))}
          {stepper('Subtitle Size', subtitleSize + 'sp', () => setSubtitleSize(n => Math.max(10, n - 2)), () => setSubtitleSize(n => Math.min(40, n + 2)))}
        </ScrollView>}
        {settingsTab === 'speed' && <ScrollView {...scroll} showsVerticalScrollIndicator={false} contentContainerStyle={listStyle}>
          {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(rate => <FocusableButton catalog touchScaleOnly key={rate} accessibilityState={{selected: rate === playbackRate}}
            style={rowStyle(rate === playbackRate)} onPress={() => {
              if (rate !== playbackRate && !closingPanel) { onyxHaptics.tick(); setPlaybackRate(rate); }
              dismissPanel();
            }}>
            <SpeedReadout instant={reduceChromeMotion} selected={rate === playbackRate}>
              <Text style={rowLabel(rate === playbackRate)}>{rate === 1 ? '1.0x Normal' : Number.isInteger(rate) ? rate.toFixed(1) + 'x' : rate + 'x'}</Text>
            </SpeedReadout>
          </FocusableButton>)}
        </ScrollView>}
      </StudioSettings>
    </FocusLayerContext.Provider>;
  };

  // 🔥 1. INTERNAL VIDEO PLAYER OVERLAY (Keeps Home & Series FlatLists mounted underneath!) 🔥
  const renderPlayerOverlay = () => {
    if (playMode !== 'resuming' && (!session || playMode !== 'internal')) return null;
    // Preview points at the requested episode throughout the debounce. A docked
    // player must never borrow the artwork of another open Details page.
    const file = previewing?.file ?? playerFile;
    const episode = previewing ? selectedEpisode : playingEpisode || (file === selectedFile ? selectedEpisode : undefined);
    const loading = streamLoading;
    const cover = file && <StreamLoadingCover file={file} episode={episode} loading={loading}
      entryStyle={railEntry && file === committedFile && !docked ? historyPush.cover : undefined}
      reduced={reduceChromeMotion} meta={file._resumeArt ?? (previewing ? inspectedArt : playingArt)}
      parent={episode ? metadataMap[episode.show.title] || (file === selectedFile ? seriesArt : undefined) : undefined}/>;
    const utility = (id: string, label: string, icon: string, press: () => void) =>
      <FocusableButton catalog touchScaleOnly activeScale={0.92} glowBorderRadius={22} focusId={id} accessibilityRole="button" accessibilityLabel={label} style={styles.netflixCircleBtn} onPress={press}>
        <Icon name={icon} size={23} color="white" /></FocusableButton>;
    if (playMode === 'resuming') return <Animated.View testID="stream-start" pointerEvents="box-none"
      style={[styles.playerWrapper, {alignItems: 'center', justifyContent: 'center'}, railEntry && styles.browseRoot,
        launchingInline && {height: bounds.below, bottom: undefined, paddingTop: dockInsets.top, opacity: inlineReveal}]}>
      {cover}
      {launchingInline && <FocusLayerContext.Provider value="player">
        <View style={{position: 'absolute', top: dockInsets.top + 4, left: horizontalGutters.paddingLeft}}>
          {utility('player_back', 'Cancel loading', 'keyboard-arrow-down', cancelPreparation)}
        </View>
      </FocusLayerContext.Provider>}
    </Animated.View>;
    if (!session || playMode !== 'internal') return null;
    const art = playerFile.metadata || metadataMap[playerFile.outerName || playerFile.name];
    const playerInfo = playingInfo!;
    const realMi: RealMediaInfo | undefined = playerFile.mediaInfo ?? mediaInfoMap[mediaInfoKey(playerFile)];
    const effectiveHasDV = realMi ? realMi.hasDV : playerInfo.hasDV;
    const effectiveHasHDR = hasHdr10Base(realMi ?? playerInfo);
    const canSwitchDvHdr = (effectiveHasDV && effectiveHasHDR || hybridMkvUrl === playbackSource.uri) &&
      hdrPlaybackRoute({hasDV: true, hasHDR: true}, hdrCaps).mode === 'choose';

    const busy = loading || isVideoBuffering;
    // The 16:9 inline slot is already wider than tall. Only the measured
    // fullscreen root tells us when Android has actually rotated the window.
    const hudReady = !mainFullscreen || IS_TV || (fullscreenFrame && fullscreenFrame.width > fullscreenFrame.height);
    const hudVisible = (loading || showControls) && !isLocked && (!activeMenu || activeMenu === 'watch');
    const footerPadding = portrait ? 4 : bottomGutters.paddingBottom + trayPeekHeight(viewport.height);
    const footerHeight = captionFooter?.portrait === portrait ? captionFooter.height : (portrait ? 30 : 74);
    const captionBase = docked ? 8 : portrait ? 20 : Math.max(52, playerInsets.bottom + 8);
    let captionBottom = captionBase;
    const trayOverVideo = overlaySubtitles && !portrait && !docked && hudReady && !isLocked &&
      (watchPreview || activeMenu === 'watch');
    if (trayOverVideo) {
      captionBottom = viewport.height - trayGutters.paddingTop + 6;
    } else if (overlaySubtitles && !docked && hudReady && hudVisible && !loading) {
      captionBottom = Math.max(captionBase, footerHeight + footerPadding + (isScrubbing ? 32 : 8));
      // On short landscape screens two lines above the seek bar can cover Play.
      // Use the space between the header and the 68 dp play button when it fits.
      const half = viewport.height / 2;
      const lines = subtitleSize * 2.6 + 6;
      if (!portrait && captionBottom + lines > half - 42 && half - 42 - lines >= Math.max(8, playerInsets.top) + 52) {
        captionBottom = Math.max(captionBottom, half + 42);
      }
    }
    const seekSide = portrait && !loading && seekOverlay.visible ? seekOverlay.position : null;
    const quality = realMi?.resolution || playerInfo.resolution;
    const activeEpisode = playingEpisode && episodeMetadata.season(playingEpisode.show, playingEpisode.season)?.episodes[playingEpisode.episode];
    const captionShow = liveSelected && playingEpisode ? episodeMetadata.series(playingEpisode.show) : undefined;
    const titleDetails = [playerInfo.seasonEpisode, activeEpisode?.episodeTitle,
      (effectiveHasDV || effectiveHasHDR) && (activeHdrMode === 'dv' ? 'Dolby Vision' : 'HDR10')].filter(Boolean).join(' • ');
    const toggleFit = () => {
      resetPlayerZoom(true);
      setResizeMode(previous => previous === 'contain' ? 'cover' : 'contain');
      setFitHint(true);
    };
    const action = (id: string, label: string, icon: string, press: () => void, disabled = false) =>
      <FocusableButton catalog touchScaleOnly disabled={disabled} accessibilityRole="button" accessibilityState={{disabled}} activeScale={0.95} focusId={id} style={[styles.studioAction, disabled && {opacity: 0.4}]} onPress={press}>
        {id === 'player_watch' ? <TrayChevron phase={watchMotion.phase}/> : <Icon name={icon} size={19} color="white" />}<Text style={styles.netflixActionText}>{label}</Text></FocusableButton>;
    return (
      <FocusLayerContext.Provider value="player">
      <AnimationActiveProvider active={true}>
      <View testID="player-root" collapsable={false} pointerEvents="box-none"
        style={[styles.playerWrapper, {backgroundColor: mainFullscreen ? 'black' : 'transparent'}, docked && styles.dockedLayer]}
        onLayout={({nativeEvent: {layout}}) => measurePlayerRoot(layout)}>
        {/* Android's safe-area provider ignores pointerEvents. Measure in a
            touch-disabled sibling so the native provider can't claim the feed. */}
        <View collapsable={false} pointerEvents="none" style={{flex: 1}}>
          <SafeAreaListener onChange={measurePlayerInsets}/>
        </View>
      {/* While docked only the separately sized FloatingControls accept touches. */}
      <Motion.View testID="watch-frame" collapsable={false} pointerEvents={docked || floating.settling ? 'none' : 'box-none'}
        onLayout={({nativeEvent: {layout}}) => { if (!immersive) syncPlayerFrame(layout); }}
        style={[styles.playerWrapper, fullscreenFrame ?? (mainFullscreen && IS_TV ? null :
          {top: dockInsets.top, width: bounds.width, height: bounds.height, bottom: undefined, right: undefined, overflow: 'hidden'}),
          watchFrameStyle, docked && {backgroundColor: '#07080C'}]}>
        <PlayerViewport testID="player-media-viewport"
          style={[styles.videoPlayer, mainFullscreen && {overflow: 'hidden'}]}>
        <Animated.View
          testID="player-picture" collapsable={false}
          pointerEvents="none"
          style={[
            styles.videoPlayer,
            {
              transform: [
                { translateX: videoPanXAnim },
                { translateY: videoPanYAnim },
                { scale: videoScaleAnim },
              ],
            },
          ]}>
        <SessionVideo dockSession={docked ? trackSession : undefined} level={volumeRef} ducked={interruption === 'duck'} externalTrack={externalTrack}
          key={playerInstanceKey}
          nativeID="onyx-caption-player"
          ref={videoRef}
          source={playbackSource}
          style={styles.videoPlayer}
          resizeMode={resizeMode}
          paused={!!previewing || userPaused}
          onAudioBecomingNoisy={() => {
            if (activeTrackSession.current !== trackSession) return;
            setInterruption(null);
            setIsPaused(true);
          }}
          onAudioFocusChanged={({hasAudioFocus, focusChange}: {hasAudioFocus: boolean; focusChange?: number}) => {
            if (activeTrackSession.current !== trackSession) return;
            // Native holds transport during transient loss. Don't feed that pause
            // back as user intent or a headset disconnect could resume on gain.
            if (hasAudioFocus) setInterruption(null);
            else if (focusChange === -3) setInterruption('duck');
            else if (focusChange === -2) setInterruption('pause');
            else { setInterruption(null); setIsPaused(true); }
          }}
          muted={isExternalAudioSelected}
          disableFocus={separateAudioPlayer}
          rate={playbackRate}
          focusable={false}
          progressUpdateInterval={dvdSelected ? 80 : 500}
          onReadyForDisplay={() => {
            if (owner.current === session && activeTrackSession.current === trackSession &&
                awaitingSource.current !== session) setDisplayedPlayer(playbackIdentity);
          }}
          onLoadStart={() => {
            if (activeTrackSession.current !== trackSession) return;
            awaitingSource.current = null;
            setLoadedPlayer(null);
          }}
          onLoad={meta => {
            if (activeTrackSession.current !== trackSession) return;
            awaitingSource.current = null;
            setLoadedPlayer(playbackIdentity);
            handleVideoLoad(meta);
          }}
          onBuffer={(b: any) => {
            if (activeTrackSession.current !== trackSession) return;
            setIsVideoBuffering(!!b?.isBuffering);
          }}
          onAudioTracks={(data: any) => {
            if (activeTrackSession.current !== trackSession) return;
            const list = Array.isArray(data) ? data : data?.audioTracks;
            if (list && list.length) setAudioTracks(list);
          }}
          onTextTracks={(data: any) => {
            if (activeTrackSession.current !== trackSession) return;
            const list = Array.isArray(data) ? data : data?.textTracks;
            if (Array.isArray(list)) setTextTracks(list);
          }}
          onProgress={(p: any) => {
            if (activeTrackSession.current !== trackSession || !Number.isFinite(p.currentTime)) return;
            // Suppress queued pre-seek samples before they can repaint the
            // scrubber, checkpoint history or resync the external audio clock.
            if (trackSession.pendingStart > 0) {
              if (!resumePositionReached(trackSession.pendingStart, p.currentTime)) return;
              trackSession.pendingStart = 0;
              setClockReady(playbackIdentity);
            }
            if (p.currentTime !== currentTimeRef.current) isoProgressAtRef.current = Date.now();
            currentTimeRef.set(p.currentTime);
            if (p.seekableDuration > 0 && durationRef.current <= 0) {
              const effectiveDuration = playbackDuration(playerFile, p.seekableDuration);
              durationRef.set(effectiveDuration);
            }
            const now = Date.now();
            if (hasRestoredResumeRef.current && p.currentTime >= 2 && now - lastCheckpointMs.current >= 12000) {
              lastCheckpointMs.current = now;
              persistPlaybackProgress(playerFile?.name, p.currentTime, durationRef.current);
            }
            if (separateAudioPlayer && !isPaused && !isVideoBuffering && externalAudioRef.current) {
              const expectedAudioTime = Math.max(0, p.currentTime - audioDelay);
              const drift = Math.abs(expectedAudioTime - externalAudioTimeRef.current);
              const now = Date.now();
              if (drift > 0.45 && now - lastAudioSyncMs.current > 2000) {
                externalAudioRef.current.seek(expectedAudioTime);
                externalAudioTimeRef.current = expectedAudioTime;
                lastAudioSyncMs.current = now;
              }
            }
          }}
          onEnd={() => {
            if (activeTrackSession.current === trackSession && !episodePending.current && awaitingSource.current !== session)
              void handleVideoEnd();
          }}
          onError={(err: any) => {
            if (activeTrackSession.current !== trackSession || episodePending.current) return;
            // On a reused native view, an old transport error can already be in
            // the bridge queue before the replacement emits its load-start.
            if (awaitingSource.current === session) {
              const code = String(err?.error?.errorCode ?? '');
              if (/^2?2004$/.test(code) || /BAD_HTTP_STATUS|abort|cancel/i.test([code, err?.error?.errorString, err?.message].join(' '))) return;
            }
            const errDetail = JSON.stringify(err?.error || err || 'Unknown playback error');
            writeDebugLog('EXO_PLAY_ERR', `${playerFile?.name || ''}: ${errDetail}`);
            if (isIsoPlayback) {
              failIsoPlayback(playbackErrorMessage(err, 'The disc could not be played. Reopen it to retry, or check that its audio and video formats are supported.'));
            } else {
              closeInternalPlayer();
              Alert.alert('Playback error', playbackErrorMessage(err, err?.error?.errorString || 'Could not play the stream. Please try again.'));
            }
          }}
          selectedAudioTrack={separateAudioPlayer ? DISABLED_TRACK : selectedAudio}
          subtitleStyle={subtitleStyle}
          selectedTextTrack={subtitlesActive ? selectedText : DISABLED_TRACK}
          shutterColor="transparent"
          viewType={0}
          controls={false}
        />
        </Animated.View>
        </PlayerViewport>

        {separateAudioPlayer && !!externalAudio && (
          <SessionVideo dockSession={docked ? trackSession : undefined} level={volumeRef} ducked={interruption === 'duck'}
            key={externalAudio.uri}
            ref={externalAudioRef}
            source={auxiliarySource}
            paused={isPaused || isVideoBuffering}
            rate={playbackRate}
            focusable={false}
            disableFocus={true}
            onLoad={() => {
              if (activeTrackSession.current !== trackSession) return;
              const target = Math.max(0, currentTimeRef.current - audioDelay);
              externalAudioRef.current?.seek(target);
              externalAudioTimeRef.current = target;
              lastAudioSyncMs.current = Date.now();
            }}
            onProgress={(ap: any) => { if (activeTrackSession.current === trackSession) externalAudioTimeRef.current = ap.currentTime; }}
            style={hiddenAudioStyle}
          />
        )}

        {/* Android RNGH skips a box-none handler if the only child hit is a
            transparent JS responder. Let the fullscreen viewport itself own pans. */}
        <GestureDetector gesture={landscapeSwipe.pan}>
        <View testID="player-overlay-viewport" collapsable={false} pointerEvents={mainFullscreen ? 'auto' : 'box-none'}
          removeClippedSubviews={false} renderToHardwareTextureAndroid={!docked} style={[styles.playerOverlayViewport, !docked && styles.playerOverlayDrawable]}>
        {dvdSelected && englishDvdTrack < 0 && (
          <DvdSubtitleOverlay key={`${dvdPlayerUrl}/${selectedText.value}`} url={dvdPlayerUrl} track={selectedText.value}
            clock={currentTimeRef} delay={subtitleDelay} aspect={dvdAspect} />
        )}

        {overlaySubtitles && <View pointerEvents="none" testID="subtitle-overlay"
          style={[StyleSheet.absoluteFill, trayOverVideo && {zIndex: 2}]}>
          {liveSelected && <LiveCaptionOverlay code={captionCode} external={isExternalAudioSelected}
            context={captionContext(playingArt, playingEpisode && {
              id: playingEpisode.show.tmdbId || captionShow?.id,
              name: captionShow?.name, episodeTitle: activeEpisode?.episodeTitle,
              series: metadataMap[playingEpisode.show.title] || seriesArt,
            })}
            size={subtitleSize} bottom={captionBottom} failure={() => {
              setSelectedText(DISABLED_TRACK);
              Alert.alert('Live captions unavailable', 'Could not process this audio track. Open Subtitles to retry or choose another track.');
            }} />}

          {isExternalSubtitleSelected && parsedExternalCues.length > 0 &&
            <ExternalSubtitle clock={currentTimeRef} cues={parsedExternalCues} delay={subtitleDelay}
              size={subtitleSize} bottom={captionBottom} />}
        </View>}

        {cover}
        {!docked && <LockGestureSurface key={playbackIdentity} viewport={viewport} locked={isLocked && !updateModalOpen}
          enabled={!isLocked && !activeMenu && !watchPreview && !isScrubbing && !updateModalOpen}
          collapseGesture={portrait ? portraitPan : undefined}
          controlsVisible={showControls} panHandlers={playerPanResponder.panHandlers} onLock={lockPlayer}
          onTap={handleZoneTap} showControls={() => setShowControls(true)} selectOrb={down => lockControl.current?.select(down)} />}
        {!docked && hudReady && <Motion.View style={[StyleSheet.absoluteFill, portrait && floating.detailStyle]} pointerEvents="box-none">

        <SeekBurstOverlay {...seekOverlay} portrait={portrait} visible={!loading && seekOverlay.visible}/>

        <StudioHud loading={loading} visible={hudVisible}
          interactive={!activeMenu} trayPhase={watchMotion.phase}>
            <View testID="hud-header" pointerEvents="box-none" style={[styles.netflixTopBar, horizontalGutters, {paddingTop: portrait ? 4 : Math.max(8, playerInsets.top)}]}>
              {utility('player_back', portrait ? 'Collapse player' : 'Back', portrait ? 'keyboard-arrow-down' : 'arrow-back', playerBack)}
              {!loading && !portrait && <View pointerEvents="none" style={styles.studioTitleBox}>
                <Text style={styles.netflixMainTitle} numberOfLines={1}>{playerInfo.seasonEpisode ? playerFile?._discoveryTitle || playerShow || art?.title || playerInfo.cleanTitle : art?.title || playerInfo.cleanTitle}</Text>
                {!!(quality || titleDetails) && <View style={styles.titleMetadataRow}>
                  {!!quality && <Text numberOfLines={1} style={styles.qualityBadge}>{quality}</Text>}
                  {!!titleDetails && <Text numberOfLines={1} style={styles.studioMetadata}>{titleDetails}</Text>}
                </View>}
              </View>}
              {!loading && <View pointerEvents="box-none" style={styles.netflixTopRightRow}>
                {!portrait && !IS_TV && utility('player_pip', 'Picture in picture', 'picture-in-picture-alt', handleEnterPiP)}
                {utility('player_settings', 'Settings', 'settings', () => openPanel(portrait ? 'audio' : 'tracks', 'player_settings'))}
                {portrait ? utility('player_fullscreen', 'Fullscreen', 'fullscreen', expandPortrait)
                  : utility('player_menu_fit', resizeMode === 'contain' ? 'Fit' : 'Zoom', resizeMode === 'contain' ? 'aspect-ratio' : 'crop-free', toggleFit)}
              </View>}
            </View>

            {!loading && <View style={styles.netflixCenterRow} pointerEvents="box-none">
              <FocusableButton catalog touchScaleOnly activeScale={0.92} accessibilityRole="button" accessibilityLabel="Rewind 10 seconds" glowBorderRadius={26} style={styles.netflixSeekCircleBtn} onPress={() => triggerStepSeek(false)}>
                {seekSide !== 'left' && <Icon name="replay-10" size={31} color="white" />}
              </FocusableButton>
              <FocusableButton catalog touchScaleOnly activeScale={0.92} accessibilityRole="button" accessibilityLabel={isPaused ? 'Play' : 'Pause'} glowBorderRadius={34} focusId="player_play_btn" hasTVPreferredFocus={true} onPress={() => {
                const nextPaused = !isPaused;
                setIsPaused(nextPaused);
              }} style={[styles.netflixMainPlayBtn, busy && styles.bufferingPlayButton]}>
                {!busy && <HudPlayGlyph paused={isPaused} reduced={reduceChromeMotion}/>}
              </FocusableButton>
              <FocusableButton catalog touchScaleOnly activeScale={0.92} accessibilityRole="button" accessibilityLabel="Forward 10 seconds" glowBorderRadius={26} style={styles.netflixSeekCircleBtn} onPress={() => triggerStepSeek(true)}>
                {seekSide !== 'right' && <Icon name="forward-10" size={31} color="white" />}
              </FocusableButton>
            </View>}

            {!loading && <View testID="hud-bottom" pointerEvents="box-none" style={[bottomGutters, {paddingBottom: footerPadding}]}
              onLayout={overlaySubtitles ? ({nativeEvent: {layout}}) => {
                const height = layout.height - footerPadding;
                setCaptionFooter(prev => prev?.portrait === portrait && prev.height === height ? prev : {portrait, height});
              } : undefined}>
              {clockReady === playbackIdentity && <PlayerTimeline clock={currentTimeRef} scrubClock={scrubTimeRef} isScrubbing={isScrubbing} duration={durationRef}
                seekbar={watchMotion.seekbar} progressBarRef={progressBarRef} progressBarMetrics={progressBarMetrics} panHandlers={seekbarPanResponder.panHandlers} />}

              {!portrait && <View style={styles.netflixActionRow}>
                <View style={styles.actionGroup}>
                  {action('player_watch', 'Watch Next', 'expand-less', () => openTray('watch'))}
                  {episodeCards.length > 0 && action('player_menu_episodes', 'Episodes', 'video-library', () => openTray('episodes'))}
                </View>
                <View style={styles.actionGroup}>
                  {episodeCards.length > 0 && action('player_next', 'Next Episode', 'skip-next', playNextEpisode, !nextEpisodeFile)}
                </View>
              </View>}
            </View>}
        </StudioHud>
        <PlayerLevelHud sample={levelOsd} meter={landscapeSwipe.meter} leftInset={horizontalGutters.paddingLeft}
          rightInset={horizontalGutters.paddingRight} />
        {isVideoBuffering && !loading && <View testID="buffering-layer" style={styles.playerBufferingOverlay} pointerEvents="none">
          <StudioSpinner centered caption={portrait ? undefined : 'Buffering...'}/>
        </View>}
        {fitHint && !isLocked && <FitHud key={resizeMode} label={resizeMode === 'cover' ? 'Fill Screen' : 'Fit to Screen'} />}
        {!portrait && trayReady && activeMenu !== 'settings' && !isLocked && <FocusLayerContext.Provider value="playerMenu">
          <WatchTray key={playbackIdentity} deferCards={!IS_TV && mainFullscreen && !fullscreenFrame}
            motion={watchMotion} playing={!isPaused && !busy && appInForeground && !updateModalOpen} cards={watchCards} episodes={episodeCards} emptyImage={trayArt} artworkEnabled={artworkEnabled}
            tab={trayTab} selectTab={setTrayTab} open={activeMenu === 'watch'} preview={watchPreview} visible={showControls}
            openPeek={openPeek} closing={closingPanel} close={dismissPanel} closed={finishPanel}
            Button={FocusableButton} gutters={trayGutters} viewport={viewport} choose={onChooseTrayCard} />
        </FocusLayerContext.Provider>}
        {!portrait && renderSettings(canSwitchDvHdr)}
        {!updateModalOpen && <PlayerLock key={'orb-' + playbackIdentity} ref={lockControl} locked={isLocked}
          height={viewport.height} insets={playerInsets} onUnlock={unlockPlayer} />}
        </Motion.View>}
        </View>
        </GestureDetector>
        {portrait && !floating.settling && !loading && <MiniProgress phase={floating.phase} clock={currentTimeRef}
          duration={durationRef} width={bounds.width}/>}
      </Motion.View>
      </View>
      {portrait && <Motion.View pointerEvents="none" style={[styles.portraitSettings, floating.detailStyle,
        {top: 0, left: 0, right: 0, height: dockInsets.top}]}/>}
      {portrait && activeMenu === 'settings' && <>
        <Pressable testID="portrait-scrim" accessibilityRole="button" accessibilityLabel="Dismiss settings"
          style={[StyleSheet.absoluteFill, {zIndex: 156, backgroundColor: 'rgba(0,0,0,0.55)'}]} onPress={dismissPanel}/>
        <PortraitSettingsSheet tab={settingsTab} screenHeight={height} below={bounds.below} left={dockInsets.left}
          right={dockInsets.right} dismiss={dismissPanel}>
          {scroll => renderSettings(canSwitchDvHdr, scroll)}
        </PortraitSettingsSheet>
      </>}
      {(docked || floating.settling) && <FloatingControls motion={floating.controls} clock={currentTimeRef} duration={durationRef}
        paused={isPaused} toggle={toggleDock} close={closeDock}
        expand={floating.settling ? floating.reverseDock : expandDock} Button={FocusableButton}/>}
      </AnimationActiveProvider>
      </FocusLayerContext.Provider>
    );
  };

  const openRelatedDetails = (entry: StudioEntry, file: any, related = false) => {
    if (!file) return;
    const meta = titleMeta(entry.item, metadataMap, entry.series);
    const title = meta.title || parseMediaFilename(entry.item.name, !!entry.item.mimeType?.includes('folder')).cleanTitle;
    const target = {...file, metadata: meta, _fromRelated: related, _detailEntryKey: entry.key, _discoveryTitle: title, _discoverySeries: entry.series,
      _parentPath: file._parentPath || entry.item._parentPath || '/0:/'};
    selectEdition(target, entry.item._versions || [target]);
  };

  // 🔥 2. MOVIE / EPISODE DETAIL OVERLAY (Keeps Catalog FlatLists mounted underneath!) 🔥
  const detailEpisodes = useMemo(() => {
    if (inlineSession) return playerGroups.map(group => group.file);
    if (!selectedEpisode) return playableFolderEpisodes;
    return groupEpisodeVersions(playableFolderEpisodes, selectedEpisode.show.title, activeSeason?.seasonNum,
      currentPath, episodePreferences, mediaInfoMap).map(group => group.file);
  }, [inlineSession, playerGroups, selectedEpisode, playableFolderEpisodes, activeSeason, currentPath, episodePreferences, mediaInfoMap]);
  const nextEpisode = useMemo(() => followingEpisode(selectedFile, detailEpisodes), [selectedFile, detailEpisodes]);
  const openNextEpisode = () => {
    // Multiple presses can arrive before React commits the first preview.
    const pendingFile = episodePending.current?.file;
    const target = inlineSession && pendingFile && pendingFile !== selectedFile
      ? followingEpisode(pendingFile, detailEpisodes) : nextEpisode;
    if (!target || selectedFileRef.current !== committedFile) return;
    navigationHaptics.selection();
    if (target.zipCompression === 'RAR_COMPRESSED') {
      Alert.alert('Compressed RAR', 'This episode cannot be streamed from a compressed RAR archive.');
      return;
    }
    // Catalog taps deliberately dock playback. Next replaces only the visible
    // episode, with no intermediate navigation or change of presentation.
    if (inlineSession) return playEpisode(target, true);
    if (portrait) return;
    setVersionGroup(target._editionGroup || target._versions || [target]);
    openFile(target);
  };
  const openRelatedRef = useRef<(entry: StudioEntry) => void>(() => {});
  React.useLayoutEffect(() => {
    openRelatedRef.current = entry => {
      const series = entry.series || entry.episodes.length || entry.item.type === 'series';
      const file = series ? undefined : detailsTarget(entry);
      if (!series && !file) return;
      posterBridge.source = null;
      if (modeRef.current === 'portrait' && owner.current) {
        fromContinueWatching.current = false;
        floating.dockOverDestination();
        showMode('mini');
      }
      // Replace the route in this press commit. Never play the old route's
      // exit or expose the catalog while the new screen is moving into place.
      resetDetails();
      if (series) {
        openSeriesList(entry, true);
        clearDetailsSelection();
      } else openRelatedDetails(entry, file, true);
    };
  });
  const selectRelated = useCallback((entry: StudioEntry) => openRelatedRef.current(entry), []);
  const renderDetails = () => {
    if (!selectedFile || (!launchingInline && browseMode !== null && browseMode !== 'external')) return null;
    const info = selectedFileInfo!;
    const data = detailData;
    const shared = sharedShow.current?.group === episodeGroup ? sharedShow.current : null;
    const currentMeta = mergeTitleMetadata(data?.summary, detailKnown);
    const meta = shared ? {...currentMeta, title: currentMeta.title || shared.title,
      cast: mergeCast(shared.cast, currentMeta.cast)} : currentMeta;
    const displayYear = meta?.year || info.year || selectedFile._folderYear || '';
    const realMi: RealMediaInfo | undefined = selectedProbe;
    const {seconds: savedSec, duration: knownDuration} = progressFor(selectedFile);
    const totalDur = playbackDuration(selectedFile, realMi?.durationSec || 0, knownDuration);
    const resume = savedSec > 3 && (totalDur <= 0 || savedSec / totalDur < 0.95);
    const itemKey = catalogItemKey(selectedFile);
    const poster = displayArtwork(detailArt?.posterUrl || meta?.poster || shared?.poster, 'poster') || tapPoster || (episodeGroup ? seriesPage?.poster : undefined);
    const {stills, fallback} = detailLandscapes(meta, detailArt, episodeGroup ? undefined : selectedFile, episodeGroup ? undefined : tapPoster);
    const bannerImage = (info.episodeNum > 0 && selectedMeta?.stillUrl) || fallback;
    const episodeStill = episodeGroup && (selectedMeta?.stillUrl || selectedFile.stillUrl);
    const synopsis = realOverview(selectedMeta?.overview) || realOverview(meta.overview) || realOverview(data?.summary?.overview) || (watchingSeries ? seriesPage?.overview : undefined);
    const rating = Number(selectedMeta?.rating) || titleRating(meta);
    const heroHeight = detailHeroHeight(width, height);
    const recorded = downloads.find(d => d.fileName === (selectedFile.innerName || selectedFile.name));
    const dlTask = recorded && recorded.status !== 'missing' ? {...recorded, status: recorded.status} : undefined;
    const inline = inlineLayout;
    const listKey = inlineSession?.listKey ?? selectedFile.name;
    const isFav = !!watchlist[listKey];

    const effectiveResolution = realMi?.resolution || info.resolution;
    const route = selectedHdrRoute;
    const entryBytes = (selectedFile.isZipEntry && Number(selectedFile.size)) || realMi?.totalBytes || Number(selectedFile.size) || 0;
    const vItem = selectedFile;
    const vMi = realMi;
    const vRes = effectiveResolution;
    const probePhase = specProbe?.file === selectedFile ? specProbe?.phase : undefined;
    const specStatus = vMi ? 'ready' : isoInspectionError ? 'unavailable'
      : openingIso || probePhase === 'scanning' ? 'scanning' : vItem.isoPending || probePhase === 'finished' ? 'unavailable' : 'lookup';
    const stickyTitleOpacity = detailScrollY.interpolate({
      inputRange: [heroHeight * 0.6, heroHeight * 0.9],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    });
    const stickyTitleTranslateY = stickyTitleOpacity.interpolate({
      inputRange: [0, 1],
      outputRange: [reduceChromeMotion ? 0 : 5, 0],
      extrapolate: 'clamp',
    });
    const pendingMetadata = !detailResolved?.complete && !isoInspectionError && !!selectedFile.name;
    const detailHeaderTitle = catalogTitle(meta?.title, info.cleanTitle);
    const discKind = selectedFile.videoExtension === 'vob' || /\b(dvd|dvd5|dvd9|dvdrip|video_ts|vob)\b/i.test(selectedFile.name) ? 'dvd' : 'bluray';
    const preparing = playMode === 'resuming' || preparingFile.current?.file === selectedFile;
    const playLabel = isoInspectionError ? 'Retry disc inspection' : resume ? 'Resume' : 'Play';
    const trailerDisabled = !!previewing || !!activeTrailer || trailerState.loading || !trailerState.available;

    const qualityCard = selectedVersionIndex >= 0 && <SelectedVersionCard instant={reduceChromeMotion}
      Button={FocusableButton} options={versionOptions} selectedIndex={selectedVersionIndex} playingIndex={playingIndex}
      open={qualityPicker.visible} show={qualityPicker.show}/>;
    const nextCard = nextEpisode && <StaggeredSection immediate={!!episodeGroup} delayMs={135} style={styles.episodeSection}>
            <FocusableButton catalog touchScaleOnly activeScale={reduceChromeMotion ? 1 : 0.96} focusId="detail_next_ep_btn" style={styles.detailNextEpisode}
              onPress={openNextEpisode}>
              <Icon name="skip-next" size={22} color="#E2CDD4" />
              <Motion.View style={[styles.catalogViewport, episodeText]}>
                <Text style={styles.miTileLabel}>NEXT EPISODE</Text>
                <Text style={styles.detailActionLabel} numberOfLines={1}>
                  {episodeDisplayTitle(nextEpisode.name, episodeForFile(nextEpisode)?.episodeTitle, nextEpisode._seriesSeason || activeSeason?.seasonNum)}
                </Text>
              </Motion.View>
              <Icon name="chevron-right" size={20} color="#AFA6B5" />
            </FocusableButton>
          </StaggeredSection>;
    const showPoster = !!poster || pendingMetadata;
    const badgeWidth = Math.min(styles.detailContent.maxWidth, width) - 2 * styles.detailContent.paddingHorizontal -
      (showPoster ? styles.detailPosterSlot.width + styles.detailHeaderRow.gap : 0);
    const posterContent = <View testID="detail-poster" style={styles.detailPosterThumb}>
      {poster ? <Image resizeMethod={artworkResizeMethod(poster)} source={{uri: poster}} fadeDuration={0} resizeMode="cover" style={styles.detailPosterArt} />
        : <ObsidianShimmer/>}
    </View>;
    const content = <View testID="detail-content" style={[styles.detailContent, inline && {marginTop: 0}]}>
          {!inline && <View testID="detail-header" style={styles.detailHeaderRow}>
            {showPoster && <View style={styles.detailPosterSlot}>
              {episodeGroup || relatedMovieRoute ? posterContent : <PosterAnchor key={detailMountKey} identity={itemKey} bridge={posterBridge}
                reduced={reduceChromeMotion}>
                {posterContent}
              </PosterAnchor>}
            </View>}
            <Motion.View style={[styles.catalogViewport, episodeText]}>
              <Text accessibilityRole="header" style={styles.detailTitle}>{detailHeaderTitle}</Text>
              {!!selectedMeta?.episodeTitle && (
                <Text style={{ color: '#D1D5DB', fontSize: 14, fontWeight: '600', marginTop: 2, marginBottom: 4 }} numberOfLines={2}>
                  {selectedEpisode?.code ? `${selectedEpisode?.code} • ` : ''}{selectedMeta.episodeTitle}
                </Text>
              )}
              <MetadataBadges id="detail-meta-row" initialWidth={badgeWidth} style={styles.detailMetaViewport} Button={FocusableButton} gap={5}
                labels={[...new Set([displayYear && String(displayYear), rating > 0 && '★ ' + rating.toFixed(1), effectiveResolution,
                  ...topChips, info.seasonEpisode].filter((v): v is string => typeof v === 'string' && !!v))]}
                render={label => label === displayYear ? <Text style={styles.detailYearText}>{label}</Text> :
                  <MicroPill label={label} amber={label.startsWith('★')}/>}
                pending={pendingMetadata && <View pointerEvents="none" testID="detail-badge-skeleton" style={styles.detailBadgeSkeleton}/>}/>
            </Motion.View>
          </View>}

          {!inline && qualityCard}

          {isoInspectionError && <View style={styles.discErrorCard}>
            <Icon name="info-outline" size={18} color="#D9DCE4" />
            <Text testID="disc-error-message" numberOfLines={2} accessibilityRole="alert" style={styles.discErrorText}>
              Couldn't load disc details right now. Check your connection and try again.
            </Text>
          </View>}
          <View testID="detail-actions" style={[styles.detailActionButtons, inline && {marginTop: 14}]}>
            {(!inline || !!activeTrailer) && <FocusableButton catalog focusId="detail_play_btn" accessibilityRole="button"
              hasTVPreferredFocus={detailFocusId === 'detail_play_btn'} touchScaleOnly activeScale={reduceChromeMotion ? 1 : 0.96} glowBorderRadius={28}
              disabled={openingIso || (!isoInspectionError && hdrBlocked)}
              style={[styles.primaryPlayButton, openingIso && styles.inspectingButton, !isoInspectionError && hdrBlocked && styles.detailDisabled]}
              onPress={() => {
                navigationHaptics.impactLight();
                if (isoInspectionError) retryInspection.current?.();
                else handlePlayInAppPress(selectedFile);
              }}>
              {openingIso ? (/\.(zip|rar)$/i.test(selectedFile.name) ? <StudioSpinner caption="Opening archive..." /> :
                <DiscInspectLoader discType={discKind} />) : <>
                <View style={{width: 24, height: 24}}>
                  {preparing ? <ActivityIndicator size="small" color="#151319"/> :
                    <Icon name={isoInspectionError ? 'refresh' : 'play-arrow'} size={24} color="#151319" />}
                </View>
                <Text style={styles.primaryPlayButtonText}>{playLabel}</Text>
                {resume && !isoInspectionError && <Text style={styles.playRemaining}>{formatRemainingLabel(savedSec, totalDur)}</Text>}
              </>}
            </FocusableButton>}
            {!inline && !openingIso && !isoInspectionError && !!route.notice &&
              <Text style={{color: hdrBlocked ? '#FCA5A5' : '#B5BECA', fontSize: 13}}>{route.notice}</Text>}
            <View testID="detail-action-row" style={styles.detailActionRow}>
              <FocusableButton catalog focusId="detail_trailer_btn" accessibilityRole="button" disabled={trailerDisabled}
                accessibilityLabel={trailerState.loading ? 'Checking trailer' : trailerDisabled ? 'Trailer unavailable' :
                  ['Play trailer', trailerState.bestQuality].filter(Boolean).join(', ')}
                glowBorderRadius={18} style={[styles.detailActionPill, trailerDisabled && styles.detailDisabled]}
                onPress={() => {
                  if (trailerState.available && trailerState.cacheKey && SecurityVault?.playYoutubeTrailer) {
                    stopIntroSound();
                    cancelExternal();
                    fromContinueWatching.current = false;
                    preparingFile.current = null;
                    closeInternalPlayer();
                    if (IS_TV) {
                      SecurityVault.playYoutubeTrailer(trailerState.cacheKey, trailerState.title);
                    } else {
                      setTrailer({file: selectedFile, cacheKey: trailerState.cacheKey,
                        title: trailerState.title, fullscreen: false});
                    }
                  }
                }}>
                <Icon name="movie" size={18} color="#EEEAF0" />
                <Text style={styles.detailActionLabel}>Trailer</Text>
              </FocusableButton>
              <OnyxDownloadButton key={'download:' + (selectedFile.innerName || selectedFile.name)} Button={FocusableButton} buttonId="detail_dl_btn"
                task={dlTask} disabled={!dlTask && !!selectedFile.isoPending} onPress={() => {
                  if (recorded?.status === 'missing' && selectedFile._localDownload) void restartDownload(recorded.id);
                  else if (!dlTask) handleStartDownload(selectedFile);
                  else if (dlTask.status === 'completed') setActiveTab({fromDetail: selectedFile});
                  else { closeDetails(); setActiveTab('downloads'); }
                }}/>
              <OnyxHeartButton key={'list:' + selectedFile.name} Button={FocusableButton} buttonId={watchingSeries ? 'series_fav_btn' : 'detail_fav_btn'}
                saved={isFav} onToggle={() => toggleWatchlist(listKey)}/>
              <FocusableButton catalog touchScaleOnly activeScale={reduceChromeMotion ? 1 : 0.96} focusId="detail_ext_btn" accessibilityRole="button" accessibilityLabel="External Player"
                hasTVPreferredFocus={detailFocusId === 'detail_ext_btn'} disabled={!!selectedFile.isoPending}
                glowBorderRadius={18} style={[styles.detailActionPill, selectedFile.isoPending && styles.detailDisabled]}
                onPress={() => { navigationHaptics.selection(); setTrailer(null); openInExternalPlayer(selectedFile); }}>
                <Icon name="open-in-new" size={18} color="#EEEAF0" />
                <Text style={styles.detailActionLabel}>External</Text>
              </FocusableButton>
            </View>
            {!!dlTask && dlTask.status !== 'completed' && <Text style={styles.detailDownloadStatus}>
              {dlTask.status} • {formatBytes(dlTask.downloadedBytes)} / {formatBytes(dlTask.totalBytes)}
              {dlTask.status === 'downloading' ? ' • ' + formatBytes(dlTask.speedBytesPerSec) + '/s' : ''}
            </Text>}
          </View>

          {synopsis ? <DetailSynopsis key={synopsis} text={synopsis} reserve={!inline}/> :
            !inline && pendingMetadata && <View testID="synopsis-loading" pointerEvents="none"
              style={{marginTop: 16, minHeight: synopsisLine * 3 * fontScale + synopsisToggleHeight, gap: 10}}>
              <ShimmerBlock style={{height: 13}}/>
              <ShimmerBlock style={{height: 13, width: '72%'}}/>
            </View>}
          {nextCard}
          {inline && qualityCard}
          <Text accessibilityRole="header" style={[styles.versionHeading, {marginTop: 20}]}>MEDIAINFO</Text>
          <FocusableButton catalog touchScaleOnly activeScale={reduceChromeMotion ? 1 : 0.96} focusId="detail_specs_btn"
            accessibilityRole="button" accessibilityLabel="Technical specs" onPress={specsPicker.show} style={styles.specStrip}>
            <Text numberOfLines={1} style={styles.specSummary}>{[
              vRes, metrics.mbps > 0 && metrics.label,
              [vMi?.audioTracks?.[0]?.codec, vMi?.audioTracks?.[0]?.channels].filter(Boolean).join(' '),
              entryBytes > 0 && formatBytes(entryBytes),
            ].filter(Boolean).join(' • ') || (specStatus === 'scanning' ? 'Scanning streams...' : 'Technical information')}</Text>
            <Text style={styles.specLink}>Full Specs</Text><Icon name="chevron-right" size={18} color="white" />
          </FocusableButton>
          <DeferredDetailDiscovery key={detailMountKey} afterFlight={tappedCard?.launch?.ready} staged={docked} inline={launchingInline || !!inlineSession} loading={pendingMetadata} file={selectedFile} meta={meta} library={library} metadata={metadataMap}
            data={data} Button={FocusableButton} open={selectRelated}>
            {!watchingSeries && <DetailAbout meta={meta} data={data} />}
          </DeferredDetailDiscovery>
        </View>;

    const backdrop = <DetailBackdrops key={episodeGroup || selectedFile._detailEntryKey || selectedFile.outerName || selectedFile.name}
      episodePreview={episodeThumb} poster={episodeGroup ? tapPoster || poster : undefined}
      stills={episodeStill ? [episodeStill] : stills} episode={!!episodeGroup} fallback={bannerImage || undefined} active={detailActive}
      height={heroHeight} scrollY={detailScrollY} reduced={reduceChromeMotion} Button={FocusableButton}>
      {episodeGroup && <ObsidianShimmer hero sweep={detailActive && trailerState.loading}/>}
    </DetailBackdrops>;

    // Series uses this same content as its FlatList header, keeping one vertical scroller.
    const overlay = (
      <FocusLayerContext.Provider value="detail">
      <AnimationActiveProvider active={true}>
      {!watchingSeries && <CatalogArtMotion active={detailActive}>
      {/* The route stays full-bleed and opaque while the player takes the top
          slot. Only the content fades, so a late surface cannot expose Home. */}
      <Motion.View testID="watch-details" collapsable={false}
        style={[styles.detailScreen, activeTrailer ? {top: bounds.below} :
          inline && {paddingTop: bounds.below, backgroundColor: '#0B0D12'}, railEntry && styles.browseRoot,
          detailRoute ? [styles.browseRoot, detailMotion.screen] : inlineSession ? detailsOpacity : movieExit]}
        pointerEvents={downloadsOverDetail || launchingInline ? 'none' : 'box-none'}
        importantForAccessibility={downloadsOverDetail ? 'no-hide-descendants' : 'auto'}>
        <Motion.View pointerEvents="box-none" testID={railEntry ? 'history-entry-details' : undefined}
          style={[styles.catalogViewport, railEntry && historyPush.details]}>
        <Animated.ScrollView
          key={detailMountKey} ref={detailScroll} testID="detail-scroll"
          focusable={false}
          style={{flex: 1, opacity: inlineReveal}}
          contentContainerStyle={{paddingBottom: IS_TV ? 40 : Math.max(40, dockInsets.bottom + 16) + miniClearance}}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: detailScrollY } } }],
            { useNativeDriver: true },
          )}>
        {!inline && <StaggeredSection immediate={!!detailRoute || !!poster || reduceChromeMotion} style={[styles.detailHero, {height: heroHeight}]}>
          <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, {
            transform: [{translateY: detailScrollY.interpolate({inputRange: [0, heroHeight],
              outputRange: [0, heroHeight * 0.32], extrapolate: 'clamp'})}],
            opacity: detailScrollY.interpolate({inputRange: [0, heroHeight], outputRange: [1, 0.55], extrapolate: 'clamp'}),
          }]}>
            {backdrop}
          </Animated.View>
          <View pointerEvents="none" style={styles.detailHeroShade} />
        </StaggeredSection>}

        {content}
        </Animated.ScrollView>
        {!inline && <View style={styles.detailStickyBar} pointerEvents="box-none">
          <DetailHeaderGlass scrollY={detailScrollY}/>
          <View style={styles.detailStickyRow} pointerEvents="box-none">
            <FocusableButton catalog accessibilityRole="button" accessibilityLabel="Back" focusId="detail_back_btn" style={styles.detailStickyBackBtn} onPress={dismissDetails}>
              <Icon name="arrow-back" size={22} color="white" />
            </FocusableButton>
            <Animated.Text
              numberOfLines={1}
              style={[
                styles.detailStickyTitle,
                { opacity: stickyTitleOpacity, transform: [{ translateY: stickyTitleTranslateY }] },
              ]}>
              {detailHeaderTitle}
            </Animated.Text>
          </View>
        </View>}
        </Motion.View>
      </Motion.View>
      </CatalogArtMotion>}
      {specsPicker.visible && <FocusLayerContext.Provider value="specs">
            <MediaSpecsCard instant={reduceChromeMotion} key={vItem.name} filename={vItem.name} control={specsPicker}
              closeButton={<FocusableButton catalog focusId="specs_close" accessibilityRole="button" accessibilityLabel="Close specs" hasTVPreferredFocus
                onPress={specsPicker.close} style={styles.specClose}><Icon name="close" size={19} color="white" /></FocusableButton>}
              title={qualityVersions.length > 1 ? `MEDIAINFO • ${getVersionTag(vItem.name).toUpperCase()}` : 'MEDIAINFO TECHNICAL SPECS'}
              status={specStatus}>
              {tracksReady => {
                if (!vMi) return null;
                const summary = specTracks?.audio[specTracks.preferred];
                return <View style={{gap: 12, marginTop: 10}}>
                  <SpecTiles {...{vMi, vItem, vRes, metrics, entryBytes, totalDur}} />
                  {tracksReady ? <SpecReveal instant={reduceChromeMotion}>
                    <AudioSpecRows vMi={vMi} specTracks={specTracks}/>
                    <SubtitleSpecRows vMi={vMi} specTracks={specTracks}/>
                  </SpecReveal> : <>
                    {!!summary && <View testID="spec-audio-summary" style={styles.miSpecRow}>
                      <Text style={specStyles.label}>AUDIO ({vMi.audioTracks?.length})</Text>
                      <Text style={styles.miAudioPillText}>{summary}</Text>
                    </View>}
                    {!!vMi.subtitleTracks?.length && <View style={styles.miSpecRow}>
                      <Text style={specStyles.label}>SUBTITLES ({vMi.subtitleTracks.length})</Text>
                      <View style={styles.detailBadgeSkeleton}/>
                    </View>}
                  </>}
                </View>;
              }}
            </MediaSpecsCard>
      </FocusLayerContext.Provider>}
      </AnimationActiveProvider>
      </FocusLayerContext.Provider>
    );
    return {content, overlay};
  };

  // 🔥 3. DOWNLOADS TAB OVERLAY 🔥
  const playDownload = async (item: DownloadItem, external: boolean, detailsOnly = false) => {
    cancelExternal();
    const ticket = externalRequest.current;
    const present = item.filePath && await checkDownload(item.filePath);
    if (ticket !== externalRequest.current) return;
    if (!item.filePath || !present) {
      ToastAndroid.show(deletedMessage, ToastAndroid.SHORT);
      return;
    }
    if (downloadViewRef.current !== true) return; // Back can win a slow provider lookup.
    const file = {name: item.fileName, _localDownload: true,
      ...(item.filePath.startsWith('content://') ? {link: item.filePath} : {localPath: item.filePath})};
    if (external) return openInExternalPlayer(file);
    setVersionGroup([file]);
    openFile(file);
    if (!detailsOnly) handlePlayInAppPress(file);
  };

  const renderDownloadsOverlay = () => {
    if (activeTab === 'catalog') return null;
    return (
      <FocusLayerContext.Provider value="downloads">
      <View style={[styles.downloadsOverlayScreen, downloadsOverDetail && {zIndex: 51}]}>
        <View style={styles.topHeaderBar}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <FocusableButton catalog accessibilityLabel={downloadsOverDetail ? 'Back to details' : 'Back to catalog'} focusId="dl_back_btn" style={styles.headerIconBtn} onPress={() => { cancelExternal(); setActiveTab('catalog'); }}>
              <Icon name="arrow-back" size={22} color="white" />
            </FocusableButton>
            <Text style={styles.headerTitle}>Downloads</Text>
          </View>
          <FocusableButton catalog accessibilityRole="button" focusId="dl_folder" glowBorderRadius={18} style={styles.storageHintPill} onPress={handleOpenDownloadFolder}>
            <Icon name="folder-open" size={16} color="#DED8E2" />
            <Text style={styles.storageHintText}>Open folder</Text>
          </FocusableButton>
        </View>

        {downloads.length === 0 ? (
          <View style={styles.emptyDownloadsBox}>
            <Icon name="cloud-download" size={56} color="#3A4454" />
            <Text style={styles.emptyDownloadsTitle}>No Downloads Yet</Text>
            <Text style={styles.emptyDownloadsSub}>
              Watch downloaded movies offline in Onyx, or open the folder to play them in another app.
            </Text>
          </View>
        ) : (
          <FlatList
            data={downloads}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={5}
            removeClippedSubviews={true}
            scrollEventThrottle={16}
            contentContainerStyle={{padding: 14, paddingBottom: IS_TV ? 40 : Math.max(40, dockInsets.bottom + 16)}}
            keyExtractor={item => item.id}
            renderItem={({ item, index }) => {
              const isRunning = item.status === 'downloading';
              const isDone = item.status === 'completed';
              const missing = item.status === 'missing';
              const info = parseMediaFilename(item.fileName, false);
              const meta = metadataMap[item.fileName];
              const title = catalogTitle(meta?.title, item.title && item.title !== item.fileName
                ? parseMediaFilename(item.title).cleanTitle : info.cleanTitle);
              const subtitle = info.episodeNum > 0
                ? episodeDisplayTitle(item.fileName, episodeForFile({name: item.fileName})?.episodeTitle, info.seasonNum || 1, info.episodeNum)
                : [meta?.year || info.year, info.resolution, ...info.badges].filter(Boolean).join(' • ');
              const poster = displayArtwork(item.poster || meta?.poster, 'poster');
              const tint = displayArtwork(meta?.backdrop || poster, 'thumbnail');
              return (
                <View style={styles.dlItemCard}>
                  {!!tint && <View pointerEvents="none" style={styles.dlArtTint}>
                    <Image resizeMethod={artworkResizeMethod(tint)} source={{uri: tint}} resizeMode="cover" style={styles.fillArt} />
                  </View>}
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    {poster ? (
                      <FadeInPoster source={{uri: poster}} style={styles.dlPosterThumb} resizeMode="cover" />
                    ) : (
                      <View style={styles.dlPosterFallback}><Icon name="movie" size={24} color="#ABA1AF" /></View>
                    )}
                    <View style={{flex: 1, justifyContent: 'center', gap: 5}}>
                      <Text style={styles.dlItemTitle} numberOfLines={2}>{title}</Text>
                      {!!subtitle && <Text style={styles.dlItemFile} numberOfLines={2}>{subtitle}</Text>}
                      {missing ? <Text style={styles.dlMissing}>File deleted from device</Text> : <>
                        <DownloadProgress percent={item.progress} running={isRunning && !browseMode && !selectedFile} />
                        <View style={styles.dlStatsRow}>
                          <Text style={styles.dlStatsText}>
                            {formatBytes(item.downloadedBytes)} / {formatBytes(item.totalBytes)} • {item.progress.toFixed(1)}%
                          </Text>
                          {isRunning ? <View style={styles.dlSpeedPill}>
                            <Icon name="speed" size={13} color="#AFD6C9" />
                            <Text style={styles.dlSpeedText}>{formatBytes(item.speedBytesPerSec)}/s</Text>
                          </View> : <Text style={styles.dlStatsText}>{item.status.toUpperCase()}</Text>}
                        </View>
                      </>}
                    </View>
                  </View>
                  <View style={styles.dlActionsRow}>
                    {missing ? (
                      <>
                        <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19}
                          focusId={`dl_item_${index}`} style={styles.dlPrimaryBtn}
                          onPress={() => restartDownload(item.id)}>
                          <Icon name="file-download" size={18} color="white" />
                          <Text style={styles.dlBtnText}>Re-download</Text>
                        </FocusableButton>
                        <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19}
                          style={styles.dlSecondaryBtn} onPress={() => DownloadEngine.removeMissingDownload(item.id)}>
                          <Icon name="delete-outline" size={17} color="#DDADB5" />
                          <Text style={styles.dlBtnText}>Remove</Text>
                        </FocusableButton>
                      </>
                    ) : isDone ? (
                      <>
                        <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19} focusId={`dl_item_${index}`} style={styles.dlPrimaryBtn} onPress={() => playDownload(item, false)}>
                          <Icon name="play-arrow" size={20} color="white" />
                          <Text style={styles.dlBtnText}>Play in App</Text>
                        </FocusableButton>
                        <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19} style={styles.dlSecondaryBtn} onPress={() => playDownload(item, true)}>
                          <Icon name="open-in-new" size={18} color="white" />
                          <Text style={styles.dlBtnText}>External Player</Text>
                        </FocusableButton>
                      </>
                    ) : isRunning ? (
                      <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19} focusId={`dl_item_${index}`} style={styles.dlSecondaryBtn} onPress={() => DownloadEngine?.pauseDownload(item.id)}>
                        <Icon name="pause" size={18} color="white" />
                        <Text style={styles.dlBtnText}>Pause</Text>
                      </FocusableButton>
                    ) : (
                      <FocusableButton catalog accessibilityRole="button" activeScale={0.97} glowBorderRadius={19} focusId={`dl_item_${index}`} style={styles.dlPrimaryBtn} onPress={() => DownloadEngine?.resumeDownload(item.id)}>
                        <Icon name="play-arrow" size={18} color="white" />
                        <Text style={styles.dlBtnText}>Resume</Text>
                      </FocusableButton>
                    )}
                    {!missing && <FocusableButton catalog accessibilityRole="button" accessibilityLabel={'Delete download: ' + title}
                      activeScale={0.97} glowBorderRadius={19} style={styles.dlDeleteBtn} onPress={() => DownloadEngine?.deleteDownload(item.id)}>
                      <Icon name="delete-outline" size={17} color="#DDADB5" />
                    </FocusableButton>}
                  </View>
                </View>
              );
            }}
          />
        )}
      </View>
      </FocusLayerContext.Provider>
    );
  };

  // 🔥 4. POSTER CATALOG HOME + SERIES OVERLAY SCREEN 🔥
  const downloadBadgeCount = downloads.filter(d => d.status !== 'missing').length;
  const activeDownloadsCount = downloads.filter(d => d.status === 'downloading').length;

  const backFromFolder = useRef(goBack);
  const closeCollection = useCallback(() => backFromFolder.current(), []);
  const handlePressRef = useRef<(it: any) => void>(() => {});
  handlePressRef.current = handlePress;
  const collectionTarget = useRef<(movie: CollectionMovie) => void>(() => {});
  collectionTarget.current = movie => {
    if (movie.progress > 0 && movie.progress < 95) {
      if (movie.historyRow && movie.historyRow.mediaType !== 'direct') {
        void resumeFromHistory(movie.historyRow);
        return;
      }
      selectEdition(movie.resumeEdition || movie.file, movie.file._versions || [movie.file]);
    } else handlePress(movie.file);
  };
  const startCollection = useCallback((movie: CollectionMovie) => collectionTarget.current(movie), []);
  const onCatalogCardPress = useCallback((it: any) => handlePressRef.current(it), []);
  const openSeriesEpisode = useCallback((file: any, uri?: string) => {
    episodePreview.current = uri ? {uri, keys: [file, ...(file._editionGroup || file._versions || [])].map(catalogItemKey)} : null;
    onCatalogCardPress(file);
  }, [onCatalogCardPress]);
  const playCatalogItem = (item: any) => {
    if (expandPlaying(item)) return;
    const versions = item._episodeScope ? item._editionGroup || [item] : item._versions?.length ? item._versions : [item];
    const file = item._episodeScope ? item : versions.find((v: any) => progressFor(v).seconds > 0) || versions[0];
    if (!canPlayFromCatalog(file)) {
      handlePress(item);
    } else {
      selectEdition(file, versions, true);
    }
  };
  const playFromCard = useRef(playCatalogItem);
  playFromCard.current = playCatalogItem;
  const onPlayCatalogCard = useCallback((item: any) => playFromCard.current(item), []);
  const onRecordCatalogFocus = useCallback((isFolderCard: boolean, cardFocusId: string) => {
    if (isFolderCard) lastFolderCardIdRef.current = cardFocusId;
    else lastHomeCardIdRef.current = cardFocusId;
  }, []);
  const [listWidth, setListWidth] = useState(0);
  const [headerHeight, setHeaderHeight] = useState<number>();
  const measureList = useCallback((e: LayoutChangeEvent) => setListWidth(e.nativeEvent.layout.width), []);
  const measureHeader = useCallback((e: LayoutChangeEvent) => setHeaderHeight(e.nativeEvent.layout.height), []);
  const rowMetrics = catalogRowMetrics(listWidth || width, numColumns, fontScale);
  const coveredFeed = !!selectedFile || isInsideFolder || immersive || portrait || playMode === 'resuming';
  React.useLayoutEffect(() => {
    if (IS_TV) return;
    // Reconcile a removed Drive item while the feed is still covered.
    if (coveredFeed && home.files !== homeFiles && homeFiles.length) homeViewport.release();
    homeViewport.reconcile(coveredFeed, {items: homeDisplayedFiles, key: catalogItemKey,
      header: headerHeight ?? 0, row: rowMetrics.row, columns: numColumns});
  }, [coveredFeed, homeDisplayedFiles, home.files, homeFiles, numColumns, headerHeight, rowMetrics.row,
    homeViewport.reconcile, homeViewport.release]);
  const homeRowLayout = useCallback((_: ArrayLike<any> | null | undefined, index: number) => ({
    length: rowMetrics.row, offset: (headerHeight || 0) + index * rowMetrics.row, index,
  }), [headerHeight, rowMetrics.row]);
  // Mixed folders can contain both 2:3 posters and 16:9 episodes. Let RN measure those grids.
  const episodeGrid = useMemo(() => folderCatalog.length > 0 && folderCatalog.every(entry =>
    !entry.item.mimeType?.includes('folder') && !entry.isSeriesItem && entry.info.episodeNum > 0), [folderCatalog]);
  const folderRowLayout = useCallback((_: ArrayLike<any> | null | undefined, index: number) => ({
    length: rowMetrics.episodeRow, offset: index * rowMetrics.episodeRow, index,
  }), [rowMetrics.episodeRow]);
  const selectCurrentCard = (rendered: any, inFolder: boolean, play: boolean, anchor?: CardAnchor) => {
    if (searchOpen) Keyboard.dismiss();
    let item = rendered;
    if (!inFolder && !gridIsCurrent) {
      item = resolveCatalogCard(rendered, currentHomeItems, '/0:/');
    } else if (inFolder && (folder.files !== folderFiles || folder.folderClassifications !== folderClassifications || folder.metadataMap !== identities)) {
      const current = processCatalogItems({rawList: folderFiles, folderClassifications, metadataMap: identities,
        isEpFolder: seasonFolders.length > 0 || (folderFiles.length > 1 && folderFiles.every(f => parseMediaFilename(f.name).episodeNum > 0)),
        searchQuery: '', activeCategory: 'all', sortBy: 'newest', getFolderPath: folderPathForItem});
      item = resolveCatalogCard(rendered, current, currentPath);
    }
    const handoff = posterBridge.interrupt();
    // Without a measured source there is no return flight to own Back.
    posterBridge.source = !play && anchor && ((anchor.uri && anchor.rect) || handoff) && item
      ? {...anchor, handoff, keys: [rendered, item, ...(item._versions || [])].map(catalogItemKey)} : null;
    (play ? onPlayCatalogCard : onCatalogCardPress)(item);
  };
  const currentSelection = useRef(selectCurrentCard);
  React.useLayoutEffect(() => { currentSelection.current = selectCurrentCard; });
  const selectCard = useCallback((rendered: any, inFolder: boolean, play: boolean, anchor?: CardAnchor) =>
    currentSelection.current(rendered, inFolder, play, anchor), []);

  const episodeForFile = (file: any) => {
    const ep = describeEpisode(file, seriesParentTitle, activeSeason?.seasonNum, currentPath);
    return ep && episodeMetadata.season(ep.show, ep.season)?.episodes[ep.episode];
  };
  // Archive entry URLs live only for this visit. Retain browsed seasons for the
  // series-wide CTA without writing temporary proxy URLs into the directory cache.
  const browsedSeasons = useMemo(() => new Map<string, any[]>(), [seriesPath]);
  React.useLayoutEffect(() => {
    if (inSeries && activeSeason?.path === currentPath && !folderLoading && folderFiles.length) {
      browsedSeasons.set(currentPath, folderFiles);
    }
  }, [inSeries, activeSeason, currentPath, folderLoading, folderFiles, browsedSeasons]);
  const seriesPage = useMemo(() => {
    if (!inSeries) return null;
    const badges = seriesOrigin?.path === seriesPath ? seriesOrigin : undefined;
    const rootFile = seriesRoot?.file;
    const parentMeta = seriesRoot?.meta || {};
    const hint = folderHint;
    const ids = folderEpisodes;
    const episodeShow = ids.find(ep => ep)?.show;
    const identity = {...episodeShow, title: episodeShow?.title || hint, year: seriesRoot?.year || episodeShow?.year,
      tmdbId: seriesRoot?.id || episodeShow?.tmdbId};
    const show = episodeMetadata.series(identity);
    const title = show?.name || parentMeta.title || identity.title;
    const seriesId = show?.id || identity.tmdbId;
    const {landscape, backdrop: headerBackdrop} = seriesHeaderArtwork(parentMeta, show, seriesId, badges?.item || rootFile);
    const backdrop = show?.backdrop_path || parentMeta.backdrop;
    const episodes: SeriesEpisodeRow[] = [];
    const otherFiles = folderFiles.filter((_, i) => !ids[i]);
    const groups = groupEpisodeVersions(folderFiles, hint, activeSeason?.seasonNum, currentPath,
      episodePreferences, mediaInfoMap, ids);
    const profiles = seasonProfiles(groups, mediaInfoMap);
    const choices = new Map<number, {files: any[]; options: ReturnType<typeof versionOption>[]; selectedIndex: number}>();
    for (const [number, files] of profiles) {
      const preferred = episodePreferences[files[0]._episodeScope];
      const selectedIndex = Math.max(0, files.findIndex(file => file._episodeProfile === preferred));
      choices.set(number, {files, selectedIndex, options: files.map((file, i) => versionOption(file, i))});
    }
    const options = new Map<string, SeriesSeason>();
    const formatBySeason = new Map<number, string[]>();
    for (const {file, versions} of groups) {
      const ep = describeEpisode(file, hint, activeSeason?.seasonNum, currentPath)!;
      const season = episodeMetadata.season(ep.show, ep.season);
      const meta = season?.episodes[ep.episode];
      const key = historyKey(file, currentPath) || catalogItemKey(file);
      const saved = progressFor(file);
      const historyRow = episodeHistory(versions, currentPath);
      const probe = file.mediaInfo || mediaInfoMap[mediaInfoKey(file)];
      const pending = !season && folderPending;
      const audio = probe?.audioTracks?.[0];
      const hdr = probe?.hasHDR10Plus ? 'HDR10+' : probe?.hasHDR10 ? 'HDR10' : probe?.hasHDR ? 'HDR' : '';
      const choice = choices.get(ep.season);
      const fileSpecs = parseSeasonFolderSpecs([file.name, !choice && activeSeason?.folderName, file.outerName,
        probe?.hasDV && 'DV', hdr, audio?.codec, audio?.channels, probe?.hasAtmos && 'Atmos'].filter(Boolean).join(' '));
      const res = fileTrayQuality(file, mediaInfoMap);
      const quality = res || fileSpecs.find(tag => /^(?:4K|\d+p|DV|HDR(?:10\+?)?)$/.test(tag)) ||
        (probe?.hasDV ? 'DV' : probe?.hasHDR ? 'HDR' : undefined);
      if (!formatBySeason.has(ep.season) || (choice && versions.includes(choice.files[choice.selectedIndex]))) {
        const codec = /\b(?:hevc|[hx][. ]?265)\b/i.test(probe?.videoCodec || file.name) ? 'HEVC' :
          /\b(?:avc|[hx][. ]?264)\b/i.test(probe?.videoCodec || file.name) ? 'AVC' : '';
        formatBySeason.set(ep.season, [...new Set([quality, ...fileSpecs, codec].filter((tag): tag is string => !!tag))]);
      }
      const child = file.metadata || metadataMap[file.name];
      const unrelated = child?.mediaType === 'movie' || (seriesId && child?.tmdbId && child.tmdbId !== seriesId);
      episodes.push({file, versions, key, season: ep.season, episode: ep.episode, title: meta?.episodeTitle || ep.title,
        quality,
        runtime: Math.max(0, Math.round((probe?.durationSec || 0) / 60 || file.runtimeMinutes || meta?.runtime || saved.duration / 60 || 0)),
        image: meta?.stillUrl || (unrelated ? undefined : file.stillUrl) || (!pending ? backdrop || (unrelated ? undefined : child?.backdrop) : undefined),
        pending, progress: historyRow ? historyRow.deleted ? 0 : historyRow.progressPct : progressPercent(saved.seconds, saved.duration)});
    }
    // The primary action belongs to the whole show, even while browsing another season.
    const otherSeasons: any[] = [];
    const add = (file: any, parent: string, number?: number) => {
      const ep = describeEpisode(file, hint, number, parent);
      if (!ep) return;
      if (!formatBySeason.has(ep.season)) {
        const tags = parseSeasonFolderSpecs(file.name);
        if (tags.length) formatBySeason.set(ep.season, tags);
      }
      otherSeasons.push({...file, _parentPath: file._parentPath || parent, _seriesSeason: ep.season});
    };
    for (const file of seriesIndex?.episodes || []) {
      if (file._parentPath !== currentPath) add(file, file._parentPath || seriesPath, file._seriesSeason);
    }
    const first = seriesViews.get(directoryKey(seriesPath));
    for (const option of seasonFolders) {
      if (option.path === currentPath) continue;
      const cached = seriesViews.get(directoryKey(option.path)) || (first?.displayPath === option.path ? first : undefined);
      for (const file of browsedSeasons.get(option.path) || cached?.files || []) add(file, option.path, option.seasonNum);
    }
    const owned = new Map<string, (typeof groups)[number]>();
    const order = [...groups, ...groupEpisodeVersions(otherSeasons, hint, undefined, seriesPath, episodePreferences, mediaInfoMap)]
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    for (const group of order) {
      for (const version of group.versions) owned.set(historyKey(version, currentPath) || catalogItemKey(version), group);
    }
    for (const option of seasonFolders) options.set(option.path, {number: option.seasonNum, key: option.path,
      specs: choices.has(option.seasonNum) ? formatBySeason.get(option.seasonNum) || [] :
        [...new Set([...parseSeasonFolderSpecs(option.folderName), ...(formatBySeason.get(option.seasonNum) || [])])]});
    if (!seasonFolders.length) for (const [number, specs] of formatBySeason) {
      options.set(String(number), {number, key: String(number), specs});
    }
    const seasons = [...options.values()].sort((a, b) => a.number - b.number);
    let action: SeriesAction | undefined;
    for (const row of historyRows) {
      if (!isContinuable(row)) continue;
      const source = owned.get(row.mediaKey);
      if (source && episodeHistory(source.versions, currentPath) !== row) continue;
      const belongs = row.filePath?.startsWith(seriesPath) || seriesPath === row.filePath + '/';
      const ep = source || (belongs && episodeIdentity({name: row.fileName, archiveEntryPath: row.archiveEntryPath}, hint, 1, row.filePath));
      if (!ep) continue;
      const remaining = Math.ceil((row.durationMs - row.positionMs) / 60000);
      action = {label: 'Continue S' + ep.season + ' E' + ep.episode + (remaining > 0 ? ' • ' + remaining + 'm left' : ''),
        file: source?.file, history: source ? undefined : row};
      break;
    }
    if (!action && owned.size) {
      const partial = order.find(entry => progressFor(entry.file).seconds > 0);
      const target = partial || order.find(entry => (episodeHistory(entry.versions, currentPath)?.progressPct || 0) < 95) || order[0];
      const saved = progressFor(target.file);
      const remaining = Math.ceil((saved.duration - saved.seconds) / 60);
      action = {file: target.file, label: (partial ? 'Continue' : 'Start') + ' S' + target.season + ' E' + target.episode +
        (partial && remaining > 0 ? ' • ' + remaining + 'm left' : '')};
    }
    return {title, seriesId, parentMeta, originalLanguage: show?.original_language || parentMeta.originalLanguage, landscape, poster: displayArtwork(show?.poster_path || parentMeta.poster, 'poster'), overview: realOverview(show?.overview) || realOverview(parentMeta.overview), backdrop: headerBackdrop,
      rating: String(show?.vote_average || titleRating(parentMeta) || badges?.rating || ''), quality: badges?.quality,
      year: show?.first_air_date?.slice(0, 4) || parentMeta.year || identity.year || badges?.year, seasons, episodes, otherFiles, action, choices};
  }, [inSeries, seriesPath, seriesRoot, seriesIndex, seriesOrigin, folderFiles, seasonFolders, activeSeason,
    currentPath, metadataMap, mediaInfoMap, episodeRevision, describeEpisode, byMediaKey, progressFor, historyRows,
    folderEpisodes, folderHint, folderPending, seriesViews, browsedSeasons, episodePreferences, episodeHistory, versionOption]);
  const seasonChoice = !selectedFile && qualitySeason !== undefined ? seriesPage?.choices.get(qualitySeason) : undefined;

  // Mount the inline header in its final list even while the URL is being
  // prepared. Moving it between two scroll containers would replay its entrance.
  const watchingSeries = !!seriesPage && (launchingInline ? launchFromSeries :
    portrait && session.series?.path === seriesPath &&
      session.series?.displayPath === currentPath && committedFile === session.file);
  const backingOpacity = useWatchDetailOpacity(floating.phase, portrait);
  const seriesOpacity = useWatchDetailOpacity(floating.phase, watchingSeries);
  const detailsOpacity = useWatchDetailOpacity(floating.phase, !!inlineSession && !watchingSeries);
  // The route belongs to the show. Episode-specific probes, scroll and
  // the player source still follow detailPageKey on in-place replacements.
  const episodeGroup = inSeries && selectedFile && (selectedEpisode || selectedFileInfo?.episodeNum || episodeThumb)
    ? seriesPath : selectedEpisode ? JSON.stringify(['show', selectedEpisode.show.title, selectedEpisode.show.year]) : null;
  const episodeRoute = !IS_TV && inSeries && !inlineLayout ? episodeGroup : null;
  const detailMountKey = episodeGroup || detailPageKey;
  // A season row can have no TMDB key of its own. Read the same show
  // credits as the resolver on the opening render, including on Next Episode.
  const detailResolved = openDetails?.file === selectedFile ? openDetails : undefined;
  const detailKnown = useMemo(() => {
    const parent = episodeGroup ? seriesPage?.parentMeta : undefined;
    const base = mergeTitleMetadata(parent?.mediaType === 'tv' ? parent : undefined, inspectedArt);
    const showId = episodeGroup ? selectedEpisode?.show.tmdbId || cachedShow?.id || seriesPage?.seriesId : undefined;
    const tmdbId = base.tmdbId || showId;
    const mediaType = base.mediaType ?? (episodeGroup ? 'tv' : 'movie');
    const identified: MediaMetadata = tmdbId && (!base.tmdbId || !base.mediaType) ? {...base, tmdbId, mediaType} : base;
    return mergeTitleMetadata(identified, detailResolved?.meta);
  }, [episodeGroup, seriesPage?.parentMeta, seriesPage?.seriesId, inspectedArt, selectedEpisode?.show.tmdbId, cachedShow?.id, detailResolved?.meta]);
  const detailData = detailResolved?.data ?? cachedTitleDetails(detailKnown);
  const sharedShow = useRef<{group: string; poster?: string; cast?: MediaMetadata['cast']; title?: string} | null>(null);
  const episodeText = useEpisodeTextMotion(episodeGroup, detailPageKey, reduceChromeMotion);
  React.useLayoutEffect(() => {
    if (!episodeGroup) { sharedShow.current = null; return; }
    const previous = sharedShow.current?.group === episodeGroup ? sharedShow.current : null;
    sharedShow.current = {group: episodeGroup, title: detailKnown.title || previous?.title,
      poster: detailArt?.posterUrl || detailKnown.poster || detailData?.summary?.poster || previous?.poster,
      cast: mergeCast(previous?.cast, mergeCast(detailKnown.cast, detailData?.cast))};
  }, [episodeGroup, detailKnown, detailArt, detailData]);
  const relatedMovieRoute = !IS_TV && !inlineLayout && selectedFile?._fromRelated ? selectedFile._detailEntryKey : null;
  const detailRoute = relatedMovieRoute || episodeRoute;
  const detailMotion = useSeriesMotion(detailRoute, reduceChromeMotion, false);
  const seriesMotion = useSeriesMotion(catalogBehindSeries ? seriesPath : null,
    reduceChromeMotion, watchingSeries || !!selectedFile);
  backFromFolder.current = () => seriesMotion.dismiss(goBack);
  const seriesId = seriesPage?.seriesId;
  const seriesLanguage = seriesPage?.originalLanguage;
  useEffect(() => {
    if (!catalogActive || updateModalOpen || !seriesId || !artworkEnabled) return;
    const frame = requestAnimationFrame(() => { void episodeMetadata.loadBackdrop(seriesId, artworkEnabled, seriesLanguage); });
    return () => cancelAnimationFrame(frame);
  }, [catalogActive, updateModalOpen, seriesId, artworkEnabled, seriesLanguage]);

  const previousCollectionCards = useRef(new Map<string, NonNullable<CatalogCardItemProps['collection']>>());
  const collectionCards = useMemo(() => {
    const cards = new Map<string, NonNullable<CatalogCardItemProps['collection']>>();
    for (const [list, parent] of [[homeFiles, '/0:/'], [isInsideFolder ? folderFiles : [], currentPath]] as const) {
      for (const file of list) {
        if (!file.mimeType?.includes('folder')) continue;
        const path = (file._parentPath || parent) + encodeLibraryName(file.name) + '/';
        const info = folderClassifications[path];
        const art = collectionArt[file.name];
        if (!isCollectionCard(file, info, !!art, knownTvRef.current)) continue;
        const files = indexedCollections.get(path);
        const previous = previousCollectionCards.current.get(path);
        const tiles = collectionPosters(files || [], metadataMap);
        cards.set(path, previous && previous.art === art && previous.count === files?.length &&
          previous.tiles.length === tiles.length && tiles.every((uri, i) => uri === previous.tiles[i])
          ? previous : {name: art?.name || file.name, art, count: files?.length, tiles});
      }
    }
    return cards;
  }, [homeFiles, folderFiles, currentPath, isInsideFolder, folderClassifications, indexedCollections, collectionArt, metadataMap]);
  React.useLayoutEffect(() => { previousCollectionCards.current = collectionCards; }, [collectionCards]);
  const renderCatalogCard = useCallback((item: any, index: number, isFolderCard: boolean) => {
    const parentPath = isFolderCard ? currentPath : '/0:/';
    const classified = item?.mimeType?.includes('folder')
      ? folderClassifications[parentPath + encodeLibraryName(item.name) + '/'] : undefined;
    const collection = item.mimeType?.includes('folder') ? collectionCards.get(parentPath + encodeLibraryName(item.name) + '/') : undefined;
    const isFolder = isSeriesContainerItem(item, classified);
    const rawInfo = parseMediaFilename(item.name, isFolder);
    const meta = titleMeta(item, metadataMap, isFolder || !!rawInfo.seasonEpisode);
    const realMi: RealMediaInfo | undefined = item.mediaInfo ?? mediaInfoMap[mediaInfoKey(item)];
    const activeVerForCard = item._versions?.find((v: any) => progressFor(v).seconds > 3) || item._versions?.[0] || item;
    const {seconds: savedSec, duration: knownDuration} = progressFor(activeVerForCard);
    const totalDur = knownDuration || mediaInfoMap[mediaInfoKey(activeVerForCard)]?.durationSec || 0;
    const cardRes = highestResolutionLabel(item, mediaInfoMap) || realMi?.resolution || rawInfo.resolution || '';
    const isFav = Boolean(
      watchlist[item.name] ||
      (item._folderName && watchlist[item._folderName]) ||
      item._versions?.some((v: any) => watchlist[v.name]),
    );
    const versionCount = item._versions?.length || 1;
    const showSeriesBadge = isFolder || (!isFolderCard && !!rawInfo.seasonEpisode);
    const numbers = classified?.seasons ?? (!isFolder && !isFolderCard
      ? looseSeriesSeasons.get(rawInfo.searchTitle.toUpperCase()) : undefined);
    const seasonText = showSeriesBadge
      ? formatOwnedSeasons(numbers ? [...numbers] : seasonNumbersInName(String(item.name))) || 'Series' : '';
    const rating = titleRating(meta);
    const ep = !isFolder && rawInfo.episodeNum > 0 && describeEpisode(item, isFolderCard ? seriesParentTitle : '', activeSeason?.seasonNum, parentPath);
    const seasonData = ep ? episodeMetadata.season(ep.show, ep.season) : undefined;
    const epCardMeta = ep ? seasonData?.episodes[ep.episode] : undefined;
    const show = ep ? episodeMetadata.series(ep.show) : undefined;
    const showArt = show && {poster: displayArtwork(show.poster_path, 'poster'),
      backdrop: displayArtwork(show.backdrop_path, 'hero')};

    const isEpisode = !isFolder && rawInfo.episodeNum > 0;
    const seriesCard = isFolderCard && isEpisode;
    const title = seriesCard ? epCardMeta?.episodeTitle || episodePresentation(item.name, undefined, rawInfo.seasonNum, rawInfo.episodeNum).title :
      catalogTitle((isEpisode && epCardMeta?.episodeTitle) || meta?.title, rawInfo.cleanTitle);
    const episode = isEpisode ? rawInfo.seasonEpisode || 'E' + String(rawInfo.episodeNum).padStart(2, '0') : '';
    const year = meta?.year || rawInfo.year || item._folderYear || classified?.year || '';
    const poster = meta?.poster || showArt?.poster;
    const backdrop = meta?.backdrop || showArt?.backdrop;
    const imageUri = isEpisode ? epCardMeta?.stillUrl || ((!seriesCard || seasonData) ? backdrop || poster : undefined) : poster || backdrop;
    const score = seriesCard ? epCardMeta?.rating : rating;
    const progress = savedSec > 3 ? (totalDur > 0 ? Math.min(98, Math.max(5, savedSec / totalDur * 100)) : 45) : 0;
    const remaining = progress ? formatRemainingLabel(savedSec, totalDur) : '';
    const versions = versionCount > 1 ? versionCount + ' versions' : '';
    const language = realMi?.languages?.[0] || rawInfo.badges[0] || item._folderLangName || classified?.langName;
    return <CatalogCardItem posterBridge={posterBridge} item={item} index={index} isFolderCard={isFolderCard} numColumns={numColumns}
      collection={collection} title={collection?.name || title} year={collection ? '' : year} season={showSeriesBadge ? seasonText : episode} cardRes={cardRes}
      hasDV={realMi?.hasDV ?? rawInfo.hasDV} rating={score && score > 0 ? '★ ' + score.toFixed(1) : ''}
      isFav={isFav} progress={progress} footer={collection ? '' : remaining || [year || (isFolder ? 'Series' : ''), versions || language].filter(Boolean).join(' • ')}
      listDetail={remaining || versions}
      artTarget={!collection && !isFolderCard && (meta.title || meta.tmdbId || meta.poster || item.metadata) ? artworkTarget(meta, showSeriesBadge, title, year) : ''}
      canPlay={canPlayFromCatalog(item)} imageUri={collection ? undefined : imageUri} tint={numColumns === 1 ? (seriesCard ? imageUri : backdrop || imageUri) : undefined}
      seriesFolder={isFolder || !!item.mimeType?.includes('folder')} seriesCard={seriesCard} artWidth={rowMetrics.artWidth} footerHeight={rowMetrics.footer} listHeight={rowMetrics.listHeight}
      episodePending={!!ep && isFolderCard && !seasonData && folderPending}
      onSelect={selectCard} onRecordFocus={onRecordCatalogFocus} />;
  }, [numColumns, rowMetrics.artWidth, rowMetrics.footer, rowMetrics.listHeight, currentPath, folderClassifications, collectionCards, metadataMap, mediaInfoMap,
    progressFor, watchlist, looseSeriesSeasons, seriesParentTitle, activeSeason, episodeRevision, folderPending,
    selectCard, onRecordCatalogFocus, posterBridge]);
  const homeItemType = useCallback((item: any) => {
    if (!item.mimeType?.includes('folder')) return 'title';
    return collectionCards.has((item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/') ? 'collection' : 'folder';
  }, [collectionCards]);
  const renderHomeItem = useCallback(({item, index}: {item: any; index: number}) =>
    renderCatalogCard(item, index, false), [renderCatalogCard]);
  const renderFolderItem = useCallback(({item, index}: {item: any; index: number}) =>
    renderCatalogCard(item, index, true), [renderCatalogCard]);

  const studioCard = (entry: StudioEntry, inPlayer = false) => {
    const file = entry.item;
    const meta = titleMeta(file, metadataMap, entry.series);
    const info = parseMediaFilename(file.name, !!file.mimeType?.includes('folder'));
    const classification: FolderClassification | undefined = file._studioInfo || folderClassifications[(file._parentPath || '/0:/') + encodeLibraryName(file.name) + '/'];
    const title = catalogTitle(meta.title, classification?.title || info.cleanTitle);
    const year = meta.year || info.year || classification?.year;
    return {key: entry.key, title, tags: watchTrayTags(meta.genres, year),
      quality: watchTrayQuality(file, entry.episodes, mediaInfoMap),
      image: meta.backdrop, fallbackImage: meta.poster,
      artTarget: artworkTarget({...meta, tmdbId: meta.tmdbId || file.tmdbId}, entry.series, title, year),
      play: () => {
        const first = entry.series && entry.episodes.length ? [...entry.episodes].sort((a,b) =>
          (a._seriesSeason || parseMediaFilename(a.name).seasonNum) - (b._seriesSeason || parseMediaFilename(b.name).seasonNum) ||
          parseMediaFilename(a.name).episodeNum - parseMediaFilename(b.name).episodeNum)[0] : null;
        onPlayCatalogCard(first || file);
      }};
  };
  const watchCards = useMemo<TrayCard[]>(() => {
    if (!trayReady || !playbackIdentity) return [];
    const entries = recommendations?.session === playbackIdentity ? recommendations.entries : [];
    const cards: TrayCard[] = entries.map(entry => {
      const {key, title, tags, quality, image, fallbackImage, artTarget} = studioCard(entry);
      return {key, title, tags, quality, image, fallbackImage, artTarget};
    });
    if (nextEpisodeFile) {
      const key = historyKey(nextEpisodeFile, playerPath) || nextEpisodeFile.link || nextEpisodeFile.name;
      const next = episodeCards.find(card => card.key === key);
      if (next) {
        const title = cachedShow?.name || selectedShowTitle || next.title;
        const year = cachedShow?.first_air_date?.slice(0, 4) || seriesArt.year || selectedEpisode?.show.year;
        const genres = seriesArt.genres?.length ? seriesArt.genres : playingArt.genres;
        cards.unshift({key: 'up-next', title, tags: watchTrayTags(genres, year), quality: next.quality, badge: 'Up Next',
          image: next.image, fallbackImage: next.fallbackImage || trayArt, progress: next.progress,
          artTarget: artworkTarget({mediaType: 'tv', tmdbId: cachedShow?.id || selectedEpisode?.show.tmdbId || seriesArt.tmdbId,
            originalLanguage: cachedShow?.original_language}, true, title, year)});
      }
    }
    if (!cards.length && episodeCards.length) {
      cards.push({key: 'browse-episodes', title: 'Browse episodes', tags: [], image: trayArt});
    }
    return cards;
  }, [trayReady, trayArt, playbackIdentity, recommendations, nextEpisodeFile, playerPath, episodeCards, metadataMap, mediaInfoMap, folderClassifications,
    cachedShow, selectedShowTitle, selectedEpisode, seriesArt.genres, seriesArt.year, seriesArt.tmdbId, playingArt.genres]);
  const readLevels = useCallback(async () => {
    const levels = await VideoPlayerManager?.getSystemLevels?.().catch(() => null);
    return {brightness: levels?.brightness ?? brightnessRef.current, volume: levels?.volume ?? volumeRef.current};
  }, [volumeRef]);
  useEffect(() => {
    if (showControls || !immersive) hideLevel();
  }, [showControls, immersive, hideLevel]);
  const applyLevel = useCallback((brightness: boolean, value: number, end: boolean) => {
    if (!session || owner.current !== session || modeRef.current !== 'fullscreen') return;
    clearTimeout(gestureHideTimer.current);
    if (end) {
      if (!brightness && !controlsVisible.current) {
        volumeRef.set(value);
        setVolumeLevel(value);
      }
      if (levelOsd.current.visible) levelOsd.set({...levelOsd.current, value});
      gestureHideTimer.current = setTimeout(hideLevel, 600);
      return;
    }
    if (controlsVisible.current) return;
    clearTimeout(singleTapTimer.current);
    if (brightness) {
      brightnessRef.current = value;
      VideoPlayerManager?.setSystemBrightness?.(value);
    } else {
      // Only the PCM processor needs the extra gain above unity.
      VideoPlayerManager?.setSystemVolume?.(value);
      volumeRef.set(Math.min(value, 1));
    }
    const type = brightness ? 'brightness' : 'volume';
    if (!levelOsd.current.visible || levelOsd.current.type !== type) levelOsd.set({visible: true, type, value});
  }, [session, volumeRef, levelOsd, hideLevel]);
  const beginSwipe = useCallback((preview: boolean) => {
    clearTimeout(singleTapTimer.current);
    lastPlayerActivityRef.current = Date.now();
    if (preview) setWatchPreview(true);
  }, []);
  const settleSwipe = useCallback((action: 'open' | 'close' | 'cancel' | 'exit' | 'stay') => {
    if (!session || owner.current !== session || modeRef.current !== 'fullscreen') return;
    lastPlayerActivityRef.current = Date.now();
    if (action === 'exit') latestBack.current();
    else if (action === 'open') openTray('watch');
    else if (action === 'close') dismissPanel();
    else if (action === 'stay') watchMotion.snap(true);
    else watchMotion.snap(false, () => setWatchPreview(false));
  }, [session, openTray, dismissPanel, watchMotion]);
  const landscapeSwipe = useLandscapePan({
    enabled: !IS_TV && mainFullscreen && !isLocked && !isScrubbing && !streamLoading &&
      (!activeMenu || activeMenu === 'watch') && !closingPanel && !updateModalOpen && !showHdrChoiceModal,
    visible: showControls, open: activeMenu === 'watch', available: watchCards.length > 0,
    zoomed, width: viewport.width, height: viewport.height, motion: watchMotion,
    begin: beginSwipe, settle: settleSwipe, readLevels, apply: applyLevel,
  });
  const watchFrameStyle = useWatchFrameStyle(floating, mainFullscreen, landscapeSwipe.offset);
  const rememberHeroFocus = useCallback(() => { lastHomeCardIdRef.current = 'featured_details'; }, []);
  const restoreHeroFocus = useCallback(() => focusById('featured_details'), []);
  const heroRequest = useRef(0);
  React.useLayoutEffect(() => () => { heroRequest.current++; }, [currentActiveLayer, currentPath, activeCategory, searchOpen, homeVisible]);
  const openHeroDetails = async (entry: StudioEntry) => {
    if (!entry.series && expandPlaying(entry.item)) return;
    const request = ++heroRequest.current;
    const cancelled = () => request !== heroRequest.current;
    const item = entry.item;
    const file = item._versions?.find((v: any) => progressFor(v).seconds > 3) || item._versions?.[0] || item;
    const isArchive = (f: any) => !f.isZipEntry && /\.(zip|rar)$/i.test(f.name);
    if (entry.series) return openSeriesList(entry);
    if (!isArchive(file)) { onCatalogCardPress(item); return; }
    try {
      const path = file._parentPath || item._parentPath || '/0:/';
      const source = archiveSourceUrl(file.name, vaultRef.current.baseUrl, path, getStreamUrl(file));
      const url = source.split('#')[0] + '#name=' + encodeURIComponent(file.name);
      const entries = JSON.parse(await fetchZipRawJsonFast(url, Number(file.size) || 0));
      if (cancelled()) return;
      const rows = archiveRows(entries, file, path, url);
      const first = detailsTarget({...entry, series: true, episodes: rows});
      if (first) openRelatedDetails(entry, {...first, _archiveSiblings: rows});
      else onCatalogCardPress(item);
    } catch {
      if (!cancelled()) onCatalogCardPress(item);
    }
  };
  const noticeRetry = useRef<object | null>(null);
  const noticesUnlocked = vaultReady && !securityCompromised && appInForeground && homeVisible !== false &&
    !profileNavigation.covered && !profileNavigation.revealingHome && (!profiled || !!activeProfile) &&
    !updateModalOpen && !playMode && !filterSheet.visible && !qualityPicker.visible && !specsPicker.visible &&
    !showHdrChoiceModal && !diagnostics;
  const catalogSettled = useMemo(() => inspectedHeroFolders === homeFiles ||
    homeFiles.every(file => !file.mimeType?.includes('folder') || checkedFolderPaths.current.has(folderPathForItem(file))),
    [inspectedHeroFolders, homeFiles, folderPathForItem, folderClassifications]);
  const openingNotice = useLibraryNotifications(JSON.stringify([uid, profileId]), noticesUnlocked,
    freshCatalog?.missing && catalogSettled && catalogActive && !isInsideFolder ? freshCatalog.at : undefined, library, entry => {
      const card = studioCard(entry);
      const file = detailsTarget(entry) || entry.item;
      const format = file.mediaInfo || mediaInfoMap[mediaInfoKey(file)] || parseMediaFilename(file.name);
      const hdr = format.hasDV ? 'DV' : format.hasHDR10Plus ? 'HDR10+' : format.hasHDR10 ? 'HDR10' : format.hasHDR ? 'HDR' : '';
      const art = titleArtwork.snapshot(card.artTarget);
      return {...card, quality: [card.quality, hdr].filter(Boolean).join(' • '),
        image: card.image || art?.heroBackdropUrl, fallbackImage: card.fallbackImage || art?.posterUrl};
    }, action => {
      if (action.kind === 'home') return true;
      if (hubOpen) { closeHub(); return false; }
      if (selectedFile) { closeDetails(); return false; }
      if (searchOpen) { closeSearch(); return false; }
      if (isInsideFolder) { goBack(); return false; }
      if (action.kind === 'details' || action.kind === 'play') {
        if (downloadsOnTop) { setActiveTab('catalog'); return false; }
        const entry = library.find(title => titleKeys(title).includes(action.target));
        if (!entry) {
          if (loading || syncingCatalog || !catalogSettled) return false;
          // A push can arrive before a warm Home has seen the new listing.
          if (noticeRetry.current !== action) {
            noticeRetry.current = action;
            void fetchDirectory('/0:/', true);
            return false;
          }
          ToastAndroid.show('Title no longer available', ToastAndroid.SHORT);
          return true;
        }
        if (action.kind === 'details') void openHeroDetails(entry);
        else if (entry.series && !entry.episodes.length && !catalogSettled) return false;
        else studioCard(entry).play();
        return 'opening';
      }
      if (!downloadsOnTop) { setActiveTab('downloads'); return false; }
      if (action.kind === 'savedDetails' || action.kind === 'savedPlay') {
        if (!downloadsReady) return false;
        const task = latestDownloads.current.find(item => item.noticeKey === action.target);
        if (task?.status === 'completed') void playDownload(task, false, action.kind === 'savedDetails');
        else ToastAndroid.show(deletedMessage, ToastAndroid.SHORT);
      }
      return true;
    }, !!selectedFile || !!playMode || inSeries || inCollection || (isInsideFolder && !folderLoading) || showHdrChoiceModal);
  const heroDetailsRef = useRef({library, open: openHeroDetails});
  React.useLayoutEffect(() => { heroDetailsRef.current = {library, open: openHeroDetails}; });
  const selectHeroCard = useCallback((key: string) => {
    const {library: entries, open} = heroDetailsRef.current;
    const entry = entries.find(candidate => candidate.key === key);
    if (entry) void open(entry);
  }, []);
  const voiceEnabled = currentActiveLayer === 'home' && catalogActive && !securityCompromised;
  const voiceLibrary = () => library.map(({key, item, series}) => {
    const meta = titleMeta(item, metadataMap, series);
    const classification = item._studioInfo || folderClassifications[(item._parentPath || '/0:/') + encodeLibraryName(item.name) + '/'];
    const fallback = classification?.title || parseMediaFilename(item.name, !!item.mimeType?.includes('folder')).cleanTitle;
    return {key, title: catalogTitle(meta.title, fallback)};
  });
  const acceptVoice = (result: VoiceResult) => {
    applySearch(result.query);
    setVoiceResult(result);
  };
  // Opening a series snapshots the query for Back. Commit the text first and
  // consume each command once, including when returning from playback.
  const handledVoice = useRef<VoiceResult | undefined>(undefined);
  useEffect(() => {
    if (!voiceResult?.command || handledVoice.current === voiceResult) return;
    handledVoice.current = voiceResult;
    if (!voiceEnabled || !searchOpen || voiceResult.query !== searchQuery) return;
    const entry = library.find(candidate => candidate.key === voiceResult.keys[0]);
    if (!entry) return;
    if (voiceResult.command === 'play') studioCard(entry).play();
    else void openHeroDetails(entry);
  }, [voiceResult, voiceEnabled, searchOpen, searchQuery, library]);
  const makeHeroCard = useCallback((entry: StudioEntry): HeroCard => {
    const file = entry.item;
    const meta = titleMeta(file, metadataMap, entry.series);
    const info = parseMediaFilename(file.name, !!file.mimeType?.includes('folder'));
    const classification = file._studioInfo || folderClassifications[(file._parentPath || '/0:/') + encodeLibraryName(file.name) + '/'];
    const format = file.mediaInfo ?? mediaInfoMap[mediaInfoKey(file)] ?? info;
    return {key: entry.key, title: catalogTitle(meta.title, classification?.title || info.cleanTitle),
      image: metadataBackdrop(meta) || meta.poster, year: meta.year || info.year || classification?.year,
      resolution: highestResolutionLabel(file, mediaInfoMap) || highestResolutionLabel({_versions: entry.episodes}, mediaInfoMap)
        || info.resolution || (format.hasDV ? 'DV' : format.hasHDR ? 'HDR' : format.hasHLG ? 'HLG' : undefined),
      details: selectHeroCard};
  }, [metadataMap, folderClassifications, mediaInfoMap, selectHeroCard]);
  const openHistoryDetails = async (row: WatchEntry) => {
    if (expandPlaying(undefined, row.mediaKey)) return;
    navigationHaptics.selection();
    const parent = row.filePath?.slice(0, row.filePath.lastIndexOf('/') + 1);
    const source = {name: row.fileName, id: row.trackFileId, _parentPath: parent};
    const entry = parent?.startsWith('/0:/') ? library.find(title => currentTitle(title, source)) : undefined;
    if (entry?.series) return openHeroDetails(entry);
    if (entry && row.mediaType === 'direct') {
      const editions = entry.item._versions?.length ? entry.item._versions : [entry.item];
      const file = editions.find((item: any) => (row.trackFileId && item.id === row.trackFileId) ||
        historyKey(item, entry.item._parentPath || '/0:/') === row.mediaKey);
      if (file) { selectEdition(file, editions); return; }
    }
    // A local file, saved disc title or archive member may have no grid card.
    // Resolve the exact recorded source, without entering the resume path.
    const request = ++heroRequest.current;
    try {
      const file = await resolveHistoryFile(row);
      if (request !== heroRequest.current) return;
      setVersionGroup([file]);
      openFile(file);
    } catch (error) {
      if (request === heroRequest.current)
        Alert.alert('Continue Watching', playbackErrorMessage(error, 'Could not open this title.'));
    }
  };
  const historyActions = useRef({resume: resumeFromHistory, details: openHistoryDetails, remove: removeContinueWatchingItem, items: continueWatchingItems});
  React.useLayoutEffect(() => {
    historyActions.current = {resume: resumeFromHistory, details: openHistoryDetails, remove: removeContinueWatchingItem, items: continueWatchingItems};
  });
  const resumeCard = useCallback((id: string) => {
    const {resume, items} = historyActions.current;
    const item = items.find(candidate => candidate.id === id);
    if (item) void resume(item._history, true);
  }, []);
  const detailsCard = useCallback((id: string) => {
    const {details, items} = historyActions.current;
    const index = items.findIndex(candidate => candidate.id === id);
    if (index < 0) return;
    lastHomeCardIdRef.current = 'cw_play_' + index;
    void details(items[index]._history);
  }, []);
  const removeCard = useCallback((id: string) => {
    const {remove, items} = historyActions.current;
    const item = items.find(candidate => candidate.id === id);
    if (item) remove(item, 'removed');
  }, []);
  const renderHistoryCard = useCallback(({item: cwItem, index: idx}: {item: typeof continueWatchingItems[number]; index: number}) => {
    const cwInfo = parseMediaFilename(cwItem.name, false);
    const cwMeta = metadataMap[cwItem.name];
    const row = cwItem._history;
    const cwSec = row.positionMs / 1000;
    const cwDur = row.durationMs / 1000;
    const cwPct = cwDur > 0 ? Math.min(98, Math.max(5, (cwSec / cwDur) * 100)) : 45;
    const ep = row.isSeries && describeEpisode({name: row.fileName, _historyKey: row.mediaKey, metadata: {title: row.title}, archiveEntryPath: row.archiveEntryPath,
      outerName: row.mediaType === 'direct' ? undefined : row.filePath?.split('/').pop()}, row.title, 1, row.filePath?.split('/').slice(0, -1).join('/'));
    const still = ep && episodeMetadata.season(ep.show, ep.season)?.episodes[ep.episode]?.stillUrl;
    const show = ep ? episodeMetadata.series(ep.show) : undefined;
    const parentMeta = ep ? metadataMap[ep.show.title] || (cwMeta?.mediaType === 'tv' ? cwMeta : undefined) : cwMeta;
    const target = artworkTarget(ep ? {...parentMeta, mediaType: 'tv', title: ep.show.title,
      tmdbId: show?.id || ep.show.tmdbId || parentMeta?.tmdbId,
      originalLanguage: show?.original_language || parentMeta?.originalLanguage} : cwMeta, !!row.isSeries,
      row.title || cwInfo.searchTitle, cwInfo.year);
    const title = catalogTitle(cwMeta?.title, row.title || cwInfo.cleanTitle);

    return <ContinueWatchingCard id={row.mediaKey} idx={idx} title={title} target={target} still={still || undefined}
      subtitle={[row.episodeLabel, formatRemainingLabel(cwSec, cwDur)].filter(Boolean).join(' • ')}
      cwPct={cwPct} showBackdrop={show?.backdrop_path} parentBackdrop={parentMeta?.backdrop} historyBackdrop={row.backdropUrl}
      detailBackdrops={parentMeta?.detailBackdrops} showPoster={show?.poster_path} parentPoster={parentMeta?.poster}
      historyPoster={row.posterUrl} vaultReady={vaultReady} resume={resumeCard} details={detailsCard} remove={removeCard} />;
  }, [describeEpisode, episodeRevision, metadataMap, vaultReady, resumeCard, detailsCard, removeCard]);
  const renderContinueWatching = useCallback(() => {
    if (!rootHistoryVisible || !home.hasHistory) return null;
    // If the last entry disappears above the viewport, retain only its measured space.
    if (continueWatchingItems.length === 0) return <View style={[styles.cwSection, {height: historyRailHeight.current}]} />;
    return (
      <View style={styles.cwSection} onLayout={e => { historyRailHeight.current = e.nativeEvent.layout.height; }}>
        <Text style={styles.cwSectionTitle}>Continue Watching</Text>
        <ContinueWatchingRail data={continueWatchingItems} renderItem={renderHistoryCard} reduced={reduceChromeMotion}/>
      </View>
    );
  }, [rootHistoryVisible, home.hasHistory, continueWatchingItems, renderHistoryCard, reduceChromeMotion]);

  const heroActive = currentActiveLayer === 'home' && appInForeground && homeVisible !== false && !searchOpen && !diagnostics;
  const awaitingHeroFolders = !library.length && vaultReady && inspectedHeroFolders !== homeFiles &&
    homeFiles.some(file => file.mimeType?.includes('folder') && !checkedFolderPaths.current.has(rootPath(file)));
  const reserveHero = homeRails && !searchOpen && !searchQuery &&
    (loading || syncingCatalog || awaitingHeroFolders);
  const heroHost = homeRails && !searchQuery;
  const ambientFrame = heroHost || (!IS_TV && homeRails && !!searchQuery);
  const homeHeader = useMemo(() => (
    <View collapsable={false} onLayout={measureHeader} style={!ambientFrame && scrollUnderHeader && {paddingTop: chromeHeight}}>
      {/* Preserve the decoded native slides and scroll offset while the tab is hidden. */}
      <View collapsable={false} style={!ambientFrame && styles.hiddenHero}>
        <HeroAmbientFrame visible={heroHost || !ambientFrame} headerHeight={scrollUnderHeader ? chromeHeight : 0}>
          <View testID={heroHost ? 'home-hero-viewport' : undefined} collapsable={false}
            pointerEvents={heroHost ? 'auto' : 'none'} importantForAccessibility={heroHost ? 'auto' : 'no-hide-descendants'}
            style={!heroHost && styles.hiddenHero} onLayout={heroHost ? homeViewport.measureHero : undefined}>
            {library.length ? <FeaturedHero hidden={!heroHost} deferBackground={visibleDone !== scanScope} reportFiles={reportHeroFiles} Button={FocusableButton} library={library} metadata={metadataMap} makeCard={makeHeroCard}
              docked={docked} metadataEnabled={artworkEnabled} active={heroHost && heroActive} inView={homeViewport.heroVisible} focused={rememberHeroFocus} restoreFocus={restoreHeroFocus} /> : <HeroPlaceholder empty={!reserveHero}/>}
          </View>
        </HeroAmbientFrame>
      </View>
      <View style={ambientFrame && {paddingHorizontal: 10}}><ContinueWatchingHeader render={renderContinueWatching}/></View>
    </View>
  ), [ambientFrame, scrollUnderHeader, chromeHeight, docked, heroHost, reserveHero, hasFeatured, library, metadataMap, makeHeroCard, artworkEnabled, heroActive, visibleDone, scanScope, rememberHeroFocus, restoreHeroFocus, renderContinueWatching, measureHeader, homeViewport.measureHero, homeViewport.heroVisible]);

  const beginHomeDrag = useCallback(() => {
    posterBridge.cancelReturn();
    homeViewport.hold();
  }, [posterBridge, homeViewport.hold]);
  const beginFolderDrag = useCallback(() => {
    posterBridge.cancelReturn();
    folderViewport.hold();
  }, [posterBridge, folderViewport.hold]);
  const homeRefresh = useMemo(() => !IS_TV ? <RefreshControl refreshing={refreshing && !isInsideFolder}
    onRefresh={handleRefresh} progressViewOffset={-140} tintColor="transparent" colors={['transparent']}
    progressBackgroundColor="transparent" /> : undefined, [refreshing, isInsideFolder, handleRefresh]);
  const folderRefresh = useMemo(() => !IS_TV ? <RefreshControl refreshing={refreshing && isInsideFolder}
    onRefresh={handleRefresh} tintColor="#E50914" colors={['#E50914']} progressBackgroundColor="#181C24" />
    : undefined, [refreshing, isInsideFolder, handleRefresh]);

  const switchFromAvatar = () => {
    Keyboard.dismiss();
    navigationHaptics.selection();
    profileNavigation.openProfiles(false);
  };
  const avatarSelect = useSelectHold(catalogActive && headerFocusUnlocked &&
    (currentActiveLayer === 'home' || currentActiveLayer === 'folder'), switchFromAvatar);

  const headerLoading = loading || syncingCatalog || refreshing || isEnrichingMetadata;
  const isCatalogCovered = !catalogActive || updateModalOpen || openingNotice;
  // Keep the dock in the receding mobile grid so it does not pop back in after Back.
  const showHomeDock = (IS_TV ? onCatalogRoute : activeTab === 'catalog') && (homeVisible !== false || profileNavigation.covered) &&
    !updateModalOpen && (!isInsideFolder || catalogBehindSeries) && !searchOpen;
  useEffect(() => {
    const save = pendingSave.current;
    if (!save) return;
    if (scope !== save.scope || IS_TV || reduceChromeMotion) { pendingSave.current = null; return; }
    if (!showHomeDock || isInsideFolder || isCatalogCovered || profileNavigation.covered) return;
    pendingSave.current = null;
    if (!myList.rows.some(item => item.mediaKey === save.name && !item.deleted)) return;
    const beat = (toValue: number) => Animated.timing(savePulse, {
      toValue, duration: 60, isInteraction: false, useNativeDriver: true,
    });
    Animated.sequence([beat(1.12), beat(1)]).start();
  }, [scope, myList, reduceChromeMotion, showHomeDock, isInsideFolder, isCatalogCovered, profileNavigation.covered, savePulse]);

  if (securityCompromised) {
    return (
      <View style={styles.securityAlertScreen}>
        <Icon name="security" size={58} color="#E50914" />
        <Text style={styles.securityAlertTitle}>Security Shield Active</Text>
        <Text style={styles.securityAlertSub}>
          Debugger or hooking environment detected. Please close any debugging or packet inspection tools and restart Onyx.
        </Text>
      </View>
    );
  }

  if (!navigationReady) return <View style={styles.container}><ShimmerCardGrid columns={numColumns} count={6} /></View>;

  const seriesListKey = seriesPath.startsWith('episodes:') ? looseSeriesListKey.current : seriesFolderName;

  const actionFeedback = IS_TV ? {} : {activeScale: reduceChromeMotion ? 1 : 0.94, touchScaleOnly: true};
  const liveGlass = !isCatalogCovered && !profileNavigation.covered;
  // Live blur is suspended while video owns the surface. Back the entire
  // header (including the status inset) independently of the scroll opacity.
  const barBackground = !IS_TV && session ? '#0A0C12' : undefined;
  const dockGlass = IS_TV ? liveGlass : appInForeground && !profileNavigation.covered && !hubOpen && !diagnostics && !openingNotice;
  const searchBar = searchOpen && <View testID="search-glass" style={[styles.searchRow, IS_TV && {marginTop: chromeHeight}]}>
    <SearchBackdrop instant={IS_TV || reduceChromeMotion}><GlassSurface radius={14}/></SearchBackdrop>
    <SearchFocusRing focused={searchFocused} instant={IS_TV || reduceChromeMotion}/>
    <VoiceSearchControl Button={FocusableButton} enabled={voiceEnabled} library={voiceLibrary} onResult={acceptVoice}>
      <Icon name="search" size={20} color="#999" style={{marginLeft: 12}} />
      <CatalogSearchInput onDebugCommand={debugMode.toggleFromSearch} key={searchSession} inputRef={searchInputRef} initial={searchQuery} replacement={voiceResult} apply={applySearch} autoFocus={IS_TV} nativeID="catalog_search_input" accessibilityLabel="Catalog search"
        focusable={currentActiveLayer === 'home'} style={styles.searchBarInput}
        onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
        placeholder="Search movies, series, 4K, Tamil..." placeholderTextColor="#999"
        autoCorrect={false} returnKeyType="search" onSubmitEditing={() => {
          if (IS_TV) requestAnimationFrame(() => focusById(searchResultsCount.current ? 'card_0' : 'search_close'));
        }} />
    </VoiceSearchControl>
    <FocusableButton focusId="search_close" catalog isHeaderControl accessibilityLabel="Close search and clear filter"
      style={styles.headerIconBtn} onPress={() => { navigationHaptics.selection(); closeSearch(); }}>
      <Icon name="close" size={20} color="white" />
    </FocusableButton>
  </View>;
  const catalogHeader = <View testID="catalog-header" pointerEvents="box-none" onLayout={measureChrome}
    style={[styles.fixedCatalogHeader, {backgroundColor: barBackground}, profileNavigation.covered && {opacity: 0}]}>
    {scrollUnderHeader && <View pointerEvents="none" style={styles.headerScrim}/>}
    {scrollUnderHeader && <Animated.View testID="catalog-header-frost" pointerEvents="none"
      style={[StyleSheet.absoluteFill, {opacity: headerOpacity}]}>
      <GlassSurface active={liveGlass && headerScrolled}/>
    </Animated.View>}
    <View style={styles.topHeaderBar}>
      <FocusableButton touchScaleOnly focusId="hdr_brand" catalog isHeaderControl accessibilityState={{busy: headerLoading}} accessibilityLabel="Onyx, scroll to top" accessibilityHint={debugMode.enabled ? "Hold for Debug Logs" : undefined}
        style={{flexDirection: 'row', alignItems: 'center'}} onLongPress={debugMode.enabled ? () => { navigationHaptics.selection(); openStudio('logs'); } : undefined}
        onPress={() => {
          navigationHaptics.selection();
          if (isInsideFolder) folderViewport.reset();
          else homeScrollRef.current?.scrollToOffset({offset: 0, animated: !reduceChromeMotion});
        }}>
        <OnyxHeaderBrand revealed={!isCatalogCovered} />
      </FocusableButton>

      <HomeRevealSurface style={styles.homeHeaderActions}>
        <FocusableButton focusId="hdr_search" catalog {...actionFeedback} glowBorderRadius={20} isHeaderControl accessibilityLabel="Search catalog"
          accessibilityState={{expanded: searchOpen}} style={styles.headerIconBtn}
          hitSlop={{top: 8, bottom: 8, left: 8, right: 8}} onPress={() => {
            navigationHaptics.selection();
            if (searchOpen) closeSearch();
            else {
              pendingInitialFocusId = '';
              setSearchOpen(true);
            }
          }}>
          <Icon name="search" size={22} color="white" />
        </FocusableButton>
        <FocusableButton focusId="hdr_dl" catalog {...actionFeedback} glowBorderRadius={20} accessibilityLabel="Downloads" isHeaderControl={true} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.headerIconBtn} onPress={() => { navigationHaptics.selection(); setActiveTab('downloads'); }}>
          <DownloadPulseBadge active={activeDownloadsCount > 0}>
            <Icon name="file-download" size={22} color={activeDownloadsCount > 0 ? '#46d369' : 'white'} />
            {downloadBadgeCount > 0 && (
              <View testID="download-badge" style={styles.dlBadgeDot}><Text style={styles.dlBadgeDotText}>{downloadBadgeCount}</Text></View>
            )}
          </DownloadPulseBadge>
        </FocusableButton>
        <FocusableButton focusId="hdr_view" catalog {...actionFeedback} glowBorderRadius={20}
          accessibilityLabel={`Switch catalog view, currently ${numColumns === 1 ? 'list' : numColumns + '-column grid'}`}
          isHeaderControl={true} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={styles.headerIconBtn} onPress={() => {
          navigationHaptics.selection();
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          const next = nextCatalogView(viewMode);
          setViewMode(next);
          void AsyncStorage.setItem(catalogViewKey(uid), next).catch(() => {});
        }}>
          <Icon name={{grid2: 'grid-view', grid3: 'grid-on', list: 'view-list'}[viewMode]} size={22} color="white" />
        </FocusableButton>
        <FocusableButton focusId="hdr_profile" catalog {...actionFeedback} glowBorderRadius={20}
          accessibilityRole="button" accessibilityLabel="Profile & Settings" isHeaderControl style={styles.headerIconBtn}
          accessibilityHint="Hold to switch profiles" delayLongPress={SELECT_HOLD_MS}
          {...avatarSelect.focusProps} onLongPress={switchFromAvatar}
          onPress={() => {
            if (avatarSelect.held.current) { avatarSelect.held.current = false; return; }
            Keyboard.dismiss();
            navigationHaptics.selection();
            setHubOpen(true);
          }}>
          <View testID="header-avatar" ref={profileNavigation.avatarTarget} collapsable={false} style={styles.avatarSlot}>
            <Animated.View style={{opacity: profileNavigation.avatarOpacity}}>
              <Portrait id={activeProfile?.avatarId} size={34}/>
              <View pointerEvents="none" style={styles.avatarRim}/>
            </Animated.View>
          </View>
        </FocusableButton>
      </HomeRevealSurface>
    </View>
    {!IS_TV && searchBar}
    {!scrollUnderHeader && <HomeRevealSurface pointerEvents="none" style={styles.homeHeaderDivider} />}
  </View>;

  const homeListKey = `home-catalog-${viewMode}-${numColumns}`;
  const mobileListInset = !IS_TV && {paddingBottom: Math.max(30, dockInsets.bottom + 14) + miniClearance};
  const emptyMyList = activeCategory === 'watchlist' && !isInsideFolder && !searchOpen && !searchQuery &&
    !loading && !homeDisplayedFiles.length && !Object.keys(watchlist).length;
  const homeListProps = {
    ref: attachHome, focusable: false, data: homeDisplayedFiles, numColumns,
    keyExtractor: catalogItemKey, renderItem: renderHomeItem, onViewableItemsChanged: onHomePosterView,
    onLayout: measureList,
    onScrollBeginDrag: beginHomeDrag,
    onScroll: catalogScroll, onScrollEndDrag: homeViewport.onScroll,
    scrollEventThrottle: 16, keyboardShouldPersistTaps: 'handled' as const, refreshControl: homeRefresh,
    ListHeaderComponent: homeHeader, ListHeaderComponentStyle: ambientFrame ? {marginHorizontal: -10} : undefined,
    ListEmptyComponent: emptyMyList ? undefined : loading && !home.files.length && !continueWatchingItems.length
      ? <ShimmerCardGrid columns={numColumns} count={6}/> : (homeFilters.dv || homeFilters.collections) && !loading && home.files.length > 0
        ? <Text style={styles.emptyFilter}>No titles match these filters.</Text> : undefined,
    contentContainerStyle: [styles.catalogContent, searchOpen ? mobileListInset : {paddingBottom: dockInsets.bottom + dockClearance + miniClearance}],
  };
  const details = renderDetails();
  return (
    <SafeAreaInsetsContext.Provider value={dockInsets}>
    <LiveBackdrop.Provider value={!session}>
    <ReduceCardMotion.Provider value={reduceChromeMotion}>
    <CatalogWindow.Provider value={feedSize}>
    <ArtworkEnabled.Provider value={catalogActive && !isInsideFolder && artworkEnabled}>
    <ActiveLayerContext.Provider value={currentActiveLayer}>
    <HeaderFocusableContext.Provider value={headerFocusUnlocked}>
    <FocusLayerContext.Provider value="home">
    <View style={styles.container}>
      <StatusBar hidden={immersive} barStyle="light-content" />
      <CatalogWindowObserver frozen={immersive} current={feedSize} update={setFeedSize}/>

      <CatalogPosterPrefetch folderClassifications={folderClassifications} position={position} scanScope={scanScope} displayedFiles={displayedFiles}
        metadataMap={metadataMap} ahead={ahead} numColumns={numColumns} catalogActive={catalogActive}
        isInsideFolder={isInsideFolder} vaultReady={vaultReady} enrichVisibleArt={visibleDone === scanScope && vaultReady}/>
      <CatalogSurface covered={!catalogActive && !watchingSeries}>
      <View testID="catalog-frame" style={IS_TV ? {flex: 1} : {width, height}}>
      <ActiveLayerContext.Provider value={isCatalogCovered ? 'covered' : currentActiveLayer}>
      <AnimationActiveProvider active={!isCatalogCovered}>
      <Motion.View testID="catalog-depth" pointerEvents="box-none" style={[styles.catalogViewport, seriesMotion.grid]}>
      {/* Keep the grid mounted, but out of the crossfade between Series and Episode Details. */}
      <SafeAreaListener onChange={measureDockInsets}
        style={[styles.catalogViewport, (!!episodeRoute || (IS_TV && inSeries && !watchingSeries)) && styles.concealedCatalog]}
        importantForAccessibility={isCatalogCovered || inCollection || inSeries ? 'no-hide-descendants' : 'auto'}
        pointerEvents={isCatalogCovered || inCollection || inSeries ? 'none' : 'auto'}>
        {IS_TV && catalogHeader}

        {IS_TV && searchBar}

        <HomeRevealSurface style={{ flex: 1, position: 'relative', marginTop: isInsideFolder && !catalogBehindSeries && !watchingSeries && (!IS_TV || !searchOpen) ? chromeHeight : 0 }}>
          {/* Home catalog list stays permanently mounted so scroll position & card focus ref NEVER reset! */}
          <FocusLayerContext.Provider value="home">
          <AnimationActiveProvider active={!isCatalogCovered && !isInsideFolder}>
          <CatalogArtMotion active={!isCatalogCovered && !isInsideFolder && !profileNavigation.covered}>
          <View
            style={{ flex: 1 }}
            importantForAccessibility={isInsideFolder ? 'no-hide-descendants' : 'auto'}
            pointerEvents={isInsideFolder ? 'none' : 'auto'}>
              {Platform.isTV ? <Animated.FlatList key={homeListKey} {...homeListProps} {...catalogWindow}
                getItemLayout={listWidth > 0 && headerHeight !== undefined ? homeRowLayout : undefined}/>
                : <MobileCatalog key={homeListKey} {...homeListProps} drawDistance={Math.max(height * 0.8, rowMetrics.row * 2)}
                    viewabilityConfig={catalogViewability} getItemType={homeItemType} maintainVisibleContentPosition={explicitCatalogAnchor}/>}
          </View>
          </CatalogArtMotion>
          </AnimationActiveProvider>
          </FocusLayerContext.Provider>

          {emptyMyList && <View testID="empty-my-list" pointerEvents="none"
            style={[styles.emptyDownloadsBox, StyleSheet.absoluteFill, {top: chromeHeight, bottom: dockInsets.bottom + dockClearance}]}>
            <Icon name="favorite-border" size={56} color="#3A4454" />
            <Text style={styles.emptyDownloadsTitle}>Your List is Empty</Text>
            <Text style={styles.emptyDownloadsSub}>Tap the heart icon on any movie or series to save it here for quick access.</Text>
          </View>}
          {showHomeDock && <LiquidBottomBar savePulse={savePulse} Button={FocusableButton} category={activeCategory} blurActive={dockGlass} backgroundColor={barBackground}
            select={selectCategory} insets={dockInsets} filtered={hasFilters(homeFilters)} sheetVisible={filterSheet.visible} openFilters={filterSheet.show}/>}

          {/* Series / Folder Overlay Layer */}
          {isInsideFolder && !inCollection && !inSeries && (
            <FocusLayerContext.Provider value="folder">
            <AnimationActiveProvider active={!isCatalogCovered && isInsideFolder}>
            <View style={styles.seriesFolderOverlay}>
              <View style={styles.seriesNavRow}>
                <FocusableButton focusId="f_back" isHeaderControl={true} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={[styles.backFolderBar, { flex: 1, marginHorizontal: 0, marginBottom: 0 }]} onPress={goBack}>
                  <Icon name="arrow-back" size={18} color="white" />
                  <Text style={styles.backFolderText} numberOfLines={1}>
                    {seriesParentTitle ? `Back • ${seriesParentTitle}` : `Back • ${decodeURIComponent(currentPath)}`}
                  </Text>
                </FocusableButton>


              </View>
              <TopSyncProgressBar visible={refreshing && isInsideFolder} />

              {folderLoading ? (
                <ShimmerCardGrid columns={numColumns} count={6} />
              ) : (
                <FlatList
                  focusable={false}
                  key={`folder-catalog-${currentPath}-${viewMode}-${numColumns}`}
                  data={folderDisplayedFiles}
                  onViewableItemsChanged={onPosterView}
                  numColumns={numColumns}
                  {...catalogWindow}
                  getItemLayout={listWidth > 0 && (numColumns === 1 || episodeGrid) ? folderRowLayout : undefined}
                  ref={folderViewport.attachList}
                  onScrollBeginDrag={beginFolderDrag}
                  onScroll={folderViewport.onScroll}
                  onScrollEndDrag={folderViewport.onScroll}
                  scrollEventThrottle={16}
                  keyboardShouldPersistTaps="handled"
                  refreshControl={folderRefresh}
                  contentContainerStyle={[styles.catalogContent, mobileListInset]}
                  keyExtractor={catalogItemKey}
                  renderItem={renderFolderItem}
                />
              )}
            </View>
            </AnimationActiveProvider>
            </FocusLayerContext.Provider>
          )}
        </HomeRevealSurface>
        {!IS_TV && catalogHeader}
      </SafeAreaListener>
      </Motion.View>

      {seriesPage && <FocusLayerContext.Provider value="series">
        <ActiveLayerContext.Provider value={watchingSeries && currentActiveLayer === 'player' ? 'series' : isCatalogCovered ? 'covered' : currentActiveLayer}>
        {!IS_TV && !watchingSeries && !episodeRoute && relatedSeries &&
          <Motion.View testID="related-backing" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.browseRoot, seriesMotion.backing]}/>}
        {watchingSeries && <Motion.View pointerEvents="none" style={[styles.watchScrim, floating.scrimStyle]}/>}
        <Motion.View testID="series-viewport" pointerEvents={!launchingInline && (watchingSeries || !isCatalogCovered) ? 'box-none' : 'none'}
          style={[StyleSheet.absoluteFill, watchingSeries && {top: bounds.below}, watchingSeries ? seriesOpacity :
            episodeRoute ? detailMotion.grid : !IS_TV && seriesMotion.screen]}>
        <SeriesDetail key={seriesPath} {...seriesPage} rootTop={dockInsets.top}
          seasonQuality={number => {
            const choice = seriesPage.choices.get(number);
            return choice && <SelectedVersionCard buttonId="series_quality_btn" instant={reduceChromeMotion} Button={FocusableButton}
              options={choice.options} selectedIndex={choice.selectedIndex} open={qualityPicker.visible && seasonChoice === choice}
              show={() => { setQualitySeason(number); qualityPicker.show(); }}/>;
          }}
          playingKey={session ? historyKey(session.file, session.path) || undefined : undefined} paused={isPaused || !appInForeground}
          inlineEpisode={watchingSeries ? selectedFile?.name : undefined}
          inlineHeader={watchingSeries ? <Animated.View style={{opacity: inlineReveal}}>{details?.content}</Animated.View> : null}
          episodeRevision={episodeRevision}
          bottomClearance={docked ? bounds.miniHeight + Math.max(0, bounds.dock - dockInsets.bottom) : 0}
          reduced={reduceChromeMotion} Button={FocusableButton}
          listAction={<OnyxHeartButton Button={FocusableButton} buttonId="series_fav_btn"
            saved={!!watchlist[seriesListKey]} onToggle={() => toggleWatchlist(seriesListKey)}/>}
          chooseSeason={handleSelectSeason}
          recordFocus={onRecordCatalogFocus} active={watchingSeries || !isCatalogCovered} busy={folderLoading} activeKey={activeSeason?.path}
          refresh={seriesPath.startsWith('episodes:') ? undefined : zipParentBackupRef.current ? refreshSeriesArchive : handleRefresh}
          refreshing={refreshing} back={watchingSeries ? playerBack : closeCollection} details={openSeriesEpisode}
          start={choice => { if (choice.history) void resumeFromHistory(choice.history); else onPlayCatalogCard(choice.file); }}/>
        </Motion.View>
        </ActiveLayerContext.Provider>
      </FocusLayerContext.Provider>}
      {inCollection && <FocusLayerContext.Provider value="collection">
        <View testID="collection-viewport" style={StyleSheet.absoluteFill}
          pointerEvents={isCatalogCovered ? 'none' : 'auto'} importantForAccessibility={isCatalogCovered ? 'no-hide-descendants' : 'auto'}>
          <MovieCollection key={currentPath} active={!isCatalogCovered} name={directoryName} art={collectionArt[directoryName]} movies={moviesInFolder}
            loading={folderLoading} Button={FocusableButton} open={onCatalogCardPress} start={startCollection} back={closeCollection} recordFocus={onRecordCatalogFocus}/>
        </View>
      </FocusLayerContext.Provider>}
      </AnimationActiveProvider>
      </ActiveLayerContext.Provider>
      </View>
      </CatalogSurface>
      {openingNotice && <NotificationDetailsSkeleton/>}
      {!openingNotice && canExitHome && !updateBannerVisible && activeCategory === 'all' &&
        <HomeExitPrompt key={activeProfile?.id} bottom={dockInsets.bottom} reduced={reduceChromeMotion}/>}

      {filterSheet.visible && <FocusLayerContext.Provider value="catalogFilters">
        <HomeFilterSheet instant={reduceChromeMotion} control={filterSheet} value={homeFilters} change={changeHomeFilters} inset={dockInsets.bottom} Button={FocusableButton}/>
      </FocusLayerContext.Provider>}
      {renderDownloadsOverlay()}
      {relatedMovieRoute && <Motion.View testID="related-backing" pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.browseRoot, {zIndex: 49}, detailMotion.backing]}/>}
      {portrait && !watchingSeries && <Motion.View testID="watch-scrim" pointerEvents="none" style={[styles.watchScrim, {zIndex: 49}, floating.scrimStyle]}/>}
      <ActiveLayerContext.Provider value={portrait && currentActiveLayer === 'player' ? 'detail' : currentActiveLayer}>
        {details?.overlay}
      </ActiveLayerContext.Provider>
      <PosterOverlay bridge={posterBridge}/>
      {qualityPicker.visible && <FocusLayerContext.Provider value="quality">
        <VersionSheet instant={reduceChromeMotion} Button={FocusableButton} options={seasonChoice?.options ?? versionOptions}
          selectedIndex={seasonChoice?.selectedIndex ?? selectedVersionIndex} playingIndex={playingIndex}
          control={qualityPicker} choose={seasonChoice ? index => rememberEpisodeQuality(seasonChoice.files[index]) : chooseQuality} />
      </FocusLayerContext.Provider>}
      {/* Stationary underlay spans the status inset and the entire inline slot.
          Only a downward dock gesture should reveal the feed behind it. */}
      {(portrait || launchingInline || (activeTrailer && !activeTrailer.fullscreen)) &&
        <Motion.View testID="inline-video-backing" pointerEvents="none"
          style={[styles.inlineVideoBacking, {height: bounds.below}, backingOpacity]}/>}
      <ActiveLayerContext.Provider value={docked ? 'player' : currentActiveLayer}>
        {renderPlayerOverlay()}
      </ActiveLayerContext.Provider>
      {activeTrailer && <InlineTrailer key={activeTrailer.cacheKey} trailer={activeTrailer}
        top={dockInsets.top} height={bounds.height} reveal={inlineReveal}
        artwork={{file: selectedFile, episode: selectedEpisode, meta: inspectedArt,
          parent: selectedEpisode ? seriesArt : undefined, reduced: reduceChromeMotion}}
        onAction={action => {
          if (action === 'back') trailerBack();
          else if (action === 'fullscreen') setTrailer({...activeTrailer, fullscreen: true});
          else {
            setTrailer(null);
            if (action === 'failure') Alert.alert('Trailer unavailable', 'Please try again later.');
          }
        }}/>}
      {renderHdrChoiceModal()}
      {hubOpen && <ProfileHub debugModeEnabled={debugMode.enabled} disableDebug={debugMode.disable} nav={profileNavigation} version={updates.model.current}
        close={closeHub} show={openStudio} refresh={() => { closeHub(); handleRefresh(); }}
        check={updates.supported ? () => { closeHub(); updates.check(); } : undefined}/>}
      {diagnostics && <StudioDiagnostics instant={reduceChromeMotion} page={diagnostics}
        control={{...studio, onClosed: finishStudio}} caps={hdrCaps} version={updates.model.current}
        confirm={() => closeStudioThen(onLogout)} />}
      {showAudioBrowserModal && playMode === 'internal' && (
        <InAppAudioFileBrowser
          visible={true}
          currentAudioUri={externalAudio?.uri}
          onSelectAudio={track => {
            setExternalAudio({ name: track.name, uri: track.uri });
            trackSession.audio = true;
            setSelectedAudio({ type: 'external', value: track.name });
          }}
          onOpenSystemPicker={() => {
            setShowAudioBrowserModal(false);
            void handlePickAudioFile();
          }}
          onClose={() => setShowAudioBrowserModal(false)}
        />
      )}
      {updates.supported && <UpdateModal updates={updates} atHome={updateHome} onBannerFocus={recordBannerFocus} />}
    </View>
    </FocusLayerContext.Provider>
    </HeaderFocusableContext.Provider>
    </ActiveLayerContext.Provider>
    </ArtworkEnabled.Provider>
    </CatalogWindow.Provider>
    </ReduceCardMotion.Provider>
    </LiveBackdrop.Provider>
    </SafeAreaInsetsContext.Provider>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07070B' },
  browseRoot: {backgroundColor: '#08090D'},
  concealedCatalog: {opacity: 0},
  catalogViewport: { flex: 1 },
  noticeCover: {...StyleSheet.absoluteFill, zIndex: 40, backgroundColor: '#07080C', overflow: 'hidden'},
  fixedCatalogHeader: {position: 'absolute', zIndex: 1, left: 0, top: 0, right: 0, paddingTop: homeHeaderTop},
  headerScrim: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, rgba(7,8,12,0.50), rgba(7,8,12,0))'},
  seriesFolderOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#0B0C10', zIndex: 20 },
  securityAlertScreen: { flex: 1, backgroundColor: '#0B0C10', alignItems: 'center', justifyContent: 'center', padding: 32 },
  securityAlertTitle: { color: 'white', fontSize: 20, fontWeight: '800', marginTop: 14 },
  securityAlertSub: { color: '#99A3B3', fontSize: 13, textAlign: 'center', lineHeight: 20, marginTop: 8 },
  homeHeaderDivider: {height: StyleSheet.hairlineWidth, backgroundColor: '#25232B', marginTop: -4, marginBottom: 8},
  topHeaderBar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 6, paddingHorizontal: homeHeaderInset, marginBottom: 12 },
  homeHeaderActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', marginLeft: 'auto', maxWidth: '100%', gap: 8 },
  headerTitle: { color: '#FFFFFF', fontSize: 21, fontWeight: '800', letterSpacing: 0.4 },
  headerIconBtn: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.055)' },
  dlBadgeDot: { position: 'absolute', top: -4, right: -4, backgroundColor: '#E50914', minWidth: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  dlBadgeDotText: { color: 'white', fontSize: 9, fontWeight: '900' },
  exitPrompt: {position: 'absolute', alignSelf: 'center', maxWidth: '90%', paddingVertical: 10, paddingHorizontal: 18,
    backgroundColor: '#12131AF5', borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)'},
  exitPromptText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14, color: '#FFFFFF', textAlign: 'center'},
  avatarSlot: {width: 34, height: 34, borderRadius: 17, overflow: 'hidden'},
  avatarRim: {...StyleSheet.absoluteFill, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)'},
  hiddenHero: {height: 0, overflow: 'hidden'},
  searchRow: {flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, marginBottom: 10, borderRadius: 14,
    overflow: 'hidden'},
  searchBarInput: { flex: 1, color: 'white', paddingVertical: 11, paddingHorizontal: 10, fontSize: 15 },
  seriesNavRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 14, marginBottom: 10, gap: 8 },
  backFolderBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#181C24', paddingVertical: 9, paddingHorizontal: 14, marginHorizontal: 14, borderRadius: 8, marginBottom: 10, gap: 8, borderWidth: 2, borderColor: 'transparent' },
  backFolderText: { color: '#DDD', fontSize: 13, fontWeight: '600', flex: 1 },
  catalogFocused: {zIndex: 2, boxShadow: '0 0 8px rgba(255,255,255,0.35)'},
  fillArt: {position: 'absolute', width: '100%', height: '100%', left: 0, top: 0},
  feature: {height: IS_TV ? 204 : 218, marginHorizontal: 5, marginBottom: 17, borderRadius: 18, overflow: 'hidden',
    justifyContent: 'flex-end', backgroundColor: '#241923', backgroundImage: 'linear-gradient(115deg, #381927, #211D30, #121219)'},
  featureContent: {paddingHorizontal: 20, paddingBottom: 15, alignItems: 'flex-start', gap: 6},
  featureMeta: {flexDirection: 'row', alignItems: 'center', gap: 7}, featureYear: {color: '#E6DFE5', fontSize: 12, fontWeight: '600'},
  featureTitle: {color: '#FFFFFF', fontSize: IS_TV ? 35 : 30, fontWeight: '800', letterSpacing: -1},
  featurePlay: {borderRadius: 22, minHeight: 40, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#F8F5F8'},
  featurePlayText: {color: '#17151B', fontSize: 15, fontWeight: '800'},
  cwSection: {marginBottom: 15}, cwSectionTitle: {color: '#F6F4F7', fontSize: 19, fontWeight: '700', letterSpacing: -0.4, marginLeft: 6, marginBottom: 8},
  cwCard: {width: IS_TV ? 238 : 210, marginVertical: 5, position: 'relative'},
  cwAction: {borderRadius: 12, overflow: 'hidden'},
  cwImageWrap: {width: '100%', aspectRatio: 16 / 9, backgroundColor: '#211C28'},
  cwTvRemove: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 7, paddingVertical: 4, paddingHorizontal: 9},
  cwRemoveBtn: {position: 'absolute', top: 5, right: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(8,8,14,0.78)', alignItems: 'center', justifyContent: 'center', zIndex: 10},
  cwBadgeWrap: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  cwPlayBadge: {width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(224,222,236,0.22)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.48)', alignItems: 'center', justifyContent: 'center'},
  cwFooter: {position: 'absolute', bottom: 8, left: 11, right: 8},
  cwTitle: {color: 'white', fontSize: 14, fontWeight: '700'}, cwTimeText: {color: '#D8D3DB', fontSize: 10, fontWeight: '500'},
  resumeBarBg: {position: 'absolute', bottom: 0, left: 0, right: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.21)'},
  resumeBarFill: {height: '100%', backgroundColor: '#F73860', boxShadow: '0 0 5px rgba(254,52,96,0.75)'},
  emptyFilter: {padding: 24, textAlign: 'center', color: '#B7B8C7', fontFamily: 'PlusJakartaSans-Medium'},
  catalogContent: {paddingHorizontal: 10, paddingBottom: 30},
  posterGridSlot: {marginHorizontal: '1.2%', marginBottom: 12, marginTop: 3},
  posterCard: {borderRadius: 10}, posterImageContainer: {width: '100%', aspectRatio: 2 / 3, backgroundColor: '#191820', borderRadius: 10, overflow: 'hidden'},
  posterTopBadges: {position: 'absolute', left: 5, right: 5, top: 5, flexDirection: 'row', flexWrap: 'wrap', gap: 3},
  posterBottomRow: {position: 'absolute', bottom: 6, left: 6, right: 6, alignItems: 'center', justifyContent: 'space-between', flexDirection: 'row'},
  posterCardFooter: {paddingHorizontal: 2, paddingTop: 6, gap: 3},
  posterTitle: {color: '#F4F2F5', lineHeight: 18, fontSize: IS_TV ? 15 : 13, fontWeight: '700'},
  spaciousPosterTitle: {fontSize: 15},
  posterYear: {color: '#B2AAB8', fontSize: 11, lineHeight: 14},
  listCard: {flexDirection: 'row', alignItems: 'center', backgroundColor: '#17161E', marginHorizontal: 6, marginVertical: 5, padding: 5, borderRadius: 12},
  listTint: {...StyleSheet.absoluteFill, opacity: 0.17, overflow: 'hidden', borderRadius: 12},
  listAction: {flex: 1, flexDirection: 'row', alignItems: 'center', padding: 3, borderRadius: 9},
  listPosterFallback: {width: 48, height: 72, borderRadius: 6, overflow: 'hidden', backgroundColor: '#211F2A', alignItems: 'center', justifyContent: 'center'},
  listCardBody: {flex: 1, marginHorizontal: 10, gap: 4}, listCardTitle: {color: '#FFF', fontSize: 16, fontWeight: '700'},
  listCardMetaRow: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5},
  cardSubText: {color: '#C1B9C6', fontSize: 12}, listEnd: {alignItems: 'flex-end', gap: 6, paddingRight: 6},
  listPlay: {width: 43, height: 32, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2EEF4'},
  tvFocused: { borderColor: '#FFD700', borderWidth: 2, backgroundColor: 'rgba(255, 215, 0, 0.22)' },
  watchScrim: {...StyleSheet.absoluteFill, backgroundColor: '#000000'},
  detailScreen: {...StyleSheet.absoluteFill, zIndex: 50, backgroundColor: '#07070B'},
  detailStickyBar: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 60 },
  detailStickyRow: { paddingTop: (StatusBar.currentHeight || (Platform.OS === 'android' ? 28 : 44)) + 6, paddingBottom: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailStickyBackBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(12, 14, 20, 0.72)', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.14)' },
  detailStickyTitle: { flex: 1, color: '#FFFFFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
  detailHero: {width: '100%', backgroundColor: '#07070B', overflow: 'hidden'},
  detailHeroShade: {...StyleSheet.absoluteFill,
    backgroundImage: 'linear-gradient(180deg, rgba(7,7,11,0.4) 0%, rgba(7,7,11,0.04) 28%, rgba(7,7,11,0.18) 52%, rgba(7,7,11,0.76) 82%, #07070B 100%)'},
  detailBackTopBtn: { position: 'absolute', top: 40, left: 16, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  detailFavTopBtn: { position: 'absolute', top: 40, right: 16, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  detailContent: {width: '100%', maxWidth: 980, alignSelf: 'center', paddingHorizontal: IS_TV ? 32 : 18, marginTop: -65},
  detailHeaderRow: {minHeight: IS_TV ? 168 : 132, flexDirection: 'row', alignItems: 'flex-end', gap: IS_TV ? 20 : 14},
  detailPosterSlot: {width: IS_TV ? 112 : 88, aspectRatio: 2 / 3, alignSelf: IS_TV ? 'flex-end' : 'flex-start'},
  detailPosterThumb: {width: IS_TV ? 112 : 88, aspectRatio: 2 / 3, borderRadius: 12, backgroundColor: '#17161E', elevation: 5, boxShadow: '0 5px 14px rgba(0,0,0,0.38)'},
  detailTitle: {color: '#F8F5F8', fontSize: IS_TV ? 32 : 26, lineHeight: IS_TV ? 37 : 31, letterSpacing: -0.6, fontWeight: '800'},
  detailBadgeSkeleton: {width: 48, height: 18, borderRadius: 6, backgroundColor: '#171A22'},
  detailMetaViewport: {flexGrow: 0, minHeight: 24, marginTop: 9},
  detailMetaRow: {flexDirection: 'row', alignItems: 'center', flexWrap: 'nowrap', gap: 5},
  detailYearText: { color: '#B0BAC9', fontSize: 14, fontWeight: '700' },
  detailOverview: {color: '#D0CBD4', fontSize: IS_TV ? 16 : 15, lineHeight: synopsisLine},
  detailActionButtons: {marginTop: 22, gap: 9},
  detailPosterArt: {width: '100%', height: '100%', borderRadius: 12},
  inspectingButton: {backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: 0},
  playRemaining: {color: '#56515B', fontSize: 12, marginLeft: 3},
  detailActionRow: {flexDirection: 'row', gap: 6},
  detailActionPill: {flex: 1, minWidth: 0, minHeight: 55, paddingVertical: 6, paddingHorizontal: 2, gap: 4,
    alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(25,24,32,0.92)', borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(235,227,241,0.20)'},
  detailActionLabel: {color: '#EEEAF0', fontSize: IS_TV ? 13 : 12, fontWeight: '600'},
  detailDisabled: {opacity: 0.45},
  detailDownloadStatus: {color: '#BBB4C0', fontSize: 12},
  episodeSection: {marginTop: 14},
  detailNextEpisode: {flexDirection: 'row', gap: 10, alignItems: 'center', padding: 13, borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(235,227,241,0.2)', backgroundColor: '#191820'},
  synopsisReserve: {opacity: 0, paddingBottom: synopsisToggleHeight - synopsisLine},
  synopsisMeasure: {position: 'absolute', left: 0, right: 0, opacity: 0},
  synopsisToggle: {...(!IS_TV && {borderWidth: 0, borderColor: 'transparent'}), minHeight: synopsisToggleHeight, alignSelf: 'flex-start', flexDirection: 'row', gap: 4, alignItems: 'center', borderRadius: 8},
  miSubPrimary: {backgroundColor: 'rgba(99,40,53,0.23)', borderColor: 'rgba(226,122,145,0.42)'},
  primaryPlayButton: {minHeight: 52, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#F8F5F8'},
  primaryPlayButtonText: {color: '#151319', fontSize: 16, fontWeight: '800'},
  secondaryPlayButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#1E2430', paddingVertical: 13, paddingHorizontal: 20, borderRadius: 10, gap: 8, borderWidth: 2, borderColor: '#2E3748' },
  specStrip: {marginTop: 8, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', backgroundColor: 'rgba(255,255,255,0.04)', flexDirection: 'row', alignItems: 'center', gap: 6},
  specSummary: {flex: 1, color: '#C9CBD0', fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, fontVariant: ['tabular-nums']},
  specLink: {color: '#fff', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12},
  specClose: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.08)'},
  miTileLabel: { color: '#78849A', fontSize: 9.5, fontWeight: '800', letterSpacing: 0.8, marginBottom: 5 },
  miTileBadgesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  miSpecRow: { marginTop: 4 },
  miSpecValue: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
  miTrackPillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  miAudioPill: {backgroundColor: 'rgba(36,34,44,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(225,221,232,0.22)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 9},
  miAudioPillPreferred: {backgroundColor: 'rgba(90,63,28,0.26)', borderColor: 'rgba(239,199,131,0.54)'},
  miAudioRowInner: { flexDirection: 'row', alignItems: 'center' },
  miAudioPillText: { color: '#CBD5E1', fontSize: 11.5, fontWeight: '600' },
  miSubPill: {backgroundColor: 'rgba(36,34,44,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(225,221,232,0.20)', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 9},
  miSubPillText: { color: '#A8B3C5', fontSize: 11, fontWeight: '600' },
  sourceFileDivider: { marginTop: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#1E2430' },
  rawFileLabel: { color: '#6C7789', fontSize: 10, fontWeight: '800', letterSpacing: 1, marginBottom: 4 },
  seasonCheck: {width: 25, height: 25, alignItems: 'center', justifyContent: 'center', borderRadius: 13,
    backgroundColor: 'rgba(229,9,20,0.12)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(229,9,20,0.45)'},
  formatCard: {backgroundColor: '#12141B', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)',
    padding: 16, paddingTop: 12, maxWidth: 400},
  formatHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12},
  formatTitle: {fontSize: 18, fontFamily: 'PlusJakartaSans-Bold', color: '#FFFFFF'},
  formatClose: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)'},
  formatTiles: {flexDirection: 'row', alignItems: 'stretch', gap: 12},
  formatOption: {flex: 1, minHeight: 88, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 8,
    borderRadius: 14, borderWidth: 1},
  formatViolet: {backgroundColor: 'rgba(157,111,255,0.09)', borderColor: 'rgba(185,147,255,0.32)'},
  formatAmber: {backgroundColor: 'rgba(243,182,75,0.08)', borderColor: 'rgba(246,199,111,0.32)'},
  formatName: {fontSize: 16, fontFamily: 'PlusJakartaSans-Bold', color: '#FFFFFF'},
  formatDesc: {fontSize: 12, fontFamily: 'PlusJakartaSans-Medium'},
  hdrModalCard: { width: '100%', maxWidth: 400, backgroundColor: '#141821', borderRadius: 16, padding: 20, borderWidth: 1, borderColor: '#2D3546' },
  hdrModalEyebrow: { color: '#E50914', fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  hdrModalTitle: { color: 'white', fontSize: 20, fontWeight: '800', marginTop: 4 },
  storageHintPill: {flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: 'rgba(29,29,39,0.90)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)'},
  storageHintText: {color: '#DED9E3', fontSize: 12, fontWeight: '600'},
  emptyDownloadsBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 34 },
  emptyDownloadsTitle: { color: 'white', fontSize: 18, fontWeight: '800', marginTop: 14 },
  emptyDownloadsSub: { color: '#8C97A8', fontSize: 13, textAlign: 'center', lineHeight: 20, marginTop: 8 },
  dlItemCard: {backgroundColor: 'rgba(20,22,30,0.94)', borderRadius: 18, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)', overflow: 'hidden'},
  dlPosterThumb: {width: 58, aspectRatio: 2 / 3, borderRadius: 10, backgroundColor: '#201D27'},
  dlPosterFallback: {width: 58, aspectRatio: 2 / 3, borderRadius: 10, backgroundColor: '#201D27', alignItems: 'center', justifyContent: 'center'},
  dlArtTint: {...StyleSheet.absoluteFill, opacity: 0.10},
  dlSpeedPill: {flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 3,
    borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(155,203,187,0.26)', backgroundColor: 'rgba(47,82,71,0.35)'},
  dlItemTitle: { color: 'white', fontSize: 16, fontWeight: '800' },
  dlItemFile: {color: '#C1B9C8', fontSize: 12},
  dlMissing: {fontFamily: 'PlusJakartaSans', fontSize: 13, fontWeight: '700', color: '#FFB0BC'},
  dlStatsRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, justifyContent: 'space-between'},
  dlStatsText: { color: '#A5B0C2', fontSize: 11, fontWeight: '600' },
  dlSpeedText: {color: '#B6D6CC', fontSize: 11, fontWeight: '600'},
  dlActionsRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7, marginTop: 12},
  dlPrimaryBtn: {minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, gap: 5, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, borderColor: '#62515D', backgroundColor: '#31262F'},
  dlSecondaryBtn: {minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, gap: 5, borderRadius: 19, borderWidth: StyleSheet.hairlineWidth, borderColor: '#4C4654', backgroundColor: '#24232D'},
  dlDeleteBtn: {marginLeft: 'auto', width: 37, height: 37, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: '#57454E', backgroundColor: 'rgba(74,47,55,0.35)'},
  dlBtnText: { color: 'white', fontSize: 13, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  downloadsOverlayScreen: {...StyleSheet.absoluteFill, zIndex: 40, backgroundColor: '#07070B', paddingTop: 38},
  discErrorCard: {flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch', paddingHorizontal: 12, paddingVertical: 9,
    marginBottom: 10, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)'},
  discErrorText: {flex: 1, fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, lineHeight: 18, color: '#E1E3E9'},
  versionHeading: {fontFamily: 'PlusJakartaSans-SemiBold', color: 'rgba(255,255,255,0.62)', fontSize: 11, letterSpacing: 1.2},
  compactTrack: {minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10},
  inlineVideoBacking: {position: 'absolute', top: 0, left: 0, right: 0, zIndex: 119, backgroundColor: '#000000'},
  portraitSettings: {position: 'absolute', zIndex: 155, backgroundColor: '#000000'},
  // Elevate the transparent sibling above the poster plane. The video frame
  // stays flat inside it so docking never adds a shadow to the picture.
  dockedLayer: {elevation: 1},
  playerWrapper: { ...StyleSheet.absoluteFill, width: '100%', height: '100%', zIndex: 120, backgroundColor: 'black' },
  // Android uses drawing siblings to compute the transparent region above a SurfaceView.
  // Keep a full-window drawable even between HUD fades; a transparent color alone is elided by RN.
  playerOverlayViewport: {...StyleSheet.absoluteFill, width: '100%', height: '100%', overflow: 'visible', zIndex: 1},
  playerOverlayDrawable: {backgroundImage: Platform.OS === 'android' ? 'linear-gradient(180deg, transparent 0%, transparent 100%)' : undefined},
  videoPlayer: { position: 'absolute', top: 0, left: 0, bottom: 0, right: 0 },
  playerBufferingOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  pgsHint: { color: '#A1A1AA', fontSize: 12, marginHorizontal: 14, marginVertical: 6 },
  externalSubtitleContainer: { position: 'absolute', left: 24, right: 24, alignItems: 'center', justifyContent: 'center' },
  externalSubtitleText: { color: '#FFFFFF', backgroundColor: 'transparent', fontWeight: '700', textAlign: 'center', textShadowColor: 'rgba(0, 0, 0, 0.95)', textShadowOffset: { width: 1.5, height: 1.5 }, textShadowRadius: 4 },
  seekOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, justifyContent: 'center', paddingHorizontal: 60 },
  netflixSeekBubble: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0, 0, 0, 0.55)', width: 92, height: 92, borderRadius: 46 },
  seekText: { color: 'white', fontSize: 13, fontWeight: '800', marginTop: 2 },
  netflixTopBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  netflixCircleBtn: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center'},
  studioTitleBox: {flex: 1, minWidth: 0, paddingHorizontal: 8},
  titleMetadataRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  qualityBadge: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 10, paddingHorizontal: 5, borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.38)', backgroundColor: 'rgba(255,255,255,0.08)'},
  studioMetadata: {flexShrink: 1, color: '#BFC4CE', fontFamily: 'PlusJakartaSans-Medium', fontSize: 12},
  netflixMainTitle: { color: '#FFFFFF', fontSize: 17, fontFamily: 'PlusJakartaSans-Bold', letterSpacing: 0.3 },
  netflixTopRightRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  netflixCenterRow: { ...StyleSheet.absoluteFill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 54 },
  netflixSeekCircleBtn: {width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center'},
  netflixMainPlayBtn: { width: 68, height: 68, borderRadius: 34, backgroundColor: 'rgba(15,15,20,0.68)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  bufferingPlayButton: {backgroundColor: 'transparent', borderColor: 'transparent'},
  netflixScrubberRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 2 },
  netflixTimeLabel: { fontVariant: ['tabular-nums'], color: '#E6ECF5', fontSize: 12, fontWeight: '700', minWidth: 52, textAlign: 'center' },
  netflixProgressHitBox: { flex: 1, height: 28, justifyContent: 'center' },
  netflixProgressTrack: { height: 3, backgroundColor: 'rgba(255,255,255,0.28)', borderRadius: 2 },
  netflixProgressFill: { height: 3, backgroundColor: '#FFFFFF', borderRadius: 2, position: 'absolute' },
  scrubLabel: { position: 'absolute', bottom: 30, width: 160, alignItems: 'center', zIndex: 110 },
  scrubTimePill: { marginTop: 5, backgroundColor: 'rgba(10, 12, 18, 0.88)', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  scrubTimeText: { fontVariant: ['tabular-nums'], color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  netflixActionRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  actionGroup: {flexDirection: 'row', gap: 12},
  studioAction: {flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingVertical: 8, borderRadius: 16},
  netflixActionText: {color: 'white', fontSize: 13, fontFamily: 'PlusJakartaSans-SemiBold'},
  trackHeading: {fontFamily: 'PlusJakartaSans-SemiBold', letterSpacing: 1.5, color: '#BCC3CF', fontSize: 12, paddingVertical: 8},
  columnDivider: {borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.08)'},
  chosenText: {color: 'white', fontFamily: 'PlusJakartaSans-SemiBold'},
  settingsList: {alignSelf: 'center', width: '100%', maxWidth: 560, paddingVertical: 6},
  trackActive: {backgroundColor: 'rgba(255,255,255,0.09)'},
  stepper: {flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.11)', borderRadius: 99},
  defaultTrackBadge: {marginLeft: 'auto', color: '#B9BAC2', fontFamily: 'PlusJakartaSans-Medium', fontSize: 10, paddingHorizontal: 6},
  externalOption: {alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', paddingVertical: 7},
  menuItem: {marginBottom: 3, flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 9, borderRadius: 14},
  menuItemText: {color: 'rgba(255,255,255,0.72)', fontFamily: 'PlusJakartaSans-Medium', fontSize: 14, marginLeft: 8, flexShrink: 1},
  adjustRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  adjustLabel: { color: '#AAA', fontSize: 13, flex: 1, fontFamily: 'PlusJakartaSans-SemiBold' },
  adjustBtn: { width: 30, height: 30, borderRadius: 17, justifyContent: 'center', alignItems: 'center' },
  adjustValue: { color: 'white', fontSize: 14, fontFamily: 'PlusJakartaSans-SemiBold', fontVariant: ['tabular-nums'], width: 68, textAlign: 'center' },
});

export default function App() {
  return <LoginGate>{(session, logout, onHomeReady, homeVisible) => <AuthenticatedApp homeVisible={homeVisible} key={session.uid} uid={session.uid} idToken={session.idToken} onLogout={logout} onHomeReady={onHomeReady} />}</LoginGate>;
}
