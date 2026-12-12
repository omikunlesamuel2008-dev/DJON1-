import {
  ARENA_HALF_SIZE,
  MAP_OBSTACLES,
  SUPPLY_BEACON_POINTS,
  ZOMBIE_BREACH_SPAWNS,
} from './mapData.ts';
import {
  findPathAStar,
  hasLineOfSight,
  resolveCircleObstacles,
  type WorldPoint,
} from './pathfinding.ts';
import type {
  AcidProjectileSnapshot,
  Difficulty,
  PickupSnapshot,
  PickupType,
  PlayerSnapshot,
  TurretSnapshot,
  ZombieAIState,
  ZombieSnapshot,
  ZombieType,
} from './types.ts';

export interface SimZombie extends ZombieSnapshot {
  radius: number;
  speed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  attackTimer: number;
  staggerTimer: number;
  path: WorldPoint[];
  pathTimer: number;
  flankSign: number;
  targetUid: string | null;
  aggro: Record<string, number>;
  scrapValue: number;
  scoreValue: number;
}

export interface SimTurret extends TurretSnapshot {
  fireTimer: number;
}

export interface SimProjectile extends AcidProjectileSnapshot {
  damage: number;
  ttl: number;
}

export interface SimEvent {
  type:
    | 'zombie_killed'
    | 'player_damaged'
    | 'spitter_shot'
    | 'turret_shot'
    | 'pickup_collected'
    | 'wave_start'
    | 'wave_clear'
    | 'explosion';
  x?: number;
  y?: number;
  z?: number;
  uid?: string;
  killerUid?: string;
  zombieType?: ZombieType;
  pickupType?: PickupType;
  amount?: number;
  wave?: number;
  headshot?: boolean;
}

export interface WaveConfig {
  totalZombies: number;
  maxConcurrent: number;
  spawnIntervalSec: number;
  hpMult: number;
  speedMult: number;
  dmgMult: number;
}

export function getWaveConfig(wave: number, difficulty: Difficulty): WaveConfig {
  const diffHp = difficulty === 'nightmare' ? 1.45 : difficulty === 'hard' ? 1.2 : 1.0;
  const diffSpeed = difficulty === 'nightmare' ? 1.18 : difficulty === 'hard' ? 1.08 : 1.0;
  const diffDmg = difficulty === 'nightmare' ? 1.4 : difficulty === 'hard' ? 1.2 : 1.0;

  return {
    totalZombies: Math.min(85, 8 + wave * 5 + Math.floor(wave * wave * 0.25)),
    maxConcurrent: Math.min(28, 8 + wave * 2),
    spawnIntervalSec: Math.max(0.42, 1.45 - wave * 0.08),
    hpMult: (1 + (wave - 1) * 0.16) * diffHp,
    speedMult: Math.min(1.45, (1 + (wave - 1) * 0.03) * diffSpeed),
    dmgMult: (1 + (wave - 1) * 0.1) * diffDmg,
  };
}

export function chooseZombieType(wave: number): ZombieType {
  const r = Math.random();
  if (wave === 1) {
    return r < 0.8 ? 'walker' : 'runner';
  }
  if (wave === 2) {
    if (r < 0.62) return 'walker';
    if (r < 0.9) return 'runner';
    return 'spitter';
  }
  if (r < 0.48) return 'walker';
  if (r < 0.74) return 'runner';
  if (r < 0.9) return 'spitter';
  return 'brute';
}

