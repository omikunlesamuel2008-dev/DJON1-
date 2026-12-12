import * as THREE from 'three';
import {
  ARENA_HALF_SIZE,
  MAP_OBSTACLES,
  PLAYER_SPAWNS,
} from '../shared/mapData.ts';
import { resolveCircleObstacles } from '../shared/pathfinding.ts';
import type {
  AcidProjectileSnapshot,
  Difficulty,
  GameMode,
  HudState,
  PickupSnapshot,
  PickupType,
  PlayerSnapshot,
  TurretSnapshot,
  WeaponId,
  WsGameStatePayload,
  ZombieSnapshot,
} from '../shared/types.ts';
import { TACTICAL_COSTS, WEAPON_ORDER, WEAPONS } from '../shared/weapons.ts';
import {
  chooseZombieType,
  createSimZombie,
  getWaveConfig,
  handleZombieDeath,
  spawnSupplyDrop,
  spawnWaveSupplyBeacons,
  stepZombieSimulation,
  type SimProjectile,
  type SimTurret,
  type SimZombie,
} from '../shared/zombieSim.ts';
import { AudioEngine } from './AudioEngine.ts';
import {
  createPickupMesh,
  createSurvivorMesh,
  createTurretMesh,
  createViewmodelWeapon,
  createZombieRig,
  detectSoftwareGl,
  type ZombieRig,
} from './ProceduralAssets.ts';
import { buildSector9World } from './WorldBuilder.ts';

// Pre-allocated math helpers (zero GC inside render loop)
const _raycaster = new THREE.Raycaster();
const _vOrigin = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _ndcCenter = new THREE.Vector2(0, 0);

interface TracerLine {
  line: THREE.Line;
  ttl: number;
}

interface BurstParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
}

interface GrenadeVisual {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: HudState) => void;
  onGameOver: (summary: {
    waveReached: number;
    score: number;
    kills: number;
    headshots: number;
    accuracy: number;
    scrapCollected: number;
    turretsDeployed: number;
    clearedNoDamageWave: boolean;
    durationSec: number;
  }) => void;
  onWaveCleared?: (wave: number, noDamage: boolean) => void;
  onWsEvent?: (msg: Record<string, unknown>) => void;
}

export interface EngineStartConfig {
  mode: GameMode;
  difficulty: Difficulty;
  playerUid: string;
  playerName: string;
  initialWeapon: WeaponId;
  roomCode?: string;
  ws?: WebSocket | null;
}

export class ZombieGameEngine {
  private container: HTMLDivElement;
  private callbacks: EngineCallbacks;
  private audio: AudioEngine;
  private config: EngineStartConfig;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;
  private paused = false;

  // World & Visual Registries
  private obstacleMeshes: THREE.Object3D[] = [];
  private contactShadowMat!: THREE.MeshBasicMaterial;
  private zombieVisuals = new Map<string, ZombieRig>();
  private pickupVisuals = new Map<string, THREE.Group>();
  private turretVisuals = new Map<string, { group: THREE.Group; head: THREE.Group }>();
  private projectileVisuals = new Map<string, THREE.Mesh>();
  private remotePlayerVisuals = new Map<string, THREE.Group>();
  private tracers: TracerLine[] = [];
  private particles: BurstParticle[] = [];
  private grenades: GrenadeVisual[] = [];

  // First-person viewmodel
  private viewmodelAnchor = new THREE.Group();
  private viewmodelWeapons = new Map<WeaponId, { root: THREE.Group; muzzleFlash: THREE.Mesh }>();
  private muzzleLight = new THREE.PointLight(0xfbbf24, 0, 12);
  private muzzleTimer = 0;
  private recoilOffset = 0;
  private walkBobPhase = 0;

  // Player state
  private keys = new Set<string>();
  private mouseDown = false;
  private rightMouseDown = false;
  private pointerLocked = false;
  private playerPos = { x: 0, y: 0, z: 0 };
  private velocityY = 0;
  private grounded = true;
  private yaw = 0;
  private pitch = 0;
  private hp = 100;
  private maxHp = 100;
  private stamina = 100;
  private scrap = 100;
  private scrapCollectedTotal = 100;
  private medkits = 1;
  private grenadesCount = 2;
  private score = 0;
  private kills = 0;
  private headshots = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private activeWeapon: WeaponId = 'pistol';
  private unlockedWeapons = new Set<WeaponId>(['pistol']);
  private magAmmo: Record<WeaponId, number> = {
    pistol: WEAPONS.pistol.magSize,
    rifle: WEAPONS.rifle.magSize,
    shotgun: WEAPONS.shotgun.magSize,
    marksman: WEAPONS.marksman.magSize,
  };
  private reserveAmmo: Record<WeaponId, number> = {
    pistol: 120,
    rifle: 120,
    shotgun: 24,
    marksman: 30,
  };
  private lastShotTime = 0;
  private isReloading = false;
  private reloadTimer = 0;
  private damageFlash = 0;
  private hitMarker: 'none' | 'body' | 'head' = 'none';
  private hitMarkerTimer = 0;
  private bannerText: string | null = null;
  private bannerTimer = 0;

  // Simulation state (used in Solo; overwritten by snapshots in Co-op)
  private wave = 1;
  private waveState: 'countdown' | 'active' | 'gameover' = 'countdown';
  private waveTimerSec = 3.5;
  private zombiesToSpawn = 0;
  private spawnTimer = 0;
  private nextIdCounter = 1;
  private simZombies: SimZombie[] = [];
  private simTurrets: SimTurret[] = [];
  private simProjectiles: SimProjectile[] = [];
  private simPickups: PickupSnapshot[] = [];
  private remotePlayers: PlayerSnapshot[] = [];
  private elapsedSec = 0;
  private networkZombiesRemaining = 0;
  private waveTookDamage = false;
  private anyNoDamageWave = false;
  private turretsDeployedTotal = 0;
  private gameOverTriggered = false;

