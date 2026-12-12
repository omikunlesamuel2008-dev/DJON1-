import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { PLAYER_SPAWNS } from './src/shared/mapData.ts';
import { resolveCircleObstacles } from './src/shared/pathfinding.ts';
import type {
  ChatMessage,
  Difficulty,
  PickupSnapshot,
  PlayerSnapshot,
  WeaponId,
} from './src/shared/types.ts';
import {
  chooseZombieType,
  createSimZombie,
  getWaveConfig,
  handleZombieDeath,
  spawnWaveSupplyBeacons,
  stepZombieSimulation,
  type SimProjectile,
  type SimTurret,
  type SimZombie,
} from './src/shared/zombieSim.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface ConnectedClient {
  ws: WebSocket;
  uid: string;
  roomCode: string | null;
}

interface ServerPlayer {
  uid: string;
  name: string;
  ws: WebSocket;
  snapshot: PlayerSnapshot;
  scrap: number;
}

interface ServerRoom {
  code: string;
  difficulty: Difficulty;
  hostUid: string;
  started: boolean;
  wave: number;
  waveState: 'countdown' | 'active' | 'gameover';
  waveTimerSec: number;
  zombiesToSpawn: number;
  spawnTimer: number;
  nextEntityId: number;
  players: Map<string, ServerPlayer>;
  zombies: SimZombie[];
  turrets: SimTurret[];
  projectiles: SimProjectile[];
  pickups: PickupSnapshot[];
  chat: ChatMessage[];
}

const rooms = new Map<string, ServerRoom>();
const clients = new Map<WebSocket, ConnectedClient>();

function safeSend(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: ServerRoom, payload: unknown): void {
  const msg = JSON.stringify(payload);
  for (const pl of room.players.values()) {
    if (pl.ws.readyState === WebSocket.OPEN) {
      pl.ws.send(msg);
    }
  }
}

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function isValidDifficulty(val: unknown): val is Difficulty {
  return val === 'normal' || val === 'hard' || val === 'nightmare';
}

function isValidWeapon(val: unknown): val is WeaponId {
  return val === 'pistol' || val === 'rifle' || val === 'shotgun' || val === 'marksman';
}

function createRoomState(code: string, hostUid: string, difficulty: Difficulty): ServerRoom {
  return {
    code,
    difficulty,
    hostUid,
    started: false,
    wave: 1,
    waveState: 'countdown',
    waveTimerSec: 5,
    zombiesToSpawn: 0,
    spawnTimer: 0,
    nextEntityId: 1,
    players: new Map(),
    zombies: [],
    turrets: [],
    projectiles: [],
    pickups: [],
    chat: [],
  };
}

function nextId(room: ServerRoom, prefix: string): string {
  room.nextEntityId += 1;
  return `${prefix}_${room.nextEntityId}`;
}

function startWave(room: ServerRoom, waveNum: number): void {
  room.wave = waveNum;
  room.waveState = 'active';
  const cfg = getWaveConfig(waveNum, room.difficulty);
  room.zombiesToSpawn = cfg.totalZombies;
  room.spawnTimer = 0.5;
  spawnWaveSupplyBeacons(room.pickups, (p) => nextId(room, p));

  // Revive fallen squadmates at wave transition with 70% health
  let idx = 0;
  for (const pl of room.players.values()) {
    if (!pl.snapshot.alive) {
      const sp = PLAYER_SPAWNS[idx % PLAYER_SPAWNS.length];
      pl.snapshot.alive = true;
      pl.snapshot.hp = 70;
      pl.snapshot.x = sp.x;
      pl.snapshot.z = sp.z;
    } else {
      pl.snapshot.hp = Math.min(pl.snapshot.maxHp, pl.snapshot.hp + 15);
    }
    idx++;
  }

  broadcastRoom(room, {
    type: 'event',
    event: { type: 'wave_start', wave: waveNum },
  });
}

