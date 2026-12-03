import * as THREE from 'three';

const LATHE_SEGMENTS = 32;

function makeLathe(points) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, LATHE_SEGMENTS);
  geo.computeVertexNormals();
  return geo;
}

function buildPawnGeometry() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.31, 0.025],
      [0.32, 0.06],
      [0.295, 0.11],
      [0.265, 0.145],
      [0.275, 0.175],
      [0.23, 0.21],
      [0.165, 0.33],
      [0.125, 0.50],
      [0.118, 0.58],
      [0.185, 0.615],
      [0.19, 0.645],
      [0.135, 0.67],
      [0.12, 0.70]
    ])
  );
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.185, 28, 22));
  head.position.y = 0.84;
  group.add(head);

  return group;
}

function buildRookGeometry() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.35, 0.025],
      [0.36, 0.065],
      [0.33, 0.125],
      [0.295, 0.16],
      [0.31, 0.195],
      [0.255, 0.24],
      [0.215, 0.42],
      [0.185, 0.68],
      [0.19, 0.78],
      [0.245, 0.83],
      [0.265, 0.875],
      [0.265, 0.99],
      [0.185, 0.99],
      [0.185, 0.93],
      [0.0, 0.93]
    ])
  );
  group.add(body);

  // 6 carved battlements around the rook crown
  const merlonCount = 6;
  const merlonGeo = new THREE.BoxGeometry(0.115, 0.15, 0.095);
  for (let i = 0; i < merlonCount; i++) {
    const angle = (i / merlonCount) * Math.PI * 2;
    const merlon = new THREE.Mesh(merlonGeo);
    const radius = 0.218;
    merlon.position.set(Math.cos(angle) * radius, 1.055, Math.sin(angle) * radius);
    merlon.rotation.y = -angle + Math.PI / 2;
    group.add(merlon);
  }

  return group;
}

function buildKnightGeometry() {
  const group = new THREE.Group();

  // Classic turned Staunton pedestal base
  const base = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.355, 0.025],
      [0.365, 0.065],
      [0.335, 0.125],
      [0.30, 0.165],
      [0.315, 0.20],
      [0.26, 0.245],
      [0.225, 0.305],
      [0.25, 0.345],
      [0.225, 0.38],
      [0.0, 0.38]
    ])
  );
  group.add(base);

  // Sculpted 3D Staunton horse silhouette in XY, extruded along Z then rotated to face +Z
  const shape = new THREE.Shape();
  shape.moveTo(-0.19, 0.34);
  // Chest sweep up toward throat
  shape.bezierCurveTo(-0.22, 0.48, -0.20, 0.62, -0.14, 0.72);
  // Jawline & underside of muzzle
  shape.bezierCurveTo(-0.18, 0.76, -0.28, 0.76, -0.32, 0.80);
  // Nostril / snout front
  shape.bezierCurveTo(-0.36, 0.84, -0.35, 0.91, -0.30, 0.95);
  // Bridge of nose up to forehead
  shape.bezierCurveTo(-0.22, 1.01, -0.14, 1.09, -0.08, 1.15);
  // Alert pointed ears
  shape.lineTo(-0.06, 1.29);
  shape.bezierCurveTo(-0.01, 1.28, 0.04, 1.21, 0.06, 1.16);
  // Flowing arched neck and mane crest
  shape.bezierCurveTo(0.18, 1.13, 0.27, 1.01, 0.28, 0.84);
  shape.bezierCurveTo(0.29, 0.68, 0.25, 0.50, 0.21, 0.34);
  shape.closePath();

  const extrudeSettings = {
    depth: 0.22,
    bevelEnabled: true,
    bevelSegments: 6,
    steps: 1,
    bevelSize: 0.042,
    bevelThickness: 0.048,
    curveSegments: 20
  };

  const headGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  headGeo.translate(0, 0, -0.11);
  headGeo.computeVertexNormals();

  const horseHead = new THREE.Mesh(headGeo);
  // Rotate so the horse snout (-X in shape) faces +Z (towards opponent)
  horseHead.rotation.y = Math.PI / 2;
  group.add(horseHead);

  // Sculpted mane crest ridge along back of neck
  const maneShape = new THREE.Shape();
  maneShape.moveTo(0.05, 1.14);
  maneShape.bezierCurveTo(0.21, 1.10, 0.30, 0.96, 0.31, 0.79);
  maneShape.bezierCurveTo(0.31, 0.64, 0.27, 0.49, 0.23, 0.36);
  maneShape.lineTo(0.16, 0.36);
  maneShape.bezierCurveTo(0.19, 0.54, 0.21, 0.78, 0.16, 0.98);
  maneShape.closePath();

  const maneGeo = new THREE.ExtrudeGeometry(maneShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: 0.02,
    bevelThickness: 0.02,
    curveSegments: 14
  });
  maneGeo.translate(0, 0, -0.04);
  maneGeo.computeVertexNormals();
  const mane = new THREE.Mesh(maneGeo);
  mane.rotation.y = Math.PI / 2;
  group.add(mane);

  return group;
}

