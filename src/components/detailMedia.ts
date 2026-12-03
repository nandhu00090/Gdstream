export function videoMetrics(info: {videoCodec?: string; videoBitrateMbps?: number; overallBitrateMbps?: number; totalBytes?: number; durationSec?: number}) {
  const codec = info.videoCodec?.trim() ?? '';
  // Older cached scans store the video rate only in the native codec label.
  const suffix = /\s*@\s*(\d+(?:\.\d+)?)\s*(Mbps|kbps)$/i.exec(codec);
  const cachedMbps = suffix ? Number(suffix[1]) / (suffix[2].toLowerCase() === 'kbps' ? 1000 : 1) : 0;
  const rate = info.videoBitrateMbps;
  const bytes = info.totalBytes ?? 0, seconds = info.durationSec ?? 0;
  const overall = bytes > 0 && seconds > 0 ? bytes * 8 / seconds / 1_000_000 : info.overallBitrateMbps;
  const average = overall && Number.isFinite(overall) && overall > 0 ? overall : 0;
  const mbps = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : cachedMbps || average;
  return {codec: suffix ? codec.slice(0, suffix.index).trim() : codec, mbps,
    label: mbps <= 0 ? '—' : mbps < 1 ? Math.round(mbps * 1000) + ' kbps' : Number(mbps.toFixed(2)) + ' Mbps'};
}
