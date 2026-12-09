// Positions are dot centers in card-local dp. Velocities are dp/second.
export type Box = {x: number; y: number; width: number; height: number};
export type SpillBounds = {width: number; height: number; field: Box; button: Box};
export type Body = {x: number; y: number; vx: number; vy: number; delay: number};
export const RADIUS = 4.5;
export const PITCH = 15;
export const INSET = 14;
export const GUTTER = 28;
const CORNER = 22;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

export function maskSlots(width: number) {
  return Math.max(1, Math.floor((width - 48 - INSET - 8) / PITCH));
}

export function releaseDots(count: number, field: Box): Body[] {
  const visible = Math.min(count, maskSlots(field.width));
  return Array.from({length: visible}, (_, i) => ({
    x: field.x + INSET + RADIUS + i * PITCH, y: field.y + field.height / 2,
    vx: 142 + i % 4 * 18, vy: -62 - i % 3 * 10, delay: (visible - i - 1) * 0.025,
  }));
}

// Test the swept touch segment so a fast thumb can pick up a dot between move events.
export function flickDots(dots: Body[], from: {x: number; y: number}, to: {x: number; y: number}, vx: number) {
  const dx = to.x - from.x, dy = to.y - from.y, length2 = dx * dx + dy * dy;
  if (!length2) return false;
  let hit = false;
  for (const p of dots) {
    const t = clamp(((p.x - from.x) * dx + (p.y - from.y) * dy) / length2, 0, 1);
    if (Math.hypot(p.x - from.x - t * dx, p.y - from.y - t * dy) > 22) continue;
    p.vx = clamp(dx * 22 + (vx || 0) * 110, -500, 500);
    p.vy = -Math.min(400, 70 + Math.abs(dy) * 15 + Math.abs(p.vx) * 0.3);
    hit = true;
  }
  return hit;
}

function hitButton(p: Body, b: Box) {
  if (b.width <= 0 || b.height <= 0) return;
  // A rounded rectangle is its inset rectangle expanded by the corner radius.
  const r = Math.min(12, b.width / 2, b.height / 2);
  const dx = p.x - clamp(p.x, b.x + r, b.x + b.width - r);
  const dy = p.y - clamp(p.y, b.y + r, b.y + b.height - r);
  const distance = Math.hypot(dx, dy);
  if (distance >= r + RADIUS) return;
  if (!distance) { // Layout can move the button onto a dot (rotation or a wrapping error).
    p.y = b.y - RADIUS;
    p.vy = Math.min(0, p.vy);
    return;
  }
  const nx = dx / distance, ny = dy / distance;
  p.x += nx * (r + RADIUS - distance);
  p.y += ny * (r + RADIUS - distance);
  const normal = p.vx * nx + p.vy * ny;
  if (normal < 0) {
    p.vx -= 1.42 * normal * nx;
    p.vy -= 1.42 * normal * ny;
  }
  // Keep enough sideways momentum to roll off the ledge after repeated contacts.
  if (ny < -0.9 && Math.abs(p.vx) < 76) p.vx = p.vx < 0 ? -76 : 76;
}

function contain(p: Body, width: number, height: number, dt: number) {
  if (p.x < RADIUS || p.x > width - RADIUS) {
    p.vx = p.x < RADIUS ? Math.abs(p.vx) * 0.54 : -Math.abs(p.vx) * 0.54;
    p.x = clamp(p.x, RADIUS, width - RADIUS);
  }
  if (p.y < RADIUS) { p.y = RADIUS; p.vy = Math.abs(p.vy) * 0.4; }
  if (p.y >= height - RADIUS) {
    p.y = height - RADIUS;
    p.vy = p.vy > 36 ? -0.38 * p.vy : Math.min(p.vy, 0);
    p.vx *= Math.exp(-7 * dt);
  }
  if (p.y <= height - CORNER || (p.x >= CORNER && p.x <= width - CORNER)) return;
  const cx = p.x < CORNER ? CORNER : width - CORNER;
  const dx = p.x - cx, dy = p.y - (height - CORNER);
  const length = Math.hypot(dx, dy);
  if (length <= CORNER - RADIUS) return;
  const nx = dx / length, ny = dy / length;
  p.x = cx + (CORNER - RADIUS) * nx;
  p.y = height - CORNER + (CORNER - RADIUS) * ny;
  const impact = Math.max(0, p.vx * nx + p.vy * ny);
  p.vx -= 1.3 * impact * nx;
  p.vy -= 1.3 * impact * ny;
}

// Small fixed substeps keep fast flicks from tunnelling through the CTA or other dots.
export function stepDots(dots: Body[], bounds: SpillBounds, dt: number) {
  for (const p of dots) {
    if (p.delay > 0) { p.delay -= dt; continue; }
    p.vy += 990 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    hitButton(p, bounds.button);
  }
  for (let i = 0; i < dots.length; i++) {
    const a = dots[i];
    if (a.delay > 0) continue;
    for (let j = i + 1; j < dots.length; j++) {
      const b = dots[j];
      if (b.delay > 0) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) >= 2 * RADIUS || Math.abs(dy) >= 2 * RADIUS) continue;
      const distance = Math.hypot(dx, dy);
      if (distance >= 2 * RADIUS) continue;
      const nx = distance ? dx / distance : 1, ny = distance ? dy / distance : 0;
      const push = (2 * RADIUS - distance) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const impulse = Math.max(0, (a.vx - b.vx) * nx + (a.vy - b.vy) * ny) * 0.68;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
    }
  }
  for (const p of dots) if (p.delay <= 0) contain(p, bounds.width, bounds.height, dt);
}
