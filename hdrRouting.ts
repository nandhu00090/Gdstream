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
  dvProfile?: number;
  hasDV?: boolean;
  hasHDR?: boolean;
  hasHDR10?: boolean;
  hasHDR10Plus?: boolean;
  hasHLG?: boolean;
}

export type PlaybackMode = 'dv' | 'hdr' | 'sdr' | 'force_sdr';
export type PlaybackRoute = {mode: PlaybackMode | 'choose' | 'wait'; hdrLabel?: 'HDR10+' | 'HLG'; notice?: string};

export const formatLabels = {
  dv: 'Dolby Vision', hdr: 'HDR10', force_sdr: 'SDR (Tone-Mapped)', sdr: 'SDR',
};

export function formatChoices(route: PlaybackRoute, android: boolean): PlaybackMode[] {
  const modes: PlaybackMode[] = route.mode === 'choose' ? ['dv', 'hdr']
    : route.mode === 'dv' || route.mode === 'hdr' ? [route.mode] : [];
  if (android && (modes.length || route.mode === 'force_sdr')) modes.push('force_sdr');
  return modes;
}

export function formatOptions(route: PlaybackRoute, android: boolean) {
  return formatChoices(route, android).map(mode => ({
    mode,
    label: mode === 'hdr' && route.hdrLabel ? route.hdrLabel : formatLabels[mode],
    focusId: mode === 'dv' ? 'hdr_dv_btn' : mode === 'hdr' ? 'hdr_10_btn' : 'hdr_sdr_btn',
  }));
}

export function resumeFormat(route: PlaybackRoute, preferred?: PlaybackMode, android = true) {
  if (preferred && formatChoices(route, android).includes(preferred)) return preferred;
  return route.mode === 'choose' ? 'dv' : route.mode;
}

export function hasHdr10Base(stream: StreamHdrFlags): boolean {
  return Boolean(stream.hasHDR10Plus || (stream.hasHDR10 ?? (stream.hasHDR && !stream.hasHLG)));
}

export function dvProfileFromTag(value: string): number | undefined {
  const match = value.match(/(?:^|[^a-z0-9])(?:(?:dvhe|dvh1)[ ._-]+|(?:dv|dovi|dolby[ ._-]*vision)[ ._-]+p(?:rofile)?[ ._-]*)0?([578])(?=$|[^a-z0-9])/i);
  return match ? Number(match[1]) : undefined;
}

// Only a fallback for containers with no Dolby Vision configuration record.
// A display lacking HDR support does not make a hybrid stream DV-only.
export function needsProfile5Copy(stream: StreamHdrFlags): boolean {
  if (stream.dvProfile && stream.dvProfile > 0) return stream.dvProfile === 5;
  return !!stream.hasDV && !hasHdr10Base(stream) && !stream.hasHLG;
}

// Undefined means Android is still probing. Null keeps existing routing on platforms without the probe.
export function hdrPlaybackRoute(stream: StreamHdrFlags, caps: DeviceHdrCaps | null | undefined): PlaybackRoute {
  const hdr = hasHdr10Base(stream);
  if (!hdr && !stream.hasDV && !stream.hasHLG) return {mode: 'sdr'};
  if (caps === undefined) return {mode: 'wait'};
  const dv = stream.hasDV && (!caps || caps.dv);
  const hdr10 = hdr && (!caps || caps.hdr10 || caps.hdr10Plus);
  const hlg = stream.hasHLG && (!caps || caps.hlg);
  if (hdr10 || hlg) {
    const route: PlaybackRoute = {mode: dv ? 'choose' : 'hdr'};
    if (!hdr10) route.hdrLabel = 'HLG';
    else if (stream.hasHDR10Plus && (!caps || caps.hdr10Plus)) route.hdrLabel = 'HDR10+';
    return route;
  }
  if (dv) return {mode: 'dv'};
  return {mode: 'force_sdr', notice: 'This display supports SDR (Tone-Mapped) for this video.'};
}
