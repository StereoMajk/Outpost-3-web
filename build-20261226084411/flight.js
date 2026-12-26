// The star, its worlds, the ship, and the probes on their way between them. SurveyScene.cs draws the same picture for
// the desktop game.
//
//        .- - - - - - - - - -.
//   *   b   (c)   d    e    f `ship

import { shipImage } from './art.js';
import { drawIcon, element, shape } from './ui.js';

// In ms: how long a round takes to pass, and an orbiter to go around.
const MOVE = 1100;
const ORBIT = 16000;

// Across the picture in percent of its width, down in px. The height is that of .system in style.css.
const HEIGHT = 196;
const FIRST_PLANET = 10.8;
const PLANET_STEP = 15.6;
const PLANET_TOP = 80;
const SHIP = { x: 90.8, y: 88 };

// The way to a world bends towards these heights: farther worlds are passed higher up.
const HIGHEST_BEND = -4;
const BEND_STEP = 7;

const isStill = matchMedia('(prefers-reduced-motion: reduce)');

// The round that was drawn last, and when it began to pass.
let lastRound = null;
let movedAt = -MOVE;

/** @param {(node: object) => HTMLElement} draw Draws a world. */
export function drawSystem(node, draw) {
  const round = node.number ?? 0;
  if (lastRound !== null && round === lastRound + 1 && !isStill.matches) {
    movedAt = performance.now();
  }

  lastRound = round;
  const worlds = node.body.filter(one => one.kind === 'Planet');
  const letters = worlds.map(world => world.name);
  const lines = shape('svg', { viewBox: `0 0 100 ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const planets = worlds.map((world, i) => {
    const made = draw(world);
    made.style.left = `${planetAt(i)}%`;

    // It goes on where it was before the redraw.
    made.querySelector('.orbit')?.style.setProperty('animation-delay', `${-(performance.now() % ORBIT)}ms`);
    return made;
  });
  const picture = element('div', 'system', element('i', 'star'), lines, ...planets, drawShip(node.costs));
  const routes = node.body.filter(one => one.kind === 'Route').map(route => new Route(route, letters.indexOf(route.name), picture, lines));

  const step = () => {
    const moved = Math.min(Math.max((performance.now() - movedAt) / MOVE, 0), 1);
    for (const route of routes) {
      route.show(moved);
    }

    // An orbiter goes around once it has arrived.
    picture.classList.toggle('moving', moved < 1);
    if (moved < 1) {
      requestAnimationFrame(() => picture.isConnected && step());
    }
  };
  step();
  return picture;
}

const planetAt = i => FIRST_PLANET + (i * PLANET_STEP);

function drawShip(stock) {
  return element('div', 'ship', shipImage(), element('small', 'muted', 'Your ship'), ...stock.map(one => {
    const made = element('span', 'amount', drawIcon(one), one.text);
    made.setAttribute('role', 'img');
    made.setAttribute('aria-label', one.name);
    return made;
  }));
}

/** What a probe has flown is a line, and what lies ahead of it is dots. */
class Route {
  #node;
  #bend;
  #parts;
  #flown;
  #ahead;
  #probe = null;

  constructor(node, i, picture, lines) {
    const bend = HIGHEST_BEND + (i * BEND_STEP);
    const x = planetAt(i);
    this.#node = node;
    this.#bend = [[SHIP.x, SHIP.y], [SHIP.x - 3.5, bend], [x + 2, bend], [x, PLANET_TOP]];
    const tone = node.tone.toLowerCase();
    this.#ahead = shape('path', { class: `ahead ${tone}` });
    this.#flown = shape('path', { class: `flown ${tone}` });
    lines.append(this.#ahead, this.#flown);
    const signs = node.rows.map(([at, text]) => this.#put(element('span', `sign-post ${tone}`, text), Number(at) / 100));
    if (node.text === 'Flying' || node.text === 'Arrived') {
      this.#probe = element('span', 'probe', drawIcon({ picture: node.picture }));
    }

    this.#parts = [this.#ahead, this.#flown, ...signs, this.#probe].filter(Boolean);
    picture.append(...signs, ...(this.#probe ? [this.#probe] : []));
  }

  /** @param {number} moved How much of the last round has passed, from 0 to 1. */
  show(moved) {
    const isMoving = moved < 1;
    const isShown = this.#node.text === 'Planned' ? !isMoving : this.#node.text === 'Arrived' ? isMoving : true;
    for (const part of this.#parts) {
      part.style.display = isShown ? '' : 'none';
    }

    // Slow at both ends.
    const eased = moved * moved * (3 - (2 * moved));
    const [before = 0, now = 0] = this.#node.cells;
    const flown = (before + ((now - before) * eased)) / 100;
    const [first, second] = split(this.#bend, flown);
    this.#flown.setAttribute('d', pathOf(first));
    this.#ahead.setAttribute('d', pathOf(second));
    if (this.#probe) {
      this.#put(this.#probe, flown);
    }
  }

  #put(part, share) {
    const [x, y] = split(this.#bend, share)[1][0];
    part.style.left = `${x}%`;
    part.style.top = `${y}px`;
    return part;
  }
}

const pathOf = ([from, ...rest]) => `M${from.join(' ')}C${rest.map(at => at.join(' ')).join(' ')}`;

/** Both parts of a curve, each with its four points. */
function split(points, share) {
  const [first, last] = [[points[0]], [points.at(-1)]];
  for (let left = points; left.length > 1;) {
    left = left.slice(1).map((to, i) => to.map((part, axis) => left[i][axis] + ((part - left[i][axis]) * share)));
    first.push(left[0]);
    last.unshift(left.at(-1));
  }

  return [first, last];
}
