// What passes by itself on a canvas before the next screen: departure.js and landing.js. A film draws itself for a time.

// Whoever looks away for a while misses nothing. In ms.
const LONGEST_FRAME = 100;

// Sizes are measured by the height of the picture, or by its width if it is high: then there is more sky around it.
const MOST_OF_WIDTH = 1.1;

// Like the stars of PlanetPainter.cs: one in some of the cells, few of them bright.
const STAR_CELL = 26;
const STAR_SHARE = 0.3;

export class Film {
  #isStill = matchMedia('(prefers-reduced-motion: reduce)');
  #canvas;
  #onEnd;
  #stars = null;
  #time = 0;
  #last = 0;
  #frame = 0;

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {() => void} onEnd
   */
  constructor(canvas, onEnd) {
    this.#canvas = canvas;
    this.#onEnd = onEnd;
  }

  /** In ms. */
  get length() {
    throw new Error('A film has a length.');
  }

  /**
   * Over the stars.
   * @param {{ width: number, height: number, unit: number, at: (share: number[]) => number[] }} size Of the picture. Its sizes are measured by the unit, and its places are shares of it.
   */
  draw(context, time, size) {
    throw new Error(`A film draws itself at ${time} for ${size}.`);
  }

  /** False for who asked their device for less motion. */
  get isWanted() {
    return !this.#isStill.matches;
  }

  /** Until then its first picture stands still. */
  get isReady() {
    return true;
  }

  get isOn() {
    return this.#frame !== 0;
  }

  /** @returns {boolean} False for who wants no motion. The page is for a film that needs to know what it is about. */
  start() {
    this.stop();
    if (!this.isWanted) {
      return false;
    }

    this.#time = 0;
    this.#last = performance.now();
    this.#frame = requestAnimationFrame(now => this.#pass(now));
    return true;
  }

  stop() {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  finish() {
    if (this.isOn) {
      this.stop();
      this.#onEnd();
    }
  }

  #pass(now) {
    this.#time += this.isReady ? Math.min(Math.max(now - this.#last, 0), LONGEST_FRAME) : 0;
    this.#last = now;
    if (this.#time >= this.length) {
      this.finish();
      return;
    }

    this.#show();
    this.#frame = requestAnimationFrame(next => this.#pass(next));
  }

  #show() {
    const canvas = this.#canvas;
    const sharp = Math.min(window.devicePixelRatio || 1, 3);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const [across, down] = [Math.round(width * sharp), Math.round(height * sharp)];
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across;
      canvas.height = down;
    }

    // Another film may have used the canvas before.
    if (this.#stars?.width !== across || this.#stars.height !== down) {
      this.#stars = paintStars(across, down, sharp);
    }

    const context = canvas.getContext('2d');
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.#stars, 0, 0);
    context.setTransform(sharp, 0, 0, sharp, 0, 0);
    this.draw(context, this.#time, { width, height, unit: Math.min(height, width * MOST_OF_WIDTH), at: ([x, y]) => [x * width, y * height] });
  }
}

/** The same share larger or smaller in the same time, as what comes closer or falls behind. */
export const scale = (from, to, share) => from * ((to / from) ** share);
export const between = (from, to, share) => from.map((one, axis) => one + ((to[axis] - one) * share));

/** Slow at both ends. */
export const smooth = share => share * share * (3 - (2 * share));

/** A bright point with a soft edge. */
export function drawGlow(context, [x, y], size, halo, color, light) {
  if (light <= 0) {
    return;
  }

  const glow = context.createRadialGradient(x, y, size * 0.7, x, y, size + halo);
  glow.addColorStop(0, `rgb(${color} / ${light})`);
  glow.addColorStop(Math.min(size * 0.5 / (size + halo), 1), `rgb(${color} / ${0.55 * light})`);
  glow.addColorStop(0.45, `rgb(${color} / ${0.16 * light})`);
  glow.addColorStop(1, `rgb(${color} / 0)`);
  context.fillStyle = glow;
  context.beginPath();
  context.arc(x, y, size + halo, 0, Math.PI * 2);
  context.fill();
}

/** Painted once, the same each time. */
function paintStars(width, height, sharp) {
  const sky = new OffscreenCanvas(width, height);
  const context = sky.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  context.scale(sharp, sharp);
  for (let row = 0; row * STAR_CELL * sharp < height; row++) {
    for (let column = 0; column * STAR_CELL * sharp < width; column++) {
      if (chance(column, row, 1) > STAR_SHARE) {
        continue;
      }

      const bright = chance(column, row, 2) ** 4;
      context.fillStyle = `rgb(${chance(column, row, 3) < 0.5 ? '255 226 200' : '210 226 255'} / ${Math.min(0.25 + bright, 1)})`;
      context.beginPath();
      context.arc((column + 0.2 + (0.6 * chance(column, row, 4))) * STAR_CELL, (row + 0.2 + (0.6 * chance(column, row, 5))) * STAR_CELL, 0.45 + (0.6 * bright), 0, Math.PI * 2);
      context.fill();
    }
  }

  return sky;
}

/** From 0 to 1, for looks only. */
export function chance(x, y, salt) {
  let mixed = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt, 1274126177);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1103515245);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
}
