// Paints the ground of a level, as GroundPainter.cs does on the desktop and with the same numbers: a height map first,
// then its shadows, then the color along the viewer's ray. There it takes all cores a moment. Here the graphics chip
// does it, a piece in each frame, so that the page never stands still:
//
//   terrain --(here)--> how far each kind reaches --> heights --> shadows --> coarse picture --> fine picture, in pieces
//
// Change one, and change the other.

import { Program, createTexture, finishLevels, paintInto } from './gl.js';
import { TILE_HEIGHT, TILE_WIDTH, toScene } from './iso.js';

const MARGIN = 6;
const HEADROOM = 64;
const SAMPLES_PER_TILE = 20;
const SALT = 7;

// The digits of TerrainType.cs.
const [ROUGH, MOUNTAIN, RIDGE, HOLLOW] = ['1', '2', '4', '5'];

const BORDER_BLUR = 0.6;
const PEAK_BLUR = 2.2;

// Pixels to a scene pixel, fewer than on the desktop to spare the memory of a phone: at first, on the surface and below it.
const COARSE_SCALE = 0.125;
const SURFACE_SCALE = 0.75;
const BEDROCK_SCALE = 0.5;

const HEIGHT_STRIPS = 6;
const PIECE_SIZE = 512;
const GRAIN_SIZE = 512;

const NOISE = `
float hash(int x, int y, int salt) {
  uint h = uint(x) * 374761393u + uint(y) * 668265263u + uint(salt) * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h = (h ^ (h >> 16)) * 3266489917u;
  return float(h ^ (h >> 15)) / 4294967295.0;
}

float smoothed(float t) {
  return t * t * (3.0 - 2.0 * t);
}

float rise(float from, float to, float value) {
  return smoothed(clamp((value - from) / (to - from), 0.0, 1.0));
}

int wrapped(int value, int period) {
  return period == 0 ? value : value % period;
}

// Repeats after a period, unless it is 0. Then there must be nothing below zero.
float noise(vec2 p, int salt, int period) {
  ivec2 cell = ivec2(floor(p));
  vec2 blend = p - vec2(cell);
  int left = wrapped(cell.x, period), right = wrapped(cell.x + 1, period);
  int top = wrapped(cell.y, period), bottom = wrapped(cell.y + 1, period);
  float across = smoothed(blend.x);
  return mix(mix(hash(left, top, salt), hash(right, top, salt), across),
    mix(hash(left, bottom, salt), hash(right, bottom, salt), across), smoothed(blend.y));
}

float noise(vec2 p, int salt) {
  return noise(p, salt, 0);
}

float layered(vec2 p, int octaves, int salt) {
  float sum = 0.0, total = 0.0, strength = 1.0;
  for (int octave = 0; octave < octaves; octave++) {
    sum += strength * noise(p, salt + octave);
    total += strength;
    strength *= 0.5;
    p *= 2.03;
  }

  return sum / total;
}

float ridged(vec2 p, int octaves, int salt) {
  float sum = 0.0, total = 0.0, strength = 1.0;
  for (int octave = 0; octave < octaves; octave++) {
    float crest = 1.0 - abs(2.0 * noise(p, salt + octave) - 1.0);
    sum += strength * crest * crest;
    total += strength;
    strength *= 0.5;
    p *= 2.03;
  }

  return sum / total;
}
`;

// Heights are kept in three bytes: not every phone can paint on floating point textures.
const HEIGHTS = `
const float LOWEST = -1.0;
const float RANGE = 4.0;
const float STEPS = 16777215.0;
const float TALLEST_PEAK = 1.25;
const int SAMPLES = ${SAMPLES_PER_TILE};
const float MARGIN = ${MARGIN}.0;
const int SALT = ${SALT};
const vec3 SUNWARD = normalize(vec3(-0.55, 0.35, 0.75));

vec4 inBytes(float height) {
  uint n = uint(clamp((height - LOWEST) / RANGE, 0.0, 1.0) * STEPS);
  return vec4(float(n >> 16), float((n >> 8) & 255u), float(n & 255u), 255.0) / 255.0;
}

float fromBytes(vec4 kept) {
  return dot(floor(kept.rgb * 255.0 + 0.5), vec3(65536.0, 256.0, 1.0)) / STEPS * RANGE + LOWEST;
}
`;