export function createSimZombie(
  id: string,
  type: ZombieType,
  wave: number,
  difficulty: Difficulty,
  spawnIndex?: number,
): SimZombie {
  const cfg = getWaveConfig(wave, difficulty);
  const sp =
    ZOMBIE_BREACH_SPAWNS[
      spawnIndex !== undefined
        ? spawnIndex % ZOMBIE_BREACH_SPAWNS.length
        : Math.floor(Math.random() * ZOMBIE_BREACH_SPAWNS.length)
    ];

  const jitterX = (Math.random() - 0.5) * 3.0;
  const jitterZ = (Math.random() - 0.5) * 3.0;

  let baseHp = 95;
  let baseSpeed = 3.5;
  let baseDamage = 14;
  let radius = 0.55;
  let attackRange = 1.65;
  let attackCooldown = 1.1;
  let scrapValue = 15;
  let scoreValue = 100;

  if (type === 'runner') {
    baseHp = 62;
    baseSpeed = 5.9;
    baseDamage = 11;
    radius = 0.48;
    attackRange = 1.55;
    attackCooldown = 0.85;
    scrapValue = 18;
    scoreValue = 135;
  } else if (type === 'brute') {
    baseHp = 340;
    baseSpeed = 2.45;
    baseDamage = 28;
    radius = 0.82;
    attackRange = 2.15;
    attackCooldown = 1.55;
    scrapValue = 45;
    scoreValue = 300;
  } else if (type === 'spitter') {
    baseHp = 85;
    baseSpeed = 3.3;
    baseDamage = 15;
    radius = 0.52;
    attackRange = 17.5;
    attackCooldown = 2.6;
    scrapValue = 25;
    scoreValue = 180;
  }

  const maxHp = Math.round(baseHp * cfg.hpMult);
  const pos = { x: sp.x + jitterX, z: sp.z + jitterZ };
  resolveCircleObstacles(pos, radius);

  return {
    id,
    type,
    x: pos.x,
    y: 0,
    z: pos.z,
    yaw: 0,
    hp: maxHp,
    maxHp,
    state: 'spawn',
    hitFlash: 0,
    radius,
    speed: baseSpeed * cfg.speedMult,
    damage: Math.round(baseDamage * cfg.dmgMult),
    attackRange,
    attackCooldown,
    attackTimer: 0.4,
    staggerTimer: 0.4,
    path: [],
    pathTimer: Math.random() * 0.4,
    flankSign: Math.random() < 0.5 ? -1 : 1,
    targetUid: null,
    aggro: {},
    scrapValue,
    scoreValue,
  };
}

export function spawnSupplyDrop(
  id: string,
  type: PickupType,
  x: number,
  z: number,
  amount: number,
): PickupSnapshot {
  const pos = { x, z };
  resolveCircleObstacles(pos, 0.5);
  return {
    id,
    type,
    x: pos.x,
    z: pos.z,
    amount,
  };
}

