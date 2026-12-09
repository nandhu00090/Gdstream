import {flickDots, maskSlots, RADIUS, releaseDots, stepDots, type Body} from '../src/components/passwordPhysics';

const field = {x: 24, y: 188, width: 312, height: 48};
const button = {x: 24, y: 264, width: 312, height: 48};
const card = {width: 360, height: 355, field, button};
const dt = 1 / 120;

test('visible mask dots spill right to left, bounce on the measured CTA, and settle within the rounded floor', () => {
  const dots = releaseDots(12, field);
  expect(releaseDots(5000, field)).toHaveLength(maskSlots(field.width));
  expect(dots[10].delay).toBeCloseTo(0.025);
  expect(dots[11]).toMatchObject({y: field.y + field.height / 2, delay: 0});
  const start = dots[11].x;
  stepDots(dots, card, dt);
  expect(dots[11].x).toBeGreaterThan(start);
  expect(dots[0].x).toBe(field.x + 14 + RADIUS);
  let hitButton = false;
  for (let i = 0; i < 1200; i++) {
    const {vy} = dots[0];
    stepDots(dots, card, dt);
    if (vy > 0 && dots[0].vy < 0 && Math.abs(dots[0].y + RADIUS - button.y) < 1) hitButton = true;
  }
  expect(hitButton).toBe(true);
  for (const p of dots) {
    expect(p.y).toBeGreaterThan(button.y + button.height);
    expect(p.y).toBeLessThanOrEqual(card.height - RADIUS);
    expect(p.x).toBeGreaterThanOrEqual(RADIUS);
    expect(p.x).toBeLessThanOrEqual(card.width - RADIUS);
    expect(Math.abs(p.vx)).toBeLessThan(4);
    expect(Math.abs(p.vy)).toBeLessThan(12);
  }
});

test('a fast touch sweeping the floor wakes only the dots it crosses', () => {
  const floor = {x: 142, y: 350, vx: 0, vy: 0, delay: 0};
  const far = {...floor, x: 28};
  expect(flickDots([floor, far], {x: 95, y: 345}, {x: 187, y: 346}, 1)).toBe(true);
  expect(floor.vx).toBeGreaterThan(0);
  expect(floor.vy).toBeLessThan(0);
  expect(far.vx).toBe(0);
});

test('contact separates loose dots and transfers a flick to the neighboring dot', () => {
  const dots: Body[] = [{x: 90, y: 90, vx: 145, vy: 0, delay: 0}, {x: 98, y: 90, vx: 0, vy: 0, delay: 0}];
  stepDots(dots, card, dt);
  expect(dots[1].x - dots[0].x).toBeCloseTo(2 * RADIUS);
  expect(dots[1].vx).toBeGreaterThan(dots[0].vx);
});