const HEIGHT_SHADER = `${NOISE}${HEIGHTS}
uniform sampler2D u_near;   // Mountain, rough, ridge and hollow: how far each reaches, for each sample along X and tile along Y.
uniform sampler2D u_far;    // Mountain again, farther.
uniform float u_craters;
uniform bool u_isSurface;
layout(location = 0) out vec4 o_height;
layout(location = 1) out vec4 o_kinds;

vec4 reached(sampler2D rows, float blur) {
  float at = (gl_FragCoord.y / float(SAMPLES)) - 0.5;
  int nearest = int(round(at));
  int reach = int(ceil(2.0 * blur));
  int last = textureSize(rows, 0).y - 1;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int tile = nearest - reach; tile <= nearest + reach; tile++) {
    float away = (float(tile) - at) / blur;
    float weight = exp(-away * away);
    sum += weight * texelFetch(rows, ivec2(int(gl_FragCoord.x), clamp(tile, 0, last)), 0);
    total += weight;
  }

  return sum / total;
}

// How far to the nearest and second nearest of one random spot per cell, and the nearest one's own number.
vec3 nearestSpots(vec2 p, int salt) {
  ivec2 cell = ivec2(floor(p));
  vec3 found = vec3(1e9, 1e9, 0.0);
  for (int y = cell.y - 1; y <= cell.y + 1; y++) {
    for (int x = cell.x - 1; x <= cell.x + 1; x++) {
      float away = length(vec2(float(x) + hash(x, y, salt), float(y) + hash(x, y, salt + 1)) - p);
      if (away < found.x) {
        found = vec3(away, found.x, hash(x, y, salt + 2));
      } else if (away < found.y) {
        found.y = away;
      }
    }
  }

  return found;
}

float craters(vec2 p) {
  const vec2 sizes[3] = vec2[3](vec2(1.3, 0.10), vec2(3.7, 0.11), vec2(9.1, 0.07));
  float sum = 0.0;
  for (int i = 0; i < 3; i++) {
    float spacing = sizes[i].x;
    ivec2 cell = ivec2(floor(p / spacing));
    int salt = SALT + int(spacing * 10.0 + 0.01);
    if (hash(cell.x, cell.y, salt) > 0.24) {
      continue;
    }

    float radius = spacing * (0.09 + 0.15 * hash(cell.x, cell.y, salt + 1));
    vec2 middle = (vec2(cell) + 0.5 + 0.3 * (vec2(hash(cell.x, cell.y, salt + 2), hash(cell.x, cell.y, salt + 3)) - 0.5)) * spacing;
    float away = length(p - middle) / radius;
    if (away > 1.5) {
      continue;
    }

    float bowl = rise(0.35, 1.0, away) - 1.0;
    float rim = 0.45 * rise(0.6, 1.0, away) * (1.0 - rise(1.0, 1.5, away));
    sum += sizes[i].y * radius * (bowl + rim);
  }

  return sum;
}

float boulders(vec2 p) {
  const float spacing = 0.36;
  vec3 spots = nearestSpots(p / spacing, SALT + 60);
  float radius = 0.12 + 0.30 * spots.z;
  float inside = 1.0 - (spots.x / radius) * (spots.x / radius);
  return inside > 0.0 ? 0.6 * spacing * radius * sqrt(inside) : 0.0;
}

// Plates with cracks between them.
float bedrock(vec2 p) {
  vec2 bend = p + 0.35 * vec2(layered(p * 1.4, 2, SALT + 41), layered(p * 1.4, 2, SALT + 43));
  vec3 spots = nearestSpots(bend / 1.7, SALT + 45);
  return 0.07 * rise(0.0, 0.10, spots.y - spots.x) * spots.z + 0.22 * ridged(p * 0.8, 5, SALT + 47);
}

float surface(vec2 p, float mountain, float inland, float rough) {
  float ground = 0.05 * layered(p * 0.9, 3, SALT) + 0.012 * layered(p * 5.0, 2, SALT + 5);
  if (u_craters > 0.0) {
    ground += u_craters * craters(p) * (1.0 - rise(0.1, 0.5, rough));
  }

  if (rough > 0.02) {
    float broken = rise(0.35, 0.8, rough);
    float crowded = rise(0.35, 0.65, layered(p * 0.7, 2, SALT + 15));
    ground += broken * (0.13 * ridged(p * 0.9, 4, SALT + 10) + crowded * (1.0 - rise(0.1, 0.5, mountain)) * boulders(p));
  }

  if (mountain > 0.02) {
    // Noise in the border hides the steps between tiles.
    float foot = rise(0.40, 0.95, mountain + 0.35 * (layered(p * 1.1, 3, SALT + 25) - 0.5));
    float peak = 0.22 + 0.78 * rise(0.25, 0.95, inland);
    float ridges = 0.30 + 0.70 * ridged(p * 0.30, 5, SALT + 20);
    ground += foot * peak * ridges * TALLEST_PEAK * 0.95;
  }

  return ground;
}

void main() {
  vec2 p = floor(gl_FragCoord.xy) / float(SAMPLES);
  vec4 near = reached(u_near, ${BORDER_BLUR});
  float height = u_isSurface ? surface(p, near.x, reached(u_far, ${PEAK_BLUR}).x, near.y) : bedrock(p);
  height += 0.13 * rise(0.25, 0.6, near.z) - 0.13 * rise(0.2, 0.8, near.w);
  o_height = inBytes(height);
  o_kinds = vec4(near.yzw, 1.0);
}`;

