// The map: one level, seen from the south-east as on the desktop. A finger drags it, two zoom it, and a tap picks a tile.
// This is where it is moved and touched. scene.js draws it.

import { art } from './art.js';
import { TILE_HEIGHT, toScene, toTiles } from './iso.js';
import { drawPeople, sign } from './ui.js';
import { easeInOut, lengthOf, placeOf, stepOf } from './moment.js';
import { Scene } from './scene.js';

const LEAST_ZOOM = 0.25;
const MOST_ZOOM = 3;
const TAP_DISTANCE = 9;
const SHARPEST = 3;

// Of the lower edge, what the buttons on the map and the corners of the panel may hide.
const COVERED_BELOW = 76;

// With less of the map than this, its middle is what the cards at the top and the buttons below leave free.
const SHORT = 320;

// With less of the map than this above a panel, the buttons lie over its middle. So much of its width to the right of it
// they do not.
const LOW = 190;
const BESIDE_BUTTONS = 0.2;

// How far from the edges something just finished must be to be seen well, and how long the map takes to get there, in ms.
const ASIDE = 56;
const ABOVE = 84;
const GLIDE_TIME = 450;

// Between names that would cover each other, in page pixels.
const NAME_GAP = 3;
const NAME_RISE = 6;

// Under a rover is its name, and over a tile what can be ordered there, so far from its middle in page pixels.
const PIN_ABOVE = 22;

// An arrow at the edge leads to a rover that is out of sight. So far from the edge, and from each other.
const ARROW_GAP = 8;

// Over a high panel there is no room for arrows, and the cards say enough.
const ROOM_FOR_ARROWS = 160;

// Dust drifts by for a while after each touch. Then it stands still, to spare the battery.
const DUST_FRAME = 32;
const DUST_TIME = 20_000;
const LONGEST_STEP = 0.1;

export class GameMap {
  #canvas;
  #labels;
  #signs;
  #onTap;
  #onShown = () => {};
  #gl;
  #art = null;
  #scene = null;
  #map = null;

  /** What has its name on the map, in the order of the labels. */
  #named = [];

  /** The rovers that are away and what can be ordered on the map, in the order of the signs. */
  #signed = [];

  /** What lies over the map at its edges: the cards of the rovers, and also what cannot wait. In page pixels. */
  #covered = { left: 0, above: 0, all: 0 };

  /** The scene point in the middle, and page pixels to a scene pixel. */
  #center = { x: 0, y: 0 };
  #zoom = 1;
  #lastCenter = 0;
  #lastGround = 0;
  #fingers = new Map();
  #moved = 0;

  // What was finished is shown once, on each level. Null when there is nothing to show.
  #moment = null;
  #shown = new Set();
  #glide = null;

  /** The drive that the map goes along with, or null. */
  #followed = null;

  #isAsked = false;
  #isChanged = true;
  #lastFrame = 0;
  #lastTouch = 0;
  #isStill = matchMedia('(prefers-reduced-motion: reduce)');

  // The height it was last drawn at, whether it still stands where the game put it, and what is in its middle then.
  #height = 0;
  #isCentered = true;
  #focus = { x: 0, y: 0 };

  /**
   * @param {HTMLElement} labels Holds the names of places, over the map.
   * @param {HTMLElement} signs Holds the buttons that stand on the map.
   * @param {(x: number, y: number) => void} onTap
   * @param {(problem: string) => void} onProblem
   * @param {() => void} onShown Called when all that was finished has been shown, or the player wants to see no more of it.
   */
  constructor(canvas, labels, signs, onTap, onProblem, onShown) {
    this.#canvas = canvas;
    this.#labels = labels;
    this.#signs = signs;
    this.#onTap = onTap;
    this.#onShown = onShown;
    this.#gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!this.#gl) {
      onProblem('This browser cannot draw the map: it has no WebGL 2.');
    }

    art.then(loaded => {
      this.#art = loaded;
      this.#setUp();
    }).catch(error => onProblem(`The map cannot be drawn: ${error.message ?? error}`));

