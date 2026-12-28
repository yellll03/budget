// The coins inside the jar as real round things: they have weight, push each other, and stay inside the glass.
// Positions are in the jar picture's own units. Nothing here draws; jar.js does that.

export const R = 15.5; // a coin
const FINGER = 13; // the mouse pointer, as something that nudges
const GRAVITY = 1500;
const STEP = 1 / 240;
const FLOOR = 226.5;
const CORNER = [47, 204, 22.5]; // the round bottom corners: middle from each side, height, size

/** How far left the glass is at a height. The right side mirrors it. */
const glass = (y) => (y >= 90 ? 23.5 : y <= 54 ? 45.5 : 45.5 - ((y - 54) / 36) * 22);

export function createPile(count) {
  const coins = [];
  let quiet = 0;
  let finger = null; // [x, y] now, and where it goes by the end of the frame

  const make = (x, y, vx = 0, vy = 0) => ({ x, y, vx, vy, turn: ((coins.length * 47) % 30) - 15 });

  function keepInside(c) {
    const left = glass(c.y) + R;
    if (c.x < left) c.x = left; else if (c.x > 200 - left) c.x = 200 - left;
    if (c.y > FLOOR - R) c.y = FLOOR - R;
    if (c.y < 34) c.y = 34;
    const [cx, cy, size] = CORNER;
    const middle = c.x < 100 ? cx : 200 - cx;
    if (c.y > cy && (c.x < cx || c.x > 200 - cx)) {
      const [dx, dy] = [c.x - middle, c.y - cy];
      const far = Math.hypot(dx, dy);
      const most = size - R;
      if (far > most) { c.x = middle + (dx / far) * most; c.y = cy + (dy / far) * most; }
    }
  }

  /** One small step. `pull` is gravity as the jar feels it, sideways and down. */
  function step(pull) {
    const from = coins.map((c) => [c.x, c.y]);
    for (const c of coins) {
      c.vx += pull[0] * STEP; c.vy += pull[1] * STEP;
      c.x += c.vx * STEP; c.y += c.vy * STEP;
    }
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < coins.length; i++) {
        const a = coins[i];
        for (let j = i + 1; j < coins.length; j++) {
          const b = coins[j];
          let dx = b.x - a.x; let dy = b.y - a.y;
          const near = dx * dx + dy * dy;
          if (near >= 4 * R * R) continue;
          let far = Math.sqrt(near);
          if (far < .01) { dx = .01 * (i - j); dy = -.01; far = Math.hypot(dx, dy); }
          const push = (2 * R - far) / 2 / far;
          a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
        }
        if (finger) {
          const [dx, dy] = [a.x - finger[0], a.y - finger[1]];
          const far = Math.hypot(dx, dy) || .01;
          if (far < R + FINGER) { const push = Math.min(.2, R + FINGER - far) / far; a.x += dx * push; a.y += dy * push; }
        }
        keepInside(a);
      }
    }
    let fastest = 0;
    coins.forEach((c, i) => {
      const [x, y] = from[i];
      c.vx = ((c.x - x) / STEP) * .996; c.vy = ((c.y - y) / STEP) * .996;
      const speed = Math.hypot(c.vx, c.vy);
      const most = 1400;
      if (speed > most) { c.vx *= most / speed; c.vy *= most / speed; }
      if (speed < 14) { c.vx *= .9; c.vy *= .9; } // enough grip to come to rest
      c.turn += ((c.x - x) / R) * (180 / Math.PI);
      fastest = Math.max(fastest, speed);
    });
    quiet = fastest < 9 ? quiet + 1 : 0;
  }

  const pile = {
    coins,
    get resting() { return quiet > 60; },
    wake() { quiet = 0; },
    /** Moves everything on by `time` seconds. `jolt` is how much the jar's own speed changed; the coins lag behind it. */
    move(time, { tilt = 0, jolt = [0, 0], pointer = null } = {}) {
      const steps = Math.max(1, Math.min(10, Math.round(time / STEP)));
      if (jolt[0] || jolt[1]) { quiet = 0; for (const c of coins) { c.vx -= jolt[0]; c.vy -= jolt[1]; } }
      const start = finger ?? pointer;
      for (let i = 1; i <= steps; i++) {
        finger = pointer && [start[0] + ((pointer[0] - start[0]) * i) / steps, start[1] + ((pointer[1] - start[1]) * i) / steps];
        step([-Math.sin(tilt) * GRAVITY, Math.cos(tilt) * GRAVITY]);
      }
    },
    /** A tap on the glass. */
    knock(x) { quiet = 0; coins.forEach((c, i) => { c.vy -= 150 + ((i * 53) % 130); c.vx += (c.x - x) * 2 + ((i * 37) % 80) - 40; }); },
    /** One more coin, through the slot. */
    drop() { quiet = 0; coins.push(make(100, 34, ((coins.length * 61) % 70) - 35, 60)); },
    /** The right number of coins, put in and settled out of sight. */
    fill(total) {
      while (coins.length > total) coins.shift();
      while (coins.length < total) { coins.push(make(60 + ((coins.length * 41) % 80), 60 + ((coins.length * 29) % 60))); for (let i = 0; i < 60; i++) step([0, GRAVITY]); }
      for (let i = 0; i < 480 && quiet <= 60; i++) step([0, GRAVITY]);
    },
  };
  pile.fill(count);
  return pile;
}
