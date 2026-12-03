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

  // Slightly more compact classic pawn so back-rank pieces stand tall and clear behind pawns
  const body = new THREE.Mesh(
    makeLathe([
      [0.0, 0.025],
      [0.295, 0.025],
      [0.305, 0.058],
      [0.28, 0.10],
      [0.25, 0.135],
      [0.26, 0.16],
      [0.215, 0.195],
      [0.155, 0.30],
      [0.118, 0.44],
      [0.112, 0.51],
      [0.178, 0.54],
      [0.182, 0.568],
      [0.128, 0.59],
      [0.115, 0.615]
    ])
  );
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.172, 26, 20));
  head.position.y = 0.745;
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
      [0.188, 0.70],
      [0.192, 0.80],
      [0.248, 0.85],
      [0.268, 0.895],
      [0.268, 1.01],
      [0.188, 1.01],
      [0.188, 0.95],
      [0.0, 0.95]
    ])
  );
  group.add(body);

  // 6 carved battlements around the rook crown
  const merlonCount = 6;
  const merlonGeo = new THREE.BoxGeometry(0.115, 0.155, 0.095);
  for (let i = 0; i < merlonCount; i++) {
    const angle = (i / merlonCount) * Math.PI * 2;
    const merlon = new THREE.Mesh(merlonGeo);
    const radius = 0.22;
    merlon.position.set(Math.cos(angle) * radius, 1.075, Math.sin(angle) * radius);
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

  // Sculpted 3D Staunton horse silhouette
  const shape = new THREE.Shape();
  shape.moveTo(-0.19, 0.34);
  shape.bezierCurveTo(-0.22, 0.48, -0.20, 0.62, -0.14, 0.72);
  shape.bezierCurveTo(-0.18, 0.76, -0.28, 0.76, -0.32, 0.80);
  shape.bezierCurveTo(-0.36, 0.84, -0.35, 0.91, -0.30, 0.95);
  shape.bezierCurveTo(-0.22, 1.01, -0.14, 1.09, -0.08, 1.15);
  shape.lineTo(-0.06, 1.29);
  shape.bezierCurveTo(-0.01, 1.28, 0.04, 1.21, 0.06, 1.16);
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
    curveSegments: 18
  };

  const headGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  headGeo.translate(0, 0, -0.11);
  headGeo.computeVertexNormals();

  const horseHead = new THREE.Mesh(headGeo);
  horseHead.rotation.y = Math.PI / 2;
  group.add(horseHead);

  // Sculpted mane crest ridge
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
      [0.185, 0.45],
      [0.145, 0.70],
      [0.14, 0.80],
      [0.225, 0.84],
      [0.23, 0.875],
      [0.165, 0.91],
      [0.215, 1.00],
      [0.225, 1.10],
      [0.195, 1.21],
      [0.125, 1.31],
      [0.055, 1.37],
      [0.0, 1.38]
    ])
  );
  group.add(body);

  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.025, 12, 32));
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.895;
  group.add(collar);

  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.068, 22, 18));
  finial.position.y = 1.44;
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
      [0.205, 0.50],
      [0.155, 0.84],
      [0.148, 0.99],
      [0.245, 1.04],
      [0.25, 1.08],
      [0.185, 1.12],
      [0.205, 1.22],
      [0.27, 1.38],
      [0.285, 1.46],
      [0.23, 1.48],
      [0.195, 1.52],
      [0.11, 1.58],
      [0.0, 1.595]
    ])
  );
  group.add(body);

  // 8 royal coronet pearls
  const pearlCount = 8;
  const pearlGeo = new THREE.SphereGeometry(0.05, 16, 14);
  for (let i = 0; i < pearlCount; i++) {
    const angle = (i / pearlCount) * Math.PI * 2;
    const pearl = new THREE.Mesh(pearlGeo);
    const radius = 0.258;
    pearl.position.set(Math.cos(angle) * radius, 1.505, Math.sin(angle) * radius);
    pearl.userData.isCrownAccent = true;
    group.add(pearl);
  }

  // Top orb finial
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.078, 22, 18));
  orb.position.y = 1.675;
  orb.userData.isCrownAccent = true;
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
      [0.215, 0.54],
      [0.165, 0.92],
      [0.158, 1.09],
      [0.265, 1.145],
      [0.27, 1.19],
      [0.20, 1.23],
      [0.225, 1.36],
      [0.285, 1.53],
      [0.295, 1.595],
      [0.24, 1.65],
      [0.14, 1.695],
      [0.0, 1.71]
    ])
  );
  group.add(body);

  // Regal cross finial
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.30, 0.082));
  crossV.position.y = 1.85;
  crossV.userData.isCrownAccent = true;
  group.add(crossV);

  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.078, 0.082));
  crossH.position.y = 1.89;
  crossH.userData.isCrownAccent = true;
  group.add(crossH);

  const center = new THREE.Mesh(new THREE.SphereGeometry(0.052, 14, 12));
  center.position.y = 1.89;
  center.userData.isCrownAccent = true;
  group.add(center);

  return group;
}

