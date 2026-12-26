// The lander leaves the ship and comes down, between the survey and the map. LandingMoment.cs times it and
// LandingState.cs draws it for the desktop game. In ms:
//
//   0    500        2300    3000     3900   4600        5500     6500 7000
//   |-ship-|
//      |--casts off--|
//      |--the world comes closer-----|
//                    |--the air glows-------|              where there is air
//                             |--sky--|--clouds go by--|
//                                  |--plain--|--mountains--|
//                                               |-engines, and dust from 5500-|
//                                                                 |dark|
//
// It ends above the ground and not on it: where the lander stands is for the player to say, on the map.

import { art, drawFlying, fetchLanding, flyingPicture } from './art.js';
import { TILT } from './departure.js';
import { between, chance, Film, scale, smooth } from './film.js';
import { easeInOut, part, slowDown } from './moment.js';

const LENGTH = 7000;

const COMES = [0, 500];
const CAST_OFF = [500, 2500];
const LANDER_COMES = [450, 700];
const SHIP_LEAVES = [800, 2700];
const COME_CLOSER = [500, 3900];
const HEAT_COMES = [2300, 2900];
const HEAT_GOES = [3700, 4600];
const SKY_COMES = [2900, 4100];
const CLOUDS_COME = [3300, 3700];
const CLOUDS_GO_BY = [3300, 5700];
const CLOUDS_GO = [5100, 5700];
const PLAIN_COMES = [3500, 5300];
const WORLD_GOES = [4300, 5100];
const MOUNTAINS_COME = [4500, 6500];
const GO_DOWN = [4200, 6700];
const BURN_IN_AIR = [4700, 5300];
const BURN_IN_SPACE = [1500, 2100];
const DUST_SPREADS = [5500, LENGTH];
const END = [6500, LENGTH];

// The upper edge of the world, which becomes the horizon. Its picture is that wide.
const WORLD_FROM = [0.7, 0.4];
const WORLD_TO = [0.5, 0.68];
const WORLD_FAR = 0.8;
const WORLD_CLOSE = 3.2;
const WORLD_RADIUS = 0.45;
const HORIZON = 0.66;

const SHIP_SIZE = 0.4;
const SHIP_FROM = [0.36, 0.32];
const SHIP_GONE = [-0.35, 0.12];

const LANDER_FAR = 0.012;
const LANDER_CLOSE = 0.2;
const LANDER_DOWN = 0.25;
const LANDER_FROM = [0.42, 0.33];
const LANDER_FALLS = [0.5, 0.38];
const LANDER_HOVERS = [0.5, 0.55];

// Of its picture, as LanderPainter.cs has it: half its height, and its three engines, in widths of it.
const LANDER_HALF = 106 / 116 / 2;
const ENGINE_ABOVE = 8 / 116;
const ENGINE_APART = 17 / 116;

// The land is at least so wide, of the height of the picture, or it would end above the lower edge of it.
const LEAST_LAND = 1.12;
const LAND_GROWS = 0.3;
const PLAIN_FROM = 0.36;

const DUST_PLACE = 0.83;
const DUST_PUFFS = 44;
const CLOUD_PUFFS = 26;
const PLUME_LENGTH = 0.95;
const PLUME_WIDTH = 0.13;
const PLUME_PUFFS = 14;
const HEAT_STREAKS = 9;
const FLICKER_SPEED = 31;
const FLICKER_SHARE = 0.07;

// The words are at the lower edge, and what is behind them may be white.
const SHADE_HEIGHT = 0.3;
const SHADE_STRENGTH = 0.8;

const FLAME = [0.40, 0.60, 1];
const FLAME_CORE = [0.93, 0.97, 1];
const GLOW = [1, 0.42, 0.14];
const GLOW_CORE = [1, 0.86, 0.62];

// A puff is painted once for each color, and drawn in any size.
const PUFF_SIZE = 128;
const PUFF_STEPS = 12;

export class Landing extends Film {
  #world = '';
  #isInAir = true;
  #index = null;
  #isReady = false;

  get length() {
    return LENGTH;
  }

  get isReady() {
    return this.#isReady;
  }

  /** @param {{ map: { world: string }, landing: { braking: string } }} page */
  start(page) {
    const world = page.map.world;
    this.#world = world;
    this.#isInAir = page.landing.braking === 'Air';
    this.#isReady = false;
    Promise.all([art, fetchLanding(world)]).then(([{ index }]) => {
      this.#index = index;
      this.#isReady = true;
    }, () => {}).then(() => {
      // Nobody waits for pictures that do not come.
      if (this.#world === world && !flyingPicture(`land ${world}`)) {
        this.finish();
      }
    });
    return super.start();
  }

