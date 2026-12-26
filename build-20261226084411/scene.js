// Draws one level of the colony with the graphics chip, from the ground up, as MapRenderer.cs does on the desktop:
//
//   ground, grain, fog -> deposits, floors, shadows -> structures back to front, with their lights -> dust -> badges
//
// It keeps what it draws between frames: `show` for another colony, `draw` for each frame.

import { Program, createPicture, createTexture } from './gl.js';
import { Ground, paintTiles } from './ground.js';
import { TILE_HEIGHT, TILE_WIDTH, toScene } from './iso.js';
import { easeInOut, headingOf, isDriving, lookOf, newLookOf, placeOf, slowDown, startsOf, stepOf, veilsOf } from './moment.js';

/** Sprites have so much room around them that they can be halved this often. */
const SPRITE_LEVELS = 4;

const GHOST_OPACITY = 0.30;
const PLAN_OPACITY = 0.65;
const GRID_OPACITY = 0.16;
const GRID_WIDTH = 1;
const CURSOR_WIDTH = 2;

// The bottom corner of a tile, from its middle: where structures start to rise.
const FOOTING = TILE_HEIGHT / 2;

const GRAIN_SCENE_SIZE = 256;
const GRAIN_FROM_ZOOM = 0.7;
const BADGE_SCREEN_SIZE = 24;
const WORN_SCREEN_SIZE = 11;

const WHITE = [1, 1, 1, 1];
const STOPPED = [165 / 255, 160 / 255, 165 / 255, 1];
const BEDROCK_LIGHT = [150 / 255, 146 / 255, 156 / 255, 1];
const CAVE_LIGHT = [120 / 255, 116 / 255, 128 / 255, 1];
const TUNNEL_LIGHT = [204 / 255, 186 / 255, 170 / 255, 1];

// Roads, as in LandLook.cs: how wide of a tile, how bright, where the pieces lie on the way to the next tile, and to which tiles one goes on.
const ROAD_WIDTH = 0.5;
const ROAD_BRIGHTNESS = 1.1;
const ROAD_STRAIGHT = [0.5];
const ROAD_CORNER = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
const ROAD_AHEAD = [[1, 0], [0, 1], [1, 1], [1, -1]];

const LAMPLIGHT = faded([1, 214 / 255, 170 / 255, 0], 0.28);
const PLACE = [120 / 255, 214 / 255, 1, 1];
const FIRE = [1, 120 / 255, 40 / 255, 1];
const GOOD = [0.55, 0.92, 0.5, 1];
const BAD = [1, 0.2, 0.15, 1];
const ROUTE = [1, 190 / 255, 120 / 255, 1];
const WORN = [232 / 255, 161 / 255, 58 / 255, 1];

// What was just finished. The last number is 0 for what adds light and covers nothing.
const WARM = [1, 206 / 255, 140 / 255, 0];
const SPARK = [1, 250 / 255, 235 / 255, 0];
const REFLECTION = [1, 240 / 255, 215 / 255];
const MIST = [196 / 255, 226 / 255, 1, 1];
const NEW = [250 / 255, 158 / 255, 82 / 255, 1];
const NAME_ABOVE = 36;
const NAME_ABOVE_BADGE = 58;
const SEAM_WIDTH = 3;
const FLASH_WIDTH = 78;
const FLASH_GLOW = 0.45;
const DUST_PUFFS = 14;

// Dust in the air is brighter than on the ground.
const FRESH_DUST = 1.35;
const MIST_PUFFS = 9;
const CORNERS_SCALE = 1.2;
const POWER_HEIGHT = 5;
const POWER_WIDTH = 30;
const SPARK_WIDTH = 9;

// The lander on its way down: from how high, in scene pixels, and how far its shadow is from it for each of those.
const LANDING_HEIGHT = 420;
const SHADOW_FALL = { x: 0.98, y: 0.11 };

// Its sprite has no shadow where it would stand itself. So it has a round one, until it is this near to the ground.
const NEAR_GROUND = 12;
const ROUND_SHADOW_WIDTH = 38;
const ROUND_SHADOW_STRENGTH = 0.75;
const ENGINE_HEIGHT = 3;
const FLAME_STEP = 1.5;
const FLAME_PUFFS = 28;
const FLAME_WIDTH = 15;
const FLAME_LIGHT = 90;
const BLOWN_FARTHER = 1.9;

// Of a sprite: half as wide as the light that runs over what has no lamps.
const SHEEN_WIDTH = 34;

const UNSEEN_OPACITY = 0.55;

// How much of the surface is hidden where only an orbiter has drawn it, and where nobody has. LandLook.cs.
const HAZE_OPACITY = 0.55;
const FOG_OPACITY = 0.97;

// Of a tile: a mark on the way of a rover.
const DOT_SCALE = 0.22;
const TRACK_DOT_SCALE = 0.12;

// A rover that was left out there: which way it points, and how much of the light falls on it. LandLook.cs.
const LEFT_ROVER = 'Rover3';
const LEFT_LIGHT = 0.7;

// The job of a digger.
const DIGGER = 'Dig';

// How far from the middle of a tile with a shelter a rover stands, along X and Y, as LandLook has it.
const BESIDE_SHELTER = 0.45;

// The digits of TerrainType.cs.
const CAVE = '6';
const UNSEEN = '7';

// Bits as in TileSides, and the way there.
const EAST = { name: 'East', bit: 1, x: 1, y: 0 };
const SOUTH = { name: 'South', bit: 2, x: 0, y: 1 };
const WEST = { name: 'West', bit: 4, x: -1, y: 0 };
const NORTH = { name: 'North', bit: 8, x: 0, y: -1 };
const SIDES = [EAST, SOUTH, WEST, NORTH];

// What a piece is cut from: the sprites, the lights, or nothing but its own coordinates, from the middle of a tile.
const SPRITE = 0;
const LIGHT = 1;
const FILL = 2;
const LINE = 3;
const POOL = 4;
const DISC = 5;
const CORNERS = 6;

