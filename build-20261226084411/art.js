// The sprites. The desktop game draws them in code, and paints them into art/ when the page is built (WebArt.cs).

const FOLDER = './art/';

// Of a tile's middle, in scene pixels: all of the tallest structure, without its shadow. As in PanelArt.cs.
const ICON_SCENE = 68;
const ICON_ABOVE = 48;
const ICON_SIZE = 34;

// What drives is lower and drawn larger.
const ROVER_SCENE = 56;
const ROVER_ABOVE = 36;
const ROVER_SIZE = 76;

/** @type {Promise<{ index: object, sprites: HTMLImageElement, lights: HTMLImageElement }>} */
export const art = load();

async function load() {
  const response = await fetch(`${FOLDER}art.json`);
  if (!response.ok) {
    throw new Error(`art.json: ${response.status}`);
  }

  const index = await response.json();
  const [sprites, lights] = await Promise.all([picture(index.images.sprites), picture(index.images.lights)]);
  return { index, sprites, lights };
}

/** What the ship's departure and the landings show, by name, once it is loaded. */
const flying = new Map();
const fetched = new Map();

/** Loads Earth and the ship, so that they are there when the one leaves the other. */
export function fetchDeparture() {
  fetchFlying('departure', ({ images }) => ({ earth: images.earth, ship: images.ship }));
}

/**
 * Loads what is seen of a world from the lander. That is not small, so it is done for one that somebody looks at.
 * @param {string} world A kind where people can land. For all others there is nothing.
 * @returns {Promise<void>} When it is there, or cannot be loaded.
 */
export function fetchLanding(world) {
  return fetchFlying(world, ({ images, worlds }) => (worlds[world] ? { ship: images.ship, lander: images.lander, [`orbit ${world}`]: worlds[world].orbit, [`land ${world}`]: worlds[world].land } : {}));
}

function fetchFlying(what, filesOf) {
  if (!fetched.has(what)) {
    fetched.set(what, art.then(({ index }) => Promise.all(Object.entries(filesOf(index)).map(async ([name, file]) => {
      flying.set(name, flying.get(name) ?? await picture(file));
    }))).then(() => {}, () => {
      // Then there are only stars, and it is tried again for the next one.
      fetched.delete(what);
    }));
  }

  return fetched.get(what);
}

/** @returns {HTMLImageElement | undefined} Nothing as long as it is not loaded. */
export function flyingPicture(name) {
  return flying.get(name);
}

/** Its middle there, and its picture so wide. Nothing as long as it is not loaded. */
export function drawFlying(context, name, [x, y], width) {
  const image = flying.get(name);
  if (image) {
    const height = width * image.naturalHeight / image.naturalWidth;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, x - (width / 2), y - (height / 2), width, height);
  }
}

/** The ship for the survey. It appears once it is loaded. */
export function shipImage() {
  const image = new Image();
  image.alt = '';
  art.then(({ index }) => {
    image.src = FOLDER + index.images.ship;
  }, () => {}); // map.js says so if they cannot be loaded.
  return image;
}

async function picture(name) {
  const image = new Image();
  image.src = FOLDER + name;
  await image.decode();
  return image;
}

/** A structure, or something that drives, for a button. It appears once the sprites are there. */
export function drawPicture(canvas, type) {
  const [scene, above, size] = type.startsWith('Rover') || type === 'Digger' ? [ROVER_SCENE, ROVER_ABOVE, ROVER_SIZE] : [ICON_SCENE, ICON_ABOVE, ICON_SIZE];
  const sharp = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = canvas.height = size * sharp;
  art.then(({ index, sprites }) => {
    const [x, y, width, height, left, top] = index.sprites[type].body;
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.scale(canvas.width / scene, canvas.height / scene);
    context.translate(scene / 2, above);
    context.scale(1 / index.density, 1 / index.density);
    context.drawImage(sprites, x, y, width, height, left, top, width, height);
  }, () => {}); // map.js says so if they cannot be loaded.
}
