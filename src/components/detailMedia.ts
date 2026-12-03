export function videoMetrics(info: {videoCodec?: string; videoBitrateMbps?: number}) {
  const codec = info.videoCodec?.trim() ?? '';
  // Older cached scans store the video rate only in the native codec label.
  const suffix = /\s*@\s*(\d+(?:\.\d+)?)\s*(Mbps|kbps)$/i.exec(codec);
  const cachedMbps = suffix ? Number(suffix[1]) / (suffix[2].toLowerCase() === 'kbps' ? 1000 : 1) : 0;
  const rate = info.videoBitrateMbps;
  const mbps = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : cachedMbps;
  return {codec: suffix ? codec.slice(0, suffix.index).trim() : codec, mbps,
    label: mbps <= 0 ? '—' : mbps < 1 ? Math.round(mbps * 1000) + ' kbps' : Number(mbps.toFixed(2)) + ' Mbps'};
}
