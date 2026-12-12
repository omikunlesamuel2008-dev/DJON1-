import * as THREE from 'three';
import type { MapObstacle } from '../shared/mapData.ts';
import type { PickupType, WeaponId, ZombieType } from '../shared/types.ts';

export function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function createAsphaltTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#222730';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle asphalt aggregate noise
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 25 + Math.floor(Math.random() * 26);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Concrete slab grid seams
  ctx.strokeStyle = 'rgba(10, 12, 16, 0.55)';
  ctx.lineWidth = 3;
  for (let g = 0; g <= 512; g += 128) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(512, g);
    ctx.stroke();
  }

  // Subtle weathered cracks
  ctx.strokeStyle = 'rgba(12, 14, 18, 0.45)';
  ctx.lineWidth = 1.5;
  for (let c = 0; c < 8; c++) {
    let cx = Math.random() * 512;
    let cy = Math.random() * 512;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (Math.random() - 0.5) * 40;
      cy += (Math.random() - 0.5) * 40;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createCorrugatedTexture(
  baseHex: string,
  stripeHex: string,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(x, 0, 6, 256);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x + 6, 0, 3, 256);
  }

  // Hazard band
  ctx.fillStyle = stripeHex;
  ctx.fillRect(0, 198, 256, 18);

  // Grime speckles
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = 'rgba(10,10,12,0.18)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createConcreteTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#525963';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 2500; i++) {
    const shade = 65 + Math.floor(Math.random() * 35);
    ctx.fillStyle = `rgb(${shade},${shade + 3},${shade + 6})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }

  // Formwork tie holes
  ctx.fillStyle = '#2d333b';
  for (let y = 32; y < 256; y += 64) {
    for (let x = 32; x < 256; x += 64) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface AssetPalette {
  concreteMat: THREE.MeshStandardMaterial;
  darkSteelMat: THREE.MeshStandardMaterial;
  rustedIronMat: THREE.MeshStandardMaterial;
  hazardYellowMat: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  containerMats: Record<'container_red' | 'container_olive' | 'container_amber', THREE.MeshStandardMaterial>;
}

export function createAssetPalette(maxAnisotropy: number): AssetPalette {
  const concreteTex = createConcreteTexture(maxAnisotropy);
  const redTex = createCorrugatedTexture('#6e2724', '#d97706', maxAnisotropy);
  const oliveTex = createCorrugatedTexture('#364433', '#94a3b8', maxAnisotropy);
  const amberTex = createCorrugatedTexture('#85581d', '#1e293b', maxAnisotropy);
  const shadowTex = createContactShadowTexture();

  return {
    concreteMat: new THREE.MeshStandardMaterial({
      map: concreteTex,
      roughness: 0.9,
      metalness: 0.05,
    }),
    darkSteelMat: new THREE.MeshStandardMaterial({
      color: 0x262c36,
      roughness: 0.38,
      metalness: 0.82,
    }),
    rustedIronMat: new THREE.MeshStandardMaterial({
      color: 0x4b3830,
      roughness: 0.72,
      metalness: 0.48,
    }),
    hazardYellowMat: new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.45,
      metalness: 0.15,
    }),
    woodMat: new THREE.MeshStandardMaterial({
      color: 0x6b4c30,
      roughness: 0.85,
      metalness: 0.04,
    }),
    contactShadowMat: new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    }),
    containerMats: {
      container_red: new THREE.MeshStandardMaterial({
        map: redTex,
        roughness: 0.62,
        metalness: 0.35,
      }),
      container_olive: new THREE.MeshStandardMaterial({
        map: oliveTex,
        roughness: 0.64,
        metalness: 0.32,
      }),
      container_amber: new THREE.MeshStandardMaterial({
        map: amberTex,
        roughness: 0.6,
        metalness: 0.38,
      }),
    },
  };
}

// Composite 3-12 part procedural obstacle structures with bottom-center pivot (y = 0)
export function buildObstacleModel(
  ob: MapObstacle,
  palette: AssetPalette,
  enableShadows: boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.position.set(ob.x, 0, ob.z);

  const shadowDisc = (w: number, d: number) => {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.15, d * 1.15), palette.contactShadowMat);
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = 0.02;
    return plane;
  };

  const applyShadow = (mesh: THREE.Object3D) => {
    if (enableShadows) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  };

  if (
    ob.kind === 'container_red' ||
    ob.kind === 'container_olive' ||
    ob.kind === 'container_amber'
  ) {
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w - 0.16, ob.h - 0.15, ob.d - 0.16),
      palette.containerMats[ob.kind],
    );
    hull.position.y = ob.h * 0.5;
    applyShadow(hull);
    group.add(hull);

    // Corner steel frame posts + top/bottom rails (secondary & accent silhouette)
    const postGeo = new THREE.BoxGeometry(0.24, ob.h, 0.24);
    const sx = ob.w * 0.5 - 0.12;
    const sz = ob.d * 0.5 - 0.12;
    for (const px of [-sx, sx]) {
      for (const pz of [-sz, sz]) {
        const post = new THREE.Mesh(postGeo, palette.darkSteelMat);
        post.position.set(px, ob.h * 0.5, pz);
        applyShadow(post);
        group.add(post);
      }
    }

    const roofRib = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.85, 0.14, ob.d * 0.85),
      palette.rustedIronMat,
    );
    roofRib.position.y = ob.h - 0.04;
    group.add(roofRib);
    group.add(shadowDisc(ob.w, ob.d));
  } else if (ob.kind === 'bunker') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w, ob.h * 0.85, ob.d),
      palette.concreteMat,
    );
    base.position.y = ob.h * 0.425;
    applyShadow(base);
    group.add(base);

    const roofCap = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w + 0.35, 0.45, ob.d + 0.35),
      palette.concreteMat,
    );
    roofCap.position.y = ob.h - 0.22;
    applyShadow(roofCap);
    group.add(roofCap);

    // Armored steel blast door + vent unit
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 2.2, 0.22),
      palette.darkSteelMat,
    );
    door.position.set(0, 1.1, ob.d * 0.5 + 0.04);
    group.add(door);

    const slit = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.65, 0.28, ob.d + 0.12),
      palette.darkSteelMat,
    );
    slit.position.y = ob.h * 0.72;
    group.add(slit);

    const vent = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.42, 0.55, 8),
      palette.rustedIronMat,
    );
    vent.position.set(ob.w * 0.2, ob.h + 0.25, -ob.d * 0.2);
    group.add(vent);
    group.add(shadowDisc(ob.w, ob.d));
  } else if (ob.kind === 'silo') {
    const radius = ob.w * 0.46;
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.08, radius * 1.15, 0.45, 16),
      palette.concreteMat,
    );
    plinth.position.y = 0.225;
    applyShadow(plinth);
    group.add(plinth);

    const tank = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, ob.h - 1.0, 20),
      palette.rustedIronMat,
    );
    tank.position.y = (ob.h - 1.0) * 0.5 + 0.45;
    applyShadow(tank);
    group.add(tank);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.03, radius * 1.03, 0.35, 20),
      palette.hazardYellowMat,
    );
    collar.position.y = ob.h * 0.68;
    group.add(collar);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      palette.darkSteelMat,
    );
    dome.position.y = ob.h - 0.55;
    group.add(dome);
    group.add(shadowDisc(ob.w, ob.d));
  } else if (ob.kind === 'tower') {
    const legGeo = new THREE.BoxGeometry(0.28, 4.4, 0.28);
    const sx = ob.w * 0.42;
    const sz = ob.d * 0.42;
    for (const lx of [-sx, sx]) {
      for (const lz of [-sz, sz]) {
        const leg = new THREE.Mesh(legGeo, palette.darkSteelMat);
        leg.position.set(lx, 2.2, lz);
        applyShadow(leg);
        group.add(leg);
      }
    }

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w, 0.3, ob.d),
      palette.rustedIronMat,
    );
    deck.position.y = 4.4;
    applyShadow(deck);
    group.add(deck);

    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.78, 2.1, ob.d * 0.78),
      palette.concreteMat,
    );
    cabin.position.y = 5.6;
    applyShadow(cabin);
    group.add(cabin);

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(ob.w * 0.72, 1.0, 4),
      palette.darkSteelMat,
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 7.15;
    group.add(roof);

    // Sodium floodlight emitter accent
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb74d });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 0.4), lampMat);
    lamp.position.set(0, 6.4, ob.d * 0.44);
    group.add(lamp);
    group.add(shadowDisc(ob.w, ob.d));
  } else if (ob.kind === 'barricade') {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w, ob.h, ob.d),
      palette.concreteMat,
    );
    body.position.y = ob.h * 0.5;
    applyShadow(body);
    group.add(body);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.96, 0.18, ob.d + 0.04),
      palette.hazardYellowMat,
    );
    stripe.position.y = ob.h - 0.22;
    group.add(stripe);

    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.9, 0.14, ob.d * 0.4),
      palette.darkSteelMat,
    );
    rail.position.y = ob.h + 0.07;
    group.add(rail);
  } else {
    // crate_stack
    const lower = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w, ob.h * 0.58, ob.d),
      palette.woodMat,
    );
    lower.position.y = ob.h * 0.29;
    applyShadow(lower);
    group.add(lower);

    const upper = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.68, ob.h * 0.45, ob.d * 0.68),
      palette.rustedIronMat,
    );
    upper.position.set(0.15, ob.h * 0.78, -0.1);
    upper.rotation.y = 0.24;
    applyShadow(upper);
    group.add(upper);

    const latch = new THREE.Mesh(
      new THREE.BoxGeometry(ob.w * 0.72, 0.12, ob.d * 0.72),
      palette.hazardYellowMat,
    );
    latch.position.set(0.15, ob.h * 0.62, -0.1);
    latch.rotation.y = 0.24;
    group.add(latch);
    group.add(shadowDisc(ob.w, ob.d));
  }

  return group;
}

export interface ZombieRig {
  group: THREE.Group;
  head: THREE.Mesh;
  torso: THREE.Mesh;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  hpBarBg: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  hitMeshes: THREE.Object3D[];
}

export function createZombieRig(type: ZombieType, contactShadowMat: THREE.MeshBasicMaterial): ZombieRig {
  const group = new THREE.Group();

  let scale = 1.0;
  let skinColor = 0x5c7258;
  let clothColor = 0x2c333d;
  let eyeColor = 0xf59e0b;

  if (type === 'runner') {
    scale = 0.94;
    skinColor = 0x7c3d3d;
    clothColor = 0x1f242c;
    eyeColor = 0xff3b30;
  } else if (type === 'brute') {
    scale = 1.38;
    skinColor = 0x454f45;
    clothColor = 0x252c36;
    eyeColor = 0xff6b00;
  } else if (type === 'spitter') {
    scale = 1.02;
    skinColor = 0x3b6345;
    clothColor = 0x1c2824;
    eyeColor = 0x22c55e;
  }

  const bodyMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.78,
    metalness: 0.05,
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: clothColor,
    roughness: 0.88,
    metalness: 0.12,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor });

  // Torso
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.56 * scale, 0.72 * scale, 0.32 * scale),
    clothMat,
  );
  torso.position.y = 1.08 * scale;
  torso.castShadow = true;
  group.add(torso);

  // Brute armor plates or Spitter bio sacs
  if (type === 'brute') {
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x3f4752,
      roughness: 0.35,
      metalness: 0.8,
    });
    const chestPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.64 * scale, 0.45 * scale, 0.38 * scale),
      armorMat,
    );
    chestPlate.position.y = 1.15 * scale;
    group.add(chestPlate);
  } else if (type === 'spitter') {
    const sacMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 0.9,
      roughness: 0.3,
    });
    const sac = new THREE.Mesh(new THREE.SphereGeometry(0.22 * scale, 10, 10), sacMat);
    sac.position.set(0, 1.15 * scale, -0.18 * scale);
    group.add(sac);
  }

  // Head (tagged for headshot raycasting)
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.36 * scale, 0.36 * scale, 0.36 * scale),
    bodyMat,
  );
  head.position.y = 1.66 * scale;
  head.userData.isHead = true;
  head.castShadow = true;
  group.add(head);

  // Glowing eyes on front (+Z)
  const eyeGeo = new THREE.BoxGeometry(0.07 * scale, 0.05 * scale, 0.04 * scale);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.08 * scale, 0.04 * scale, 0.18 * scale);
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.08 * scale, 0.04 * scale, 0.18 * scale);
  head.add(leftEye, rightEye);

  // Articulated Arms
  const makeArm = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.38 * scale, 1.35 * scale, 0);
    const armMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.16 * scale, 0.62 * scale, 0.16 * scale),
      bodyMat,
    );
    armMesh.position.set(0, -0.24 * scale, 0.12 * scale);
    armMesh.rotation.x = -Math.PI * 0.38;
    pivot.add(armMesh);
    group.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // Articulated Legs
  const makeLeg = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.15 * scale, 0.72 * scale, 0);
    const legMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.2 * scale, 0.72 * scale, 0.22 * scale),
      clothMat,
    );
    legMesh.position.y = -0.36 * scale;
    pivot.add(legMesh);
    group.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Contact shadow disc
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15 * scale, 1.15 * scale),
    contactShadowMat,
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  group.add(shadow);

  // World-space floating HP bar (hidden when full HP)
  const hpBarBg = new THREE.Mesh(
    new THREE.PlaneGeometry(0.85 * scale, 0.09),
    new THREE.MeshBasicMaterial({ color: 0x0f172a, side: THREE.DoubleSide }),
  );
  hpBarBg.position.y = 2.08 * scale;
  hpBarBg.visible = false;
  group.add(hpBarBg);

  const hpBarFill = new THREE.Mesh(
    new THREE.PlaneGeometry(0.81 * scale, 0.06),
    new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide }),
  );
  hpBarFill.position.z = 0.01;
  hpBarBg.add(hpBarFill);

  const hitMeshes: THREE.Object3D[] = [head, torso, leftArm, rightArm, leftLeg, rightLeg];

  return {
    group,
    head,
    torso,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    bodyMat,
    hpBarBg,
    hpBarFill,
    hitMeshes,
  };
}

export function createSurvivorMesh(
  name: string,
  contactShadowMat: THREE.MeshBasicMaterial,
): THREE.Group {
  const group = new THREE.Group();

  const vestMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.6,
    metalness: 0.25,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.4,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.55,
    roughness: 0.2,
    metalness: 0.7,
  });

  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.78, 0.28), helmetMat);
  legs.position.y = 0.39;
  group.add(legs);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.34), vestMat);
  torso.position.y = 1.12;
  group.add(torso);

  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.46, 0.22), helmetMat);
  backpack.position.set(0, 1.14, -0.26);
  group.add(backpack);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), helmetMat);
  head.position.y = 1.68;
  group.add(head);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.06), visorMat);
  visor.position.set(0, 1.69, 0.18);
  group.add(visor);

  const gun = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.12, 0.65),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.85 }),
  );
  gun.position.set(0.32, 1.18, 0.32);
  group.add(gun);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), contactShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  group.add(shadow);

  // Nameplate sprite
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(9, 11, 15, 0.75)';
  ctx.fillRect(0, 4, 256, 40);
  ctx.font = 'bold 22px sans-serif';
  ctx.fillStyle = '#38bdf8';
  ctx.textAlign = 'center';
  ctx.fillText(name.slice(0, 16), 128, 32);
  const labelTex = new THREE.CanvasTexture(canvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true }));
  sprite.position.y = 2.25;
  sprite.scale.set(1.6, 0.3, 1);
  group.add(sprite);

  return group;
}

export function createViewmodelWeapon(weaponId: WeaponId): {
  root: THREE.Group;
  muzzleFlash: THREE.Mesh;
} {
  const root = new THREE.Group();

  const gunMetal = new THREE.MeshStandardMaterial({
    color: 0x1e242d,
    roughness: 0.28,
    metalness: 0.88,
  });
  const polymer = new THREE.MeshStandardMaterial({
    color: 0x11151b,
    roughness: 0.78,
    metalness: 0.12,
  });
  const accent = new THREE.MeshStandardMaterial({
    color: weaponId === 'marksman' ? 0xd97706 : weaponId === 'shotgun' ? 0x7c2d12 : 0x334155,
    roughness: 0.42,
    metalness: 0.55,
  });

  // Grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.14, 0.075), polymer);
  grip.position.set(0, -0.08, 0.08);
  grip.rotation.x = 0.22;
  root.add(grip);

  // Receiver
  const recLen = weaponId === 'pistol' ? 0.22 : weaponId === 'shotgun' ? 0.46 : 0.42;
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.085, recLen), gunMetal);
  receiver.position.set(0, 0, -recLen * 0.35);
  root.add(receiver);

  // Barrel
  const barrelLen =
    weaponId === 'pistol' ? 0.14 : weaponId === 'marksman' ? 0.44 : weaponId === 'shotgun' ? 0.38 : 0.3;
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.018, barrelLen, 10),
    gunMetal,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.015, -recLen * 0.72 - barrelLen * 0.4);
  root.add(barrel);

  // Weapon-specific secondary silhouette parts
  if (weaponId === 'rifle' || weaponId === 'marksman') {
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.16, 0.07), accent);
    mag.position.set(0, -0.1, -0.1);
    mag.rotation.x = -0.15;
    root.add(mag);

    const optic = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, weaponId === 'marksman' ? 0.22 : 0.12, 12),
      accent,
    );
    optic.rotation.x = Math.PI / 2;
    optic.position.set(0, 0.072, -0.12);
    root.add(optic);
  } else if (weaponId === 'shotgun') {
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.065, 0.18), accent);
    pump.position.set(0, -0.025, -0.35);
    root.add(pump);
  }

  // Muzzle flash star
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.9,
  });
  const muzzleFlash = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), flashMat);
  muzzleFlash.position.set(0, 0.015, -recLen * 0.72 - barrelLen * 0.85);
  muzzleFlash.visible = false;
  root.add(muzzleFlash);

  return { root, muzzleFlash };
}

export function createTurretMesh(contactShadowMat: THREE.MeshBasicMaterial): {
  group: THREE.Group;
  head: THREE.Group;
} {
  const group = new THREE.Group();

  const steel = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.35,
    metalness: 0.85,
  });
  const accent = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    roughness: 0.45,
    metalness: 0.25,
  });

  // Tripod legs
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.12), steel);
    leg.position.set(Math.sin(ang) * 0.35, 0.38, Math.cos(ang) * 0.35);
    leg.rotation.z = -Math.sin(ang) * 0.35;
    leg.rotation.x = Math.cos(ang) * 0.35;
    group.add(leg);
  }

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.35, 12), steel);
  pedestal.position.y = 0.72;
  group.add(pedestal);

  const head = new THREE.Group();
  head.position.y = 0.98;
  group.add(head);

  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.3, 0.56), accent);
  head.add(housing);

  const barrelL = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.62, 8), steel);
  barrelL.rotation.x = Math.PI / 2;
  barrelL.position.set(-0.1, 0, 0.45);
  const barrelR = barrelL.clone();
  barrelR.position.x = 0.1;
  head.add(barrelL, barrelR);

  const sensor = new THREE.Mesh(
    new THREE.SphereGeometry(0.07, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
  );
  sensor.position.set(0, 0.18, 0.18);
  head.add(sensor);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), contactShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  group.add(shadow);

  return { group, head };
}

export function createPickupMesh(type: PickupType): THREE.Group {
  const group = new THREE.Group();
  const color =
    type === 'scrap' ? 0xf59e0b : type === 'ammo' ? 0x38bdf8 : 0x22c55e;

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.42, 0.45),
    new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.4,
      roughness: 0.35,
      metalness: 0.55,
    }),
  );
  box.position.y = 0.38;
  group.add(box);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.62, 20),
    new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  group.add(ring);

  return group;
}
