import { ARENA_HALF_SIZE, MAP_OBSTACLES } from './mapData.ts';
import type { MapObstacle } from './mapData.ts';

export const GRID_CELL_SIZE = 2.0;
export const GRID_DIM = Math.floor((ARENA_HALF_SIZE * 2) / GRID_CELL_SIZE); // 44 x 44

export interface GridPoint {
  gx: number;
  gz: number;
}

export interface WorldPoint {
  x: number;
  z: number;
}

// Build static walkability grid (1 = blocked, 0 = walkable) with actor radius inflation
export function buildNavGrid(inflation = 0.75): Uint8Array {
  const grid = new Uint8Array(GRID_DIM * GRID_DIM);
  for (let gz = 0; gz < GRID_DIM; gz++) {
    for (let gx = 0; gx < GRID_DIM; gx++) {
      const wx = -ARENA_HALF_SIZE + (gx + 0.5) * GRID_CELL_SIZE;
      const wz = -ARENA_HALF_SIZE + (gz + 0.5) * GRID_CELL_SIZE;
      let blocked = false;
      for (let i = 0; i < MAP_OBSTACLES.length; i++) {
        const ob = MAP_OBSTACLES[i];
        const hw = ob.w * 0.5 + inflation;
        const hd = ob.d * 0.5 + inflation;
        if (Math.abs(wx - ob.x) <= hw && Math.abs(wz - ob.z) <= hd) {
          blocked = true;
          break;
        }
      }
      grid[gz * GRID_DIM + gx] = blocked ? 1 : 0;
    }
  }
  return grid;
}

export const NAV_GRID = buildNavGrid(0.7);

export function worldToGrid(x: number, z: number): GridPoint {
  const gx = Math.max(
    0,
    Math.min(GRID_DIM - 1, Math.floor((x + ARENA_HALF_SIZE) / GRID_CELL_SIZE)),
  );
  const gz = Math.max(
    0,
    Math.min(GRID_DIM - 1, Math.floor((z + ARENA_HALF_SIZE) / GRID_CELL_SIZE)),
  );
  return { gx, gz };
}

export function gridToWorld(gx: number, gz: number): WorldPoint {
  return {
    x: -ARENA_HALF_SIZE + (gx + 0.5) * GRID_CELL_SIZE,
    z: -ARENA_HALF_SIZE + (gz + 0.5) * GRID_CELL_SIZE,
  };
}

function findNearestWalkable(grid: Uint8Array, gx: number, gz: number): GridPoint {
  if (grid[gz * GRID_DIM + gx] === 0) return { gx, gz };
  for (let r = 1; r <= 4; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx >= 0 && nx < GRID_DIM && nz >= 0 && nz < GRID_DIM) {
          if (grid[nz * GRID_DIM + nx] === 0) return { gx: nx, gz: nz };
        }
      }
    }
  }
  return { gx, gz };
}

