// What a structure looks like so long after it was finished, as FinishMoment.cs has it on the desktop. In ms:
//
//   0       520    820        1400         1900
//   |--rise--|                                    the rest of the walls, and dust from 460
//        |--power--|                              light runs along the tubes, 380 to 820
//                  |--lights--|--flash fades-|    then only its marks are left
//
// Rovers set out as it begins, and get there within 1800. The fog lifts as they pass.
//
// A tube is there in no time. A room below stays dark, and has its own moment once there is air in it.
//
// The lander comes down when the player has said where, in one piece. Then it stands dark, and on the turn that makes a home
// of it only its lights go on:
//
//   0      600        1250   1400 1500  1900
//   |------comes down---|                        slower and slower, on its engine
//          |--dust blows--------------|          to 1700, and more from 1250, when it touches the ground
//                      |-out-|                   the engine
//                                 |-dark-|       its lamps

const RISE = [0, 520];
const PLOT = [380, 640];
const JOINT = [480, 600];
const POWER = [380, 820];
const DUST = [460, 1250];
const LIGHTS = [820, 1400];
const FLASH = [1200, 1900];
const RING = [820, 1500];
const CORNERS = [900, 1200];
const BADGE = [900, 1150];
const NAME = [1050, 1350];
const SLIGHT_RISE = [0, 320];

const AIR_MIST = [0, 1300];
const AIR_BADGE = [0, 350];
const AIR_LIGHTS = [650, 1250];
const AIR_FLASH = [1250, 1750];
const AIR_NAME = [1100, 1400];

const COME_DOWN = [0, 1250];
const ENGINE_OUT = [1250, 1400];
const BLOW_DUST = [600, 1700];
const TOUCH_DUST = [1250, 2000];
const GO_DARK = [1500, 1900];

const SLIGHT_LENGTH = 320;
const LENGTH = 1900;
const FIRST_LENGTH = 2100;
const LANDING_LENGTH = 2000;

// A flame is never still: so much weaker at times, in ms from one to the next.
const FLICKER = 0.2;
const FLICKER_TIME = 90;

// Several go one after the other, but nobody waits long for the last.
const APART = 250;
const LAST_START = 1000;

// Of a drive: at least so long, and more for each tile, but nobody waits long for a far one either.
const SHORTEST_DRIVE = 500;
const PER_STEP = 35;
const LONGEST_DRIVE = 1800;

// To see where it is headed, so many tiles before and after count. One alone would make it shake.
const HEED = 1.5;

/** Of a rover on the map. */
const HEADINGS = 8;

/** How much light is left in a room without air. */
const DIM = 0.3;

/** From 0 to 1 while the time passes. */
export function part(time, [from, to]) {
  return Math.min(Math.max((time - from) / (to - from), 0), 1);
}

export function slowDown(share) {
  return 1 - ((1 - share) ** 3);
}

export function easeInOut(share) {
  return share < 0.5 ? 4 * (share ** 3) : 1 - (((2 - (2 * share)) ** 3) / 2);
}

/** Two short blinks before it stays on, as a lamp does. */
function blink(share) {
  return share <= 0 ? 0 : share < 0.14 ? 0.9 : share < 0.24 ? 0.12 : share < 0.4 ? 1 : share < 0.48 ? 0.35 : 1;
}

/** When each begins. */
export function startsOf(items) {
  const others = items.filter(item => item.weight !== 'Slight');
  const apart = Math.min(APART, LAST_START / Math.max(others.length - 1, 1));
  return new Map(items.map(item => [item, Math.max(others.indexOf(item), 0) * apart]));
}

export function lengthOf({ items, drives }) {
  const starts = startsOf(items);
  return Math.max(0, ...items.map(item => starts.get(item) + lengthOfItem(item)),
    ...drives.filter(drive => !drive.isOver).map(lengthOfDrive));
}

function lengthOfItem({ isLanding, weight, isFirst }) {
  return isLanding ? LANDING_LENGTH : weight === 'Slight' ? SLIGHT_LENGTH : isFirst ? FIRST_LENGTH : LENGTH;
}

function lengthOfDrive({ way }) {
  return Math.min(SHORTEST_DRIVE + (PER_STEP * (way.length - 1)), LONGEST_DRIVE);
}

export function isDriving(drive, time) {
  return !drive.isOver && time < lengthOfDrive(drive);
}

/** How many tiles of its way it has behind it. */
export function stepOf(drive, time) {
  const share = isDriving(drive, time) ? Math.max(time, 0) / lengthOfDrive(drive) : 1;
  return share * share * (3 - (2 * share)) * (drive.way.length - 1);
}