function handleMessage(client: ConnectedClient, raw: string): void {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }

  const type = msg.type;
  if (typeof type !== 'string') return;

  if (type === 'join_room') {
    const roomCode = sanitizeText(msg.roomCode, 12).toUpperCase();
    const uid = sanitizeText(msg.uid, 128);
    const name = sanitizeText(msg.name, 32) || 'Survivor';
    const diff = isValidDifficulty(msg.difficulty) ? msg.difficulty : 'normal';
    const weaponId = isValidWeapon(msg.weaponId) ? msg.weaponId : 'pistol';
    if (!roomCode || !uid) return;

    // Leave previous room if any
    if (client.roomCode && client.roomCode !== roomCode) {
      leaveCurrentRoom(client);
    }

    let room = rooms.get(roomCode);
    if (!room) {
      room = createRoomState(roomCode, uid, diff);
      rooms.set(roomCode, room);
    }

    client.uid = uid;
    client.roomCode = roomCode;

    const spIdx = room.players.size % PLAYER_SPAWNS.length;
    const sp = PLAYER_SPAWNS[spIdx];
    const existing = room.players.get(uid);
    const playerSnapshot: PlayerSnapshot = existing
      ? { ...existing.snapshot, name, weaponId }
      : {
          uid,
          name,
          x: sp.x,
          y: 0,
          z: sp.z,
          yaw: 0,
          pitch: 0,
          hp: 100,
          maxHp: 100,
          weaponId,
          alive: true,
          kills: 0,
          headshots: 0,
          score: 0,
          isShooting: false,
        };

    room.players.set(uid, {
      uid,
      name,
      ws: client.ws,
      snapshot: playerSnapshot,
      scrap: existing ? existing.scrap : 80,
    });

    safeSend(client.ws, {
      type: 'room_joined',
      roomCode,
      started: room.started,
      difficulty: room.difficulty,
      hostUid: room.hostUid,
      chat: room.chat.slice(-20),
    });

    broadcastRoom(room, {
      type: 'lobby_roster',
      players: Array.from(room.players.values()).map((p) => ({
        uid: p.uid,
        name: p.name,
        weaponId: p.snapshot.weaponId,
      })),
      started: room.started,
    });
    return;
  }

  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) return;
  const player = room.players.get(client.uid);
  if (!player) return;

  if (type === 'chat') {
    const text = sanitizeText(msg.text, 160);
    if (!text) return;
    const entry: ChatMessage = {
      id: nextId(room, 'msg'),
      sender: player.name,
      text,
      timestamp: Date.now(),
    };
    room.chat.push(entry);
    if (room.chat.length > 40) room.chat.shift();
    broadcastRoom(room, { type: 'chat', message: entry });
    return;
  }

  if (type === 'start_match') {
    if (!room.started && (room.hostUid === client.uid || room.players.size >= 1)) {
      room.started = true;
      room.wave = 1;
      room.waveState = 'countdown';
      room.waveTimerSec = 3.5;
      room.zombies = [];
      room.turrets = [];
      room.projectiles = [];
      room.pickups = [];
      let idx = 0;
      for (const pl of room.players.values()) {
        const sp = PLAYER_SPAWNS[idx % PLAYER_SPAWNS.length];
        pl.snapshot.x = sp.x;
        pl.snapshot.z = sp.z;
        pl.snapshot.hp = 100;
        pl.snapshot.alive = true;
        pl.snapshot.kills = 0;
        pl.snapshot.headshots = 0;
        pl.snapshot.score = 0;
        idx++;
      }
      broadcastRoom(room, { type: 'match_started', difficulty: room.difficulty });
    }
    return;
  }

  if (type === 'player_state') {
    if (typeof msg.x === 'number' && Number.isFinite(msg.x)) {
      player.snapshot.x = Math.max(-44, Math.min(44, msg.x));
    }
    if (typeof msg.y === 'number' && Number.isFinite(msg.y)) {
      player.snapshot.y = Math.max(0, Math.min(10, msg.y));
    }
    if (typeof msg.z === 'number' && Number.isFinite(msg.z)) {
      player.snapshot.z = Math.max(-44, Math.min(44, msg.z));
    }
    if (typeof msg.yaw === 'number' && Number.isFinite(msg.yaw)) {
      player.snapshot.yaw = msg.yaw;
    }
    if (typeof msg.pitch === 'number' && Number.isFinite(msg.pitch)) {
      player.snapshot.pitch = msg.pitch;
    }
    if (isValidWeapon(msg.weaponId)) {
      player.snapshot.weaponId = msg.weaponId;
    }
    player.snapshot.isShooting = Boolean(msg.isShooting);
    return;
  }

  if (type === 'hit_zombie') {
    const zId = sanitizeText(msg.zombieId, 64);
    const dmg = typeof msg.damage === 'number' ? Math.max(0, Math.min(500, msg.damage)) : 0;
    const headshot = Boolean(msg.headshot);
    const kbX = typeof msg.knockbackX === 'number' ? Math.max(-8, Math.min(8, msg.knockbackX)) : 0;
    const kbZ = typeof msg.knockbackZ === 'number' ? Math.max(-8, Math.min(8, msg.knockbackZ)) : 0;

    const z = room.zombies.find((item) => item.id === zId);
    if (!z || z.hp <= 0 || !player.snapshot.alive) return;

    z.hp -= dmg;
    z.hitFlash = 1.0;
    z.aggro[player.uid] = (z.aggro[player.uid] || 0) + dmg * 0.25;

    if (Math.hypot(kbX, kbZ) > 0.1) {
      z.x += kbX * 0.12;
      z.z += kbZ * 0.12;
      resolveCircleObstacles(z, z.radius);
      if (headshot || Math.hypot(kbX, kbZ) > 3.5) {
        z.staggerTimer = Math.max(z.staggerTimer, 0.22);
        z.state = 'stagger';
      }
    }

    if (z.hp <= 0) {
      player.snapshot.kills += 1;
      if (headshot) player.snapshot.headshots += 1;
      const bonus = headshot ? Math.round(z.scoreValue * 1.4) : z.scoreValue;
      player.snapshot.score += bonus;
      const deathEvents = handleZombieDeath(
        z,
        player.uid,
        room.pickups,
        (p) => nextId(room, p),
        headshot,
      );
      for (const ev of deathEvents) {
        broadcastRoom(room, { type: 'event', event: ev });
      }
    }
    return;
  }

  if (type === 'throw_grenade') {
    if (!player.snapshot.alive) return;
    const gx = typeof msg.x === 'number' ? Math.max(-44, Math.min(44, msg.x)) : player.snapshot.x;
    const gz = typeof msg.z === 'number' ? Math.max(-44, Math.min(44, msg.z)) : player.snapshot.z;

    broadcastRoom(room, {
      type: 'event',
      event: { type: 'explosion', x: gx, y: 0.5, z: gz },
    });

    const blastRadius = 7.0;
    for (let i = 0; i < room.zombies.length; i++) {
      const z = room.zombies[i];
      if (z.hp <= 0) continue;
      const d = Math.hypot(z.x - gx, z.z - gz);
      if (d <= blastRadius) {
        const falloff = 1 - d / blastRadius;
        const dmg = Math.round(240 * (0.45 + 0.55 * falloff));
        z.hp -= dmg;
        z.hitFlash = 1.0;
        z.staggerTimer = 0.35;
        z.state = 'stagger';
        if (z.hp <= 0) {
          player.snapshot.kills += 1;
          player.snapshot.score += z.scoreValue;
          const deathEvents = handleZombieDeath(z, player.uid, room.pickups, (p) => nextId(room, p));
          for (const ev of deathEvents) {
            broadcastRoom(room, { type: 'event', event: ev });
          }
        }
      }
    }
    return;
  }

  if (type === 'deploy_turret') {
    if (!player.snapshot.alive) return;
    const ownedCount = room.turrets.filter((t) => t.ownerUid === player.uid).length;
    if (ownedCount >= 2) return;
    const tx = typeof msg.x === 'number' ? Math.max(-42, Math.min(42, msg.x)) : player.snapshot.x;
    const tz = typeof msg.z === 'number' ? Math.max(-42, Math.min(42, msg.z)) : player.snapshot.z;
    const yaw = typeof msg.yaw === 'number' ? msg.yaw : 0;
    const pos = { x: tx, z: tz };
    resolveCircleObstacles(pos, 0.7);
    room.turrets.push({
      id: nextId(room, 'tur'),
      ownerUid: player.uid,
      x: pos.x,
      z: pos.z,
      yaw,
      hp: 150,
      maxHp: 150,
      ammo: 120,
      fireTimer: 0.25,
    });
    return;
  }

  if (type === 'use_medkit') {
    if (!player.snapshot.alive) return;
    player.snapshot.hp = Math.min(player.snapshot.maxHp, player.snapshot.hp + 50);
    return;
  }

  if (type === 'pickup_claim') {
    if (!player.snapshot.alive) return;
    const pkId = sanitizeText(msg.pickupId, 64);
    const idx = room.pickups.findIndex((p) => p.id === pkId);
    if (idx === -1) return;
    const pk = room.pickups[idx];
    if (Math.hypot(pk.x - player.snapshot.x, pk.z - player.snapshot.z) <= 3.5) {
      room.pickups.splice(idx, 1);
      safeSend(player.ws, {
        type: 'pickup_granted',
        pickupType: pk.type,
        amount: pk.amount,
      });
    }
  }
}