function buildBishopGeometry() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.35, 0.025],
      [0.36, 0.065],
      [0.33, 0.125],
      [0.295, 0.165],
      [0.31, 0.20],
      [0.25, 0.245],
      [0.185, 0.44],
      [0.145, 0.68],
      [0.14, 0.78],
      [0.225, 0.82],
      [0.23, 0.855],
      [0.165, 0.89],
      // Graceful miter bulb
      [0.215, 0.98],
      [0.225, 1.08],
      [0.195, 1.19],
      [0.125, 1.29],
      [0.055, 1.35],
      [0.0, 1.36]
    ])
  );
  group.add(body);

  // Subtle decorative collar band right below miter
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.025, 12, 32));
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.875;
  group.add(collar);

  // Characteristic bishop miter top finial
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.068, 22, 18));
  finial.position.y = 1.42;
  group.add(finial);

  return group;
}

function buildQueenGeometry() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.375, 0.025],
      [0.385, 0.07],
      [0.355, 0.135],
      [0.315, 0.175],
      [0.33, 0.215],
      [0.27, 0.26],
      [0.205, 0.48],
      [0.155, 0.80],
      [0.148, 0.95],
      [0.245, 1.00],
      [0.25, 1.04],
      [0.185, 1.08],
      [0.205, 1.18],
      [0.27, 1.34],
      [0.285, 1.42],
      [0.23, 1.44],
      [0.195, 1.48],
      [0.11, 1.54],
      [0.0, 1.555]
    ])
  );
  group.add(body);

  // 8 royal coronet pearls around the Queen's crown
  const pearlCount = 8;
  const pearlGeo = new THREE.SphereGeometry(0.048, 16, 14);
  for (let i = 0; i < pearlCount; i++) {
    const angle = (i / pearlCount) * Math.PI * 2;
    const pearl = new THREE.Mesh(pearlGeo);
    const radius = 0.255;
    pearl.position.set(Math.cos(angle) * radius, 1.465, Math.sin(angle) * radius);
    group.add(pearl);
  }

  // Royal top finial orb
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 22, 18));
  orb.position.y = 1.635;
  group.add(orb);

  return group;
}

function buildKingGeometry() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.39, 0.025],
      [0.40, 0.075],
      [0.37, 0.14],
      [0.33, 0.185],
      [0.345, 0.225],
      [0.28, 0.275],
      [0.215, 0.52],
      [0.165, 0.88],
      [0.158, 1.05],
      [0.265, 1.105],
      [0.27, 1.15],
      [0.20, 1.19],
      [0.225, 1.32],
      [0.285, 1.49],
      [0.295, 1.555],
      [0.24, 1.61],
      [0.14, 1.655],
      [0.0, 1.67]
    ])
  );
  group.add(body);

  // Regal cross finial
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.28, 0.078));
  crossV.position.y = 1.80;
  group.add(crossV);

  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.074, 0.078));
  crossH.position.y = 1.84;
  group.add(crossH);

  // Small center medallion where cross bars meet
  const center = new THREE.Mesh(new THREE.SphereGeometry(0.048, 14, 12));
  center.position.y = 1.84;
  group.add(center);

  return group;
}