  draw(context, time, { width, height, unit, at }) {
    if (!this.#isReady) {
      return;
    }

    const look = this.#index.looks[this.#world];
    const inAir = this.#isInAir ? 1 : 0;
    const closer = easeInOut(part(time, COME_CLOSER));
    const down = smooth(part(time, GO_DOWN));

    const size = scale(WORLD_FAR, WORLD_CLOSE, closer) * unit;
    const [x, top] = at(between(WORLD_FROM, WORLD_TO, closer));
    context.globalAlpha = part(time, COMES) * (1 - part(time, WORLD_GOES));
    drawFlying(context, `orbit ${this.#world}`, [x, top + (size * WORLD_RADIUS)], size);

    drawSky(context, width, height, look, smooth(part(time, SKY_COMES)) * inAir);
    this.#drawLand(context, width, height, time, down);

    context.save();
    context.globalAlpha = part(time, COMES);
    context.translate(...at(between(SHIP_FROM, SHIP_GONE, part(time, SHIP_LEAVES) ** 2)));
    context.rotate(TILT);
    drawFlying(context, 'ship', [0, 0], SHIP_SIZE * unit);
    context.restore();

    drawClouds(context, at, unit, look, part(time, CLOUDS_COME) * (1 - part(time, CLOUDS_GO)) * inAir, part(time, CLOUDS_GO_BY));

    const castOff = smooth(part(time, CAST_OFF));
    drawLander(context, time, {
      middle: at(between(between(LANDER_FROM, LANDER_FALLS, castOff), LANDER_HOVERS, down)),
      width: (scale(LANDER_FAR, LANDER_CLOSE, castOff) + ((LANDER_DOWN - LANDER_CLOSE) * down)) * unit,
      light: part(time, LANDER_COMES),
      heat: smooth(part(time, HEAT_COMES)) * (1 - smooth(part(time, HEAT_GOES))) * inAir,
      burn: smooth(part(time, this.#isInAir ? BURN_IN_AIR : BURN_IN_SPACE)),
    });
    drawDust(context, at([0.5, DUST_PLACE]), unit, look, part(time, DUST_SPREADS));
    context.globalAlpha = 1;

    const shade = context.createLinearGradient(0, height * (1 - SHADE_HEIGHT), 0, height);
    shade.addColorStop(0, 'rgb(0 0 0 / 0)');
    shade.addColorStop(1, `rgb(0 0 0 / ${SHADE_STRENGTH})`);
    context.fillStyle = shade;
    context.fillRect(0, height * (1 - SHADE_HEIGHT), width, height * SHADE_HEIGHT);

    context.fillStyle = colorOf(this.#index.beyond, part(time, END));
    context.fillRect(0, 0, width, height);
  }

  /** The mountains come out from behind the plain. */
  #drawLand(context, width, height, time, near) {
    const plain = slowDown(part(time, PLAIN_COMES));
    const land = flyingPicture(`land ${this.#world}`);
    if (plain <= 0 || !land) {
      return;
    }

    const across = Math.max(width, height * LEAST_LAND) * (1 + (LAND_GROWS * near));
    const { naturalWidth, naturalHeight } = land;
    const by = across / naturalWidth;
    const rows = this.#index.mountains;
    const left = (width - across) / 2;
    const horizon = height * (HORIZON + (PLAIN_FROM * (1 - plain)));
    context.globalAlpha = 1;
    context.drawImage(land, 0, 0, naturalWidth, rows, left, horizon - (rows * by * smooth(part(time, MOUNTAINS_COME))), across, rows * by);
    context.drawImage(land, 0, rows, naturalWidth, naturalHeight - rows, left, horizon, across, (naturalHeight - rows) * by);
  }
}

/** Brightest above the horizon. */
function drawSky(context, width, height, look, light) {
  const sky = context.createLinearGradient(0, 0, 0, height * HORIZON);
  sky.addColorStop(0, colorOf(look.highSky, 1));
  sky.addColorStop(1, colorOf(look.lowSky, 1));
  context.globalAlpha = light;
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
}

/** They come from below and go by. The nearer it is, the faster and larger. */
function drawClouds(context, at, unit, look, light, passed) {
  if (light * look.clouds <= 0) {
    return;
  }

  const color = between(look.lowSky, [1, 1, 1], 0.6);
  for (let i = 0; i < CLOUD_PUFFS; i++) {
    const near = chance(i, 1, 1);
    const down = 1.15 + (0.9 * chance(i, 2, 1)) - (passed * (1.8 + (1.4 * near)));
    drawPuff(context, at([chance(i, 3, 1), down]), [(0.5 + (0.6 * near)) * unit, (0.12 + (0.14 * near)) * unit], color, 0.5 * light * look.clouds);
  }
}

function drawLander(context, time, { middle: [x, y], width, light, heat, burn }) {
  const flicker = 1 + (FLICKER_SHARE * Math.sin(time / 1000 * FLICKER_SPEED));

  // Fire adds its light to what is behind it.
  context.globalCompositeOperation = 'lighter';

  // What glows stays behind, above the lander.
  for (let i = 0; i < HEAT_STREAKS && heat > 0; i++) {
    const side = ((i + 0.5) / HEAT_STREAKS * 2) - 1;
    const length = (1.5 + (0.8 * chance(i, Math.floor(time / 60), 2))) * (1 - (0.45 * side * side)) * flicker;
    drawPuff(context, [x + (side * 0.46 * width), y + ((0.35 - (length * 0.42)) * width)], [0.24 * width, length * width], GLOW, 0.4 * heat);
  }

  const engine = y + ((LANDER_HALF - ENGINE_ABOVE) * width);
  for (const side of [-1, 1, 0]) {
    for (let i = PLUME_PUFFS; i >= 0 && burn > 0; i--) {
      const along = i / PLUME_PUFFS;
      const size = width * PLUME_WIDTH * (0.7 + (0.9 * along));
      drawPuff(context, [x + (side * ENGINE_APART * width), engine + (width * PLUME_LENGTH * along * burn * flicker)], [size, size * 1.6],
        between(FLAME_CORE, FLAME, Math.sqrt(along)), 0.6 * ((1 - along) ** 2) * burn * light);
    }
  }

  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = light;
  drawFlying(context, 'lander', [x, y], width);

  // The air in front of the shield, hottest in the middle.
  context.globalCompositeOperation = 'lighter';
  const front = y + (LANDER_HALF * 0.75 * width);
  drawPuff(context, [x, front], [1.25 * width * flicker, 0.62 * width * flicker], GLOW, 0.75 * heat);
  drawPuff(context, [x, front + (0.03 * width)], [0.95 * width, 0.26 * width], GLOW_CORE, heat);
  context.globalCompositeOperation = 'source-over';
}

/** The fire blows it to all sides, low over the ground: one puff after the other, and each thins out as it goes. */
function drawDust(context, [x, y], unit, look, spread) {
  for (let i = 0; i < DUST_PUFFS && spread > 0; i++) {
    const age = (spread * 1.5) - (0.5 * i / DUST_PUFFS);
    if (age <= 0 || age >= 1.3) {
      continue;
    }

    const side = (chance(i, 4, 1) * 2) - 1;
    const gone = slowDown(Math.min(age, 1));
    const size = (0.08 + (0.34 * gone)) * unit;
    const up = (0.05 * (1 - Math.abs(side))) - (0.09 * chance(i, 5, 1));
    drawPuff(context, [x + (side * 0.95 * gone * unit), y + (up * gone * unit)], [size, size * 0.5], look.paleDust, 0.55 * Math.min(age * 6, 1) * (1.3 - age));
  }
}

const puffs = new Map();

/** Solid in its middle and nothing at its edge. */
function drawPuff(context, [x, y], [width, height], color, light) {
  if (light > 0) {
    context.globalAlpha = Math.min(light, 1);
    context.drawImage(puffOf(color), x - (width / 2), y - (height / 2), width, height);
  }
}

function puffOf(color) {
  const name = colorOf(color, 1);
  if (!puffs.has(name)) {
    const puff = new OffscreenCanvas(PUFF_SIZE, PUFF_SIZE);
    const context = puff.getContext('2d');
    const middle = PUFF_SIZE / 2;
    const soft = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    for (let i = 0; i <= PUFF_STEPS; i++) {
      soft.addColorStop(i / PUFF_STEPS, colorOf(color, smooth(1 - (i / PUFF_STEPS))));
    }

    context.fillStyle = soft;
    context.fillRect(0, 0, PUFF_SIZE, PUFF_SIZE);
    puffs.set(name, puff);
  }

  return puffs.get(name);
}

const colorOf = (parts, light) => `rgb(${parts.map(one => Math.round(one * 255)).join(' ')} / ${light})`;