// Walks from a sample toward the sun, until something is in the way or nothing can be.
const SUN_SHADER = `${HEIGHTS}
uniform sampler2D u_heights;
out vec4 o_sun;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_heights, 0);
  float across = length(SUNWARD.xy);
  vec2 stride = SUNWARD.xy / across;
  float climb = SUNWARD.z / across / float(SAMPLES);
  float start = fromBytes(texelFetch(u_heights, at, 0));
  float light = 1.0;
  int reach = int((TALLEST_PEAK - start) / climb);
  for (int walked = 1; walked < reach && light > 0.0; walked++) {
    ivec2 there = at + ivec2(stride * float(walked));
    if (there.x < 0 || there.y < 0 || there.x >= size.x || there.y >= size.y) {
      break;
    }

    float gap = start + climb * float(walked) - fromBytes(texelFetch(u_heights, there, 0)) + 0.01;
    light = min(light, 9.0 * gap * float(SAMPLES) / (float(walked) + 4.0));
  }

  o_sun = vec4(max(light, 0.0));
}`;

const COLOR_SHADER = `${NOISE}${HEIGHTS}
uniform sampler2D u_heights;
uniform sampler2D u_kinds;
uniform sampler2D u_sun;
uniform vec2 u_topLeft;
uniform vec2 u_tiles;
uniform float u_scale;
uniform bool u_isSurface;
uniform vec3 u_beyond, u_dust, u_paleDust, u_rubble, u_cliff, u_crest, u_bedrock, u_bedrockVein;
out vec4 o_color;

const vec3 VIEWER = normalize(vec3(0.6124, 0.6124, 0.5));

vec2 sampleOf(vec2 point) {
  return clamp((point + 0.5 + MARGIN) * float(SAMPLES) - 0.5, vec2(0.0), vec2(textureSize(u_heights, 0)) - 1.001);
}

float heightAt(vec2 point) {
  vec2 at = sampleOf(point);
  ivec2 corner = ivec2(at);
  vec2 blend = at - vec2(corner);
  return mix(
    mix(fromBytes(texelFetch(u_heights, corner, 0)), fromBytes(texelFetch(u_heights, corner + ivec2(1, 0), 0)), blend.x),
    mix(fromBytes(texelFetch(u_heights, corner + ivec2(0, 1), 0)), fromBytes(texelFetch(u_heights, corner + ivec2(1, 1), 0)), blend.x), blend.y);
}

// Rough, ridge and hollow.
vec3 kindsAt(vec2 point) {
  return texture(u_kinds, (sampleOf(point) + 0.5) / vec2(textureSize(u_kinds, 0))).xyz;
}

float sunAt(vec2 point) {
  return texture(u_sun, (sampleOf(point) + 0.5) / vec2(textureSize(u_sun, 0))).x;
}

bool hasHighGroundToward(vec2 ground, vec2 perHeight) {
  for (float height = 0.0; height <= TALLEST_PEAK + 0.2; height += 0.2) {
    if (kindsAt(ground + perHeight * height).x > 0.3) {
      return true;
    }
  }

  return false;
}

// Follows the ray down from above the highest peak to the first ground it meets.
vec2 seen(vec2 ground) {
  const float stride = 0.035;
  const float nearlyFlat = 0.12;
  vec2 perHeight = VIEWER.xy / VIEWER.z;
  if (!hasHighGroundToward(ground, perHeight)) {
    return ground + perHeight * min(heightAt(ground), nearlyFlat);
  }

  for (float height = TALLEST_PEAK + nearlyFlat; height > 0.0; height -= stride) {
    float surface = heightAt(ground + perHeight * height);
    if (surface >= height) {
      // Between this step and the one before.
      float gapAbove = height + stride - heightAt(ground + perHeight * (height + stride));
      float share = gapAbove / (gapAbove + surface - height);
      return ground + perHeight * (height + stride * (1.0 - share));
    }
  }

  return ground;
}

vec3 surfaceColor(vec2 point, float height, vec3 normal) {
  vec3 kinds = kindsAt(point);
  float patches = layered(point * 0.22 + 50.0, 4, SALT + 70);
  float streaks = layered(vec2((point.x + point.y) * 0.25, (point.x - point.y) * 1.1), 3, SALT + 75);
  vec3 color = mix(u_dust, u_paleDust, rise(0.35, 0.7, patches)) * (0.90 + 0.18 * streaks);

  float ragged = 0.25 * (layered(point * 1.7, 3, SALT + 77) - 0.5);
  color = mix(color, u_rubble * (0.85 + 0.3 * patches), rise(0.32, 0.62, kinds.x + ragged) * 0.85);

  // Bare rock where the wind has swept, soft dust where it has settled.
  color = mix(color, u_crest * 1.12, rise(0.25, 0.7, kinds.y + 0.5 * ragged) * 0.75);
  color = mix(color, u_paleDust * 0.82, rise(0.2, 0.8, kinds.z) * 0.7);

  vec3 rock = mix(u_crest, u_cliff, rise(0.55, 0.9, 1.0 - normal.z + 0.35));
  rock *= 0.93 + 0.12 * noise(vec2(height * 26.0, patches * 3.0), SALT + 80);
  return mix(color, rock, rise(0.16, 0.42, height));
}

vec3 bedrockColor(vec2 point) {
  return mix(u_bedrock, u_bedrockVein, rise(0.55, 0.85, ridged(point * 0.5, 4, SALT + 90)));
}

// Sunlight.cs
vec3 shade(vec3 color, vec3 normal, float sun, float open) {
  float direct = max(dot(normal, SUNWARD), 0.0) * sun;
  vec3 around = mix(vec3(0.36, 0.25, 0.21), vec3(0.50, 0.46, 0.48), (normal.z + 1.0) / 2.0) * open;
  return color * (vec3(0.92, 0.84, 0.74) * direct + around);
}

vec3 lit(vec2 point) {
  const float apart = 1.0 / float(SAMPLES);
  const vec2 x = vec2(apart, 0.0), y = vec2(0.0, apart);
  float height = heightAt(point);
  vec2 slope = vec2(heightAt(point + x) - heightAt(point - x), heightAt(point + y) - heightAt(point - y)) / (2.0 * apart);
  vec3 normal = normalize(vec3(-slope, 1.0));

  // Lower than its surroundings: less sky, more dust.
  float around = (heightAt(point + 5.0 * x) + heightAt(point - 5.0 * x) + heightAt(point + 5.0 * y) + heightAt(point - 5.0 * y)) / 4.0;
  float open = clamp(1.0 - (around - height) * 4.0, 0.45, 1.12);
  vec3 color = u_isSurface ? surfaceColor(point, height, normal) : bedrockColor(point);
  return clamp(shade(color, normal, sunAt(point), open), 0.0, 1.0);
}

// 1 on the map, 0 at the edge of the margin.
float fadeAt(vec2 ground) {
  vec2 outside = max(max(-0.5 - ground, ground - (u_tiles - 0.5)), 0.0);
  float away = length(outside);
  return away <= 0.0 ? 1.0 : 0.45 * (1.0 - rise(0.0, MARGIN - 1.0, away));
}

void main() {
  vec2 scene = u_topLeft + gl_FragCoord.xy / u_scale;
  float across = scene.x / ${TILE_WIDTH}.0;
  float down = scene.y / ${TILE_HEIGHT}.0;
  vec2 ground = vec2(down + across, down - across);
  float fade = fadeAt(ground);
  o_color = vec4(fade <= 0.0 ? u_beyond : mix(u_beyond, lit(u_isSurface ? seen(ground) : ground), fade), 1.0);
}`;