const PIECE_HEIGHTS = {
  p: 0.94,
  r: 1.20,
  n: 1.34,
  b: 1.52,
  q: 1.76,
  k: 2.02
};

// Collar band placement per piece type for crisp brass-inlaid silhouette separation on Black pieces
const BLACK_COLLARS = {
  p: [
    { y: 0.555, r: 0.178, tube: 0.015 },
    { y: 0.165, r: 0.258, tube: 0.012 }
  ],
  r: [
    { y: 0.87, r: 0.262, tube: 0.016 },
    { y: 0.195, r: 0.308, tube: 0.013 }
  ],
  n: [
    { y: 0.35, r: 0.248, tube: 0.016 },
    { y: 0.195, r: 0.312, tube: 0.013 }
  ],
  b: [
    { y: 0.86, r: 0.228, tube: 0.016 },
    { y: 0.195, r: 0.308, tube: 0.013 }
  ],
  q: [
    { y: 1.06, r: 0.248, tube: 0.018 },
    { y: 1.46, r: 0.280, tube: 0.014 },
    { y: 0.21, r: 0.328, tube: 0.013 }
  ],
  k: [
    { y: 1.17, r: 0.268, tube: 0.019 },
    { y: 1.58, r: 0.292, tube: 0.014 },
    { y: 0.22, r: 0.342, tube: 0.013 }
  ]
};

export function createPieceMesh({ id, color, type, materials }) {
  const root = new THREE.Group();
  root.userData.pieceId = id;
  root.userData.color = color;
  root.userData.type = type;

  // Green baize felt pad at bottom of every piece
  const baseRadius = type === 'p' ? 0.295 : type === 'k' ? 0.385 : type === 'q' ? 0.37 : 0.345;
  const feltPad = new THREE.Mesh(
    new THREE.CylinderGeometry(baseRadius, baseRadius * 0.99, 0.028, 28),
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
      // Give Black King's cross and Black Queen's crown pearls rich antique-gold inlay so they shine unmistakably
      if (color === 'b' && child.userData.isCrownAccent) {
        child.material = materials.brassBright;
      } else {
        child.material = pieceMat;
      }
      child.castShadow = true;
      child.receiveShadow = true;
      child.userData.pieceId = id;
    }
  });

  // Angle Knights at a graceful 3/4 profile so the sculpted horse silhouette stands out immediately
  if (type === 'n') {
    const isLeftKnight = id.endsWith('1');
    const inwardOffset = isLeftKnight ? -0.72 : 0.72;
    visual.rotation.y = (color === 'w' ? Math.PI : 0) + (color === 'w' ? -inwardOffset : inwardOffset);
  }

  // Refined brass-inlaid rings on Black pieces make every Black piece separate clearly from pieces behind it!
  if (color === 'b') {
    const collars = BLACK_COLLARS[type] || [];
    for (const c of collars) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(c.r, c.tube, 10, 32),
        materials.brassBright
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = c.y;
      ring.userData.pieceId = id;
      visual.add(ring);
    }
  } else if (type === 'k' || type === 'q') {
    // Warm antique bronze collar on White King & Queen
    const accentY = type === 'k' ? 1.17 : 1.06;
    const accentR = type === 'k' ? 0.268 : 0.248;
    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(accentR, 0.017, 10, 32),
      materials.brassAccent
    );
    brassRing.rotation.x = Math.PI / 2;
    brassRing.position.y = accentY;
    brassRing.userData.pieceId = id;
    visual.add(brassRing);
  }

  // Distinctive diagonal miter slot on Bishop (warm golden-tan on Black so it reads clearly!)
  if (type === 'b') {
    const slotMat = color === 'w' ? materials.bishopSlotLight : materials.brassBright;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.036, 0.145), slotMat);
    slot.position.set(0.06, 1.15, 0.08);
    slot.rotation.z = -0.62;
    slot.rotation.y = 0.25;
    slot.userData.pieceId = id;
    visual.add(slot);
  }

  root.add(visual);

  // Tapered invisible hit cylinder matching Staunton silhouette so tall pieces never block pawns behind them
  const hitHeight = PIECE_HEIGHTS[type] || 1.0;
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.36, hitHeight, 12),
    materials.invisibleHit
  );
  hitMesh.position.y = hitHeight * 0.5;
  hitMesh.userData.pieceId = id;
  hitMesh.userData.isHitbox = true;
  root.add(hitMesh);

  // Selection/hover halo ring at the base
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(baseRadius + 0.05, baseRadius + 0.13, 32),
    materials.selectionRing.clone()
  );
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.022;
  halo.visible = false;
  root.add(halo);
  root.userData.halo = halo;

  return root;
}