const PIECE_HEIGHTS = {
  p: 1.05,
  r: 1.18,
  n: 1.34,
  b: 1.50,
  q: 1.72,
  k: 1.96
};

export function createPieceMesh({ id, color, type, materials }) {
  const root = new THREE.Group();
  root.userData.pieceId = id;
  root.userData.color = color;
  root.userData.type = type;

  // Green baize felt pad at bottom of every piece
  const baseRadius = type === 'p' ? 0.305 : type === 'k' ? 0.385 : type === 'q' ? 0.37 : 0.345;
  const feltPad = new THREE.Mesh(
    new THREE.CylinderGeometry(baseRadius, baseRadius * 0.99, 0.028, 32),
    materials.pieceFelt
  );
  feltPad.position.y = 0.014;
  feltPad.receiveShadow = true;
  root.add(feltPad);

  let visual;
  switch (type) {
    case 'r':
      visual = buildRookGeometry();
      break;
    case 'n':
      visual = buildKnightGeometry();
      break;
    case 'b':
      visual = buildBishopGeometry();
      break;
    case 'q':
      visual = buildQueenGeometry();
      break;
    case 'k':
      visual = buildKingGeometry();
      break;
    default:
      visual = buildPawnGeometry();
      break;
  }

  const pieceMat = color === 'w' ? materials.whitePiece : materials.blackPiece;
  visual.traverse((child) => {
    if (child.isMesh) {
      child.material = pieceMat;
      child.castShadow = true;
      child.receiveShadow = true;
      child.userData.pieceId = id;
    }
  });

  // Angle Knights at a graceful 3/4 profile so the sculpted horse head silhouette stands out immediately
  if (type === 'n') {
    const isLeftKnight = id.endsWith('1');
    const inwardOffset = isLeftKnight ? -0.72 : 0.72;
    visual.rotation.y = (color === 'w' ? Math.PI : 0) + (color === 'w' ? -inwardOffset : inwardOffset);
  }

  // Subtle golden collar accent for King & Queen so Opa can distinguish them instantly!
  if (type === 'k' || type === 'q') {
    const accentY = type === 'k' ? 1.125 : 1.02;
    const accentR = type === 'k' ? 0.258 : 0.238;
    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(accentR, 0.016, 12, 36),
      materials.brassAccent
    );
    brassRing.rotation.x = Math.PI / 2;
    brassRing.position.y = accentY;
    brassRing.userData.pieceId = id;
    visual.add(brassRing);
  }

  // Subtle diagonal miter notch band on Bishop for instant visual recognition
  if (type === 'b') {
    const slotMat = color === 'w' ? materials.bishopSlotLight : materials.bishopSlotDark;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.032, 0.14), slotMat);
    slot.position.set(0.06, 1.13, 0.08);
    slot.rotation.z = -0.62;
    slot.rotation.y = 0.25;
    slot.userData.pieceId = id;
    visual.add(slot);
  }

  root.add(visual);

  // Generous invisible collider cylinder so clicking & dragging is effortless for grandpa's hand
  const hitHeight = PIECE_HEIGHTS[type] || 1.1;
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.42, hitHeight, 14),
    materials.invisibleHit
  );
  hitMesh.position.y = hitHeight * 0.5;
  hitMesh.userData.pieceId = id;
  hitMesh.userData.isHitbox = true;
  root.add(hitMesh);

  // Soft selection halo ring at the base (hidden unless selected/hovered)
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(baseRadius + 0.05, baseRadius + 0.13, 36),
    materials.selectionRing.clone()
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.022;
  halo.visible = false;
  root.add(halo);
  root.userData.halo = halo;

  return root;
}