export function stepZombieSimulation(
  dt: number,
  players: PlayerSnapshot[],
  zombies: SimZombie[],
  turrets: SimTurret[],
  projectiles: SimProjectile[],
  pickups: PickupSnapshot[],
  nextId: (prefix: string) => string,
): SimEvent[] {
  const events: SimEvent[] = [];
  const alivePlayers = players.filter((p) => p.alive);

  // 1. Update Zombies (AI FSM + A* + Reynolds Separation + Attacks)
  for (let i = 0; i < zombies.length; i++) {
    const z = zombies[i];
    if (z.hp <= 0) continue;

    if (z.hitFlash > 0) z.hitFlash = Math.max(0, z.hitFlash - dt * 4);
    if (z.attackTimer > 0) z.attackTimer = Math.max(0, z.attackTimer - dt);

    if (z.staggerTimer > 0) {
      z.staggerTimer -= dt;
      if (z.state === 'spawn' || z.state === 'stagger') {
        if (z.staggerTimer <= 0) z.state = 'pursue';
        continue;
      }
    }

    if (alivePlayers.length === 0) continue;

    // Target utility selection across alive players
    let bestTarget: PlayerSnapshot = alivePlayers[0];
    let bestScore = -1e9;
    for (let pIdx = 0; pIdx < alivePlayers.length; pIdx++) {
      const p = alivePlayers[pIdx];
      const dist = Math.hypot(p.x - z.x, p.z - z.z);
      const losBonus = hasLineOfSight(z.x, z.z, p.x, p.z, 1.8, 0.15) ? 14 : 0;
      const aggroBonus = z.aggro[p.uid] || 0;
      const utility = 120 / (dist + 1.5) + losBonus + aggroBonus;
      if (utility > bestScore) {
        bestScore = utility;
        bestTarget = p;
      }
    }
    z.targetUid = bestTarget.uid;

    // Decay aggro smoothly
    for (const key of Object.keys(z.aggro)) {
      z.aggro[key] *= Math.max(0, 1 - dt * 0.35);
    }

    const dxToTarget = bestTarget.x - z.x;
    const dzToTarget = bestTarget.z - z.z;
    const distToTarget = Math.hypot(dxToTarget, dzToTarget);
    const hasLOS = hasLineOfSight(z.x, z.z, bestTarget.x, bestTarget.z, 1.8, 0.2);

    // Determine AI state
    if (z.type === 'spitter') {
      if (hasLOS && distToTarget <= z.attackRange && distToTarget >= 7.0) {
        z.state = 'ranged_strafe';
      } else {
        z.state = 'pursue';
      }
    } else if (distToTarget <= z.attackRange) {
      z.state = 'attack';
    } else if (z.type === 'runner' && hasLOS && distToTarget > 4.5 && distToTarget < 18) {
      z.state = 'flank';
    } else {
      z.state = 'pursue';
    }

    // Attack execution
    if (z.state === 'attack') {
      z.yaw = Math.atan2(dxToTarget, dzToTarget);
      if (z.attackTimer <= 0) {
        z.attackTimer = z.attackCooldown;
        events.push({
          type: 'player_damaged',
          uid: bestTarget.uid,
          amount: z.damage,
          x: z.x,
          z: z.z,
          zombieType: z.type,
        });
      }
      continue;
    }

    if (z.state === 'ranged_strafe') {
      z.yaw = Math.atan2(dxToTarget, dzToTarget);
      // Strafe perpendicular to line-of-sight while keeping optimal 12-16m band
      const nx = dxToTarget / (distToTarget || 1);
      const nz = dzToTarget / (distToTarget || 1);
      const perpX = -nz * z.flankSign;
      const perpZ = nx * z.flankSign;
      let radialBias = 0;
      if (distToTarget < 10) radialBias = -0.6;
      else if (distToTarget > 16) radialBias = 0.5;

      const moveX = perpX * 0.7 + nx * radialBias;
      const moveZ = perpZ * 0.7 + nz * radialBias;
      const moveLen = Math.hypot(moveX, moveZ) || 1;
      z.x += (moveX / moveLen) * z.speed * 0.65 * dt;
      z.z += (moveZ / moveLen) * z.speed * 0.65 * dt;
      resolveCircleObstacles(z, z.radius);

      if (z.attackTimer <= 0) {
        z.attackTimer = z.attackCooldown;
        const speed = 22.0;
        const flightTime = distToTarget / speed;
        // Lead target slightly? Aim directly + slight ballistic arc
        const vx = (dxToTarget / (distToTarget || 1)) * speed;
        const vz = (dzToTarget / (distToTarget || 1)) * speed;
        const vy = 0.5 * 9.8 * flightTime * 0.55;
        projectiles.push({
          id: nextId('acid'),
          x: z.x,
          y: 1.45,
          z: z.z,
          vx,
          vy,
          vz,
          damage: z.damage,
          ttl: 2.2,
        });
        events.push({ type: 'spitter_shot', x: z.x, y: 1.4, z: z.z });
      }
      continue;
    }

    // Pathfinding & Steering (Pursue / Flank)
    z.pathTimer -= dt;
    if (!hasLOS && z.pathTimer <= 0) {
      z.pathTimer = 0.42 + Math.random() * 0.18;
      z.path = findPathAStar(z.x, z.z, bestTarget.x, bestTarget.z);
    }

    let steerX = 0;
    let steerZ = 0;

    if (hasLOS) {
      let tx = bestTarget.x;
      let tz = bestTarget.z;
      if (z.state === 'flank') {
        const perpX = -dzToTarget / (distToTarget || 1);
        const perpZ = dxToTarget / (distToTarget || 1);
        tx += perpX * z.flankSign * 3.5;
        tz += perpZ * z.flankSign * 3.5;
      }
      const sdx = tx - z.x;
      const sdz = tz - z.z;
      const slen = Math.hypot(sdx, sdz) || 1;
      steerX = sdx / slen;
      steerZ = sdz / slen;
    } else if (z.path.length > 0) {
      let wp = z.path[0];
      if (Math.hypot(wp.x - z.x, wp.z - z.z) < 1.35 && z.path.length > 1) {
        z.path.shift();
        wp = z.path[0];
      }
      const sdx = wp.x - z.x;
      const sdz = wp.z - z.z;
      const slen = Math.hypot(sdx, sdz) || 1;
      steerX = sdx / slen;
      steerZ = sdz / slen;
    } else {
      const slen = distToTarget || 1;
      steerX = dxToTarget / slen;
      steerZ = dzToTarget / slen;
    }

    // Reynolds Neighbor Separation (prevents zombie stacking)
    let sepX = 0;
    let sepZ = 0;
    const sepRadius = z.radius * 2.6;
    for (let j = 0; j < zombies.length; j++) {
      if (i === j) continue;
      const other = zombies[j];
      if (other.hp <= 0) continue;
      const odx = z.x - other.x;
      const odz = z.z - other.z;
      const odSq = odx * odx + odz * odz;
      if (odSq > 0.0001 && odSq < sepRadius * sepRadius) {
        const od = Math.sqrt(odSq);
        const push = (sepRadius - od) / sepRadius;
        sepX += (odx / od) * push * 1.45;
        sepZ += (odz / od) * push * 1.45;
      }
    }

    const totalX = steerX + sepX;
    const totalZ = steerZ + sepZ;
    const totalLen = Math.hypot(totalX, totalZ) || 1;
    const dirX = totalX / totalLen;
    const dirZ = totalZ / totalLen;

    z.x += dirX * z.speed * dt;
    z.z += dirZ * z.speed * dt;
    resolveCircleObstacles(z, z.radius);

    // Smooth yaw facing direction of travel
    const desiredYaw = Math.atan2(dirX, dirZ);
    let diff = desiredYaw - z.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    z.yaw += diff * Math.min(1, dt * 10);
  }

  // 2. Update Auto-Turrets (Algorithmic Target Acquisition + Lead Firing)
  for (let i = turrets.length - 1; i >= 0; i--) {
    const t = turrets[i];
    if (t.ammo <= 0 || t.hp <= 0) {
      turrets.splice(i, 1);
      continue;
    }
    t.fireTimer = Math.max(0, t.fireTimer - dt);

    let closest: SimZombie | null = null;
    let bestDist = 24.0;
    for (let j = 0; j < zombies.length; j++) {
      const z = zombies[j];
      if (z.hp <= 0) continue;
      const d = Math.hypot(z.x - t.x, z.z - t.z);
      if (d < bestDist && hasLineOfSight(t.x, t.z, z.x, z.z, 1.6, 0.1)) {
        bestDist = d;
        closest = z;
      }
    }

    if (closest) {
      const desiredYaw = Math.atan2(closest.x - t.x, closest.z - t.z);
      let diff = desiredYaw - t.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      t.yaw += diff * Math.min(1, dt * 12);

      if (t.fireTimer <= 0 && Math.abs(diff) < 0.35) {
        t.fireTimer = 0.22;
        t.ammo -= 1;
        const dmg = 24;
        closest.hp -= dmg;
        closest.hitFlash = 1.0;
        closest.aggro[t.ownerUid] = (closest.aggro[t.ownerUid] || 0) + 6;
        events.push({
          type: 'turret_shot',
          x: t.x,
          z: t.z,
          uid: t.ownerUid,
          amount: dmg,
        });
        if (closest.hp <= 0) {
          events.push(...handleZombieDeath(closest, t.ownerUid, pickups, nextId));
        }
      }
    }
  }

  // 3. Update Acid Projectiles
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.ttl -= dt;
    pr.vy -= 9.8 * 0.55 * dt;
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.z += pr.vz * dt;

    let hit = pr.ttl <= 0 || pr.y <= 0.1 || Math.abs(pr.x) > ARENA_HALF_SIZE || Math.abs(pr.z) > ARENA_HALF_SIZE;

    if (!hit) {
      for (let o = 0; o < MAP_OBSTACLES.length; o++) {
        const ob = MAP_OBSTACLES[o];
        if (
          pr.y <= ob.h &&
          Math.abs(pr.x - ob.x) <= ob.w * 0.5 &&
          Math.abs(pr.z - ob.z) <= ob.d * 0.5
        ) {
          hit = true;
          break;
        }
      }
    }

    if (!hit) {
      for (let p = 0; p < alivePlayers.length; p++) {
        const pl = alivePlayers[p];
        if (Math.hypot(pr.x - pl.x, pr.z - pl.z) < 0.85 && pr.y < 1.9) {
          hit = true;
          events.push({
            type: 'player_damaged',
            uid: pl.uid,
            amount: pr.damage,
            x: pr.x,
            z: pr.z,
            zombieType: 'spitter',
          });
          break;
        }
      }
    }

    if (hit) {
      projectiles.splice(i, 1);
    }
  }

  return events;
}

