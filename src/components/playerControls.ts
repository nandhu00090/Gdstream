export const LOCK_HINT_MS = 2500;

export function lockHintTimer(setVisible: (value: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  return {
    reveal() {
      cancel();
      setVisible(true);
      timer = setTimeout(() => setVisible(false), LOCK_HINT_MS);
    },
    cancel,
  };
}

export function episodePresentation(name: string, metadataTitle?: string, season = 1, ordinal = 1) {
  const stem = name.split(/[\\/]/).pop()!.replace(/\.(mkv|mp4|ts|m2ts|webm|avi|mov|m4v)$/i, '');
  const episode = /(?:^|[\s._\[-])(?:s(\d{1,3})[ ._-]*e(\d{1,3})|(\d{1,2})x(\d{1,3})|(?:ep(?:isode)?|e)[ ._-]*(\d{1,3}))(?=$|[^0-9])/i.exec(stem);
  const num = Number(episode?.[2] || episode?.[4] || episode?.[5] || ordinal);
  const series = Number(episode?.[1] || episode?.[3] || season);
  const code = 'S' + String(series).padStart(2, '0') + 'E' + String(num).padStart(2, '0');
  const tail = episode ? stem.slice(episode.index + episode[0].length) : '';
  const clean = tail.split(/(?:^|[\s._\[(\-])(?:\d{3,4}[pi]|4k|uhd|hdr(?:10)?|dv|hs|web(?:[- .]?dl|rip)?|blu[- ]?ray|remux|multi|ddp?\d*|dts|aac|x26[45]|h[ .]?26[45]|hevc|amzn|nf|dsnp)(?=$|[^a-z])/i)[0]
    .replace(/[._]/g, ' ').replace(/^[\s\-[\]()]+|[\s\-[\]()]+$/g, '').trim();
  return {code, season: series, episode: num, title: metadataTitle?.trim() || clean || 'Episode ' + num};
}

export function episodeDisplayTitle(name: string, metadataTitle?: string, season = 1, ordinal = 1) {
  const episode = episodePresentation(name, metadataTitle, season, ordinal);
  return episode.code + ' • ' + episode.title;
}