// Fine grain that repeats, to multiply over the ground when zoomed in. Middle gray changes nothing.
const GRAIN_SHADER = `${NOISE}
out vec4 o_color;
void main() {
  vec2 p = floor(gl_FragCoord.xy) / ${GRAIN_SIZE}.0 * 64.0;
  float grain = 0.5 * noise(p, 31, 64) + 0.3 * noise(p * 2.0, 32, 128) + 0.2 * noise(p * 4.0, 33, 256);
  o_color = vec4(vec3(0.5 + (grain - 0.5) * 0.34), 1.0);
}`;

// Drifting dust, thicker and thinner, repeating at its edges. FlatPainter.Dust.
const DUST_SHADER = `${NOISE}
out vec4 o_color;
void main() {
  vec2 p = floor(gl_FragCoord.xy) / ${GRAIN_SIZE}.0 * vec2(4.0, 8.0);
  float density = 0.5 * noise(p, 51, 8) + 0.28 * noise(p * 2.0, 52, 16) + 0.14 * noise(p * 4.0, 53, 32) + 0.08 * noise(p * 8.0, 54, 64);
  o_color = vec4(rise(0.3, 0.8, density));
}`;

/** The two pictures that repeat. */
export function paintTiles(gl) {
  return [GRAIN_SHADER, DUST_SHADER].map(shader => {
    const program = new Program(gl, shader);
    const texture = createTexture(gl, GRAIN_SIZE, GRAIN_SIZE, { levels: Math.log2(GRAIN_SIZE) + 1, wrap: gl.REPEAT });
    program.use({});
    paintInto(gl, [texture], GRAIN_SIZE, GRAIN_SIZE);
    finishLevels(gl, texture);
    program.delete();
    return texture;
  });
}

