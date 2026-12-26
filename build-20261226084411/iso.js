// Tile grid to flat scene pixels and back, as IsoProjection.cs has it. A tile's point is its middle.
//
//            (0,0)
//       (0,1)     (1,0)      X runs down-right
//            (1,1)           Y runs down-left

export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

export function toScene(x, y) {
  return { x: (x - y) * (TILE_WIDTH / 2), y: (x + y) * (TILE_HEIGHT / 2) };
}

/** Whole numbers are the middles of tiles. */
export function toTiles(scene) {
  const across = scene.x / TILE_WIDTH;
  const down = scene.y / TILE_HEIGHT;
  return { x: down + across, y: down - across };
}
