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

type PlaybackRoute = {mode: 'dv' | 'hdr' | 'sdr' | 'choose' | 'wait'; notice?: string} | {mode: 'blocked'; notice: string};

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
  if (caps && !caps.dv && !canHdr && (hdr || stream.hasDV) && !(stream.hasHLG && caps.hlg))
    return {mode: 'blocked', notice: 'DV and HDR are not supported on your device'};
  if (stream.hasDV && hdr) {
    if (canDv && canHdr) return {mode: 'choose'};
    if (canHdr) return {mode: 'hdr', notice: 'Your display supports HDR10 — plays in HDR10'};
    if (canDv) return {mode: 'dv'};
    return {mode: 'blocked', notice: 'DV and HDR are not supported on your device'};
  }
  if (stream.hasDV && canDv) return {mode: 'dv'};
  if (hdr) return canHdr ? {mode: 'hdr'} : {mode: 'blocked', notice: 'HDR10 / HDR10+ is not supported on your device'};
  if (stream.hasHLG) return !caps || caps.hlg ? {mode: 'sdr'} : {mode: 'blocked', notice: 'HLG is not supported on your device'};
  return {mode: 'blocked', notice: 'Dolby Vision is not supported on your device'};
}
