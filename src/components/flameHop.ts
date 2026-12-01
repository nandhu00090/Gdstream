export type Point = {x: number; y: number};
export const contacts = [400, 800, 1200, 1600] as const;
export const diveImpact = 2110;
export const lapMs = 2290;
export const settleMs = 350;

// Sample each parabola once at layout time. Native Animated interpolates between the samples.
export function flameFlight(home: Point, letters: Point[]) {
  const times = [0, 64];
  const xs = [home.x, home.x];
  const ys = [home.y, home.y];
  const add = (t: number, x: number, y: number) => { times.push(t); xs.push(x); ys.push(y); };
  const arcTo = (until: number, target: Point, lift: number) => {
    const last = times.length - 1;
    const t = times[last], x = xs[last], y = ys[last];
    for (let i = 1; i <= 12; i++) {
      const u = i / 12;
      add(t + (until - t) * u, x + (target.x - x) * u, y + (target.y - y) * u - 4 * lift * u * (1 - u));
    }
  };
  letters.forEach((letter, i) => {
    const t = contacts[i];
    arcTo(t, letter, i === 0 ? 15 : 10);
    add(t + 40, letter.x, letter.y + 3.5);
    add(t + 90, letter.x, letter.y - 1);
    add(t + 130, letter.x, letter.y);
  });
  arcTo(diveImpact, home, 17);
  add(lapMs, home.x, home.y);
  return {times, xs, ys};
}
