// The ship leaves Earth, between the packing and the ship's log. DepartureMoment.cs times it and DepartureState.cs draws
// it for the desktop game. In ms:
//
//   0      900   1500                 4300        5000     5900   6400
//   |-ship--|-burn-|
//             |---- Earth falls behind ------------|
//                                  |---the Sun is left---| fades |
//             |---the ship pulls away--|----and is gone----|

import { drawFlying } from './art.js';
import { between, drawGlow, Film, scale, smooth } from './film.js';
import { easeInOut, part } from './moment.js';

const LENGTH = 6400;

const SHIP_COMES = [0, 700];
const BURN = [900, 1500];
const FALL_BEHIND = [1100, 5000];
const SUN_COMES = [3300, 4600];
const PULL_AWAY = [1100, 4300];
const LEAVE = [4100, 5900];
const SHIP_FADES = [5500, 5900];
const END = [5900, LENGTH];

// The first is where the desktop has Earth behind the packing. It falls back towards the Sun.
const EARTH_NEAR = 1.45;
const EARTH_FAR = 0.004;
const EARTH_GONE = 0.03;
const EARTH_PLACE = [0.74, 0.62];
const SUN_PLACE = [0.2, 0.4];
const SUN_SIZE = 2.2;
const SUN_HALO = 16;

const SHIP_NEAR = 0.46;
const SHIP_FAR = 0.006;
const SHIP_FROM = [0.36, 0.56];
const SHIP_AWAY = [0.58, 0.5];
const SHIP_GONE = [0.88, 0.4];

// The nose a little up, in radians.
export const TILT = -0.12;

// The exhaust, in lengths of the ship. It comes out so far behind its middle.
const ENGINE = 0.485;
const PLUME_LENGTH = 1.2;
const PLUME_WIDTH = 0.066;
const FLARE_SIZE = 0.13;
const LEAST_FLARE = 3;
const FLICKER_SPEED = 31;
const FLICKER_SHARE = 0.05;

const SUN_COLOR = '255 219 148';
const FLAME = '102 153 255';
const FLAME_CORE = '237 247 255';

export class Departure extends Film {
  get length() {
    return LENGTH;
  }

  draw(context, time, { at, unit }) {
    // The same share smaller in the same time, as what falls behind does. Its way on the screen shrinks with it.
    const size = scale(EARTH_NEAR, EARTH_FAR, easeInOut(part(time, FALL_BEHIND)));
    const sun = part(time, SUN_COMES);
    context.globalAlpha = Math.min(size / EARTH_GONE, 1) * (1 - sun);
    drawFlying(context, 'earth', at(between(SUN_PLACE, EARTH_PLACE, size / EARTH_NEAR)), size * unit);
    context.globalAlpha = 1;
    drawGlow(context, at(SUN_PLACE), SUN_SIZE, SUN_HALO, SUN_COLOR, sun * (1 - part(time, END)));

    const gone = part(time, LEAVE) ** 2;
    const place = between(between(SHIP_FROM, SHIP_AWAY, smooth(part(time, PULL_AWAY))), SHIP_GONE, gone);
    const light = part(time, SHIP_COMES) * (1 - part(time, SHIP_FADES));
    drawShip(context, at(place), scale(SHIP_NEAR, SHIP_FAR, gone) * unit, light, smooth(part(time, BURN)), time);
  }
}

/** @param {number} burn How far the engine is up. */
function drawShip(context, [x, y], length, light, burn, time) {
  context.save();
  context.translate(x, y);
  context.rotate(TILT);
  context.globalAlpha = light;
  drawFlying(context, 'ship', [0, 0], length);
  context.globalAlpha = 1;
  if (burn > 0) {
    const engine = [-length * ENGINE, 0];
    const flicker = 1 + (FLICKER_SHARE * Math.sin(time / 1000 * FLICKER_SPEED));
    drawPlume(context, engine, length * PLUME_LENGTH * burn * flicker, length * PLUME_WIDTH, burn * light);

    // Even a ship that is only a point has a light that can be seen.
    const flare = Math.max(length * FLARE_SIZE * burn, LEAST_FLARE);
    drawGlow(context, engine, flare / 5, flare, FLAME_CORE, burn * light);
  }

  context.restore();
}

/** Wide and bright at the engine, which is at its right. */
function drawPlume(context, [x, y], length, half, light) {
  for (const [width, strength] of [[1, 0.35], [0.75, 0.35], [0.45, 0.5]]) {
    const color = context.createLinearGradient(x, y, x - length, y);
    color.addColorStop(0, `rgb(${FLAME_CORE} / ${strength * light})`);
    color.addColorStop(0.35, `rgb(${FLAME} / ${strength * 0.42 * light})`);
    color.addColorStop(1, `rgb(${FLAME} / 0)`);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(x, y - (half * width));
    context.quadraticCurveTo(x - (length * 0.5), y - (half * width * 0.7), x - length, y);
    context.quadraticCurveTo(x - (length * 0.5), y + (half * width * 0.7), x, y + (half * width));
    context.fill();
  }
}