/** The fog that it lifts: which tile, how much was hidden, and how much of that is left. */
export function veilsOf(drive, time) {
  const step = stepOf(drive, time);
  return Array.from({ length: drive.veils.length / 3 }, (_, i) => {
    const [tile, seenFrom, percent] = drive.veils.slice(i * 3, (i * 3) + 3);
    return { tile, hidden: percent / 100, left: Math.min(Math.max(seenFrom - step, 0), 1) };
  });
}

/** Where on its way that is, in tiles. */
export function placeOf({ way }, step, width) {
  const at = Math.min(Math.max(step, 0), way.length - 1);
  const before = Math.floor(at);
  const [from, to] = [way[before], way[Math.min(before + 1, way.length - 1)]];
  const between = part => part(from) + ((part(to) - part(from)) * (at - before));
  return { x: between(tile => tile % width), y: between(tile => Math.floor(tile / width)) };
}

/** Where it is headed, in eighths of a turn from X toward Y. */
export function headingOf(drive, step, width) {
  const [behind, ahead] = [placeOf(drive, step - HEED, width), placeOf(drive, step + HEED, width)];
  return (Math.round(Math.atan2(ahead.y - behind.y, ahead.x - behind.x) / (2 * Math.PI) * HEADINGS) + HEADINGS) % HEADINGS;
}

/**
 * How it always looks. All are shares from 0 to 1.
 *
 * @param {{ isRunning: boolean, isLit: boolean, isAirless: boolean }} one
 */
export function lookOf({ built }, { isRunning, isLit, isAirless }) {
  // The lander stands whole and dark before it is a home.
  const share = (built ?? 100) / 100;
  const missing = share < 1 ? 1 : 0;
  return {
    share, ghost: missing, plot: missing, joint: 1, seam: 0,
    stopped: isRunning || missing ? 0 : 1, glow: isLit ? 1 : 0, lamp: isAirless ? DIM : 1, badge: 1, oldBadge: 0,
    dust: 0, power: 0, flash: 0, sheen: 0, ring: 0, corners: 0, mist: 0, name: 0,
    high: 0, flame: 0, blown: 0,
  };
}

/** The same while it is new, and `time` after its moment began. */
export function newLookOf(item, one, state, time) {
  const usual = lookOf(one, state);
  const { isRunning, isLit } = state;
  if (item.isLanding) {
    const dark = part(time, GO_DARK);
    const weaker = FLICKER * (0.5 + (0.5 * Math.sin(Math.min(time, LANDING_LENGTH) / FLICKER_TIME * 2 * Math.PI)));
    return {
      ...usual, high: (1 - part(time, COME_DOWN)) ** 2, flame: (1 - part(time, ENGINE_OUT)) * (1 - weaker),
      blown: part(time, BLOW_DUST), dust: part(time, TOUCH_DUST), stopped: dark, glow: 1 - dark,
    };
  }

  if (item.isFilled) {
    const on = blink(part(time, AIR_LIGHTS));
    const isTold = item.weight !== 'Slight';
    return {
      ...usual, stopped: isRunning ? 1 - on : 1, glow: isLit ? on : 0, lamp: DIM + ((1 - DIM) * on),
      flash: isLit && isTold ? on * (1 - part(time, AIR_FLASH)) : 0, mist: isTold ? part(time, AIR_MIST) : 0,
      badge: part(time, BADGE), oldBadge: 1 - part(time, AIR_BADGE), corners: isTold ? part(time, CORNERS) : 0, name: part(time, AIR_NAME),
    };
  }

  const from = (item.from ?? 0) / 100;

  // What stood there whole does not rise once more. It was dark.
  const hasStood = from >= 1;
  if (time < 0) {
    const missing = hasStood ? 0 : 1;
    return { ...usual, share: from, ghost: missing, plot: missing, joint: 0, stopped: 1 - missing, glow: 0, badge: 0 };
  }

  if (item.weight === 'Slight') {
    const up = slowDown(part(time, SLIGHT_RISE));
    return { ...usual, share: from + ((1 - from) * up), ghost: 1 - up, plot: 1 - up, joint: up, seam: up < 1 ? 0.7 : 0, glow: usual.glow * up, badge: up };
  }

  const rising = hasStood ? Infinity : time;
  const up = easeInOut(part(rising, RISE));
  const lights = part(time, LIGHTS);
  const badge = part(time, BADGE);
  return {
    ...usual, share: from + ((1 - from) * up), ghost: 1 - up, plot: 1 - part(rising, PLOT), joint: part(time, JOINT), seam: up < 1 ? 0.85 : 0,
    stopped: hasStood ? (isRunning ? 1 - lights : 1) : isRunning ? 0 : badge, glow: isLit ? blink(lights) : 0, badge, dust: part(rising, DUST),
    power: isRunning ? part(time, POWER) : 0, flash: isLit ? blink(lights) * (1 - part(time, FLASH)) : 0, sheen: isLit ? lights : 0,
    ring: isRunning ? part(time, RING) : 0, corners: part(time, CORNERS), name: part(time, NAME),
  };
}