  // Networking sync timers
  private netSyncTimer = 0;
  private hudEmitTimer = 0;
  private lastTime = performance.now();

  constructor(
    container: HTMLDivElement,
    config: EngineStartConfig,
    audio: AudioEngine,
    callbacks: EngineCallbacks,
  ) {
    this.container = container;
    this.config = config;
    this.audio = audio;
    this.callbacks = callbacks;

    this.activeWeapon = config.initialWeapon;
    this.unlockedWeapons.add(config.initialWeapon);

    const sp = PLAYER_SPAWNS[0];
    this.playerPos.x = sp.x;
    this.playerPos.z = sp.z;

    this.isSoftwareGl = detectSoftwareGl();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height);

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(74, width / height, 0.1, 220);
    this.camera.position.set(sp.x, 1.72, sp.z);
    this.scene.add(this.camera);

    const built = buildSector9World(this.scene, this.renderer, this.isSoftwareGl);
    this.contactShadowMat = built.palette.contactShadowMat;
    this.obstacleMeshes = built.obstacleMeshes;

    // Setup viewmodel weapons attached to camera
    this.viewmodelAnchor.position.set(0.24, -0.22, -0.42);
    this.camera.add(this.viewmodelAnchor);
    this.muzzleLight.position.set(0.22, -0.1, -0.8);
    this.camera.add(this.muzzleLight);

    for (const wId of WEAPON_ORDER) {
      const vm = createViewmodelWeapon(wId);
      vm.root.visible = wId === this.activeWeapon;
      this.viewmodelAnchor.add(vm.root);
      this.viewmodelWeapons.set(wId, vm);
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();

    if (this.config.mode === 'solo') {
      this.showBanner('SECTOR 9 SECURED — WAVE 1 INCOMING', 3.0);
    } else {
      this.showBanner('CO-OP UPLINK ACTIVE — PREPARE FOR BREACH', 3.0);
    }

    this.emitHud();
    this.lastTime = performance.now();
    this.tick();
  }