/** The ground of a level. `advance` paints a piece more; until it is done, `coarse` shows what `fine` does not have yet. */
export class Ground {
  /** Null until there is something to see. */
  coarse = null;
  fine = null;
  isDone = false;

  /** In scene pixels. */
  left;
  top;
  width;
  height;

  #gl;
  #steps;
  #temporary = [];

  /**
   * @param {{ width: number, height: number, terrain: string }} map
   * @param {'surface' | 'bedrock'} kind Bedrock looks the same on every level below the surface.
   */
  constructor(gl, map, look, beyond, kind) {
    this.#gl = gl;
    const across = map.width + map.height + (4 * MARGIN);
    this.left = toScene(-MARGIN, map.height - 1 + MARGIN).x - (TILE_WIDTH / 2);
    this.top = toScene(-MARGIN, -MARGIN).y - (TILE_HEIGHT / 2) - HEADROOM;
    this.width = across * TILE_WIDTH / 2;
    this.height = (across * TILE_HEIGHT / 2) + HEADROOM;
    this.#steps = this.#paint(map, look, beyond, kind === 'surface');
  }

  /** @param {{ x: number, y: number }} center What to paint first, in scene pixels. */
  advance(center) {
    this.isDone ||= this.#steps.next(center).done;
  }

  delete() {
    for (const texture of [this.coarse, this.fine, ...this.#temporary]) {
      this.#gl.deleteTexture(texture);
    }
  }

  * #paint(map, look, beyond, isSurface) {
    const gl = this.#gl;
    const width = (map.width + (2 * MARGIN)) * SAMPLES_PER_TILE;
    const height = (map.height + (2 * MARGIN)) * SAMPLES_PER_TILE;
    const keep = texture => {
      this.#temporary.push(texture);
      return texture;
    };

    // ---- Heights
    const near = keep(rowsOf(gl, map, isSurface ? [MOUNTAIN, MOUNTAIN + ROUGH, RIDGE, HOLLOW] : ['', '', '', ''], BORDER_BLUR));
    const far = keep(rowsOf(gl, map, [isSurface ? MOUNTAIN : '', '', '', ''], PEAK_BLUR));
    const heights = keep(createTexture(gl, width, height, { filter: gl.NEAREST }));
    const kinds = keep(createTexture(gl, width, height));
    const sun = keep(createTexture(gl, width, height));
    yield;

    const sculpt = new Program(gl, HEIGHT_SHADER);
    for (let strip = 0; strip < HEIGHT_STRIPS; strip++) {
      const top = Math.floor(height * strip / HEIGHT_STRIPS);
      sculpt.use({ u_near: near, u_far: far, u_craters: look.craters }, { u_isSurface: isSurface ? 1 : 0 });
      paintInto(gl, [heights, kinds], width, height, [0, top, width, Math.floor(height * (strip + 1) / HEIGHT_STRIPS) - top]);
      yield;
    }

    sculpt.delete();
    const shine = new Program(gl, SUN_SHADER);
    shine.use({ u_heights: heights });
    paintInto(gl, [sun], width, height);
    shine.delete();
    yield;

    // ---- Colors
    const color = new Program(gl, COLOR_SHADER);
    const use = scale => color.use({
      u_heights: heights, u_kinds: kinds, u_sun: sun,
      u_topLeft: [this.left, this.top], u_tiles: [map.width, map.height], u_scale: scale, u_beyond: beyond,
      u_dust: look.dust, u_paleDust: look.paleDust, u_rubble: look.rubble, u_cliff: look.cliff, u_crest: look.crest,
      u_bedrock: look.bedrock, u_bedrockVein: look.bedrockVein,
    }, { u_isSurface: isSurface ? 1 : 0 });

    const coarse = createTexture(gl, this.width * COARSE_SCALE, this.height * COARSE_SCALE);
    use(COARSE_SCALE);
    paintInto(gl, [coarse], this.width * COARSE_SCALE, this.height * COARSE_SCALE);
    this.coarse = coarse;

    const most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const scale = Math.min(isSurface ? SURFACE_SCALE : BEDROCK_SCALE, most / this.width, most / this.height);
    const [across, down] = [Math.floor(this.width * scale), Math.floor(this.height * scale)];
    this.fine = createTexture(gl, across, down, { levels: Math.floor(Math.log2(Math.max(across, down))) + 1 });
    let center = yield;

    // What is in the middle of the screen first.
    const pieces = [];
    for (let y = 0; y < down; y += PIECE_SIZE) {
      for (let x = 0; x < across; x += PIECE_SIZE) {
        pieces.push({ x, y, width: Math.min(PIECE_SIZE, across - x), height: Math.min(PIECE_SIZE, down - y) });
      }
    }

    while (pieces.length > 0) {
      const middle = { x: (center.x - this.left) * scale, y: (center.y - this.top) * scale };
      const away = piece => Math.hypot(piece.x + (piece.width / 2) - middle.x, piece.y + (piece.height / 2) - middle.y);
      const next = pieces.reduce((best, piece) => (away(piece) < away(best) ? piece : best));
      pieces.splice(pieces.indexOf(next), 1);
      use(scale);
      paintInto(gl, [this.fine], across, down, [next.x, next.y, next.width, next.height]);
      center = yield;
    }

    finishLevels(gl, this.fine);
    color.delete();
    for (const texture of this.#temporary.splice(0)) {
      gl.deleteTexture(texture);
    }
  }
}

