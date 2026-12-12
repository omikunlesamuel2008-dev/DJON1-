export type WeaponId = 'pistol' | 'rifle' | 'shotgun' | 'marksman';
export type ZombieType = 'walker' | 'runner' | 'brute' | 'spitter';
export type Difficulty = 'normal' | 'hard' | 'nightmare';
export type GameMode = 'solo' | 'coop';
export type PickupType = 'scrap' | 'ammo' | 'medkit';

export type ZombieAIState =
  | 'spawn'
  | 'pursue'
  | 'flank'
  | 'ranged_strafe'
  | 'attack'
  | 'stagger';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  shortName: string;
  slot: number;
  damage: number;
  headshotMultiplier: number;
  fireRateMs: number;
  reloadMs: number;
  magSize: number;
  maxReserve: number;
  pellets: number;
  spreadRad: number;
  range: number;
  automatic: boolean;
  knockback: number;
  scrapCost: number;
  ammoCost: number;
  ammoPackAmount: number;
  muzzleColor: string;
  description: string;
}

export interface ZombieSnapshot {
  id: string;
  type: ZombieType;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: ZombieAIState;
  hitFlash: number;
}

export interface PlayerSnapshot {
  uid: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  maxHp: number;
  weaponId: WeaponId;
  alive: boolean;
  kills: number;
  headshots: number;
  score: number;
  isShooting: boolean;
}

export interface PickupSnapshot {
  id: string;
  type: PickupType;
  x: number;
  z: number;
  amount: number;
}

export interface TurretSnapshot {
  id: string;
  ownerUid: string;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  ammo: number;
}

export interface AcidProjectileSnapshot {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

export interface HudState {
  mode: GameMode;
  difficulty: Difficulty;
  wave: number;
  waveState: 'countdown' | 'active' | 'gameover';
  waveTimerSec: number;
  zombiesRemaining: number;
  zombiesAlive: number;
  hp: number;
  maxHp: number;
  stamina: number;
  scrap: number;
  medkits: number;
  grenades: number;
  score: number;
  kills: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  activeWeapon: WeaponId;
  unlockedWeapons: WeaponId[];
  magAmmo: Record<WeaponId, number>;
  reserveAmmo: Record<WeaponId, number>;
  isReloading: boolean;
  reloadProgress: number;
  turretCount: number;
  maxTurrets: number;
  pointerLocked: boolean;
  damageFlash: number;
  hitMarker: 'none' | 'body' | 'head';
  bannerText: string | null;
  players: PlayerSnapshot[];
  elapsedSec: number;
  waveTookDamage: boolean;
  turretsDeployedTotal: number;
}

export interface MissionDef {
  id: string;
  title: string;
  description: string;
  metric: 'kills' | 'headshots' | 'wave' | 'scrap' | 'turrets' | 'no_damage_wave';
  target: number;
  scrapReward: number;
}

export interface MissionState {
  missionId: string;
  progress: number;
  target: number;
  completed: boolean;
  claimed: boolean;
}

export interface LeaderboardRecord {
  id: string;
  uid: string;
  playerName: string;
  score: number;
  waveReached: number;
  kills: number;
  headshots: number;
  accuracy: number;
  mode: GameMode;
  difficulty: Difficulty;
  durationSec: number;
  createdAtMs: number;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  hostUid: string;
  hostName: string;
  status: 'waiting' | 'playing' | 'finished';
  difficulty: Difficulty;
  maxPlayers: number;
  playerCount: number;
}

export interface RoomMemberRecord {
  uid: string;
  displayName: string;
  ready: boolean;
  weaponId: WeaponId;
}

export interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  timestamp: number;
}

export interface WsGameStatePayload {
  wave: number;
  waveState: 'countdown' | 'active' | 'gameover';
  waveTimerSec: number;
  zombiesRemaining: number;
  players: PlayerSnapshot[];
  zombies: ZombieSnapshot[];
  pickups: PickupSnapshot[];
  turrets: TurretSnapshot[];
  projectiles: AcidProjectileSnapshot[];
}