// The shape of a sprite in one color, all of it or only where a light runs over it. That is at the last part of the color.
const SHAPE = 7;
const SHEEN = 8;

/** Numbers to a piece: its place, where its picture is, its color, and what it is cut from. */
const PIECE = 13;
const PARTS = [4, 4, 4, 1];

const PIECES_VERTEX = `#version 300 es
layout(location = 0) in vec4 a_place;
layout(location = 1) in vec4 a_source;
layout(location = 2) in vec4 a_color;
layout(location = 3) in float a_kind;
uniform vec4 u_view;
out vec2 v_at;
out vec4 v_color;
flat out int v_kind;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4((a_place.xy + corner * a_place.zw) * u_view.xy + u_view.zw, 0.0, 1.0);
  v_at = a_source.xy + corner * a_source.zw;
  v_color = a_color;
  v_kind = int(a_kind);
}`;

const PIECES_SHADER = `
uniform sampler2D u_sprites;
uniform sampler2D u_lights;
uniform float u_pixel;
in vec2 v_at;
in vec4 v_color;
flat in int v_kind;
out vec4 o_color;

// How far inside a line this is, as a share of the pixel.
float inside(float distance) {
  return clamp(distance / u_pixel + 0.5, 0.0, 1.0);
}

void main() {
  vec4 sprite = texture(u_sprites, v_at / vec2(textureSize(u_sprites, 0)));
  vec3 light = texture(u_lights, v_at / vec2(textureSize(u_lights, 0))).rgb;
  float rim = (${TILE_HEIGHT / 2}.0 - abs(v_at.y) - abs(v_at.x) * 0.5) * 0.8944;
  float edge = 1.0 - length(v_at);
  float soft = max(fwidth(edge), 0.0001);
  if (v_kind == ${SPRITE}) {
    o_color = sprite * v_color;
  } else if (v_kind == ${LIGHT}) {
    // It adds, and covers nothing.
    o_color = vec4(light, 0.0) * v_color;
  } else if (v_kind == ${FILL}) {
    o_color = v_color * inside(rim);
  } else if (v_kind == ${LINE}) {
    o_color = v_color * (inside(rim) - inside(rim - ${CURSOR_WIDTH}.0));
  } else if (v_kind == ${POOL}) {
    o_color = v_color * (1.0 - smoothstep(0.0, 1.0, length(v_at)));
  } else if (v_kind == ${CORNERS}) {
    float along = abs(v_at.x) / ${TILE_WIDTH / 2}.0;
    o_color = v_color * (inside(rim) - inside(rim - ${CURSOR_WIDTH}.0)) * step(0.26, abs(along - 0.5));
  } else if (v_kind == ${SHAPE}) {
    o_color = v_color * sprite.a;
  } else if (v_kind == ${SHEEN}) {
    o_color = vec4(v_color.rgb * sprite.a * max(1.0 - abs(v_at.x - v_color.a) / ${SHEEN_WIDTH}.0, 0.0), 0.0);
  } else {
    o_color = mix(vec4(0.09, 0.07, 0.08, 1.0), v_color, clamp((edge - 0.2) / soft + 0.5, 0.0, 1.0)) * clamp(edge / soft + 0.5, 0.0, 1.0);
  }
}`;

const AREA_VERTEX = `#version 300 es
uniform vec4 u_place;
uniform vec4 u_view;
out vec2 v_at;
void main() {
  v_at = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4((u_place.xy + v_at * u_place.zw) * u_view.xy + u_view.zw, 0.0, 1.0);
}`;

const GROUND_SHADER = `
uniform sampler2D u_coarse;
uniform sampler2D u_fine;
uniform vec3 u_light;
in vec2 v_at;
out vec4 o_color;
void main() {
  vec4 fine = texture(u_fine, v_at);
  o_color = vec4((texture(u_coarse, v_at).rgb * (1.0 - fine.a) + fine.rgb) * u_light, 1.0);
}`;

const GRAIN_SHADER = `
uniform sampler2D u_grain;
uniform vec4 u_place;
in vec2 v_at;
out vec4 o_color;
void main() {
  o_color = texture(u_grain, (u_place.xy + v_at * u_place.zw) / ${GRAIN_SCENE_SIZE}.0);
}`;

/** Tile borders, while there is something to place. */
const GRID_SHADER = `
uniform vec4 u_place;
uniform vec2 u_tiles;
uniform float u_pixel;
in vec2 v_at;
out vec4 o_color;
void main() {
  vec2 scene = (u_place.xy + v_at * u_place.zw) / vec2(${TILE_WIDTH}.0, ${TILE_HEIGHT}.0);
  vec2 tile = vec2(scene.y + scene.x, scene.y - scene.x) + 0.5;
  if (tile.x < 0.0 || tile.y < 0.0 || tile.x > u_tiles.x || tile.y > u_tiles.y) {
    discard;
  }

  vec2 away = 0.5 - abs(fract(tile) - 0.5);
  float line = clamp((${GRID_WIDTH}.0 - min(away.x, away.y) * ${(TILE_HEIGHT * 0.8944).toFixed(3)}) / u_pixel + 0.5, 0.0, 1.0);
  o_color = vec4(0.0, 0.0, 0.0, line * ${GRID_OPACITY});
}`;

// It thins out over half a tile, since each pixel blends into the next. Past the edge it is as at the edge.
const FOG_SHADER = `
uniform sampler2D u_fog;
uniform vec4 u_place;
uniform vec2 u_tiles;
uniform vec3 u_beyond;
in vec2 v_at;
out vec4 o_color;
void main() {
  vec2 scene = (u_place.xy + v_at * u_place.zw) / vec2(${TILE_WIDTH}.0, ${TILE_HEIGHT}.0);
  vec2 tile = vec2(scene.y + scene.x, scene.y - scene.x) + 0.5;
  float fog = texture(u_fog, tile / u_tiles).a;
  o_color = vec4(u_beyond * fog, fog);
}`;