export function handleZombieDeath(
  z: SimZombie,
  killerUid: string,
  pickups: PickupSnapshot[],
  nextId: (prefix: string) => string,
  headshot = false,
): SimEvent[] {
  const events: SimEvent[] = [
    {
      type: 'zombie_killed',
      killerUid,
      zombieType: z.type,
      x: z.x,
      z: z.z,
      amount: z.scoreValue,
      headshot,
    },
  ];

  // Drop loot
  const roll = Math.random();
  if (roll < 0.65) {
    pickups.push(spawnSupplyDrop(nextId('pk'), 'scrap', z.x, z.z, z.scrapValue));
  } else if (roll < 0.88) {
    pickups.push(spawnSupplyDrop(nextId('pk'), 'ammo', z.x, z.z, 1));
  } else if (roll < 0.96) {
    pickups.push(spawnSupplyDrop(nextId('pk'), 'medkit', z.x, z.z, 1));
  }
  return events;
}

export function spawnWaveSupplyBeacons(
  pickups: PickupSnapshot[],
  nextId: (prefix: string) => string,
): void {
  if (pickups.length > 24) return;
  const pt = SUPPLY_BEACON_POINTS[Math.floor(Math.random() * SUPPLY_BEACON_POINTS.length)];
  pickups.push(spawnSupplyDrop(nextId('pk'), 'ammo', pt.x + 0.8, pt.z, 1));
  pickups.push(spawnSupplyDrop(nextId('pk'), 'scrap', pt.x - 0.8, pt.z, 35));
}
