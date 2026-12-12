import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ARENA_HALF_SIZE,
  MAP_OBSTACLES,
  SUPPLY_BEACON_POINTS,
  WORLD_HALF_SIZE,
  ZOMBIE_BREACH_SPAWNS,
} from '../shared/mapData.ts';
import {
  buildObstacleModel,
  createAsphaltTexture,
  createAssetPalette,
  type AssetPalette,
} from './ProceduralAssets.ts';

export interface BuiltWorld {
  palette: AssetPalette;
  obstacleMeshes: THREE.Object3D[];
}

export function buildSector9World(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): BuiltWorld {
  // Atmospheric night-dusk quarantine horizon & fog
  const fogColor = 0x0c1118;
  scene.background = new THREE.Color(fogColor);
  scene.fog = new THREE.FogExp2(fogColor, 0.0165);

  // Mandatory Studio / Sky IBL Reflection via RoomEnvironment
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  pmremGenerator.dispose();

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const palette = createAssetPalette(maxAniso);

  // 3-Point Warm/Cool Lighting Rig
  const hemiLight = new THREE.HemisphereLight(0x7aa2d4, 0x161b24, 0.92);
  hemiLight.position.set(0, 40, 0);
  scene.add(hemiLight);

  const moonKey = new THREE.DirectionalLight(0xdbeafe, 1.55);
  moonKey.position.set(32, 48, -26);
  if (!isSoftwareGl) {
    moonKey.castShadow = true;
    moonKey.shadow.mapSize.width = 2048;
    moonKey.shadow.mapSize.height = 2048;
    moonKey.shadow.camera.near = 5;
    moonKey.shadow.camera.far = 140;
    const d = 48;
    moonKey.shadow.camera.left = -d;
    moonKey.shadow.camera.right = d;
    moonKey.shadow.camera.top = d;
    moonKey.shadow.camera.bottom = -d;
    moonKey.shadow.bias = -0.0005;
    moonKey.shadow.normalBias = 0.02;
  }
  scene.add(moonKey);

  const rimLight = new THREE.DirectionalLight(0xf59e0b, 0.42);
  rimLight.position.set(-38, 24, 38);
  scene.add(rimLight);

  // Warm sodium floodlights at watchtower corners
  const towerPositions = [
    [-32, 7.2, -32],
    [32, 7.2, -32],
    [-32, 7.2, 32],
    [32, 7.2, 32],
  ];
  for (const [lx, ly, lz] of towerPositions) {
    const flood = new THREE.PointLight(0xf59e0b, 22, 42, 1.65);
    flood.position.set(lx, ly, lz);
    scene.add(flood);
  }

  // Extended Outer Ground Terrain (no floating island!)
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD_HALF_SIZE * 2, WORLD_HALF_SIZE * 2),
    new THREE.MeshStandardMaterial({
      color: 0x141a21,
      roughness: 0.95,
      metalness: 0.02,
    }),
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.02;
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  // Compound Asphalt Floor Slab
  const asphaltTex = createAsphaltTexture(maxAniso);
  const compoundFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA_HALF_SIZE * 2, ARENA_HALF_SIZE * 2),
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: 0.85,
      metalness: 0.08,
    }),
  );
  compoundFloor.rotation.x = -Math.PI / 2;
  compoundFloor.position.y = 0;
  compoundFloor.receiveShadow = true;
  scene.add(compoundFloor);

  // Central Helipad / Command Landing Circle Markings (offset Y by 0.02 to avoid Z-fighting)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xd97706,
    transparent: true,
    opacity: 0.48,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const helipadRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.55, 48), ringMat);
  helipadRing.rotation.x = -Math.PI / 2;
  helipadRing.position.y = 0.02;
  scene.add(helipadRing);

  // Supply Beacon Pads
  for (const pt of SUPPLY_BEACON_POINTS) {
    const pad = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.25, 24),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(pt.x, 0.025, pt.z);
    scene.add(pad);
  }

  // Zombie Perimeter Breach Gate Markers
  for (const bp of ZOMBIE_BREACH_SPAWNS) {
    const gateMarker = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 0.5),
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
      }),
    );
    gateMarker.rotation.x = -Math.PI / 2;
    gateMarker.position.set(bp.x, 0.025, bp.z);
    scene.add(gateMarker);
  }

  // Build All Composite Obstacles
  const obstacleMeshes: THREE.Object3D[] = [];
  for (const ob of MAP_OBSTACLES) {
    const model = buildObstacleModel(ob, palette, !isSoftwareGl);
    scene.add(model);
    obstacleMeshes.push(model);
  }

  // Perimeter Concrete Wall & Fence Posts (InstancedMesh for >20 repeated posts)
  const postPositions: [number, number][] = [];
  const step = 4;
  const edge = ARENA_HALF_SIZE + 0.5;
  for (let p = -edge; p <= edge; p += step) {
    postPositions.push([p, -edge], [p, edge], [-edge, p], [edge, p]);
  }
  const postGeo = new THREE.BoxGeometry(0.32, 2.6, 0.32);
  const postInst = new THREE.InstancedMesh(postGeo, palette.darkSteelMat, postPositions.length);
  const dummy = new THREE.Object3D();
  postPositions.forEach(([px, pz], idx) => {
    dummy.position.set(px, 1.3, pz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    postInst.setMatrixAt(idx, dummy.matrix);
  });
  postInst.instanceMatrix.needsUpdate = true;
  postInst.computeBoundingSphere();
  scene.add(postInst);

  // Low perimeter concrete curbing
  const curbMat = palette.concreteMat;
  const curbLen = ARENA_HALF_SIZE * 2 + 1.4;
  const curbs: [number, number, number, number][] = [
    [0, -edge, curbLen, 0.8],
    [0, edge, curbLen, 0.8],
    [-edge, 0, 0.8, curbLen],
    [edge, 0, 0.8, curbLen],
  ];
  for (const [cx, cz, cw, cd] of curbs) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(cw, 1.1, cd), curbMat);
    curb.position.set(cx, 0.55, cz);
    scene.add(curb);
  }

  // Outer Natural Perimeter: Instanced Pine Trees & Rocky Outcrops beyond the compound
  const treeCount = 120;
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.92 });
  const canopyGeo = new THREE.ConeGeometry(2.1, 6.2, 7);
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x1e3528, roughness: 0.88 });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const canopyInst = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);
  const tint = new THREE.Color();

  for (let i = 0; i < treeCount; i++) {
    const angle = (i / treeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.12;
    const dist = ARENA_HALF_SIZE + 8 + Math.random() * 52;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const sc = 0.85 + Math.random() * 0.4;

    dummy.position.set(tx, 1.6 * sc, tz);
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 5.1 * sc, tz);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(i, dummy.matrix);

    tint.setHSL(0.36 + (Math.random() - 0.5) * 0.04, 0.28, 0.14 + Math.random() * 0.08);
    canopyInst.setColorAt(i, tint);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  canopyInst.instanceMatrix.needsUpdate = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  canopyInst.computeBoundingSphere();
  scene.add(trunkInst, canopyInst);

  // Outer Rocky Outcrops
  const rockCount = 48;
  const rockGeo = new THREE.DodecahedronGeometry(2.4, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x2c333c, roughness: 0.94 });
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  for (let i = 0; i < rockCount; i++) {
    const angle = (i / rockCount) * Math.PI * 2 + 0.08;
    const dist = ARENA_HALF_SIZE + 12 + Math.random() * 44;
    dummy.position.set(Math.cos(angle) * dist, 0.8, Math.sin(angle) * dist);
    dummy.rotation.set(Math.random(), Math.random(), Math.random());
    dummy.scale.set(0.8 + Math.random() * 1.1, 0.5 + Math.random() * 0.8, 0.8 + Math.random() * 1.1);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  rockInst.computeBoundingSphere();
  scene.add(rockInst);

  return { palette, obstacleMeshes };
}