// Two layers drifting at their own pace. Hardly there on a clear day; in a storm it hides the sun.
const DUST_SHADER = `
uniform sampler2D u_dust;
uniform vec3 u_color;
uniform vec2 u_screen;
uniform vec4 u_offsets;
uniform vec2 u_sizes;
uniform float u_haze;
uniform float u_drift;
in vec2 v_at;
out vec4 o_color;
void main() {
  vec2 at = v_at * u_screen;
  float first = u_drift * texture(u_dust, at / u_sizes.x + u_offsets.xy).a;
  float second = u_drift * 0.7 * texture(u_dust, at / u_sizes.y + u_offsets.zw).a;
  float cover = 1.0 - (1.0 - u_haze) * (1.0 - first) * (1.0 - second);
  o_color = vec4(u_color * cover, cover);
}`;

// Screen pixels a second, and how much each is magnified.
const DRIFTS = [{ x: 26, y: 7, size: 2.6 }, { x: 47, y: 11, size: 1.7 }];
const DUST_SIZE = 512;

export class Scene {
  #gl;
  #index;
  #sprites;
  #lights;
  #grain;
  #dust;
  #programs;
  #things;
  #badges;

  #map = null;
  #number = 0;
  #outline = 0;
  #surface = null;
  #bedrock = null;

  // The surface as it is known by now, until there is something of it to see.
  #repainted = null;

  // What was finished on this level, when each begins to show it, and how long ago that was.
  #finished = new Map();
  #starts = new Map();
  #time = Infinity;

  #fog = null;
  #fogText = '';
  #fogPixels = null;
  #isFogLifting = false;

  /** What a rover has not come to yet, though it did on the turn that is shown. */
  #veiled = new Set();
  #blown = [0, 0, 0, 0];

  constructor(gl, { index, sprites, lights }) {
    this.#gl = gl;
    this.#index = index;
    this.#sprites = createPicture(gl, sprites, SPRITE_LEVELS);
    this.#lights = createPicture(gl, lights, SPRITE_LEVELS);
    [this.#grain, this.#dust] = paintTiles(gl);
    this.#programs = {
      pieces: new Program(gl, PIECES_SHADER, PIECES_VERTEX),
      ground: new Program(gl, GROUND_SHADER, AREA_VERTEX),
      grain: new Program(gl, GRAIN_SHADER, AREA_VERTEX),
      grid: new Program(gl, GRID_SHADER, AREA_VERTEX),
      fog: new Program(gl, FOG_SHADER, AREA_VERTEX),
      dust: new Program(gl, DUST_SHADER, AREA_VERTEX),
    };
    this.#things = { under: new Batch(gl), above: new Batch(gl) };
    this.#badges = new Batch(gl);
  }

  /** Whether the ground in view still has to be painted. */
  get isPainting() {
    return this.#map !== null && (!this.#ground.isDone || (!this.#map.level && this.#repainted !== null));
  }

  /** Whether something drifts by. */
  get isMoving() {
    return this.#map !== null && !this.#map.level && this.#look.airborne !== undefined && this.#look.airborne !== null;
  }

  /** @param {number} time Since the moment of what was just finished began, in ms. Infinity when it is over. */
  show(map, time = Infinity) {
    if (map.ground !== this.#number) {
      this.#number = map.ground;
      this.#outline = map.outline;
      this.#surface?.delete();
      this.#bedrock?.delete();
      this.#repainted?.delete();
      this.#surface = this.#bedrock = this.#repainted = null;
    }

    this.#map = map;
    this.#time = time;
    this.#finished = new Map(map.finished?.items.map(item => [this.#indexOf(item), item]));
    this.#starts = startsOf([...this.#finished.values()]);
    if (map.land) {
      this.#showFog(map);
      if (map.outline !== this.#outline) {
        this.#outline = map.outline;
        this.#repainted?.delete();
        this.#repainted = this.#surface && new Ground(this.#gl, map, this.#look, this.#index.beyond, 'surface');
      }
    }

    if (map.level) {
      this.#bedrock ??= new Ground(this.#gl, map, this.#look, this.#index.beyond, 'bedrock');
    } else {
      this.#surface ??= new Ground(this.#gl, map, this.#look, this.#index.beyond, 'surface');
    }

    this.#gather();
  }

  /** Lets the moment go on. */
  passTo(time) {
    this.#time = time;
    this.#gather();
  }