// Fast A* pathfinding with binary min-heap and octile heuristic
export function findPathAStar(
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  grid: Uint8Array = NAV_GRID,
): WorldPoint[] {
  const rawStart = worldToGrid(startX, startZ);
  const rawGoal = worldToGrid(goalX, goalZ);
  const start = findNearestWalkable(grid, rawStart.gx, rawStart.gz);
  const goal = findNearestWalkable(grid, rawGoal.gx, rawGoal.gz);

  if (start.gx === goal.gx && start.gz === goal.gz) {
    return [{ x: goalX, z: goalZ }];
  }

  const total = GRID_DIM * GRID_DIM;
  const gScore = new Float32Array(total).fill(1e9);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = start.gz * GRID_DIM + start.gx;
  const goalIdx = goal.gz * GRID_DIM + goal.gx;
  gScore[startIdx] = 0;

  // Min-heap storing [fScore, nodeIndex]
  const heapIdx: number[] = [startIdx];
  const heapF: number[] = [
    Math.hypot(goal.gx - start.gx, goal.gz - start.gz),
  ];

  const pushHeap = (idx: number, f: number) => {
    heapIdx.push(idx);
    heapF.push(f);
    let i = heapIdx.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const ti = heapIdx[p];
      heapIdx[p] = heapIdx[i];
      heapIdx[i] = ti;
      const tf = heapF[p];
      heapF[p] = heapF[i];
      heapF[i] = tf;
      i = p;
    }
  };

  const popHeap = (): number => {
    const top = heapIdx[0];
    const lastIdx = heapIdx.pop()!;
    const lastF = heapF.pop()!;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastIdx;
      heapF[0] = lastF;
      let i = 0;
      const n = heapIdx.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && heapF[l] < heapF[smallest]) smallest = l;
        if (r < n && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === i) break;
        const ti = heapIdx[i];
        heapIdx[i] = heapIdx[smallest];
        heapIdx[smallest] = ti;
        const tf = heapF[i];
        heapF[i] = heapF[smallest];
        heapF[smallest] = tf;
        i = smallest;
      }
    }
    return top;
  };

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

  let iterations = 0;
  let found = false;

  while (heapIdx.length > 0 && iterations < 900) {
    iterations++;
    const current = popHeap();
    if (current === goalIdx) {
      found = true;
      break;
    }
    if (closed[current]) continue;
    closed[current] = 1;

    const cx = current % GRID_DIM;
    const cz = (current - cx) / GRID_DIM;
    const cg = gScore[current];

    for (let d = 0; d < dirs.length; d++) {
      const dx = dirs[d][0];
      const dz = dirs[d][1];
      const cost = dirs[d][2];
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= GRID_DIM || nz < 0 || nz >= GRID_DIM) continue;
      const nIdx = nz * GRID_DIM + nx;
      if (closed[nIdx] || grid[nIdx] === 1) continue;

      // Prevent diagonal corner cutting through blocked orthogonal cells
      if (dx !== 0 && dz !== 0) {
        if (
          grid[cz * GRID_DIM + nx] === 1 ||
          grid[nz * GRID_DIM + cx] === 1
        ) {
          continue;
        }
      }

      const tentativeG = cg + cost;
      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        cameFrom[nIdx] = current;
        const h = Math.hypot(goal.gx - nx, goal.gz - nz);
        pushHeap(nIdx, tentativeG + h);
      }
    }
  }

  if (!found) {
    return [{ x: goalX, z: goalZ }];
  }

  const path: WorldPoint[] = [];
  let curr = goalIdx;
  while (curr !== -1 && curr !== startIdx) {
    const cx = curr % GRID_DIM;
    const cz = (curr - cx) / GRID_DIM;
    path.push(gridToWorld(cx, cz));
    curr = cameFrom[curr];
  }
  path.reverse();

  // Replace final waypoint with exact goal position
  if (path.length > 0) {
    path[path.length - 1] = { x: goalX, z: goalZ };
  } else {
    path.push({ x: goalX, z: goalZ });
  }
  return path;
}

// 2D ray-AABB intersection check for line of sight (zombies, turrets, Spitters)
export function hasLineOfSight(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  maxHeight = 2.0,
  padding = 0.2,
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 0.0001) return true;

  for (let i = 0; i < MAP_OBSTACLES.length; i++) {
    const ob = MAP_OBSTACLES[i];
    if (ob.h < maxHeight * 0.6) continue; // Low barricades don't block sight/spitter arcs at eye level
    const minX = ob.x - ob.w * 0.5 - padding;
    const maxX = ob.x + ob.w * 0.5 + padding;
    const minZ = ob.z - ob.d * 0.5 - padding;
    const maxZ = ob.z + ob.d * 0.5 + padding;

    let tmin = 0;
    let tmax = 1;

    if (Math.abs(dx) < 1e-6) {
      if (x1 < minX || x1 > maxX) continue;
    } else {
      const invD = 1 / dx;
      let t1 = (minX - x1) * invD;
      let t2 = (maxX - x1) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-6) {
      if (z1 < minZ || z1 > maxZ) continue;
    } else {
      const invD = 1 / dz;
      let t1 = (minZ - z1) * invD;
      let t2 = (maxZ - z1) * invD;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }

    if (tmin <= tmax && tmax >= 0 && tmin <= 1) {
      return false;
    }
  }
  return true;
}

// Resolve circle-vs-AABB collisions and arena perimeter bounds smoothly
export function resolveCircleObstacles(
  pos: { x: number; z: number },
  radius: number,
  obstacles: MapObstacle[] = MAP_OBSTACLES,
): void {
  const limit = ARENA_HALF_SIZE - radius - 0.5;
  if (pos.x < -limit) pos.x = -limit;
  if (pos.x > limit) pos.x = limit;
  if (pos.z < -limit) pos.z = -limit;
  if (pos.z > limit) pos.z = limit;

  for (let i = 0; i < obstacles.length; i++) {
    const ob = obstacles[i];
    const hw = ob.w * 0.5;
    const hd = ob.d * 0.5;
    const closestX = Math.max(ob.x - hw, Math.min(pos.x, ob.x + hw));
    const closestZ = Math.max(ob.z - hd, Math.min(pos.z, ob.z + hd));
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq < radius * radius) {
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Center inside AABB: push along shallowest axis
        const penX = hw + radius - Math.abs(pos.x - ob.x);
        const penZ = hd + radius - Math.abs(pos.z - ob.z);
        if (penX < penZ) {
          pos.x += pos.x >= ob.x ? penX : -penX;
        } else {
          pos.z += pos.z >= ob.z ? penZ : -penZ;
        }
      }
    }
  }
}
