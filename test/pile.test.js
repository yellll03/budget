// The coins in the jar stay whole, stay inside and come to rest, whatever is done to the jar.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { R, createPile } from '../public/pile.js';

const fine = (pile, slack) => {
  pile.coins.forEach((a, i) => {
    assert.ok(Number.isFinite(a.x + a.y + a.turn));
    assert.ok(a.x > 20 + R && a.x < 180 - R && a.y >= 34 && a.y <= 227 - R + .1, `outside at ${a.x} ${a.y}`);
    for (const b of pile.coins.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 2 * R - slack, `overlap of ${2 * R - Math.hypot(a.x - b.x, a.y - b.y)}`);
  });
};
const settle = (pile) => { let frames = 0; while (!pile.resting && frames < 900) { pile.move(1 / 60); frames += 1; } return frames; };

describe('the coins in the jar', () => {
  it('lie still inside the glass, from none to a full jar', () => {
    for (let n = 0; n <= 27; n++) { const pile = createPile(n); assert.equal(pile.coins.length, n); fine(pile, 2); assert.ok(settle(pile) < 900, `${n} never rest`); }
  });
  it('survive hard shaking and a fast mouse, then rest again', () => {
    for (const n of [1, 9, 27]) {
      const pile = createPile(n);
      for (let i = 0; i < 400; i++) pile.move(1 / 60, { tilt: Math.sin(i) * .4, jolt: [Math.sin(i * 1.7) * 900, Math.cos(i * 2.3) * 500], pointer: i % 3 ? [100 + Math.sin(i) * 80, 150 + Math.cos(i * .7) * 70] : null });
      assert.ok(settle(pile) < 900);
      fine(pile, 2.5);
    }
  });
  it('are pushed by the mouse, knocked by a tap and joined by a new one', () => {
    const pile = createPile(6);
    const before = pile.coins.map((c) => [c.x, c.y]);
    for (let i = 0; i < 40; i++) pile.move(1 / 60, { pointer: [30 + i * 3.5, 208] });
    assert.ok(pile.coins.some((c, i) => Math.hypot(c.x - before[i][0], c.y - before[i][1]) > 10));
    settle(pile); const top = Math.min(...pile.coins.map((c) => c.y)); pile.knock(100); pile.move(1 / 20);
    assert.ok(Math.min(...pile.coins.map((c) => c.y)) < top);
    pile.drop(); settle(pile); assert.equal(pile.coins.length, 7); fine(pile, 2);
    pile.fill(3); assert.equal(pile.coins.length, 3);
  });
});