  /** How far the name of something finished has come, and how high it hangs over the middle of its tile. */
  nameOf(item) {
    const one = this.#map.structures.find(other => this.#indexOf(other) === this.#indexOf(item));
    const hasBadge = one && this.#badgeOf(one);
    return { share: one ? slowDown(this.#lookOf(one).name) : 0, above: hasBadge ? NAME_ABOVE_BADGE : NAME_ABOVE };
  }

  /** Lets the wind blow for so many seconds. */
  blow(seconds) {
    const faster = 1 + (3 * (this.#map?.light.haze ?? 0));
    DRIFTS.forEach(({ x, y, size }, i) => {
      this.#blown[i * 2] = (this.#blown[i * 2] - (x * faster * seconds / size / DUST_SIZE)) % 1;
      this.#blown[(i * 2) + 1] = (this.#blown[(i * 2) + 1] - (y * faster * seconds / size / DUST_SIZE)) % 1;
    });
  }

  /**
   * @param {{ x: number, y: number }} center The scene point in the middle.
   * @param {number} zoom Page pixels to a scene pixel.
   * @param {{ width: number, height: number }} screen In page pixels.
   */
  draw(center, zoom, screen) {
    const gl = this.#gl;
    const map = this.#map;
    this.#repaint(center);
    const ground = this.#ground;
    const sharp = gl.drawingBufferWidth / screen.width;
    if (!ground.isDone) {
      ground.advance(center);
    }

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(...this.#index.beyond, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Scene pixels to -1..1, with Y up.
    const [scaleX, scaleY] = [2 * zoom / screen.width, -2 * zoom / screen.height];
    const view = [scaleX, scaleY, -center.x * scaleX, -center.y * scaleY];
    const pixel = 1 / (zoom * sharp);
    const seen = [center.x - (screen.width / 2 / zoom), center.y - (screen.height / 2 / zoom), screen.width / zoom, screen.height / zoom];
    const programs = this.#programs;
    if (ground.coarse) {
      programs.ground.use({
        u_coarse: ground.coarse, u_fine: ground.fine, u_place: [ground.left, ground.top, ground.width, ground.height], u_view: view,
        u_light: this.#light.slice(0, 3),
      });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.enable(gl.BLEND);
    if (zoom * sharp >= GRAIN_FROM_ZOOM) {
      // Doubles what is under it times itself, so that middle gray changes nothing.
      gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR);
      programs.grain.use({ u_grain: this.#grain, u_place: seen, u_view: view });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (map.land) {
      programs.fog.use({ u_fog: this.#fog, u_place: seen, u_view: view, u_tiles: [map.width, map.height], u_beyond: this.#index.beyond });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const pieces = { u_sprites: this.#sprites, u_lights: this.#lights, u_view: view, u_pixel: pixel };
    programs.pieces.use(pieces);
    this.#things.under.draw();
    if (map.placing) {
      programs.grid.use({ u_place: seen, u_view: view, u_tiles: [map.width, map.height], u_pixel: pixel });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      programs.pieces.use(pieces);
    }

    this.#things.above.draw();
    if (this.isMoving) {
      programs.dust.use({
        u_dust: this.#dust, u_color: this.#look.airborne, u_screen: [screen.width, screen.height], u_place: [-1, 1, 2, -2], u_view: [1, 1, 0, 0],
        u_offsets: DRIFTS.flatMap(({ size }, i) => [
          ((center.x * zoom / size / DUST_SIZE) + this.#blown[i * 2]) % 1, ((center.y * zoom / size / DUST_SIZE) + this.#blown[(i * 2) + 1]) % 1]),
        u_sizes: DRIFTS.map(({ size }) => size * DUST_SIZE), u_haze: map.light.haze ?? 0, u_drift: map.light.drift ?? 0,
      });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    this.#gatherBadges(zoom);
    programs.pieces.use(pieces);
    this.#badges.draw();
  }

  /** The old picture stays until there is something to see of the new one. */
  #repaint(center) {
    if (this.#map.level || !this.#repainted) {
      return;
    }

    this.#repainted.advance(center);
    if (this.#repainted.coarse) {
      this.#surface.delete();
      this.#surface = this.#repainted;
      this.#repainted = null;
    }
  }

  /** One pixel for each tile. */
  #showFog({ width, height, terrain, land }) {
    if (this.#fog && this.#fogText === land.fog + terrain) {
      return;
    }

    const gl = this.#gl;
    this.#fogText = land.fog + terrain;
    gl.deleteTexture(this.#fog);
    this.#fog = createTexture(gl, width, height);
    const pixels = new Uint8Array(width * height * 4);
    for (let tile = 0; tile < width * height; tile++) {
      const hidden = land.fog[tile] === '0' ? 0 : terrain[tile] === UNSEEN ? FOG_OPACITY : HAZE_OPACITY;
      pixels[(tile * 4) + 3] = Math.round(hidden * 255);
    }

    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.#fogPixels = pixels;
    this.#isFogLifting = false;
  }

  /** While somebody drives, what they have not come to yet stays hidden. */
  #liftFog() {
    const veils = this.#map.land ? this.#drives.filter(drive => isDriving(drive, this.#time)).flatMap(drive => veilsOf(drive, this.#time)) : [];
    this.#veiled = new Set(veils.filter(veil => veil.left > 0).map(veil => veil.tile));
    if (!this.#fog || (veils.length === 0 && !this.#isFogLifting)) {
      return;
    }

    const gl = this.#gl;
    const { width, height } = this.#map;
    const pixels = this.#fogPixels.slice();
    for (const { tile, hidden, left } of veils) {
      pixels[(tile * 4) + 3] = Math.round(hidden * left * 255);
    }

    gl.bindTexture(gl.TEXTURE_2D, this.#fog);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.#isFogLifting = veils.length > 0;
  }

  /** Whether a tile still waits for the rover that saw it first. */
  isVeiled(tile) {
    return this.#veiled.has(tile);
  }

  /** Who drove on the last turn. */
  get #drives() {
    return this.#map.finished?.drives ?? [];
  }

  get #ground() {
    return this.#map.level ? this.#bedrock : this.#surface;
  }

  get #look() {
    return this.#index.looks[this.#map.world];
  }

  /** On the ground. */
  get #light() {
    return this.#map.level ? BEDROCK_LIGHT : [...this.#map.light.tint, 1];
  }

  // ---- What stands where

  #gather() {
    const map = this.#map;
    const isSurface = !map.level;
    const light = isSurface ? this.#light : WHITE;
    const shadow = isSurface ? map.light.shadow : 1;
    const glow = map.light.glow;
    const { under, above } = this.#things;
    under.clear();
    above.clear();
    this.#liftFog();

    const at = new Map(map.structures.map(one => [this.#indexOf(one), one]));
    const beside = (one, side) => at.get(this.#beside(this.#indexOf(one), side));
    const artOf = one => (one.type === 'Tube' ? this.#tubeAt(at, this.#indexOf(one)) : one.type);
    const isBuilt = one => one.built === undefined;
    const looks = new Map(map.structures.map(one => [one, this.#lookOf(one)]));

    // Farther structures go first, since down the screen is toward the viewer.
    const structures = [...map.structures].sort((a, b) => ((a.x ?? 0) + (a.y ?? 0)) - ((b.x ?? 0) + (b.y ?? 0)));

    // ---- What nobody has looked into, and where the rock is gone
    if (!isSurface) {
      for (let tile = map.terrain.indexOf(UNSEEN); tile >= 0; tile = map.terrain.indexOf(UNSEEN, tile + 1)) {
        this.#tile(under, FILL, tile, [0, 0, 0, UNSEEN_OPACITY]);
      }

      for (let tile = map.terrain.indexOf(CAVE); tile >= 0; tile = map.terrain.indexOf(CAVE, tile + 1)) {
        if (!at.has(tile)) {
          this.#sprite(under, 'Floor', 'body', this.#sceneOf(tile), CAVE_LIGHT);
        }
      }

      for (const tile of map.tunnels) {
        this.#sprite(under, 'Floor', 'body', this.#sceneOf(tile), TUNNEL_LIGHT);
      }

      for (const one of structures.filter(one => one.isDug)) {
        const { x, y } = this.#sceneOf(this.#indexOf(one));
        under.add(POOL, [x - TILE_WIDTH * 2, y - TILE_HEIGHT * 2, TILE_WIDTH * 4, TILE_HEIGHT * 4], [-1, -1, 2, 2], faded(LAMPLIGHT, looks.get(one).lamp));
      }

      for (const one of structures.filter(one => one.isDug)) {
        this.#sprite(under, 'Floor', 'body', this.#sceneOf(this.#indexOf(one)), WHITE);
      }

      for (const tile of map.shaftFeet) {
        this.#sprite(under, 'ShaftFoot', 'body', this.#sceneOf(tile), WHITE);
        this.#sprite(under, 'ShaftFoot', 'glow', this.#sceneOf(tile), WHITE);
      }
    }

    // ---- On the ground
    if (map.land) {
      const packed = this.#look.paleDust.map((part, i) => part * light[i] * ROAD_BRIGHTNESS).concat(1);
      for (const { x, y } of this.#piecesOf(map.land.roads)) {
        this.#diamond(under, FILL, toScene(x, y), packed, ROAD_WIDTH);
      }
    }

    for (const deposit of map.deposits) {
      // Only a mine leaves the ore lying around it.
      const tile = this.#indexOf(deposit);
      if (!this.#veiled.has(tile) && (at.get(tile)?.type ?? 'Mine') === 'Mine') {
        this.#sprite(under, `Deposit${deposit.kind}`, 'shadow', this.#sceneOf(tile), faded(WHITE, shadow));
        this.#sprite(under, `Deposit${deposit.kind}`, 'body', this.#sceneOf(tile), light);
      }
    }

    for (const sign of map.signs.filter(sign => !this.#veiled.has(this.#indexOf(sign)))) {
      this.#sprite(under, `Sign${sign.kind}`, 'body', this.#sceneOf(this.#indexOf(sign)), light);
    }

    for (const grave of map.graves) {
      this.#sprite(under, 'Grave', 'shadow', this.#sceneOf(grave), faded(WHITE, shadow));
      this.#sprite(under, 'Grave', 'body', this.#sceneOf(grave), light);
    }

    if (map.placing) {
      this.#gatherPlaces(above, at);
    }

    if (map.land) {
      this.#gatherLand(above, map.land, light, shadow);
    } else {
      this.#gatherRoute(above);
    }

    for (const one of structures) {
      const { share, high } = looks.get(one);
      const { x, y } = this.#sceneOf(this.#indexOf(one));
      const height = LANDING_HEIGHT * high;
      const near = Math.max(1 - (height / NEAR_GROUND), 0);
      if (near < 1) {
        const color = [0, 0, 0, shadow * ROUND_SHADOW_STRENGTH * (1 - near) * (1 - high)];
        this.#pool(above, x + (SHADOW_FALL.x * height), y + (SHADOW_FALL.y * height), ROUND_SHADOW_WIDTH, color);
      }

      this.#sprite(above, artOf(one), 'shadow', { x, y }, faded(WHITE, shadow * share * near));
    }

    for (const one of structures) {
      this.#gatherNew(above, one, looks.get(one));
    }

    this.#gatherCursor(above, at);

    // ---- Standing
    for (const one of structures) {
      const scene = this.#sceneOf(this.#indexOf(one));
      const wall = side => {
        if (!isSurface && one.isDug && !beside(one, side)?.isDug) {
          this.#sprite(above, `Wall${side.name}`, 'body', scene, BEDROCK_LIGHT);
        }
      };
      wall(NORTH);
      wall(WEST);
      const look = looks.get(one);
      const art = artOf(one);

      // A pegged-out plot with the finished thing as a ghost, which fills in from the ground up.
      this.#sprite(above, 'Plot', 'body', scene, faded(light, look.plot));
      this.#sprite(above, art, 'body', scene, faded(light, GHOST_OPACITY * look.ghost));
      const there = { x: scene.x, y: scene.y - (LANDING_HEIGHT * look.high) };
      this.#gatherFlame(above, there, look);
      this.#sprite(above, art, 'body', there, look.stopped > 0 ? light.map((part, i) => part * (1 - ((1 - STOPPED[i]) * look.stopped))) : light, look.share);
      this.#gatherShine(above, art, there, look, glow);
      if (isBuilt(one)) {
        for (const side of [EAST, SOUTH]) {
          const other = beside(one, side);
          if (other && isBuilt(other)) {
            const half = toScene(side.x / 2, side.y / 2);
            this.#sprite(above, `Joint${side.name}`, 'body', { x: scene.x + half.x, y: scene.y + half.y }, faded(light, Math.min(look.joint, looks.get(other).joint)));
          }
        }
      }

      wall(EAST);
      wall(SOUTH);
    }

    this.#gatherDiggers(above, light, shadow);
    for (const tile of map.soundings) {
      this.#tile(above, FILL, tile, faded(PLACE, 0.35));
      this.#tile(above, LINE, tile, faded(PLACE, 0.9));
    }

    under.finish();
    above.finish();
  }

  /** Under the lander, and no farther than to the ground. */
  #gatherFlame(batch, { x, y }, { flame, high }) {
    if (flame <= 0) {
      return;
    }

    const room = ENGINE_HEIGHT + (LANDING_HEIGHT * high);
    for (let i = 0; i < FLAME_PUFFS && i * FLAME_STEP <= room; i++) {
      const left = flame * (1 - (i / FLAME_PUFFS));
      const at = y + (i * FLAME_STEP) - ENGINE_HEIGHT;
      this.#pool(batch, x, at, FLAME_WIDTH * (0.5 + (0.5 * left)), faded(WARM, 0.3 * left));
      this.#pool(batch, x, at, FLAME_WIDTH * (0.2 + (0.3 * left)), faded(SPARK, 0.5 * left));
    }
  }

  /** Its light, and where its walls end while they rise. */
  #gatherShine(batch, art, scene, look, glow) {
    const { body, glow: lamps } = this.#index.sprites[art];
    if (look.seam > 0) {
      this.#strip(batch, SHAPE, art, scene, faded(WARM, look.seam), this.#cutOf(body, look.share), SEAM_WIDTH);
    }

    this.#sprite(batch, art, 'glow', scene, faded(WHITE, Math.min((glow * look.glow) + (FLASH_GLOW * look.flash), 1)));

    // What has no lamps of its own answers with a reflection.
    if (!lamps && look.sheen > 0 && look.sheen < 1) {
      const [left, , width] = body;
      const middle = left - SHEEN_WIDTH + ((width + (2 * SHEEN_WIDTH)) * look.sheen);
      this.#strip(batch, SHEEN, art, scene, [...faded(REFLECTION, 0.75), middle], 0, Infinity);
    }
  }

  /** On the ground around what was just finished: light, dust, a ring that widens, and the corners that stay. */
  #gatherNew(batch, one, look) {
    const tile = this.#indexOf(one);
    const { x, y } = this.#sceneOf(tile);
    if (look.flash > 0) {
      this.#pool(batch, x, y, FLASH_WIDTH, faded(WARM, 0.6 * look.flash));
    }

    if (look.flame > 0) {
      this.#pool(batch, x, y, FLAME_LIGHT, faded(WARM, 0.7 * look.flame * ((1 - look.high) ** 4)));
    }

    for (const [share, farther] of this.#map.level ? [] : [[look.blown, BLOWN_FARTHER], [look.dust, 1]]) {
      if (share <= 0 || share >= 1) {
        continue;
      }

      const color = faded([...this.#look.paleDust.map(part => part * FRESH_DUST), 1], 0.8 * (1 - share));
      for (let i = 0; i < DUST_PUFFS; i++) {
        const angle = (i / DUST_PUFFS * Math.PI * 2) + (i % 3 * 0.17);
        const far = 24 + ((20 + (i % 4 * 5)) * farther * slowDown(share));
        this.#pool(batch, x + (Math.cos(angle) * far), y + 3 + (Math.sin(angle) * far / 2) - (5 * share), (9 + (12 * share)) * farther, color);
      }
    }

    // What is the first of its kind gets a second one.
    const second = this.#finished.get(tile)?.isFirst ? Math.max((look.ring * 1.5) - 0.5, 0) : 0;
    for (const [share, wider, strength] of [[look.ring, 0.9, 0.9], [second, 1.7, 0.7]]) {
      if (share > 0 && share < 1) {
        this.#tile(batch, LINE, tile, faded(WARM, strength * (1 - share)), 1 + (wider * slowDown(share)));
      }
    }

    if (look.corners > 0) {
      this.#tile(batch, CORNERS, tile, faded(NEW, look.corners), CORNERS_SCALE + (0.35 * (1 - slowDown(look.corners))));
    }
  }

  /** Over everything: the light on its way along the tubes, and the air that fills a room. */
  #gatherOver(batch, one, look) {
    const tile = this.#indexOf(one);
    const way = this.#finished.get(tile)?.way ?? [];
    if (look.power > 0 && look.power < 1 && way.length > 1) {
      const at = easeInOut(look.power) * (way.length - 1);
      const i = Math.min(Math.floor(at), way.length - 2);
      const [from, to] = [this.#sceneOf(way[i]), this.#sceneOf(way[i + 1])];
      const [x, y] = [from.x + ((to.x - from.x) * (at - i)), from.y + ((to.y - from.y) * (at - i)) - POWER_HEIGHT];
      const bright = Math.sin(Math.PI * Math.min((look.power * 0.9) + 0.08, 1));
      this.#pool(batch, x, y, POWER_WIDTH, faded(WARM, 0.75 * bright));
      this.#pool(batch, x, y, SPARK_WIDTH, faded(SPARK, bright));
    }

    if (look.mist > 0 && look.mist < 1) {
      const { x, y } = this.#sceneOf(tile);
      for (let i = 0; i < MIST_PUFFS; i++) {
        const risen = Math.min(Math.max((look.mist * 1.5) - (i * 0.055), 0), 1);
        const aside = -30 + ((i * 23) % 60) + (risen * 12);
        this.#pool(batch, x + aside, y + 9 - (Math.abs(aside) * 0.22) - (risen * 17), 13 + (12 * risen), faded(MIST, 0.4 * Math.sin(Math.PI * risen)));
      }
    }
  }

  /** Outlines what is free of the ridge, the shelter and the rich seam. From the surface a cave shows too, fainter. */
  #gatherPlaces(batch, at) {
    for (const place of this.#map.places) {
      for (const tile of place.tiles.filter(tile => !place.isHere || !at.has(tile))) {
        this.#tile(batch, FILL, tile, faded(PLACE, place.isHere ? 0.16 : 0.07));
        this.#tile(batch, LINE, tile, faded(PLACE, place.isHere ? 0.55 : 0.3));
      }
    }
  }

  /** What lies out there, the tracks to it, who is on the way and where to. */
  #gatherLand(batch, land, light, shadow) {
    for (const tile of land.tracks) {
      this.#tile(batch, FILL, tile, faded(ROUTE, 0.6), TRACK_DOT_SCALE);
    }

    for (const mark of land.marks.filter(mark => !this.#veiled.has(this.#indexOf(mark)))) {
      this.#tile(batch, FILL, this.#indexOf(mark), faded(PLACE, 0.16));
      this.#tile(batch, LINE, this.#indexOf(mark), faded(PLACE, 0.7));
    }

    const party = this.#drives.find(drive => drive.kind === 'Party');
    if (!party || !isDriving(party, this.#time)) {
      this.#gatherRoute(batch);
    }

    const standing = land.shelters.map(tile => ['Hut', this.#sceneOf(tile)]);
    for (const tile of land.left) {
      standing.push([LEFT_ROVER, this.#sceneOf(tile), dimmed(light, LEFT_LIGHT)]);
    }

    const { width, machines } = this.#map;
    const away = machines.filter(machine => machine.isAway && machine.job !== DIGGER);
    this.#markChosen(batch, away);

    for (const machine of away) {
      const { scene, heading } = this.standOf(machine);
      standing.push([`Rover${heading}`, scene]);
    }

    // Those who come home are among them no more.
    const shown = away.map(machine => this.#driveOf(machine));
    for (const drive of this.#drives.filter(drive => isDriving(drive, this.#time) && !shown.includes(drive))) {
      const step = stepOf(drive, this.#time);
      const { x, y } = placeOf(drive, step, width);
      standing.push([`Rover${headingOf(drive, step, width)}`, toScene(x, y)]);
    }

    for (const [name, scene, lit = light] of standing) {
      this.#sprite(batch, name, 'shadow', scene, faded(WHITE, shadow));
      this.#sprite(batch, name, 'body', scene, lit);
    }
  }

  /** The pieces that a road is drawn from, as in LandLook.cs: one on each tile, and more where it goes on to the next. */
  #piecesOf(roads) {
    const { width } = this.#map;
    const all = new Set(roads);
    const isRoad = (x, y) => x >= 0 && x < width && all.has((y * width) + x);
    return roads.flatMap(tile => {
      const [x, y] = [tile % width, Math.floor(tile / width)];
      const joints = ROAD_AHEAD.filter(([right, down]) => isRoad(x + right, y + down)
        && (!right || !down || (!isRoad(x + right, y) && !isRoad(x, y + down))));
      return [{ x, y }, ...joints.flatMap(([right, down]) => (right && down ? ROAD_CORNER : ROAD_STRAIGHT)
        .map(share => ({ x: x + (right * share), y: y + (down * share) })))];
    });
  }

  /** A dot for each tile, fainter from where it takes another turn. That tile is outlined, and so are the last and the one that was tapped. */
  #gatherRoute(batch) {
    const { goal, route = [], thisTurn = 0 } = this.#map.aim;
    if (goal !== undefined) {
      this.#tile(batch, FILL, goal, faded(ROUTE, 0.25));
      this.#tile(batch, LINE, goal, ROUTE);
    }

    route.forEach((tile, i) => {
      this.#tile(batch, FILL, tile, faded(ROUTE, i < thisTurn ? 0.95 : 0.4), DOT_SCALE);
      if (i === thisTurn - 1 || i === route.length - 1) {
        this.#tile(batch, LINE, tile, ROUTE);
      }
    });
  }

  /** Over what they dig, on every level. */
  #gatherDiggers(batch, light, shadow) {
    const diggers = this.#map.machines.filter(machine => machine.isAway && machine.job === DIGGER);
    this.#markChosen(batch, diggers);
    for (const digger of diggers) {
      const { scene } = this.standOf(digger);
      this.#sprite(batch, 'Digger', 'shadow', scene, faded(WHITE, shadow));
      this.#sprite(batch, 'Digger', 'body', scene, light);
    }
  }

  #markChosen(batch, machines) {
    for (const { at } of machines.filter(machine => machine.isOn)) {
      this.#tile(batch, FILL, at, faded(ROUTE, 0.25));
      this.#tile(batch, LINE, at, faded(WHITE, 0.9));
    }
  }

  /** The drive of the last turn that brought a rover to where it stands. */
  #driveOf({ job, at }) {
    return job === DIGGER ? undefined : this.#drives.find(drive => drive.way.at(-1) === at && drive.kind === (job === 'Party' ? 'Party' : 'Load'));
  }

  /** Where one of them is by now, and which way it points. It stays as it came, in front of a shelter if there is one, or of what it digs. */
  standOf(machine) {
    const { width, land } = this.#map;
    const end = { x: machine.at % width, y: Math.floor(machine.at / width) };
    const drive = this.#driveOf(machine);
    const step = drive ? stepOf(drive, this.#time) : 0;
    const place = drive ? placeOf(drive, step, width) : end;
    const beside = machine.job === DIGGER || land?.shelters.includes(machine.at) ? BESIDE_SHELTER * Math.max(1 - Math.hypot(place.x - end.x, place.y - end.y), 0) : 0;
    return { scene: toScene(place.x + beside, place.y + beside), heading: drive ? headingOf(drive, step, width) : 0 };
  }

  /** Where it can go, the tile that was tapped, and what would be built there. */
  #gatherCursor(batch, at) {
    const map = this.#map;
    for (const tile of map.allowed ?? []) {
      this.#tile(batch, FILL, tile, faded(GOOD, 0.24));
      this.#tile(batch, LINE, tile, faded(GOOD, 0.5));
    }

    for (const tile of map.fireReach) {
      this.#tile(batch, FILL, tile, faded(FIRE, 0.35));
      this.#tile(batch, LINE, tile, faded(FIRE, 0.9));
    }

    if (map.tile === undefined) {
      return;
    }

    const color = !map.placing || !map.allowed ? WHITE : map.allowed.includes(map.tile) ? GOOD : BAD;
    this.#tile(batch, FILL, map.tile, faded(color, 0.22));
    this.#tile(batch, LINE, map.tile, color);
    if (map.placing && !at.has(map.tile)) {
      const art = map.placing === 'Tube' ? this.#tubeAt(at, map.tile) : map.placing;
      this.#sprite(batch, art, 'body', this.#sceneOf(map.tile), faded(color.map(part => 0.65 + (0.35 * part)), PLAN_OPACITY));
    }
  }

  /** On top of everything and always the same size, since they are there to be read. */
  #gatherBadges(zoom) {
    const batch = this.#badges;
    const { size, above } = this.#index.badge;
    batch.clear();

    // Smaller than a tile when zoomed out, or neighbours would cover each other's.
    const shown = Math.min(BADGE_SCREEN_SIZE / zoom, TILE_HEIGHT);
    const worn = Math.min(WORN_SCREEN_SIZE / zoom, TILE_HEIGHT / 2);
    for (const one of this.#map.structures) {
      const { x, y } = this.#sceneOf(this.#indexOf(one));
      const look = this.#lookOf(one);
      this.#gatherOver(batch, one, look);
      const draw = (badge, share) => {
        const scale = shown / size * share;
        batch.add(SPRITE, [x + (badge[4] * scale), y - above + (badge[5] * scale), badge[2] * scale, badge[3] * scale], badge, WHITE);
      };
      const badge = this.#badgeOf(one);
      if (look.oldBadge > 0) {
        draw(this.#index.sprites.BadgeAirless.body, look.oldBadge);
      } else if (badge) {
        draw(badge, look.badge);
      } else if (one.isWorn) {
        batch.add(DISC, [x - (worn / 2), y - above - (worn / 2), worn, worn], [-1, -1, 2, 2], WORN);
      }
    }

    batch.finish();
  }

  /** @param {number} share How much of it to draw, from the ground up. */
  #sprite(batch, name, layer, { x, y }, color, share = 1) {
    const place = this.#index.sprites[name][layer];
    if (!place || color[3] === 0) {
      return;
    }

    this.#strip(batch, layer === 'glow' ? LIGHT : SPRITE, name, { x, y }, color, this.#cutOf(place, share), Infinity, layer);
  }

  /** How much of the top is missing while only a share stands. */
  #cutOf([, , , height, , fromY], share) {
    const foot = FOOTING * this.#index.density;
    return share < 1 ? Math.min(Math.max((foot - ((foot - fromY) * share)) - fromY, 0), height) : 0;
  }

  /** The rows of a sprite from there down, at most so many. */
  #strip(batch, kind, name, { x, y }, color, from, most, layer = 'body') {
    const [left, top, width, height, fromX, fromY] = this.#index.sprites[name][layer];
    const density = this.#index.density;
    const rows = Math.min(height - from, most);
    batch.add(kind, [x + (fromX / density), y + ((fromY + from) / density), width / density, rows / density], [left, top + from, width, rows], color);
  }

  /** Light or dust on the ground, brightest in the middle. */
  #pool(batch, x, y, radius, color) {
    batch.add(POOL, [x - radius, y - (radius / 2), radius * 2, radius], [-1, -1, 2, 2], color);
  }

  #lookOf(one) {
    const isRunning = one.status === 'Operating' || one.status === 'Finished';
    const state = { isRunning, isLit: isRunning && !one.isDark, isAirless: one.built === undefined && one.status === 'Airless' };
    const item = this.#finished.get(this.#indexOf(one));
    return item ? newLookOf(item, one, state, this.#time - this.#starts.get(item)) : lookOf(one, state);
  }

  /** Why it stands still, or undefined. */
  #badgeOf(one) {
    return one.built === undefined ? this.#index.sprites[`Badge${one.status}`]?.body : undefined;
  }

  // A pixel more all around, for soft edges.
  #tile(batch, kind, tile, color, scale = 1) {
    this.#diamond(batch, kind, this.#sceneOf(tile), color, scale);
  }

  #diamond(batch, kind, { x, y }, color, scale) {
    const [width, height] = [TILE_WIDTH + 4, TILE_HEIGHT + 4];
    batch.add(kind, [x - (width * scale / 2), y - (height * scale / 2), width * scale, height * scale], [-width / 2, -height / 2, width, height], color);
  }

  /** The tube that joins whatever stands around it. */
  #tubeAt(at, tile) {
    return `Tube${SIDES.filter(side => at.has(this.#beside(tile, side))).reduce((sum, side) => sum + side.bit, 0)}`;
  }

  /** -1 past the edge. */
  #beside(tile, side) {
    const { width, height } = this.#map;
    const [x, y] = [(tile % width) + side.x, Math.floor(tile / width) + side.y];
    return x < 0 || y < 0 || x >= width || y >= height ? -1 : (y * width) + x;
  }

  // What is zero is not sent.
  #indexOf(one) {
    return ((one.y ?? 0) * this.#map.width) + (one.x ?? 0);
  }

  #sceneOf(tile) {
    return toScene(tile % this.#map.width, Math.floor(tile / this.#map.width));
  }
}

/** Many pieces in one go, in the order they were added. */
class Batch {
  #gl;
  #buffer;
  #array;
  #numbers = [];
  #count = 0;

  constructor(gl) {
    this.#gl = gl;
    this.#buffer = gl.createBuffer();
    this.#array = gl.createVertexArray();
    gl.bindVertexArray(this.#array);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    let offset = 0;
    PARTS.forEach((size, place) => {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, size, gl.FLOAT, false, PIECE * 4, offset * 4);
      gl.vertexAttribDivisor(place, 1);
      offset += size;
    });
    gl.bindVertexArray(null);
  }

  clear() {
    this.#numbers = [];
  }

  /** @param {number[]} color Times its opacity. */
  add(kind, [x, y, width, height], [left, top, across, down], color) {
    this.#numbers.push(x, y, width, height, left, top, across, down, ...color, kind);
  }

  finish() {
    const gl = this.#gl;
    this.#count = this.#numbers.length / PIECE;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.#buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.#numbers), gl.DYNAMIC_DRAW);
  }

  draw() {
    const gl = this.#gl;
    if (this.#count > 0) {
      gl.bindVertexArray(this.#array);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.#count);
      gl.bindVertexArray(null);
    }
  }
}

function faded(color, opacity) {
  return color.map(part => part * opacity);
}

/** Darker, and no easier to see through. */
function dimmed([red, green, blue, opacity], share) {
  return [red * share, green * share, blue * share, opacity];
}