function leaveCurrentRoom(client: ConnectedClient): void {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (room) {
    room.players.delete(client.uid);
    if (room.players.size === 0) {
      rooms.delete(client.roomCode);
    } else {
      if (room.hostUid === client.uid) {
        const nextHost = room.players.values().next().value;
        if (nextHost) room.hostUid = nextHost.uid;
      }
      broadcastRoom(room, {
        type: 'lobby_roster',
        players: Array.from(room.players.values()).map((p) => ({
          uid: p.uid,
          name: p.name,
          weaponId: p.snapshot.weaponId,
        })),
        started: room.started,
      });
    }
  }
  client.roomCode = null;
}

// 20Hz Authoritative Co-op Simulation Tick
const SIM_DT = 0.05;
setInterval(() => {
  for (const room of rooms.values()) {
    if (!room.started || room.players.size === 0) continue;

    const playerSnapshots = Array.from(room.players.values()).map((p) => p.snapshot);
    const anyAlive = playerSnapshots.some((p) => p.alive);

    if (!anyAlive && room.waveState !== 'gameover') {
      room.waveState = 'gameover';
      broadcastRoom(room, {
        type: 'game_over',
        wave: room.wave,
        players: playerSnapshots,
      });
    }

    if (room.waveState === 'countdown') {
      room.waveTimerSec -= SIM_DT;
      if (room.waveTimerSec <= 0) {
        startWave(room, room.wave);
      }
    } else if (room.waveState === 'active') {
      const cfg = getWaveConfig(room.wave, room.difficulty);

      // Spawn zombies up to concurrent limit
      if (room.zombiesToSpawn > 0 && room.zombies.length < cfg.maxConcurrent) {
        room.spawnTimer -= SIM_DT;
        if (room.spawnTimer <= 0) {
          room.spawnTimer = cfg.spawnIntervalSec;
          const zType = chooseZombieType(room.wave);
          room.zombies.push(
            createSimZombie(nextId(room, 'zom'), zType, room.wave, room.difficulty),
          );
          room.zombiesToSpawn -= 1;
        }
      }

      const simEvents = stepZombieSimulation(
        SIM_DT,
        playerSnapshots,
        room.zombies,
        room.turrets,
        room.projectiles,
        room.pickups,
        (prefix) => nextId(room, prefix),
      );

      // Clean up dead zombies
      for (let i = room.zombies.length - 1; i >= 0; i--) {
        if (room.zombies[i].hp <= 0) {
          room.zombies.splice(i, 1);
        }
      }

      // Process simulation events
      for (const ev of simEvents) {
        if (ev.type === 'player_damaged' && ev.uid) {
          const target = room.players.get(ev.uid);
          if (target && target.snapshot.alive) {
            target.snapshot.hp = Math.max(0, target.snapshot.hp - (ev.amount || 10));
            if (target.snapshot.hp <= 0) {
              target.snapshot.alive = false;
            }
          }
        } else if (ev.type === 'zombie_killed' && ev.killerUid) {
          const killer = room.players.get(ev.killerUid);
          if (killer) {
            killer.snapshot.kills += 1;
            killer.snapshot.score += ev.amount || 100;
          }
        }
        broadcastRoom(room, { type: 'event', event: ev });
      }

      // Check wave completion
      if (room.zombiesToSpawn === 0 && room.zombies.length === 0) {
        broadcastRoom(room, {
          type: 'event',
          event: { type: 'wave_clear', wave: room.wave },
        });
        room.wave += 1;
        room.waveState = 'countdown';
        room.waveTimerSec = 6.0;
      }
    }

    // Broadcast authoritative room snapshot at 20Hz
    broadcastRoom(room, {
      type: 'state',
      payload: {
        wave: room.wave,
        waveState: room.waveState,
        waveTimerSec: Math.max(0, Number(room.waveTimerSec.toFixed(1))),
        zombiesRemaining: room.zombiesToSpawn + room.zombies.length,
        players: playerSnapshots,
        zombies: room.zombies.map((z) => ({
          id: z.id,
          type: z.type,
          x: Number(z.x.toFixed(2)),
          y: Number(z.y.toFixed(2)),
          z: Number(z.z.toFixed(2)),
          yaw: Number(z.yaw.toFixed(2)),
          hp: z.hp,
          maxHp: z.maxHp,
          state: z.state,
          hitFlash: Number(z.hitFlash.toFixed(2)),
        })),
        pickups: room.pickups,
        turrets: room.turrets.map((t) => ({
          id: t.id,
          ownerUid: t.ownerUid,
          x: Number(t.x.toFixed(2)),
          z: Number(t.z.toFixed(2)),
          yaw: Number(t.yaw.toFixed(2)),
          hp: t.hp,
          maxHp: t.maxHp,
          ammo: t.ammo,
        })),
        projectiles: room.projectiles.map((pr) => ({
          id: pr.id,
          x: Number(pr.x.toFixed(2)),
          y: Number(pr.y.toFixed(2)),
          z: Number(pr.z.toFixed(2)),
          vx: pr.vx,
          vy: pr.vy,
          vz: pr.vz,
        })),
      },
    });
  }
}, 50);

async function bootstrap(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const client: ConnectedClient = { ws, uid: '', roomCode: null };
    clients.set(ws, client);

    ws.on('message', (data) => {
      handleMessage(client, String(data));
    });

    ws.on('close', () => {
      leaveCurrentRoom(client);
      clients.delete(ws);
    });

    ws.on('error', () => {
      leaveCurrentRoom(client);
      clients.delete(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DEADLINE: Sector 9 server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