/**
 * How far up to four kinds of terrain reach along X, for each sample and each row of tiles. The shader does Y.
 * @param {string[]} kinds The digits of each kind.
 */
function rowsOf(gl, map, kinds, blur) {
  const width = (map.width + (2 * MARGIN)) * SAMPLES_PER_TILE;
  const rows = map.height + (2 * MARGIN);
  const values = new Float32Array(width * rows * 4);
  const inside = (value, end) => Math.min(Math.max(value, 0), end - 1);
  const reach = Math.ceil(2 * blur);
  for (let x = 0; x < width; x++) {
    const at = ((x + 0.5) / SAMPLES_PER_TILE) - 0.5 - MARGIN;
    const nearest = Math.round(at);
    const weights = [];
    for (let tile = nearest - reach; tile <= nearest + reach; tile++) {
      weights.push([inside(tile, map.width), Math.exp(-(((tile - at) / blur) ** 2))]);
    }

    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    for (let row = 0; row < rows; row++) {
      const start = inside(row - MARGIN, map.height) * map.width;
      for (const [tile, weight] of weights) {
        const digit = map.terrain[start + tile];
        kinds.forEach((digits, kind) => {
          if (digits.includes(digit)) {
            values[(((row * width) + x) * 4) + kind] += weight / total;
          }
        });
      }
    }
  }

  const texture = createTexture(gl, width, rows, { format: gl.RGBA32F, filter: gl.NEAREST });
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, rows, gl.RGBA, gl.FLOAT, values);
  return texture;
}