  private nextId(prefix: string): string {
    this.nextIdCounter += 1;
    return `${prefix}_${this.nextIdCounter}`;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused && document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  public requestLock(): void {
    this.audio.unlock();
    if (this.paused || this.gameOverTriggered) return;
    try {
      const promise = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {
          // Graceful fallback when sandbox blocks pointer lock
        });
      }
    } catch {
      // Ignore sandboxed pointer lock exceptions
    }
  }

  public selectWeapon(weaponId: WeaponId): void {
    if (!this.unlockedWeapons.has(weaponId)) {
      this.buyWeapon(weaponId);
      return;
    }
    if (this.activeWeapon === weaponId) return;
    this.activeWeapon = weaponId;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.viewmodelWeapons.forEach((vm, id) => {
      vm.root.visible = id === weaponId;
    });
    this.emitHud();
  }

  public buyWeapon(weaponId: WeaponId): boolean {
    const def = WEAPONS[weaponId];
    if (this.unlockedWeapons.has(weaponId)) {
      // Buy ammo pack instead
      if (this.scrap < def.ammoCost) {
        this.showBanner(`NEED ${def.ammoCost} SCRAP FOR AMMO`, 1.8);
        return false;
      }
      this.scrap -= def.ammoCost;
      this.reserveAmmo[weaponId] = Math.min(
        def.maxReserve,
        this.reserveAmmo[weaponId] + def.ammoPackAmount,
      );
      this.audio.playPickup();
      this.showBanner(`+${def.ammoPackAmount} ${def.shortName} AMMO`, 1.8);
      this.emitHud();
      return true;
    }

    if (this.scrap < def.scrapCost) {
      this.showBanner(`NEED ${def.scrapCost} SCRAP TO UNLOCK ${def.shortName}`, 2.0);
      return false;
    }
    this.scrap -= def.scrapCost;
    this.unlockedWeapons.add(weaponId);
    this.magAmmo[weaponId] = def.magSize;
    this.reserveAmmo[weaponId] = def.ammoPackAmount * 2;
    this.selectWeapon(weaponId);
    this.audio.playPickup();
    this.showBanner(`EQUIPPED ${def.name.toUpperCase()}`, 2.2);
    this.emitHud();
    return true;
  }

  public buyTactical(item: 'medkit' | 'grenade' | 'turret' | 'ammo'): boolean {
    if (item === 'medkit') {
      if (this.scrap < TACTICAL_COSTS.medkit) return false;
      this.scrap -= TACTICAL_COSTS.medkit;
      this.medkits += 1;
      this.audio.playPickup();
      this.showBanner('+1 MEDKIT CRAFTED', 1.6);
    } else if (item === 'grenade') {
      if (this.scrap < TACTICAL_COSTS.grenade) return false;
      this.scrap -= TACTICAL_COSTS.grenade;
      this.grenadesCount += 1;
      this.audio.playPickup();
      this.showBanner('+1 FRAG GRENADE CRAFTED', 1.6);
    } else if (item === 'turret') {
      return this.deployTurret();
    } else if (item === 'ammo') {
      if (this.scrap < TACTICAL_COSTS.ammoRefill) return false;
      this.scrap -= TACTICAL_COSTS.ammoRefill;
      for (const wId of this.unlockedWeapons) {
        const def = WEAPONS[wId];
        this.reserveAmmo[wId] = Math.min(def.maxReserve, this.reserveAmmo[wId] + def.ammoPackAmount);
      }
      this.audio.playPickup();
      this.showBanner('ALL WEAPONS RESUPPLIED', 1.6);
    }
    this.emitHud();
    return true;
  }

  public useMedkit(): boolean {
    if (this.medkits <= 0 || this.hp >= this.maxHp || this.hp <= 0) return false;
    this.medkits -= 1;
    this.hp = Math.min(this.maxHp, this.hp + 50);
    this.audio.playPickup();
    this.showBanner('+50 HP RESTORED', 1.5);
    if (this.config.mode === 'coop' && this.config.ws?.readyState === WebSocket.OPEN) {
      this.config.ws.send(JSON.stringify({ type: 'use_medkit' }));
    }
    this.emitHud();
    return true;
  }

  public throwGrenade(): boolean {
    if (this.grenadesCount <= 0 || this.hp <= 0) return false;
    this.grenadesCount -= 1;

    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(_euler).normalize();
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.4, metalness: 0.6 }),
    );
    const sx = this.playerPos.x + dir.x * 0.7;
    const sy = 1.55;
    const sz = this.playerPos.z + dir.z * 0.7;
    mesh.position.set(sx, sy, sz);
    this.scene.add(mesh);

    this.grenades.push({
      mesh,
      x: sx,
      y: sy,
      z: sz,
      vx: dir.x * 18,
      vy: Math.max(3.5, dir.y * 14 + 5.5),
      vz: dir.z * 18,
      fuse: 1.25,
    });
    this.emitHud();
    return true;
  }

  public deployTurret(): boolean {
    const owned = this.simTurrets.filter((t) => t.ownerUid === this.config.playerUid).length;
    if (owned >= 2) {
      this.showBanner('MAX 2 ACTIVE AUTO-TURRETS', 1.8);
      return false;
    }
    if (this.scrap < TACTICAL_COSTS.turret) {
      this.showBanner(`NEED ${TACTICAL_COSTS.turret} SCRAP FOR TURRET`, 1.8);
      return false;
    }

    this.scrap -= TACTICAL_COSTS.turret;
    this.turretsDeployedTotal += 1;

    const tx = this.playerPos.x - Math.sin(this.yaw) * 2.2;
    const tz = this.playerPos.z - Math.cos(this.yaw) * 2.2;
    const pos = { x: tx, z: tz };
    resolveCircleObstacles(pos, 0.7);

    if (this.config.mode === 'coop' && this.config.ws?.readyState === WebSocket.OPEN) {
      this.config.ws.send(
        JSON.stringify({ type: 'deploy_turret', x: pos.x, z: pos.z, yaw: this.yaw }),
      );
    } else {
      this.simTurrets.push({
        id: this.nextId('tur'),
        ownerUid: this.config.playerUid,
        x: pos.x,
        z: pos.z,
        yaw: this.yaw,
        hp: 150,
        maxHp: 150,
        ammo: 120,
        fireTimer: 0.25,
      });
    }

    this.audio.playPickup();
    this.showBanner('AUTO-TURRET DEPLOYED', 2.0);
    this.emitHud();
    return true;
  }

  public applyNetworkState(payload: WsGameStatePayload): void {
    if (this.config.mode !== 'coop' || this.disposed) return;

    this.wave = payload.wave;
    this.waveState = payload.waveState;
    this.waveTimerSec = payload.waveTimerSec;
    this.networkZombiesRemaining = payload.zombiesRemaining;

    // Sync local player authoritative HP & kills from server
    const me = payload.players.find((p) => p.uid === this.config.playerUid);
    if (me) {
      if (me.hp < this.hp) {
        this.damageFlash = 0.85;
        this.waveTookDamage = true;
        this.audio.playDamage();
      }
      // If revived on wave start
      if (this.hp <= 0 && me.alive) {
        this.playerPos.x = me.x;
        this.playerPos.z = me.z;
        this.showBanner('SQUAD REVIVE — BACK IN ACTION', 2.2);
      }
      this.hp = me.hp;
      this.kills = me.kills;
      this.headshots = me.headshots;
      this.score = me.score;
    }

    this.remotePlayers = payload.players.filter((p) => p.uid !== this.config.playerUid);

    // Replace snapshots for rendering & hit raycasting
    this.simZombies = payload.zombies.map((z) => ({
      ...z,
      radius: z.type === 'brute' ? 0.82 : 0.52,
      speed: 3.5,
      damage: 14,
      attackRange: 1.6,
      attackCooldown: 1,
      attackTimer: 0,
      staggerTimer: 0,
      path: [],
      pathTimer: 0,
      flankSign: 1,
      targetUid: null,
      aggro: {},
      scrapValue: 15,
      scoreValue: 100,
    }));

    this.simPickups = payload.pickups;
    this.simTurrets = payload.turrets.map((t) => ({ ...t, fireTimer: 0 }));
    this.simProjectiles = payload.projectiles.map((pr) => ({
      ...pr,
      damage: 15,
      ttl: 1,
    }));

    if (this.waveState === 'gameover' && !this.gameOverTriggered) {
      this.triggerGameOver();
    }
  }

  public applyNetworkEvent(ev: Record<string, unknown>): void {
    const type = ev.type;
    if (type === 'wave_start') {
      const w = Number(ev.wave || this.wave);
      this.audio.playWaveHorn();
      this.showBanner(`WAVE ${w} — INFECTED BREACHING PERIMETER`, 3.0);
    } else if (type === 'wave_clear') {
      const w = Number(ev.wave || this.wave);
      this.showBanner(`WAVE ${w} CLEARED`, 2.6);
      this.callbacks.onWaveCleared?.(w, !this.waveTookDamage);
      if (!this.waveTookDamage) this.anyNoDamageWave = true;
      this.waveTookDamage = false;
    } else if (type === 'explosion') {
      this.spawnExplosionVisual(Number(ev.x || 0), Number(ev.y || 0.5), Number(ev.z || 0));
      this.audio.playExplosion();
    } else if (type === 'turret_shot') {
      this.audio.playTurretShot();
    }
  }

  public applyPickupGranted(pickupType: PickupType, amount: number): void {
    this.audio.playPickup();
    if (pickupType === 'scrap') {
      this.scrap += amount;
      this.scrapCollectedTotal += amount;
      this.showBanner(`+${amount} SCRAP`, 1.2);
    } else if (pickupType === 'ammo') {
      const def = WEAPONS[this.activeWeapon];
      this.reserveAmmo[this.activeWeapon] = Math.min(
        def.maxReserve,
        this.reserveAmmo[this.activeWeapon] + def.ammoPackAmount,
      );
      this.showBanner(`+${def.ammoPackAmount} AMMO`, 1.2);
    } else if (pickupType === 'medkit') {
      this.medkits += 1;
      this.showBanner('+1 MEDKIT', 1.2);
    }
  }

  private showBanner(text: string, duration = 2.4): void {
    this.bannerText = text;
    this.bannerTimer = duration;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown);
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenu);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDown);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private onResize = (): void => {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (
      document.activeElement &&
      ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)
    ) {
      return;
    }
    this.keys.add(e.code);

    if (this.paused || this.gameOverTriggered) return;

    if (e.code === 'Digit1') this.selectWeapon('pistol');
    else if (e.code === 'Digit2') this.selectWeapon('rifle');
    else if (e.code === 'Digit3') this.selectWeapon('shotgun');
    else if (e.code === 'Digit4') this.selectWeapon('marksman');
    else if (e.code === 'KeyR') this.startReload();
    else if (e.code === 'KeyF') this.useMedkit();
    else if (e.code === 'KeyG') this.throwGrenade();
    else if (e.code === 'KeyT') this.deployTurret();
    else if (e.code === 'Space' && this.grounded) {
      this.velocityY = 6.2;
      this.grounded = false;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.paused || this.gameOverTriggered) return;
    this.audio.unlock();

    if (e.button === 0) {
      this.mouseDown = true;
      if (!this.pointerLocked) {
        this.requestLock();
      }
      this.tryFireWeapon();
    } else if (e.button === 2) {
      this.rightMouseDown = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = false;
    if (e.button === 2) this.rightMouseDown = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.paused || this.gameOverTriggered) return;
    if (this.pointerLocked || this.rightMouseDown) {
      const sensitivity = 0.0022;
      this.yaw -= e.movementX * sensitivity;
      this.pitch = Math.max(
        -1.35,
        Math.min(1.35, this.pitch - e.movementY * sensitivity),
      );
    }
  };

  private startReload(): void {
    if (this.isReloading || this.hp <= 0) return;
    const def = WEAPONS[this.activeWeapon];
    if (this.magAmmo[this.activeWeapon] >= def.magSize) return;
    if (this.reserveAmmo[this.activeWeapon] <= 0) {
      this.showBanner('OUT OF RESERVE AMMO — PRESS [B] TO BUY', 1.8);
      return;
    }
    this.isReloading = true;
    this.reloadTimer = def.reloadMs / 1000;
    this.audio.playReload();
    this.emitHud();
  }

  private tryFireWeapon(): void {
    if (this.hp <= 0 || this.isReloading || this.paused) return;
    const def = WEAPONS[this.activeWeapon];
    const now = performance.now();
    if (now - this.lastShotTime < def.fireRateMs) return;

    if (this.magAmmo[this.activeWeapon] <= 0) {
      this.startReload();
      return;
    }

    this.lastShotTime = now;
    this.magAmmo[this.activeWeapon] -= 1;
    this.shotsFired += 1;
    this.recoilOffset = this.activeWeapon === 'shotgun' ? 0.14 : 0.07;
    this.pitch = Math.min(1.35, this.pitch + (this.activeWeapon === 'shotgun' ? 0.032 : 0.01));
    this.muzzleTimer = 0.055;
    this.muzzleLight.intensity = 6;
    this.muzzleLight.color.set(def.muzzleColor);
    const vm = this.viewmodelWeapons.get(this.activeWeapon);
    if (vm) vm.muzzleFlash.visible = true;

    this.audio.playGunshot(this.activeWeapon);

    // Build raycast targets from alive zombie visuals + world obstacles
    const zombieHitList: THREE.Object3D[] = [];
    const meshToZombie = new Map<THREE.Object3D, SimZombie>();
    for (const z of this.simZombies) {
      if (z.hp <= 0) continue;
      const rig = this.zombieVisuals.get(z.id);
      if (!rig) continue;
      for (const m of rig.hitMeshes) {
        zombieHitList.push(m);
        meshToZombie.set(m, z);
      }
    }

    _euler.set(this.pitch, this.yaw, 0, 'YXZ');

    let hitAny = false;
    let hitHead = false;

    for (let p = 0; p < def.pellets; p++) {
      _raycaster.setFromCamera(_ndcCenter, this.camera);
      // Apply weapon spread
      if (def.spreadRad > 0) {
        _raycaster.ray.direction.x += (Math.random() - 0.5) * def.spreadRad * 2;
        _raycaster.ray.direction.y += (Math.random() - 0.5) * def.spreadRad * 2;
        _raycaster.ray.direction.z += (Math.random() - 0.5) * def.spreadRad * 2;
        _raycaster.ray.direction.normalize();
      }
      _raycaster.far = def.range;

      // Check obstacle occlusion distance first
      const obsHits = _raycaster.intersectObjects(this.obstacleMeshes, true);
      const maxDist = obsHits.length > 0 ? obsHits[0].distance : def.range;

      const zHits = _raycaster.intersectObjects(zombieHitList, true);
      let hitPoint = _raycaster.ray.origin
        .clone()
        .add(_raycaster.ray.direction.clone().multiplyScalar(maxDist));

      if (zHits.length > 0 && zHits[0].distance <= maxDist) {
        const hit = zHits[0];
        hitPoint = hit.point;
        let obj: THREE.Object3D | null = hit.object;
        let isHead = Boolean(obj.userData.isHead);
        let zTarget = meshToZombie.get(obj);
        while (!zTarget && obj?.parent) {
          obj = obj.parent;
          if (obj.userData.isHead) isHead = true;
          zTarget = meshToZombie.get(obj);
        }

        if (zTarget && zTarget.hp > 0) {
          hitAny = true;
          if (isHead) hitHead = true;
          const dmg = Math.round(def.damage * (isHead ? def.headshotMultiplier : 1));
          const kbX = _raycaster.ray.direction.x * def.knockback;
          const kbZ = _raycaster.ray.direction.z * def.knockback;

          this.spawnImpactParticles(hitPoint, isHead ? 0xf59e0b : 0xef4444, 6);

          if (this.config.mode === 'coop' && this.config.ws?.readyState === WebSocket.OPEN) {
            this.config.ws.send(
              JSON.stringify({
                type: 'hit_zombie',
                zombieId: zTarget.id,
                damage: dmg,
                headshot: isHead,
                knockbackX: kbX,
                knockbackZ: kbZ,
              }),
            );
          } else {
            // Single-player authoritative damage
            zTarget.hp -= dmg;
            zTarget.hitFlash = 1.0;
            zTarget.x += kbX * 0.1;
            zTarget.z += kbZ * 0.1;
            resolveCircleObstacles(zTarget, zTarget.radius);
            if (isHead || def.knockback >= 4.0) {
              zTarget.staggerTimer = Math.max(zTarget.staggerTimer, 0.22);
              zTarget.state = 'stagger';
            }
            if (zTarget.hp <= 0) {
              this.kills += 1;
              if (isHead) this.headshots += 1;
              this.score += isHead ? Math.round(zTarget.scoreValue * 1.4) : zTarget.scoreValue;
              handleZombieDeath(
                zTarget,
                this.config.playerUid,
                this.simPickups,
                (pr) => this.nextId(pr),
                isHead,
              );
            }
          }
        }
      } else if (obsHits.length > 0) {
        this.spawnImpactParticles(hitPoint, 0xfde047, 3);
      }

      // Draw crisp tracer beam from weapon barrel offset
      if (p < 3) {
        _vOrigin.set(0.18, -0.14, -0.55).applyMatrix4(this.camera.matrixWorld);
        this.spawnTracer(_vOrigin, hitPoint, def.muzzleColor);
      }
    }

    if (hitAny) {
      this.shotsHit += 1;
      this.hitMarker = hitHead ? 'head' : 'body';
      this.hitMarkerTimer = 0.16;
      this.audio.playHit(hitHead);
    }

    if (this.magAmmo[this.activeWeapon] === 0 && this.reserveAmmo[this.activeWeapon] > 0) {
      this.startReload();
    }
  }

  private spawnTracer(start: THREE.Vector3, end: THREE.Vector3, hex: string): void {
    const geom = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.75,
    });
    const line = new THREE.Line(geom, mat);
    this.scene.add(line);
    this.tracers.push({ line, ttl: 0.06 });
  }

  private spawnImpactParticles(pos: THREE.Vector3, colorHex: number, count: number): void {
    const geo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 6,
        vy: Math.random() * 4.5 + 1,
        vz: (Math.random() - 0.5) * 6,
        ttl: 0.28 + Math.random() * 0.15,
      });
    }
  }

  private spawnExplosionVisual(x: number, y: number, z: number): void {
    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.7 }),
    );
    flash.position.set(x, y + 0.5, z);
    this.scene.add(flash);
    this.particles.push({ mesh: flash, vx: 0, vy: 1.5, vz: 0, ttl: 0.25 });
    this.spawnImpactParticles(new THREE.Vector3(x, y + 0.5, z), 0xfbbf24, 14);
  }

  private triggerGameOver(): void {
    if (this.gameOverTriggered) return;
    this.gameOverTriggered = true;
    this.waveState = 'gameover';
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
    const accuracy =
      this.shotsFired > 0 ? Math.min(100, Math.round((this.shotsHit / this.shotsFired) * 100)) : 0;
    this.emitHud();
    this.callbacks.onGameOver({
      waveReached: this.wave,
      score: this.score,
      kills: this.kills,
      headshots: this.headshots,
      accuracy,
      scrapCollected: this.scrapCollectedTotal,
      turretsDeployed: this.turretsDeployedTotal,
      clearedNoDamageWave: this.anyNoDamageWave,
      durationSec: Math.round(this.elapsedSec),
    });
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (!this.paused && !this.gameOverTriggered) {
      this.updatePlayer(dt);
      this.updateGrenades(dt);
      if (this.config.mode === 'solo') {
        this.updateSoloSimulation(dt);
      } else {
        this.sendNetworkState(dt);
      }
      this.checkLocalPickups();
    }

    this.syncVisualEntities(dt, now * 0.001);
    this.updateFX(dt);

    this.renderer.render(this.scene, this.camera);

    this.hudEmitTimer += dt;
    if (this.hudEmitTimer >= 0.08) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updatePlayer(dt: number): void {
    this.elapsedSec += dt;

    if (this.hp <= 0) return;

    // Keyboard camera turn fallback for accessibility / non-pointer-lock environments
    if (this.keys.has('ArrowLeft')) this.yaw += 2.2 * dt;
    if (this.keys.has('ArrowRight')) this.yaw -= 2.2 * dt;
    if (this.keys.has('ArrowUp')) this.pitch = Math.min(1.35, this.pitch + 1.5 * dt);
    if (this.keys.has('ArrowDown')) this.pitch = Math.max(-1.35, this.pitch - 1.5 * dt);

    // Reload timer
    if (this.isReloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.isReloading = false;
        const def = WEAPONS[this.activeWeapon];
        const needed = def.magSize - this.magAmmo[this.activeWeapon];
        const taken = Math.min(needed, this.reserveAmmo[this.activeWeapon]);
        this.magAmmo[this.activeWeapon] += taken;
        this.reserveAmmo[this.activeWeapon] -= taken;
      }
    }

    // Automatic weapon fire while mouse held
    if (this.mouseDown && WEAPONS[this.activeWeapon].automatic) {
      this.tryFireWeapon();
    }

    // Movement vector relative to camera yaw
    let fwd = 0;
    let strafe = 0;
    if (this.keys.has('KeyW')) fwd += 1;
    if (this.keys.has('KeyS')) fwd -= 1;
    if (this.keys.has('KeyD')) strafe += 1;
    if (this.keys.has('KeyA')) strafe -= 1;

    const moving = fwd !== 0 || strafe !== 0;
    const wantSprint = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && moving;
    let speed = 6.6;
    if (wantSprint && this.stamina > 5) {
      speed = 9.8;
      this.stamina = Math.max(0, this.stamina - 28 * dt);
    } else {
      this.stamina = Math.min(100, this.stamina + 18 * dt);
    }

    if (moving) {
      const len = Math.hypot(fwd, strafe);
      const nf = fwd / len;
      const ns = strafe / len;
      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);
      const vx = (-sinY * nf + cosY * ns) * speed;
      const vz = (-cosY * nf - sinY * ns) * speed;
      this.playerPos.x += vx * dt;
      this.playerPos.z += vz * dt;
      resolveCircleObstacles(this.playerPos, 0.55);
      this.walkBobPhase += dt * (wantSprint ? 13 : 9);
    }

    // Gravity / Jump
    if (!this.grounded) {
      this.velocityY -= 18 * dt;
      this.playerPos.y += this.velocityY * dt;
      if (this.playerPos.y <= 0) {
        this.playerPos.y = 0;
        this.velocityY = 0;
        this.grounded = true;
      }
    }

    // Apply camera transform
    const bobY = moving && this.grounded ? Math.sin(this.walkBobPhase) * 0.045 : 0;
    this.camera.position.set(this.playerPos.x, 1.72 + this.playerPos.y + bobY, this.playerPos.z);
    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);

    // Viewmodel spring recoil & reload tilt
    this.recoilOffset = THREE.MathUtils.damp(this.recoilOffset, 0, 18, dt);
    const bobX = moving ? Math.cos(this.walkBobPhase * 0.5) * 0.012 : 0;
    const reloadDip = this.isReloading ? -0.14 : 0;
    this.viewmodelAnchor.position.set(
      0.24 + bobX,
      -0.22 + reloadDip + Math.abs(bobY) * 0.35,
      -0.42 + this.recoilOffset,
    );
    this.viewmodelAnchor.rotation.set(
      this.isReloading ? -0.45 : this.recoilOffset * 1.4,
      0,
      0,
    );

    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleLight.intensity = 0;
        const vm = this.viewmodelWeapons.get(this.activeWeapon);
        if (vm) vm.muzzleFlash.visible = false;
      }
    }

    if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    if (this.hitMarkerTimer > 0) {
      this.hitMarkerTimer -= dt;
      if (this.hitMarkerTimer <= 0) this.hitMarker = 'none';
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerText = null;
    }
  }

  private updateGrenades(dt: number): void {
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= dt;
      g.vy -= 16 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.z += g.vz * dt;

      if (g.y < 0.16) {
        g.y = 0.16;
        g.vy = -g.vy * 0.38;
        g.vx *= 0.65;
        g.vz *= 0.65;
      }
      resolveCircleObstacles(g, 0.25);
      g.mesh.position.set(g.x, g.y, g.z);
      g.mesh.rotation.x += dt * 8;

      if (g.fuse <= 0) {
        this.scene.remove(g.mesh);
        g.mesh.geometry.dispose();
        (g.mesh.material as THREE.Material).dispose();
        this.grenades.splice(i, 1);

        if (this.config.mode === 'coop' && this.config.ws?.readyState === WebSocket.OPEN) {
          this.config.ws.send(
            JSON.stringify({ type: 'throw_grenade', x: g.x, y: g.y, z: g.z }),
          );
        } else {
          this.spawnExplosionVisual(g.x, g.y, g.z);
          this.audio.playExplosion();
          const blastRadius = 7.0;
          for (const z of this.simZombies) {
            if (z.hp <= 0) continue;
            const d = Math.hypot(z.x - g.x, z.z - g.z);
            if (d <= blastRadius) {
              const falloff = 1 - d / blastRadius;
              z.hp -= Math.round(240 * (0.45 + 0.55 * falloff));
              z.hitFlash = 1.0;
              z.staggerTimer = 0.35;
              z.state = 'stagger';
              if (z.hp <= 0) {
                this.kills += 1;
                this.score += z.scoreValue;
                handleZombieDeath(
                  z,
                  this.config.playerUid,
                  this.simPickups,
                  (pr) => this.nextId(pr),
                );
              }
            }
          }
        }
      }
    }
  }

  private updateSoloSimulation(dt: number): void {
    if (this.waveState === 'countdown') {
      this.waveTimerSec -= dt;
      if (this.waveTimerSec <= 0) {
        this.waveState = 'active';
        const cfg = getWaveConfig(this.wave, this.config.difficulty);
        this.zombiesToSpawn = cfg.totalZombies;
        this.spawnTimer = 0.4;
        spawnWaveSupplyBeacons(this.simPickups, (p) => this.nextId(p));
        this.audio.playWaveHorn();
        this.showBanner(`WAVE ${this.wave} — ${cfg.totalZombies} HOSTILES INBOUND`, 2.8);
      }
      return;
    }

    if (this.waveState !== 'active') return;

    const cfg = getWaveConfig(this.wave, this.config.difficulty);
    if (this.zombiesToSpawn > 0 && this.simZombies.length < cfg.maxConcurrent) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = cfg.spawnIntervalSec;
        const zType = chooseZombieType(this.wave);
        this.simZombies.push(
          createSimZombie(
            this.nextId('zom'),
            zType,
            this.wave,
            this.config.difficulty,
          ),
        );
        this.zombiesToSpawn -= 1;
      }
    }

    const soloPlayer: PlayerSnapshot = {
      uid: this.config.playerUid,
      name: this.config.playerName,
      x: this.playerPos.x,
      y: this.playerPos.y,
      z: this.playerPos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      hp: this.hp,
      maxHp: this.maxHp,
      weaponId: this.activeWeapon,
      alive: this.hp > 0,
      kills: this.kills,
      headshots: this.headshots,
      score: this.score,
      isShooting: this.mouseDown,
    };

    const events = stepZombieSimulation(
      dt,
      [soloPlayer],
      this.simZombies,
      this.simTurrets,
      this.simProjectiles,
      this.simPickups,
      (p) => this.nextId(p),
    );

    for (let i = this.simZombies.length - 1; i >= 0; i--) {
      if (this.simZombies[i].hp <= 0) {
        this.simZombies.splice(i, 1);
      }
    }

    for (const ev of events) {
      if (ev.type === 'player_damaged') {
        this.hp = Math.max(0, this.hp - (ev.amount || 12));
        this.damageFlash = 0.9;
        this.waveTookDamage = true;
        this.audio.playDamage();
        if (this.hp <= 0) {
          this.triggerGameOver();
          return;
        }
      } else if (ev.type === 'turret_shot') {
        this.audio.playTurretShot();
      } else if (ev.type === 'zombie_killed') {
        this.kills += 1;
        this.score += ev.amount || 100;
      }
    }

    if (this.zombiesToSpawn === 0 && this.simZombies.length === 0) {
      const noDmg = !this.waveTookDamage;
      if (noDmg) this.anyNoDamageWave = true;
      this.callbacks.onWaveCleared?.(this.wave, noDmg);
      this.showBanner(`WAVE ${this.wave} CLEARED (+50 BONUS SCRAP)`, 3.0);
      this.scrap += 50;
      this.scrapCollectedTotal += 50;
      this.hp = Math.min(this.maxHp, this.hp + 20);
      this.wave += 1;
      this.waveTookDamage = false;
      this.waveState = 'countdown';
      this.waveTimerSec = 5.0;
    }
  }

  private checkLocalPickups(): void {
    if (this.hp <= 0) return;
    for (let i = this.simPickups.length - 1; i >= 0; i--) {
      const pk = this.simPickups[i];
      if (Math.hypot(pk.x - this.playerPos.x, pk.z - this.playerPos.z) <= 1.85) {
        if (this.config.mode === 'coop' && this.config.ws?.readyState === WebSocket.OPEN) {
          this.config.ws.send(JSON.stringify({ type: 'pickup_claim', pickupId: pk.id }));
          this.simPickups.splice(i, 1);
        } else {
          this.simPickups.splice(i, 1);
          this.applyPickupGranted(pk.type, pk.amount);
        }
      }
    }
  }

  private sendNetworkState(dt: number): void {
    this.netSyncTimer += dt;
    if (this.netSyncTimer < 0.05) return;
    this.netSyncTimer = 0;

    if (this.config.ws?.readyState === WebSocket.OPEN) {
      this.config.ws.send(
        JSON.stringify({
          type: 'player_state',
          x: Number(this.playerPos.x.toFixed(2)),
          y: Number(this.playerPos.y.toFixed(2)),
          z: Number(this.playerPos.z.toFixed(2)),
          yaw: Number(this.yaw.toFixed(3)),
          pitch: Number(this.pitch.toFixed(3)),
          weaponId: this.activeWeapon,
          isShooting: this.mouseDown,
        }),
      );
    }
  }

  private syncVisualEntities(dt: number, elapsed: number): void {
    // 1. Zombies
    const activeZIds = new Set<string>();
    for (const z of this.simZombies) {
      if (z.hp <= 0) continue;
      activeZIds.add(z.id);
      let rig = this.zombieVisuals.get(z.id);
      if (!rig) {
        rig = createZombieRig(z.type, this.contactShadowMat);
        rig.group.position.set(z.x, 0, z.z);
        this.scene.add(rig.group);
        this.zombieVisuals.set(z.id, rig);
      }
      // Smooth interpolation for network updates, instant in solo
      const dampRate = this.config.mode === 'coop' ? 16 : 30;
      rig.group.position.x = THREE.MathUtils.damp(rig.group.position.x, z.x, dampRate, dt);
      rig.group.position.z = THREE.MathUtils.damp(rig.group.position.z, z.z, dampRate, dt);
      rig.group.rotation.y = z.yaw;

      // Procedural gait animation
      const strideSpeed = z.type === 'runner' ? 11 : z.type === 'brute' ? 5.5 : 7.5;
      const swing = Math.sin(elapsed * strideSpeed + z.x) * 0.55;
      rig.leftLeg.rotation.x = swing;
      rig.rightLeg.rotation.x = -swing;
      rig.leftArm.rotation.x = z.state === 'attack' ? -1.3 + Math.sin(elapsed * 16) * 0.5 : -0.25 + swing * 0.25;
      rig.rightArm.rotation.x = z.state === 'attack' ? -1.3 - Math.sin(elapsed * 16) * 0.5 : -0.25 - swing * 0.25;

      // Hit flash feedback
      if (z.hitFlash > 0.05) {
        rig.bodyMat.emissive.setHex(0xffffff);
        rig.bodyMat.emissiveIntensity = z.hitFlash * 0.65;
      } else {
        rig.bodyMat.emissiveIntensity = 0;
      }

      // Health bar
      const ratio = Math.max(0, Math.min(1, z.hp / z.maxHp));
      rig.hpBarBg.visible = ratio < 0.99;
      if (rig.hpBarBg.visible) {
        rig.hpBarBg.lookAt(this.camera.position);
        rig.hpBarFill.scale.x = Math.max(0.01, ratio);
      }
    }

    for (const [id, rig] of this.zombieVisuals.entries()) {
      if (!activeZIds.has(id)) {
        this.scene.remove(rig.group);
        this.zombieVisuals.delete(id);
      }
    }

    // 2. Pickups
    const activePIds = new Set<string>();
    for (const pk of this.simPickups) {
      activePIds.add(pk.id);
      let mesh = this.pickupVisuals.get(pk.id);
      if (!mesh) {
        mesh = createPickupMesh(pk.type);
        mesh.position.set(pk.x, 0, pk.z);
        this.scene.add(mesh);
        this.pickupVisuals.set(pk.id, mesh);
      }
      mesh.children[0].rotation.y = elapsed * 2.2;
      mesh.children[0].position.y = 0.4 + Math.sin(elapsed * 3.5) * 0.1;
    }
    for (const [id, m] of this.pickupVisuals.entries()) {
      if (!activePIds.has(id)) {
        this.scene.remove(m);
        this.pickupVisuals.delete(id);
      }
    }

    // 3. Auto-Turrets
    const activeTIds = new Set<string>();
    for (const t of this.simTurrets) {
      activeTIds.add(t.id);
      let vis = this.turretVisuals.get(t.id);
      if (!vis) {
        vis = createTurretMesh(this.contactShadowMat);
        vis.group.position.set(t.x, 0, t.z);
        this.scene.add(vis.group);
        this.turretVisuals.set(t.id, vis);
      }
      vis.head.rotation.y = t.yaw;
    }
    for (const [id, vis] of this.turretVisuals.entries()) {
      if (!activeTIds.has(id)) {
        this.scene.remove(vis.group);
        this.turretVisuals.delete(id);
      }
    }

    // 4. Spitter Acid Projectiles
    const activePrIds = new Set<string>();
    for (const pr of this.simProjectiles) {
      activePrIds.add(pr.id);
      let mesh = this.projectileVisuals.get(pr.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.18, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0x4ade80 }),
        );
        this.scene.add(mesh);
        this.projectileVisuals.set(pr.id, mesh);
      }
      mesh.position.set(pr.x, pr.y, pr.z);
    }
    for (const [id, m] of this.projectileVisuals.entries()) {
      if (!activePrIds.has(id)) {
        this.scene.remove(m);
        this.projectileVisuals.delete(id);
      }
    }

    // 5. Remote Co-op Teammates
    const activePlIds = new Set<string>();
    for (const rp of this.remotePlayers) {
      activePlIds.add(rp.uid);
      let mesh = this.remotePlayerVisuals.get(rp.uid);
      if (!mesh) {
        mesh = createSurvivorMesh(rp.name, this.contactShadowMat);
        mesh.position.set(rp.x, rp.y, rp.z);
        this.scene.add(mesh);
        this.remotePlayerVisuals.set(rp.uid, mesh);
      }
      mesh.visible = rp.alive;
      mesh.position.x = THREE.MathUtils.damp(mesh.position.x, rp.x, 14, dt);
      mesh.position.y = THREE.MathUtils.damp(mesh.position.y, rp.y, 14, dt);
      mesh.position.z = THREE.MathUtils.damp(mesh.position.z, rp.z, 14, dt);
      mesh.rotation.y = rp.yaw + Math.PI;
    }
    for (const [id, m] of this.remotePlayerVisuals.entries()) {
      if (!activePlIds.has(id)) {
        this.scene.remove(m);
        this.remotePlayerVisuals.delete(id);
      }
    }
  }

  private updateFX(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.ttl -= dt;
      if (tr.ttl <= 0) {
        this.scene.remove(tr.line);
        tr.line.geometry.dispose();
        (tr.line.material as THREE.Material).dispose();
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.ttl -= dt;
      pt.vy -= 12 * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y += pt.vy * dt;
      pt.mesh.position.z += pt.vz * dt;
      if (pt.ttl <= 0) {
        this.scene.remove(pt.mesh);
        pt.mesh.geometry.dispose();
        (pt.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
      }
    }
  }

  private emitHud(): void {
    const def = WEAPONS[this.activeWeapon];
    const reloadDuration = def.reloadMs / 1000;
    const reloadProgress = this.isReloading
      ? Math.max(0, Math.min(1, 1 - this.reloadTimer / reloadDuration))
      : 0;

    const myTurrets = this.simTurrets.filter(
      (t) => t.ownerUid === this.config.playerUid,
    ).length;

    const localSnapshot: PlayerSnapshot = {
      uid: this.config.playerUid,
      name: this.config.playerName,
      x: this.playerPos.x,
      y: this.playerPos.y,
      z: this.playerPos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      hp: this.hp,
      maxHp: this.maxHp,
      weaponId: this.activeWeapon,
      alive: this.hp > 0,
      kills: this.kills,
      headshots: this.headshots,
      score: this.score,
      isShooting: this.mouseDown,
    };

    this.callbacks.onHudUpdate({
      mode: this.config.mode,
      difficulty: this.config.difficulty,
      wave: this.wave,
      waveState: this.waveState,
      waveTimerSec: Math.max(0, Number(this.waveTimerSec.toFixed(1))),
      zombiesRemaining:
        this.config.mode === 'solo'
          ? this.zombiesToSpawn + this.simZombies.length
          : this.networkZombiesRemaining,
      zombiesAlive: this.simZombies.length,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      stamina: Math.round(this.stamina),
      scrap: this.scrap,
      medkits: this.medkits,
      grenades: this.grenadesCount,
      score: this.score,
      kills: this.kills,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      activeWeapon: this.activeWeapon,
      unlockedWeapons: Array.from(this.unlockedWeapons),
      magAmmo: { ...this.magAmmo },
      reserveAmmo: { ...this.reserveAmmo },
      isReloading: this.isReloading,
      reloadProgress,
      turretCount: myTurrets,
      maxTurrets: 2,
      pointerLocked: this.pointerLocked,
      damageFlash: this.damageFlash,
      hitMarker: this.hitMarker,
      bannerText: this.bannerText,
      players: [localSnapshot, ...this.remotePlayers],
      elapsedSec: Math.round(this.elapsedSec),
      waveTookDamage: this.waveTookDamage,
      turretsDeployedTotal: this.turretsDeployedTotal,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.unbindEvents();
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }

    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
