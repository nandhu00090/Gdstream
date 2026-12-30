export interface DeviceHdrCaps {
  dv: boolean;
  hdr10: boolean;
  hdr10Plus: boolean;
  hlg: boolean;
  manufacturer?: string;
  model?: string;
  sdkInt?: number;
  androidVersion?: string;
  displayHdrTypes?: number[];
  hardwareDecoders?: string[];
}

export interface StreamHdrFlags {
  hasDV?: boolean;
  hasHDR?: boolean;
  hasHDR10?: boolean;
  hasHDR10Plus?: boolean;
  hasHLG?: boolean;
}

export type PlaybackMode = 'dv' | 'hdr' | 'sdr' | 'force_sdr';
type PlaybackRoute = {mode: PlaybackMode | 'choose' | 'wait'; notice?: string};

export const formatLabels = {
  dv: 'Dolby Vision', hdr: 'HDR10', force_sdr: 'SDR (Tone-Mapped)', sdr: 'SDR',
};

export function formatChoices(route: PlaybackRoute, android: boolean): PlaybackMode[] {
  const modes: PlaybackMode[] = route.mode === 'choose' ? ['dv', 'hdr']
    : route.mode === 'dv' || route.mode === 'hdr' ? [route.mode] : [];
  if (android && (modes.length || route.mode === 'force_sdr')) modes.push('force_sdr');
  return modes;
}

export function resumeFormat(route: PlaybackRoute, preferred?: PlaybackMode, android = true) {
  if (preferred && formatChoices(route, android).includes(preferred)) return preferred;
  return route.mode === 'choose' ? 'dv' : route.mode;
}

export function hasHdr10Base(stream: StreamHdrFlags): boolean {
  return Boolean(stream.hasHDR10Plus || (stream.hasHDR10 ?? (stream.hasHDR && !stream.hasHLG)));
}

// Undefined means Android is still probing. Null keeps existing routing on platforms without the probe.
export function hdrPlaybackRoute(stream: StreamHdrFlags, caps: DeviceHdrCaps | null | undefined): PlaybackRoute {
  const hdr = hasHdr10Base(stream);
  if (!hdr && !stream.hasDV && !stream.hasHLG) return {mode: 'sdr'};
  if (caps === undefined) return {mode: 'wait'};
  const canHdr = !caps || caps.hdr10 || caps.hdr10Plus;
  const canDv = !caps || caps.dv;
  if (stream.hasDV && hdr && canDv && canHdr) return {mode: 'choose'};
  if (stream.hasDV && canDv) return {mode: 'dv'};
  if (hdr && canHdr) return stream.hasDV
    ? {mode: 'hdr', notice: 'Your display supports HDR10 — plays in HDR10'} : {mode: 'hdr'};
  if (!hdr && stream.hasHLG && (!caps || caps.hlg)) return {mode: 'sdr'};
  return {mode: 'force_sdr', notice: 'This display will play the video in SDR (Tone-Mapped).'};
}
