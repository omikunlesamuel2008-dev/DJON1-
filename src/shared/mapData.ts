export type ObstacleKind =
  | 'container_red'
  | 'container_olive'
  | 'container_amber'
  | 'bunker'
  | 'silo'
  | 'tower'
  | 'barricade'
  | 'crate_stack';

export interface MapObstacle {
  id: string;
  kind: ObstacleKind;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  label?: string;
}

export interface SpawnPoint {
  x: number;
  z: number;
}

export const ARENA_HALF_SIZE = 44; // Playable perimeter [-44, +44] (88m x 88m)
export const WORLD_HALF_SIZE = 120; // Extended terrain out to 240m x 240m

export const MAP_OBSTACLES: MapObstacle[] = [
  // Central Command Bunker (with open corridors around it)
  { id: 'bunker_nw', kind: 'bunker', x: -10, z: -10, w: 6, d: 6, h: 3.4 },
  { id: 'bunker_se', kind: 'bunker', x: 10, z: 10, w: 6, d: 6, h: 3.4 },

  // Shipping Containers forming tactical lanes
  { id: 'cont_1', kind: 'container_red', x: -20, z: 6, w: 7.5, d: 3.0, h: 3.0 },
  { id: 'cont_2', kind: 'container_olive', x: -21, z: -18, w: 3.2, d: 7.8, h: 3.0 },
  { id: 'cont_3', kind: 'container_amber', x: 20, z: -8, w: 7.5, d: 3.0, h: 3.0 },
  { id: 'cont_4', kind: 'container_olive', x: 22, z: 20, w: 3.2, d: 7.8, h: 3.0 },
  { id: 'cont_5', kind: 'container_red', x: 2, z: -25, w: 8.0, d: 3.0, h: 3.0 },
  { id: 'cont_6', kind: 'container_amber', x: -4, z: 26, w: 8.0, d: 3.0, h: 3.0 },

  // Industrial Fuel Silos
  { id: 'silo_1', kind: 'silo', x: -29, z: -4, w: 4.4, d: 4.4, h: 5.5 },
  { id: 'silo_2', kind: 'silo', x: -29, z: 2, w: 4.4, d: 4.4, h: 5.5 },
  { id: 'silo_3', kind: 'silo', x: 29, z: 6, w: 4.4, d: 4.4, h: 5.5 },

  // Corner Guard Watchtowers
  { id: 'tower_nw', kind: 'tower', x: -34, z: -34, w: 4.2, d: 4.2, h: 7.5 },
  { id: 'tower_ne', kind: 'tower', x: 34, z: -34, w: 4.2, d: 4.2, h: 7.5 },
  { id: 'tower_sw', kind: 'tower', x: -34, z: 34, w: 4.2, d: 4.2, h: 7.5 },
  { id: 'tower_se', kind: 'tower', x: 34, z: 34, w: 4.2, d: 4.2, h: 7.5 },

  // Concrete Jersey Barricades & Supply Crate Stacks
  { id: 'bar_n', kind: 'barricade', x: -6, z: -16, w: 4.5, d: 1.2, h: 1.25 },
  { id: 'bar_s', kind: 'barricade', x: 6, z: 16, w: 4.5, d: 1.2, h: 1.25 },
  { id: 'bar_e', kind: 'barricade', x: 15, z: 0, w: 1.2, d: 4.5, h: 1.25 },
  { id: 'bar_w', kind: 'barricade', x: -15, z: 0, w: 1.2, d: 4.5, h: 1.25 },
  { id: 'crates_1', kind: 'crate_stack', x: -12, z: 20, w: 2.6, d: 2.6, h: 1.9 },
  { id: 'crates_2', kind: 'crate_stack', x: 13, z: -20, w: 2.6, d: 2.6, h: 1.9 },
  { id: 'crates_3', kind: 'crate_stack', x: 28, z: -22, w: 2.6, d: 2.6, h: 1.9 },
  { id: 'crates_4', kind: 'crate_stack', x: -27, z: 22, w: 2.6, d: 2.6, h: 1.9 },
];

export const PLAYER_SPAWNS: SpawnPoint[] = [
  { x: 0, z: 0 },
  { x: 3.5, z: -2.5 },
  { x: -3.5, z: 2.5 },
  { x: 2.5, z: 3.5 },
];

export const ZOMBIE_BREACH_SPAWNS: SpawnPoint[] = [
  { x: -40, z: -14 },
  { x: -40, z: 14 },
  { x: 40, z: -14 },
  { x: 40, z: 14 },
  { x: -14, z: -40 },
  { x: 14, z: -40 },
  { x: -14, z: 40 },
  { x: 14, z: 40 },
  { x: -26, z: -39 },
  { x: 26, z: 39 },
];

export const SUPPLY_BEACON_POINTS: SpawnPoint[] = [
  { x: 0, z: -14 },
  { x: 0, z: 14 },
  { x: -19, z: -2 },
  { x: 19, z: 2 },
];