    // Phones take the graphics chip away from a page in the background, with all that was painted.
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.#scene = null;
    });
    canvas.addEventListener('webglcontextrestored', () => this.#setUp());

    new ResizeObserver(() => this.#ask()).observe(canvas);
    canvas.addEventListener('pointerdown', event => this.#down(event));
    canvas.addEventListener('pointermove', event => this.#move(event));
    canvas.addEventListener('pointerup', event => this.#up(event));
    canvas.addEventListener('pointercancel', event => this.#fingers.delete(event.pointerId));
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      this.#zoomAt(event.offsetX, event.offsetY, Math.exp(-event.deltaY / 400));
    }, { passive: false });
  }

  /** @param {{ left: number, above: number, all: number }} covered How much of it is hidden, with all that lies along its top. */
  cover(covered) {
    this.#covered = covered;
    this.#ask();
  }

  /** The middle of the map when this is in the middle of what can be seen of it. */
  #middleFor({ x, y }) {
    const below = this.#canvas.clientHeight < SHORT ? COVERED_BELOW : 0;
    return { x: x - (this.#covered.left / 2 / this.#zoom), y: y - ((this.#covered.above - below) / 2 / this.#zoom) };
  }

  /** Where the game put it. That changes with the panel. */
  #stayCentered() {
    this.#center = this.#middleFor(this.#focus);

    // Over a high panel the buttons cover the middle, so it goes to the right of them.
    if (this.#canvas.clientHeight < LOW) {
      this.#center.x -= this.#canvas.clientWidth * BESIDE_BUTTONS / this.#zoom;
    }
  }

  /** @param {(machine: object) => void} onMachine Called when the name of a rover is tapped. */
  show(map, onMachine, onOrder) {
    if (map.ground !== this.#lastGround) {
      this.#lastGround = map.ground;
      this.#lastCenter = 0;
      this.#zoom = 1;
      this.#shown.clear();
    }

    if (map.center.number !== this.#lastCenter) {
      this.#lastCenter = map.center.number;
      this.#isCentered = true;
      this.#glide = null;
      this.#focus = toScene(map.center.x ?? 0, map.center.y ?? 0);
      this.#stayCentered();
    }

    this.#map = map;
    this.#beginMoment(map.finished);
    this.#scene?.show(map, this.#passed(performance.now()));
    this.#showSigns(onMachine, onOrder);

    // What can be ordered there says what is there too.
    const isPinned = mark => map.land.pins.some(pin => pin.x === mark.x && pin.y === mark.y);
    this.#named = [...(map.placing ? map.places : []), ...(map.land?.marks.filter(mark => !isPinned(mark)) ?? []), ...(map.finished?.items.filter(item => item.name) ?? [])];
    this.#labels.replaceChildren(...this.#named.map(place => {
      const label = document.createElement('span');
      label.textContent = place.name;
      if (place.weight) {
        label.className = place.isFirst ? 'made first' : 'made';
        return label;
      }

      // Only what lies out there can be a guess.
      label.className = map.land?.marks.includes(place) && !place.isFound ? 'guess' : '';
      return label;
    }));
    this.#ask();
  }

  /** A name under each rover that is away, and what the one in view can be told, where that leads to. */
  #showSigns(onMachine, onOrder) {
    const { land, machines } = this.#map;
    this.#signed = [...machines.filter(machine => machine.isAway), ...land?.pins ?? []];
    this.#signs.replaceChildren(...this.#signed.map(one => {
      const made = document.createElement('button');
      made.type = 'button';
      if (one.order) {
        made.className = `pin ${one.isOn ? 'on' : ''} ${one.isDeadly ? 'deadly' : ''}`;
        const odds = document.createElement('small');
        odds.textContent = one.odds;
        made.append(one.text, odds);
        made.addEventListener('click', () => onOrder(one.order));
        return made;
      }

      const pill = document.createElement('span');
      pill.append(one.name, one.people ? drawPeople(one.people) : '', sign('toward'));
      made.append(pill);
      made.className = `tag ${one.mood.toLowerCase()} ${one.isOn ? 'on' : ''}`;
      made.addEventListener('click', () => onMachine(one));
      return made;
    }));
  }

  /** Whether it is showing how something was finished. */
  get isShowing() {
    return this.#moment !== null;
  }

  /** Shows it as it is when that is over. */
  finish() {
    if (!this.#moment) {
      return;
    }

    this.#moment = null;
    this.#followed = null;
    this.#scene?.passTo(Infinity);
    this.#ask();
    this.#onShown();
  }

  /** Moves the map if what was just finished is not in sight. If that is nothing, it goes along with whoever drives. */
  glideToFinished() {
    const items = this.#map.finished?.items.filter(item => item.weight !== 'Slight' || item.isLanding) ?? [];
    const [width, height] = [this.#canvas.clientWidth, this.#canvas.clientHeight];

    // The panel may have opened or closed since the last frame.
    this.#holdStill(height);
    const isInSight = ({ x, y }) => x >= this.#covered.left + ASIDE && x <= width - ASIDE && y >= Math.min(this.#covered.above + ABOVE, height / 2) && y <= height - Math.min(COVERED_BELOW, height / 2);
    const places = items.map(item => toScene(item.x ?? 0, item.y ?? 0));
    const sent = this.#sentOut;
    if (sent && items.length === 0) {
      const isOnTheWay = this.#moment !== null;
      const isAllInSight = sent.way.every((_, step) => isInSight(this.#toScreen(this.#sceneAlong(sent, step))));
      this.#followed = isOnTheWay && !isAllInSight ? sent : null;
      places.push(...(isAllInSight ? [] : [this.#sceneAlong(sent, isOnTheWay ? 0 : sent.way.length - 1)]));
    }

    if (this.#isStill.matches || places.every(place => isInSight(this.#toScreen(place)))) {
      return;
    }

    // Those far apart do not fit all at once. Then it is the first that counts.
    const span = key => Math.max(...places.map(place => place[key])) - Math.min(...places.map(place => place[key]));
    const isClose = span('x') * this.#zoom <= width - this.#covered.left - (2 * ASIDE)
      && span('y') * this.#zoom <= height - this.#covered.above - ABOVE - COVERED_BELOW;
    const near = isClose ? places : places.slice(0, 1);
    const middle = key => near.reduce((sum, place) => sum + place[key], 0) / near.length;
    this.#glide = { from: this.#center, to: this.#middleFor({ x: middle('x'), y: middle('y') }), start: performance.now() };
    this.#isCentered = false;
    this.#ask();
  }

  /** Whether somebody the player sent out drove on the last turn. */
  get isAnybodyOut() {
    return Boolean(this.#sentOut);
  }

  /** The drive of those the player sent out. Others who haul drive on every turn. */
  get #sentOut() {
    return this.#map?.finished?.drives.find(drive => drive.kind !== 'Load' && !drive.isOver);
  }

  #sceneAlong(drive, step) {
    const { x, y } = placeOf(drive, step, this.#map.width);
    return toScene(x, y);
  }

  /** Something that was not shown yet begins to be. What is on already goes on. */
  #beginMoment(finished) {
    if (finished?.show && !this.#shown.has(finished.show)) {
      this.#shown.add(finished.show);
      this.#moment = this.#isStill.matches || !this.#scene ? null : { show: finished.show, start: performance.now(), length: lengthOf(finished) };
    } else if (this.#moment && this.#moment.show !== finished?.show) {
      this.#moment = null;
      this.#followed = null;
      this.#onShown();
    }
  }

  /** Since its moment began, in ms. */
  #passed(now) {
    return this.#moment ? now - this.#moment.start : Infinity;
  }

  /** Where the middle of a tile is on the screen, for tests. */
  placeOf(x, y) {
    const box = this.#canvas.getBoundingClientRect();
    const at = this.#toScreen(toScene(x, y));
    return { x: box.x + at.x, y: box.y + at.y };
  }

  /** Whether all of it is there, for tests. */
  get isPainted() {
    return this.#scene !== null && !this.#scene.isPainting;
  }

  #setUp() {
    if (!this.#gl || !this.#art || this.#gl.isContextLost()) {
      return;
    }

    this.#scene = new Scene(this.#gl, this.#art);
    if (this.#map) {
      this.#scene.show(this.#map, this.#passed(performance.now()));
    }

    this.#ask();
  }

  #toScreen(scene) {
    return {
      x: (this.#canvas.clientWidth / 2) + ((scene.x - this.#center.x) * this.#zoom),
      y: (this.#canvas.clientHeight / 2) + ((scene.y - this.#center.y) * this.#zoom),
    };
  }

  #sceneAt(px, py) {
    return {
      x: this.#center.x + ((px - (this.#canvas.clientWidth / 2)) / this.#zoom),
      y: this.#center.y + ((py - (this.#canvas.clientHeight / 2)) / this.#zoom),
    };
  }

  #down(event) {
    this.#canvas.setPointerCapture(event.pointerId);
    this.#isCentered = false;
    this.#glide = null;
    if (this.#fingers.size === 0) {
      // Whoever has seen enough taps once, and that is all it does.
      this.#moved = this.#moment ? Infinity : 0;
      this.finish();
    }

    this.#fingers.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
  }

  #move(event) {
    const before = this.#fingers.get(event.pointerId);
    if (!before) {
      return;
    }

    const now = { x: event.offsetX, y: event.offsetY };
    const other = [...this.#fingers].find(([id]) => id !== event.pointerId)?.[1];
    this.#fingers.set(event.pointerId, now);
    this.#moved += Math.hypot(now.x - before.x, now.y - before.y);
    if (other) {
      // Two fingers never tap.
      this.#moved = Infinity;
      const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
      this.#pan((now.x - before.x) / 2, (now.y - before.y) / 2);
      this.#zoomAt(middle.x, middle.y, Math.hypot(now.x - other.x, now.y - other.y) / Math.max(Math.hypot(before.x - other.x, before.y - other.y), 1));
      return;
    }

    if (this.#moved > TAP_DISTANCE) {
      this.#pan(now.x - before.x, now.y - before.y);
    }
  }

  #up(event) {
    const isTap = this.#fingers.delete(event.pointerId) && this.#moved <= TAP_DISTANCE;
    if (!isTap || !this.#map) {
      return;
    }

    const tile = toTiles(this.#sceneAt(event.offsetX, event.offsetY));
    const [x, y] = [Math.round(tile.x), Math.round(tile.y)];
    if (x >= 0 && y >= 0 && x < this.#map.width && y < this.#map.height) {
      this.#onTap(x, y);
    }
  }

  #pan(dx, dy) {
    this.#moveTo({ x: this.#center.x - (dx / this.#zoom), y: this.#center.y - (dy / this.#zoom) });
  }

  /** Never off the map. */
  #moveTo(center) {
    this.#isCentered = false;
    const { width, height } = this.#map ?? { width: 96, height: 96 };
    const tile = toTiles(center);
    this.#center = toScene(Math.min(Math.max(tile.x, 0), width - 1), Math.min(Math.max(tile.y, 0), height - 1));
    this.#ask();
  }

  // What is under the fingers stays under them.
  #zoomAt(px, py, factor) {
    const before = this.#sceneAt(px, py);
    this.#zoom = Math.min(Math.max(this.#zoom * factor, LEAST_ZOOM), MOST_ZOOM);
    const after = this.#sceneAt(px, py);
    this.#moveTo({ x: this.#center.x + before.x - after.x, y: this.#center.y + before.y - after.y });
  }

  #ask() {
    this.#isChanged = true;
    this.#lastTouch = performance.now();
    this.#askFrame();
  }

  #askFrame() {
    if (!this.#isAsked) {
      this.#isAsked = true;
      requestAnimationFrame(now => {
        this.#isAsked = false;
        this.#frame(now);
      });
    }
  }

  /** Draws if there is a reason to, and asks for the next frame as long as there will be one. */
  #frame(now) {
    const [width, height] = [this.#canvas.clientWidth, this.#canvas.clientHeight];
    if (!this.#scene || !this.#map || width === 0 || height === 0) {
      return;
    }

    this.#moveOn(now);
    const isWindy = this.#scene.isMoving && !this.#isStill.matches && now - this.#lastTouch < DUST_TIME;
    if (this.#isChanged || this.#scene.isPainting || (isWindy && now - this.#lastFrame >= DUST_FRAME)) {
      if (isWindy) {
        this.#scene.blow(Math.min((now - this.#lastFrame) / 1000, LONGEST_STEP));
      }

      this.#isChanged = false;
      this.#lastFrame = now;
      this.#draw(width, height);
    }

    if (isWindy || this.#scene.isPainting || this.#moment || this.#glide) {
      this.#askFrame();
    }
  }

  /** The moment first waits for the map to be there and to stand still. */
  #moveOn(now) {
    if (this.#glide) {
      const { from, to, start } = this.#glide;
      const share = Math.min(Math.max((now - start) / GLIDE_TIME, 0), 1);
      const eased = easeInOut(share);
      this.#center = { x: from.x + ((to.x - from.x) * eased), y: from.y + ((to.y - from.y) * eased) };
      this.#isChanged = true;
      if (share === 1) {
        this.#glide = null;
      }
    }

    if (!this.#moment) {
      return;
    }

    if (this.#scene.isPainting || this.#glide) {
      this.#moment.start = now;
    }

    if (this.#passed(now) >= this.#moment.length) {
      this.finish();
    } else {
      this.#scene.passTo(this.#passed(now));
      if (this.#followed && !this.#glide) {
        this.#center = this.#middleFor(this.#sceneAlong(this.#followed, stepOf(this.#followed, this.#passed(now))));
      }

      this.#isChanged = true;
    }
  }

  #draw(width, height) {
    const canvas = this.#canvas;
    const sharp = Math.min(window.devicePixelRatio || 1, SHARPEST);
    if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) {
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(height * sharp);
    }

    this.#holdStill(height);
    this.#scene.draw(this.#center, this.#zoom, { width, height });
    const taken = [];
    [...this.#labels.children].forEach((label, i) => {
      const place = this.#named[i];
      const middle = toScene(place.x ?? 0, place.y ?? 0);
      if (place.weight) {
        this.#placeName(label, place, middle, taken);
        return;
      }

      const isVeiled = this.#map.land?.marks.includes(place) && this.#scene.isVeiled(((place.y ?? 0) * this.#map.width) + (place.x ?? 0));
      label.style.opacity = isVeiled ? 0 : '';
      const { x, y } = this.#toScreen({ x: middle.x, y: middle.y - (TILE_HEIGHT * 0.75) });
      label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    });
    this.#placeSigns(width, height);
  }

  /** Whoever is out of sight has an arrow at the edge instead. */
  #placeSigns(width, height) {
    const { left, all } = this.#covered;
    const view = { left, top: all, right: width, bottom: Math.max(height - COVERED_BELOW, all) };
    const isInView = ({ x, y }) => x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
    const taken = [];
    [...this.#signs.children].forEach((made, i) => {
      const one = this.#signed[i];
      if (one.order) {
        const at = this.#toScreen(toScene(one.x ?? 0, one.y ?? 0));
        made.style.visibility = isInView(at) ? '' : 'hidden';
        made.style.transform = `translate(${at.x}px, ${at.y - PIN_ABOVE}px) translate(-50%, -100%)`;
        return;
      }

      const { x, y } = this.#scene.standOf(one).scene;
      const at = this.#toScreen({ x, y: y + (TILE_HEIGHT / 2) });
      made.classList.toggle('far', !isInView(at));
      made.style.visibility = isInView(at) || view.bottom - view.top >= ROOM_FOR_ARROWS ? '' : 'hidden';
      if (isInView(at)) {
        made.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, 0)`;
        return;
      }

      const corner = edgeFor(at, made, view, taken);
      made.lastElementChild.lastElementChild.style.transform = `rotate(${Math.atan2(at.y - corner.y, at.x - corner.x)}rad)`;
      made.style.transform = `translate(${corner.x}px, ${corner.y}px)`;
    });
  }

  /** The name of something just finished comes up over it, and over the names that are there already. */
  #placeName(label, item, middle, taken) {
    const { share, above } = this.#scene.nameOf(item);
    const { x, y } = this.#toScreen({ x: middle.x, y: middle.y - above });
    const [wide, high] = [label.offsetWidth, label.offsetHeight];
    let bottom = y;
    for (const other of taken) {
      if (Math.abs(other.x - x) < (other.wide + wide) / 2 && bottom > other.bottom - other.high && bottom - high < other.bottom) {
        bottom = other.bottom - other.high - NAME_GAP;
      }
    }

    taken.push({ x, bottom, wide, high });
    label.style.opacity = share;
    label.style.transform = `translate(${x}px, ${bottom + ((1 - share) * NAME_RISE)}px) translate(-50%, -100%)`;
  }

  /**
   * The panel below grows and shrinks, and a second tap must find the tile where the first one did. So the top stays
   * where it is, unless that would hide the tile.
   */
  #holdStill(height) {
    const grown = height - this.#height;
    this.#height = height;
    if (this.#isCentered) {
      this.#stayCentered();
      return;
    }

    if (grown === 0) {
      return;
    }

    this.#center.y += grown / 2 / this.#zoom;
    if (this.#map.tile !== undefined) {
      const tile = toScene(this.#map.tile % this.#map.width, Math.floor(this.#map.tile / this.#map.width));
      this.#center.y = Math.max(this.#center.y, tile.y + (TILE_HEIGHT * 0.8) - (((height / 2) - COVERED_BELOW) / this.#zoom));
    }
  }
}

/** Where the line from the middle of the view leaves it. Lower, or higher in the lower half, if another one is there. */
function edgeFor(at, { offsetWidth: wide, offsetHeight: high }, view, taken) {
  const middle = { x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 };
  const room = (from, to, size) => Math.max(((to - from - size) / 2) - ARROW_GAP, 1);
  const way = { x: at.x - middle.x, y: at.y - middle.y };
  const share = Math.min(room(view.left, view.right, wide) / Math.max(Math.abs(way.x), 1), room(view.top, view.bottom, high) / Math.max(Math.abs(way.y), 1), 1);
  const corner = { x: middle.x + (way.x * share) - (wide / 2), y: middle.y + (way.y * share) - (high / 2) };
  const step = (corner.y > middle.y ? -1 : 1) * (high + ARROW_GAP);
  while (taken.some(other => corner.x < other.x + other.wide && corner.x + wide > other.x && Math.abs(corner.y - other.y) < high)) {
    corner.y += step;
  }

  taken.push({ ...corner, wide });
  return corner;
}
