import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createWoodTextures,
  createFeltTexture,
  createCoordinateTexture,
  createTabletopTexture
} from './textures.js';
import { createPieceMesh } from './pieces.js';
import { squareName } from '../game/state.js';

const SQUARE_SIZE = 1.0;
const BOARD_TOP_Y = 0.0;
const LIFT_SELECT_Y = 0.50;
const LIFT_DRAG_Y = 0.78;
const TRAY_PIECE_SCALE = 0.80;

const LEFT_TRAY_X = -5.85;
const RIGHT_TRAY_X = 5.85;
const TRAY_SURFACE_Y = -0.14;

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function boardToWorld(col, row) {
  return new THREE.Vector3(
    (col - 3.5) * SQUARE_SIZE,
    BOARD_TOP_Y,
    (3.5 - row) * SQUARE_SIZE
  );
}

export function trayToWorld(color, slot) {
  const baseX = color === 'w' ? LEFT_TRAY_X : RIGHT_TRAY_X;
  const safeSlot = Math.max(0, Math.min(15, slot));
  const subCol = safeSlot % 2;
  const subRow = Math.floor(safeSlot / 2);
  const xOffset = (subCol - 0.5) * 0.78;
  const zOffset = (3.5 - subRow) * 0.90;
  return new THREE.Vector3(baseX + xOffset, TRAY_SURFACE_Y, zOffset);
}

export class ChessBoardScene {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.pieceGroups = new Map();
    this.pieceStateMap = new Map();
    this.animations = new Map();
    this.remoteDrags = new Map();
    this.legalTargets = []; // [{ col, row, square, isCapture, isPromotion }]

    // Camera spherical orbit state (smoothly interpolated)
    this.cameraTarget = new THREE.Vector3(0, -0.18, 0);
    this.camYaw = 0;
    this.targetYaw = 0;
    this.camPitch = 0.68;
    this.targetPitch = 0.68;
    this.camDist = 15.6;
    this.targetDist = 15.6;
    this.isTopDown = false;
    this.flipped = false;

    // Interaction state
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LIFT_DRAG_Y);
    this.boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    this.hoveredPieceId = null;
    this.selectedPieceId = null;
    this.pendingPieceId = null;
    this.draggingPieceId = null;
    this.pointerDownPos = { x: 0, y: 0 };
    this.activePointerId = null;

    // Right-click gentle orbit state
    this.isOrbiting = false;
    this.orbitLastPos = { x: 0, y: 0 };
    this.lastDragEmit = 0;

    this.clock = new THREE.Clock();
    this.disposed = false;
    this.needsRender = true;
    this.shadowDirty = true;
    this.rafId = null;

    this._initRenderer();
    this._initLighting();
    this._initMaterials();
    this._buildTableAndBoard();
    this._buildOverlays();
    this._bindEvents();
    this._updateResponsiveDistance();
    this.requestRender(true);
  }

  requestRender(shadowDirty = false) {
    if (this.disposed) return;
    this.needsRender = true;
    if (shadowDirty) this.shadowDirty = true;
    if (this.rafId === null && !document.hidden) {
      this.clock.getDelta();
      this.rafId = requestAnimationFrame(() => this._tick());
    }
  }

  _initRenderer() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#eadfcd');
    this.scene.fog = new THREE.Fog('#eadfcd', 26, 52);

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.2, 100);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'default'
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.97;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmrem.dispose();
  }

  _initLighting() {
    // Warm sunlit sky + cozy wooden bounce
    const hemi = new THREE.HemisphereLight('#fffaf0', '#856244', 0.78);
    this.scene.add(hemi);

    // Primary warm sunlight key light casting crisp soft shadows
    const sun = new THREE.DirectionalLight('#fff2db', 1.32);
    sun.position.set(9.5, 13.5, 6.0);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 36;
    const d = 9.5;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.025;
    this.scene.add(sun);

    // Strong crisp rim light from opposite angle so dark walnut pieces cleanly outline against each other
    const rim = new THREE.DirectionalLight('#fff0d6', 0.92);
    rim.position.set(-10.0, 8.2, -9.0);
    this.scene.add(rim);

    // Subtle secondary cross-rim to highlight silhouettes from both sides of the table
    const sideFill = new THREE.DirectionalLight('#fcebd2', 0.34);
    sideFill.position.set(-8.5, 6.0, 8.0);
    this.scene.add(sideFill);
  }

  _initMaterials() {
    const lightSquareTex = createWoodTextures({
      baseHex: '#ead6b5',
      grainHex: '#d5b98e',
      highlightHex: '#f5e7ce',
      seed: 17,
      ringFreq: 4.5,
      streakFreq: 42,
      grainStrength: 0.24
    });

    const darkSquareTex = createWoodTextures({
      baseHex: '#8d5b35',
      grainHex: '#683f21',
      highlightHex: '#a46e44',
      seed: 89,
      ringFreq: 4.8,
      streakFreq: 46,
      grainStrength: 0.32
    });

    const frameWoodTex = createWoodTextures({
      baseHex: '#4f2b17',
      grainHex: '#2f160a',
      highlightHex: '#6c3e23',
      seed: 204,
      ringFreq: 5,
      streakFreq: 38,
      grainStrength: 0.44
    });

    const whitePieceTex = createWoodTextures({
      baseHex: '#e7d4b2',
      grainHex: '#c8a875',
      highlightHex: '#f6e9d0',
      seed: 311,
      size: 256,
      ringFreq: 4,
      streakFreq: 28,
      grainStrength: 0.30
    });

    // Rich satin rosewood-walnut (distinctly dark vs White, yet luminous enough to separate every silhouette!)
    const blackPieceTex = createWoodTextures({
      baseHex: '#523628',
      grainHex: '#2e1b12',
      highlightHex: '#7d543e',
      seed: 419,
      size: 256,
      ringFreq: 5,
      streakFreq: 28,
      grainStrength: 0.36
    });

    const trayFeltTex = createFeltTexture('#294b36', 503);
    const pieceFeltTex = createFeltTexture('#1f3b2a', 607);
    const tableTex = createTabletopTexture();

    this.materials = {
      lightSquare: new THREE.MeshStandardMaterial({
        map: lightSquareTex.map,
        bumpMap: lightSquareTex.bumpMap,
        bumpScale: 0.006,
        roughness: 0.46,
        metalness: 0.02
      }),
      darkSquare: new THREE.MeshStandardMaterial({
        map: darkSquareTex.map,
        bumpMap: darkSquareTex.bumpMap,
        bumpScale: 0.009,
        roughness: 0.42,
        metalness: 0.03
      }),
      frame: new THREE.MeshStandardMaterial({
        map: frameWoodTex.map,
        bumpMap: frameWoodTex.bumpMap,
        bumpScale: 0.012,
        roughness: 0.34,
        metalness: 0.05
      }),
      brassInlay: new THREE.MeshStandardMaterial({
        color: '#d4af68',
        roughness: 0.3,
        metalness: 0.72
      }),
      brassAccent: new THREE.MeshStandardMaterial({
        color: '#c4943e',
        roughness: 0.32,
        metalness: 0.68
      }),
      brassBright: new THREE.MeshStandardMaterial({
        color: '#e0ba6d',
        roughness: 0.26,
        metalness: 0.74
      }),
      whitePiece: new THREE.MeshStandardMaterial({
        map: whitePieceTex.map,
        bumpMap: whitePieceTex.bumpMap,
        bumpScale: 0.006,
        roughness: 0.34,
        metalness: 0.02
      }),
      // MeshPhysicalMaterial with clearcoat + warm grazing sheen separates overlapping Black pieces cleanly!
      blackPiece: new THREE.MeshPhysicalMaterial({
        map: blackPieceTex.map,
        bumpMap: blackPieceTex.bumpMap,
        bumpScale: 0.008,
        roughness: 0.28,
        metalness: 0.06,
        clearcoat: 0.55,
        clearcoatRoughness: 0.22,
        sheen: 0.85,
        sheenRoughness: 0.42,
        sheenColor: new THREE.Color('#efd1ab')
      }),
      bishopSlotLight: new THREE.MeshStandardMaterial({
        color: '#8c6940',
        roughness: 0.65,
        metalness: 0.02
      }),
      trayFelt: new THREE.MeshStandardMaterial({
        map: trayFeltTex,
        roughness: 0.92,
        metalness: 0.0
      }),
      pieceFelt: new THREE.MeshStandardMaterial({
        map: pieceFeltTex,
        roughness: 0.95,
        metalness: 0.0
      }),
      tabletop: new THREE.MeshStandardMaterial({
        map: tableTex,
        roughness: 0.72,
        metalness: 0.02
      }),
      invisibleHit: new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false
      }),
      selectionRing: new THREE.MeshBasicMaterial({
        color: '#f2b84b',
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide
      })
    };
  }

  _buildTableAndBoard() {
    const tableGeo = new THREE.CylinderGeometry(28, 28, 0.5, 64);
    const tableMesh = new THREE.Mesh(tableGeo, this.materials.tabletop);
    tableMesh.position.y = -0.57;
    tableMesh.receiveShadow = true;
    this.scene.add(tableMesh);

    const boardGroup = new THREE.Group();
    this.scene.add(boardGroup);

    const lowerBase = new THREE.Mesh(
      new THREE.BoxGeometry(9.65, 0.16, 9.65),
      this.materials.frame
    );
    lowerBase.position.y = -0.24;
    lowerBase.castShadow = true;
    lowerBase.receiveShadow = true;
    boardGroup.add(lowerBase);

    const mainFrame = new THREE.Mesh(
      new THREE.BoxGeometry(9.35, 0.20, 9.35),
      this.materials.frame
    );
    mainFrame.position.y = -0.102;
    mainFrame.castShadow = true;
    mainFrame.receiveShadow = true;
    boardGroup.add(mainFrame);

    const inlay = new THREE.Mesh(
      new THREE.BoxGeometry(8.10, 0.015, 8.10),
      this.materials.brassInlay
    );
    inlay.position.y = -0.008;
    inlay.receiveShadow = true;
    boardGroup.add(inlay);

    this.squareMeshes = [];
    const sqGeo = new THREE.BoxGeometry(SQUARE_SIZE, 0.024, SQUARE_SIZE);
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const isLight = (col + row) % 2 === 1;
        const sq = new THREE.Mesh(
          sqGeo,
          isLight ? this.materials.lightSquare : this.materials.darkSquare
        );
        const pos = boardToWorld(col, row);
        sq.position.set(pos.x, -0.012, pos.z);
        sq.receiveShadow = true;
        sq.userData.square = { col, row };
        boardGroup.add(sq);
        this.squareMeshes.push(sq);
      }
    }

    const files = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const ranks = ['8', '7', '6', '5', '4', '3', '2', '1'];

    const addCoordStrip = (labels, x, z, rotY, textRot = 0) => {
      const tex = createCoordinateTexture(labels, { rotation: textRot });
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(8.0, 0.62), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = rotY;
      mesh.position.set(x, 0.004, z);
      boardGroup.add(mesh);
    };

    addCoordStrip(files, 0, 4.35, 0);
    addCoordStrip([...files].reverse(), 0, -4.35, Math.PI);
    addCoordStrip(ranks, -4.35, 0, -Math.PI / 2, -Math.PI / 2);
    addCoordStrip([...ranks].reverse(), 4.35, 0, Math.PI / 2, -Math.PI / 2);

    this._buildSideTray(LEFT_TRAY_X);
    this._buildSideTray(RIGHT_TRAY_X);
  }

  _buildSideTray(centerX) {
    const trayGroup = new THREE.Group();
    trayGroup.position.set(centerX, -0.22, 0);

    const outerW = 2.04;
    const outerD = 8.10;
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(outerW, 0.16, outerD),
      this.materials.frame
    );
    base.castShadow = true;
    base.receiveShadow = true;
    trayGroup.add(base);

    const rimH = 0.12;
    const rimT = 0.13;
    const wallLongGeo = new THREE.BoxGeometry(rimT, rimH, outerD);
    const wallShortGeo = new THREE.BoxGeometry(outerW, rimH, rimT);

    const wLeft = new THREE.Mesh(wallLongGeo, this.materials.frame);
    wLeft.position.set(-outerW / 2 + rimT / 2, 0.10, 0);
    wLeft.castShadow = true;
    wLeft.receiveShadow = true;
    trayGroup.add(wLeft);

    const wRight = new THREE.Mesh(wallLongGeo, this.materials.frame);
    wRight.position.set(outerW / 2 - rimT / 2, 0.10, 0);
    wRight.castShadow = true;
    wRight.receiveShadow = true;
    trayGroup.add(wRight);

    const wTop = new THREE.Mesh(wallShortGeo, this.materials.frame);
    wTop.position.set(0, 0.10, -outerD / 2 + rimT / 2);
    wTop.castShadow = true;
    wTop.receiveShadow = true;
    trayGroup.add(wTop);

    const wBot = new THREE.Mesh(wallShortGeo, this.materials.frame);
    wBot.position.set(0, 0.10, outerD / 2 - rimT / 2);
    wBot.castShadow = true;
    wBot.receiveShadow = true;
    trayGroup.add(wBot);

    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(outerW - rimT * 2, outerD - rimT * 2),
      this.materials.trayFelt
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.082;
    felt.receiveShadow = true;
    trayGroup.add(felt);

    this.scene.add(trayGroup);
  }

  _buildOverlays() {
    // Last-move warm amber highlight tiles
    const hlGeo = new THREE.PlaneGeometry(SQUARE_SIZE * 0.94, SQUARE_SIZE * 0.94);
    this.lastFromHighlight = new THREE.Mesh(
      hlGeo,
      new THREE.MeshBasicMaterial({
        color: '#e8b64c',
        transparent: true,
        opacity: 0.34,
        depthWrite: false
      })
    );
    this.lastFromHighlight.rotation.x = -Math.PI / 2;
    this.lastFromHighlight.position.y = 0.008;
    this.lastFromHighlight.visible = false;
    this.scene.add(this.lastFromHighlight);

    this.lastToHighlight = new THREE.Mesh(
      hlGeo,
      new THREE.MeshBasicMaterial({
        color: '#f2c14e',
        transparent: true,
        opacity: 0.48,
        depthWrite: false
      })
    );
    this.lastToHighlight.rotation.x = -Math.PI / 2;
    this.lastToHighlight.position.y = 0.009;
    this.lastToHighlight.visible = false;
    this.scene.add(this.lastToHighlight);

    // Check (Schach!) crimson radial glow under the checked King
    const checkCanvas = document.createElement('canvas');
    checkCanvas.width = 128;
    checkCanvas.height = 128;
    const cctx = checkCanvas.getContext('2d');
    const cgrad = cctx.createRadialGradient(64, 64, 8, 64, 64, 60);
    cgrad.addColorStop(0, 'rgba(210, 42, 34, 0.88)');
    cgrad.addColorStop(0.58, 'rgba(210, 42, 34, 0.46)');
    cgrad.addColorStop(1, 'rgba(210, 42, 34, 0)');
    cctx.fillStyle = cgrad;
    cctx.fillRect(0, 0, 128, 128);
    const checkTex = new THREE.CanvasTexture(checkCanvas);

    this.checkHighlight = new THREE.Mesh(
      new THREE.PlaneGeometry(SQUARE_SIZE * 1.04, SQUARE_SIZE * 1.04),
      new THREE.MeshBasicMaterial({
        map: checkTex,
        transparent: true,
        depthWrite: false
      })
    );
    this.checkHighlight.rotation.x = -Math.PI / 2;
    this.checkHighlight.position.y = 0.011;
    this.checkHighlight.visible = false;
    this.scene.add(this.checkHighlight);

    // Pool of 3D legal move markers (quiet move dots + capture rings)
    this.legalMoveGroup = new THREE.Group();
    this.scene.add(this.legalMoveGroup);

    const dotGeo = new THREE.CircleGeometry(0.165, 28);
    const dotRimGeo = new THREE.RingGeometry(0.165, 0.21, 28);
    const dotMat = new THREE.MeshBasicMaterial({
      color: '#2f7c4f',
      transparent: true,
      opacity: 0.82,
      depthWrite: false
    });
    const dotRimMat = new THREE.MeshBasicMaterial({
      color: '#f8f2df',
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });

    this.quietMarkers = [];
    for (let i = 0; i < 32; i++) {
      const g = new THREE.Group();
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.rotation.x = -Math.PI / 2;
      const rim = new THREE.Mesh(dotRimGeo, dotRimMat);
      rim.rotation.x = -Math.PI / 2;
      rim.position.y = 0.001;
      g.add(dot, rim);
      g.position.y = 0.015;
      g.visible = false;
      this.legalMoveGroup.add(g);
      this.quietMarkers.push(g);
    }

    const capRingGeo = new THREE.RingGeometry(0.37, 0.465, 36);
    const capRingMat = new THREE.MeshBasicMaterial({
      color: '#d95338',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.captureMarkers = [];
    for (let i = 0; i < 16; i++) {
      const ring = new THREE.Mesh(capRingGeo, capRingMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.016;
      ring.visible = false;
      this.legalMoveGroup.add(ring);
      this.captureMarkers.push(ring);
    }

    // Active hovered legal target square glow
    this.targetHighlight = new THREE.Group();
    const targetFill = new THREE.Mesh(
      new THREE.PlaneGeometry(SQUARE_SIZE * 0.96, SQUARE_SIZE * 0.96),
      new THREE.MeshBasicMaterial({
        color: '#52b372',
        transparent: true,
        opacity: 0.34,
        depthWrite: false
      })
    );
    targetFill.rotation.x = -Math.PI / 2;
    this.targetHighlight.add(targetFill);

    const targetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.47, 4),
      new THREE.MeshBasicMaterial({
        color: '#eaffea',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.rotation.z = Math.PI / 4;
    targetRing.position.y = 0.003;
    this.targetHighlight.add(targetRing);

    this.targetHighlight.position.y = 0.017;
    this.targetHighlight.visible = false;
    this.scene.add(this.targetHighlight);

    // Soft floating drop shadow disc under the currently dragged piece
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d');
    const sgrad = sctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    sgrad.addColorStop(0, 'rgba(20, 12, 6, 0.45)');
    sgrad.addColorStop(0.55, 'rgba(20, 12, 6, 0.22)');
    sgrad.addColorStop(1, 'rgba(20, 12, 6, 0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);

    this.dragShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 1.15),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false
      })
    );
    this.dragShadow.rotation.x = -Math.PI / 2;
    this.dragShadow.position.y = 0.018;
    this.dragShadow.visible = false;
    this.scene.add(this.dragShadow);
  }

  setLegalTargets(targets = []) {
    this.legalTargets = targets;
    let qIdx = 0;
    let cIdx = 0;

    for (const m of this.quietMarkers) m.visible = false;
    for (const m of this.captureMarkers) m.visible = false;

    for (const t of targets) {
      const pos = boardToWorld(t.col, t.row);
      if (t.isCapture) {
        if (cIdx < this.captureMarkers.length) {
          const ring = this.captureMarkers[cIdx++];
          ring.position.set(pos.x, 0.016, pos.z);
          ring.visible = true;
        }
      } else if (qIdx < this.quietMarkers.length) {
        const dot = this.quietMarkers[qIdx++];
        dot.position.set(pos.x, 0.015, pos.z);
        dot.visible = true;
      }
    }

    this.requestRender(false);
  }

  setCheckSquare(coords) {
    if (coords && coords.col >= 0 && coords.row >= 0) {
      const pos = boardToWorld(coords.col, coords.row);
      this.checkHighlight.position.set(pos.x, 0.011, pos.z);
      this.checkHighlight.visible = true;
    } else {
      this.checkHighlight.visible = false;
    }
    this.requestRender(false);
  }

  _isLegalTargetSquare(col, row) {
    return this.legalTargets.some((t) => t.col === col && t.row === row);
  }

  syncPieces(pieces, { animate = true, lastMove = null, checkedKingSquare = null } = {}) {
    const now = performance.now();

    for (const p of pieces) {
      const targetPos =
        p.zone === 'board' ? boardToWorld(p.col, p.row) : trayToWorld(p.color, p.traySlot);
      const targetScale = p.zone === 'tray' ? TRAY_PIECE_SCALE : 1.0;

      let group = this.pieceGroups.get(p.id);
      const prevState = this.pieceStateMap.get(p.id);

      if (!group || group.userData.type !== p.type) {
        const oldPos = group ? group.position.clone() : targetPos.clone();
        const oldScale = group ? group.scale.x : targetScale;
        if (group) this.scene.remove(group);
        group = createPieceMesh({
          id: p.id,
          color: p.color,
          type: p.type,
          materials: this.materials
        });
        group.position.copy(oldPos);
        group.scale.setScalar(oldScale);
        this.scene.add(group);
        this.pieceGroups.set(p.id, group);
      }

      this.pieceStateMap.set(p.id, { ...p });
      this.remoteDrags.delete(p.id);

      if (this.draggingPieceId === p.id) continue;

      const moved =
        !prevState ||
        prevState.zone !== p.zone ||
        prevState.col !== p.col ||
        prevState.row !== p.row ||
        prevState.traySlot !== p.traySlot;

      if (!animate || !prevState) {
        group.position.copy(targetPos);
        group.scale.setScalar(targetScale);
        this.animations.delete(p.id);
      } else if (moved || group.position.distanceTo(targetPos) > 0.02) {
        const dist = group.position.distanceTo(targetPos);
        const duration = Math.min(540, Math.max(240, 200 + dist * 42));
        const arcHeight = Math.min(1.45, Math.max(0.42, dist * 0.22));
        this.animations.set(p.id, {
          startPos: group.position.clone(),
          endPos: targetPos.clone(),
          startScale: group.scale.x,
          endScale: targetScale,
          startTime: now,
          duration,
          arcHeight
        });
      }
    }

    // Update last move highlight squares
    if (lastMove && lastMove.action === 'move' && lastMove.from && lastMove.to) {
      const fromCol = lastMove.from.charCodeAt(0) - 97;
      const fromRow = parseInt(lastMove.from[1], 10) - 1;
      const toCol = lastMove.to.charCodeAt(0) - 97;
      const toRow = parseInt(lastMove.to[1], 10) - 1;
      const fromPos = boardToWorld(fromCol, fromRow);
      const toPos = boardToWorld(toCol, toRow);
      this.lastFromHighlight.position.set(fromPos.x, 0.008, fromPos.z);
      this.lastFromHighlight.visible = true;
      this.lastToHighlight.position.set(toPos.x, 0.009, toPos.z);
      this.lastToHighlight.visible = true;
    } else {
      this.lastFromHighlight.visible = false;
      this.lastToHighlight.visible = false;
    }

    this.setCheckSquare(checkedKingSquare);
    this.requestRender(true);
  }

  applyRemoteDrag(dragData) {
    if (!dragData || !dragData.pieceId) return;
    if (this.draggingPieceId === dragData.pieceId) return;

    if (!dragData.active) {
      this.remoteDrags.delete(dragData.pieceId);
      const st = this.pieceStateMap.get(dragData.pieceId);
      const group = this.pieceGroups.get(dragData.pieceId);
      if (st && group) {
        const endPos = st.zone === 'board' ? boardToWorld(st.col, st.row) : trayToWorld(st.color, st.traySlot);
        const endScale = st.zone === 'tray' ? TRAY_PIECE_SCALE : 1.0;
        this.animations.set(dragData.pieceId, {
          startPos: group.position.clone(),
          endPos,
          startScale: group.scale.x,
          endScale,
          startTime: performance.now(),
          duration: 240,
          arcHeight: 0.25
        });
      }
      this.requestRender(true);
      return;
    }

    this.animations.delete(dragData.pieceId);
    this.remoteDrags.set(dragData.pieceId, {
      x: dragData.x,
      z: dragData.z,
      updatedAt: performance.now()
    });
    this.requestRender(true);
  }

  setFlipped(isBlackBottom, { immediate = false } = {}) {
    this.flipped = Boolean(isBlackBottom);
    this.targetYaw = this.flipped ? Math.PI : 0;
    if (immediate) {
      this.camYaw = this.targetYaw;
    }
    this.requestRender(false);
  }

  setTopDown(topDown) {
    this.isTopDown = Boolean(topDown);
    this.targetPitch = this.isTopDown ? 0.18 : 0.68;
    this._updateResponsiveDistance();
    this.requestRender(false);
  }

  toggleTopDown() {
    this.setTopDown(!this.isTopDown);
    return this.isTopDown;
  }

  clearSelection() {
    if (this.selectedPieceId) {
      const oldId = this.selectedPieceId;
      this.selectedPieceId = null;
      this._settlePieceIfIdle(oldId);
      this.callbacks.onSelectionChange?.(null);
    }
    this.setLegalTargets([]);
    this.targetHighlight.visible = false;
    this.dragShadow.visible = false;
    this.requestRender(true);
  }

  _settlePieceIfIdle(pieceId) {
    const st = this.pieceStateMap.get(pieceId);
    const group = this.pieceGroups.get(pieceId);
    if (!st || !group) return;
    const endPos = st.zone === 'board' ? boardToWorld(st.col, st.row) : trayToWorld(st.color, st.traySlot);
    const endScale = st.zone === 'tray' ? TRAY_PIECE_SCALE : 1.0;
    this.animations.set(pieceId, {
      startPos: group.position.clone(),
      endPos,
      startScale: group.scale.x,
      endScale,
      startTime: performance.now(),
      duration: 210,
      arcHeight: 0.1
    });
    this.requestRender(true);
  }

  _updateResponsiveDistance() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);

    const baseDist = this.isTopDown ? 16.8 : 15.8;
    const aspectFactor = aspect < 1.35 ? 1.35 / Math.max(0.65, aspect) : 1.0;
    this.targetDist = Math.min(26.0, Math.max(13.0, baseDist * aspectFactor));
    this.requestRender(false);
  }

  _updatePointerNDC(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _pickPiece({ preferMovable = true } = {}) {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = Array.from(this.pieceGroups.values());
    const hits = this.raycaster.intersectObjects(targets, true);
    let firstHit = null;
    for (const h of hits) {
      let obj = h.object;
      while (obj && !obj.userData.pieceId) {
        obj = obj.parent;
      }
      if (obj && obj.userData.pieceId) {
        const pid = obj.userData.pieceId;
        if (!firstHit) firstHit = pid;
        // If no piece is selected yet, prefer a movable piece when a tall blocked piece slightly overlaps it
        if (preferMovable && !this.selectedPieceId && this._canPickUp(pid)) {
          return pid;
        }
        if (!preferMovable || this.selectedPieceId) {
          return pid;
        }
      }
    }
    return firstHit;
  }

  _pickBoard(useDragPlane = false) {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hitPoint = new THREE.Vector3();
    const plane = useDragPlane ? this.dragPlane : this.boardPlane;
    const ok = this.raycaster.ray.intersectPlane(plane, hitPoint);
    if (!ok) return null;

    const col = Math.floor(hitPoint.x / SQUARE_SIZE + 4.0);
    const row = Math.floor(4.0 - hitPoint.z / SQUARE_SIZE);

    if (col >= 0 && col <= 7 && row >= 0 && row <= 7) {
      return { zone: 'board', col, row, point: hitPoint };
    }
    return { zone: 'outside', point: hitPoint };
  }

  _updateTargetVisuals(pick) {
    const prevVis = this.targetHighlight.visible;
    const prevX = this.targetHighlight.position.x;
    const prevZ = this.targetHighlight.position.z;

    if (pick && pick.zone === 'board' && this._isLegalTargetSquare(pick.col, pick.row)) {
      const pos = boardToWorld(pick.col, pick.row);
      this.targetHighlight.position.set(pos.x, 0.017, pos.z);
      this.targetHighlight.visible = true;
    } else {
      this.targetHighlight.visible = false;
    }

    if (
      prevVis !== this.targetHighlight.visible ||
      prevX !== this.targetHighlight.position.x ||
      prevZ !== this.targetHighlight.position.z
    ) {
      this.requestRender(false);
    }
  }

  _canPickUp(pieceId) {
    const st = this.pieceStateMap.get(pieceId);
    if (!st || st.zone !== 'board') return false;
    return this.callbacks.canSelectPiece ? Boolean(this.callbacks.canSelectPiece(pieceId)) : true;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onContextMenu = (e) => e.preventDefault();
    dom.addEventListener('contextmenu', this._onContextMenu);

    this._onPointerDown = (e) => {
      this._updatePointerNDC(e);

      // Right-click gently orbits the camera (or cancels selection on tap)
      if (e.button === 2) {
        this.isOrbiting = true;
        this.orbitLastPos = { x: e.clientX, y: e.clientY };
        this.orbitMoved = false;
        dom.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0 && e.pointerType === 'mouse') return;

      this.activePointerId = e.pointerId;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };

      const hitPieceId = this._pickPiece();

      if (this.selectedPieceId) {
        // Clicking the already-selected piece allows dragging or deselecting
        if (hitPieceId === this.selectedPieceId) {
          this.pendingPieceId = hitPieceId;
          this.wasAlreadySelected = true;
          dom.setPointerCapture(e.pointerId);
          return;
        }

        const selState = this.pieceStateMap.get(this.selectedPieceId);

        // If user clicked a capturable piece on a legal target square -> execute legal capture!
        if (hitPieceId) {
          const hitState = this.pieceStateMap.get(hitPieceId);
          if (hitState && hitState.zone === 'board' && this._isLegalTargetSquare(hitState.col, hitState.row)) {
            const fromSq = squareName(selState.col, selState.row);
            const toSq = squareName(hitState.col, hitState.row);
            this.selectedPieceId = null;
            this.setLegalTargets([]);
            this.targetHighlight.visible = false;
            this.callbacks.onSelectionChange?.(null);
            this.callbacks.onAttemptMove?.(fromSq, toSq);
            return;
          }

          // If user clicked another movable piece of their own -> smoothly switch selection!
          if (this._canPickUp(hitPieceId)) {
            const prev = this.selectedPieceId;
            this.selectedPieceId = null;
            this._settlePieceIfIdle(prev);
            this.pendingPieceId = hitPieceId;
            this.wasAlreadySelected = false;
            dom.setPointerCapture(e.pointerId);
            return;
          }
        }

        // Check if user clicked a legal empty square (including en passant or castling!)
        const pick = this._pickBoard(false);
        if (pick?.zone === 'board' && selState && this._isLegalTargetSquare(pick.col, pick.row)) {
          const fromSq = squareName(selState.col, selState.row);
          const toSq = squareName(pick.col, pick.row);
          this.selectedPieceId = null;
          this.setLegalTargets([]);
          this.targetHighlight.visible = false;
          this.callbacks.onSelectionChange?.(null);
          this.callbacks.onAttemptMove?.(fromSq, toSq);
          return;
        }

        // Clicked anywhere non-legal -> gently put piece back down
        this.clearSelection();
        return;
      }

      // No piece currently selected
      if (hitPieceId) {
        if (this._canPickUp(hitPieceId)) {
          this.pendingPieceId = hitPieceId;
          this.wasAlreadySelected = false;
          dom.setPointerCapture(e.pointerId);
        } else {
          this.callbacks.onBlockedPieceClick?.(hitPieceId);
        }
      }
    };

    this._onPointerMove = (e) => {
      this._updatePointerNDC(e);

      if (this.isOrbiting) {
        const dx = e.clientX - this.orbitLastPos.x;
        const dy = e.clientY - this.orbitLastPos.y;
        if (Math.hypot(dx, dy) > 3) this.orbitMoved = true;
        this.orbitLastPos = { x: e.clientX, y: e.clientY };
        this.targetYaw -= dx * 0.007;
        this.targetPitch = Math.max(0.18, Math.min(1.18, this.targetPitch - dy * 0.005));
        this.requestRender(false);
        return;
      }

      if (this.pendingPieceId && !this.draggingPieceId && e.pointerId === this.activePointerId) {
        const dist = Math.hypot(
          e.clientX - this.pointerDownPos.x,
          e.clientY - this.pointerDownPos.y
        );
        if (dist > 8) {
          this.draggingPieceId = this.pendingPieceId;
          this.selectedPieceId = null;
          this.animations.delete(this.draggingPieceId);
          dom.style.cursor = 'grabbing';
          this.callbacks.onPickup?.(this.draggingPieceId);
          this.callbacks.onSelectionChange?.(this.draggingPieceId);
          this.requestRender(true);
        }
      }

      if (this.draggingPieceId && e.pointerId === this.activePointerId) {
        const pick = this._pickBoard(false);
        const group = this.pieceGroups.get(this.draggingPieceId);
        if (pick && group) {
          const clampedX = Math.max(-5.2, Math.min(5.2, pick.point.x));
          const clampedZ = Math.max(-5.0, Math.min(5.0, pick.point.z));
          group.position.set(clampedX, LIFT_DRAG_Y, clampedZ);
          group.scale.setScalar(1.03);

          this.dragShadow.position.set(clampedX, 0.018, clampedZ);
          this.dragShadow.visible = true;
          this._updateTargetVisuals(pick);
          this.requestRender(true);

          const now = performance.now();
          if (now - this.lastDragEmit > 85) {
            this.lastDragEmit = now;
            this.callbacks.onDragMove?.({
              pieceId: this.draggingPieceId,
              x: Number(clampedX.toFixed(2)),
              z: Number(clampedZ.toFixed(2)),
              active: true
            });
          }
        }
        return;
      }

      if (this.selectedPieceId) {
        const pick = this._pickBoard(false);
        this._updateTargetVisuals(pick);
        const isLegal = pick?.zone === 'board' && this._isLegalTargetSquare(pick.col, pick.row);
        dom.style.cursor = isLegal ? 'pointer' : 'default';
      } else {
        const hitId = this._pickPiece();
        const selectableHit = hitId && this._canPickUp(hitId) ? hitId : null;
        if (selectableHit !== this.hoveredPieceId) {
          this.hoveredPieceId = selectableHit;
          this.callbacks.onHoverPiece?.(selectableHit);
          this.requestRender(false);
        }
        dom.style.cursor = selectableHit ? 'grab' : 'default';
      }
    };

    this._onPointerUp = (e) => {
      if (this.isOrbiting && e.button === 2) {
        this.isOrbiting = false;
        try { dom.releasePointerCapture(e.pointerId); } catch {}
        if (!this.orbitMoved && this.selectedPieceId) {
          this.clearSelection();
        }
        return;
      }

      if (e.pointerId !== this.activePointerId) return;
      this.activePointerId = null;
      try { dom.releasePointerCapture(e.pointerId); } catch {}

      if (this.draggingPieceId) {
        const pieceId = this.draggingPieceId;
        this.draggingPieceId = null;
        this.pendingPieceId = null;
        dom.style.cursor = 'grab';
        this.dragShadow.visible = false;
        this.targetHighlight.visible = false;

        // Evaluate drop target BEFORE clearing legalTargets via onSelectionChange(null)!
        this._updatePointerNDC(e);
        const pick = this._pickBoard(false);
        const st = this.pieceStateMap.get(pieceId);
        const isLegalDrop = Boolean(
          pick?.zone === 'board' && st && this._isLegalTargetSquare(pick.col, pick.row)
        );

        this.callbacks.onDragMove?.({ pieceId, active: false });
        this.setLegalTargets([]);
        this.callbacks.onSelectionChange?.(null);

        if (isLegalDrop) {
          const fromSq = squareName(st.col, st.row);
          const toSq = squareName(pick.col, pick.row);
          this.callbacks.onAttemptMove?.(fromSq, toSq);
        } else {
          this._settlePieceIfIdle(pieceId);
        }
        this.requestRender(true);
        return;
      }

      if (this.pendingPieceId) {
        const clickedId = this.pendingPieceId;
        this.pendingPieceId = null;

        if (this.wasAlreadySelected) {
          this.clearSelection();
        } else {
          this.selectedPieceId = clickedId;
          this.animations.delete(clickedId);
          this.callbacks.onPickup?.(clickedId);
          this.callbacks.onSelectionChange?.(clickedId);
          this.requestRender(true);
        }
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.targetDist = Math.max(10.5, Math.min(24.5, this.targetDist + e.deltaY * 0.008));
      this.requestRender(false);
    };

    this._onKeyDown = (e) => {
      if (e.key === 'Escape' && this.selectedPieceId) {
        this.clearSelection();
      }
    };

    this._onResize = () => {
      const width = this.container.clientWidth || window.innerWidth;
      const height = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = width / Math.max(1, height);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height);
      this._updateResponsiveDistance();
      this.requestRender(false);
    };

    this._onVisibilityChange = () => {
      if (!document.hidden) {
        this.requestRender(false);
      } else if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  _tick() {
    this.rafId = null;
    if (this.disposed || document.hidden) return;

    const dt = Math.min(0.05, this.clock.getDelta());
    const now = performance.now();
    let keepAnimating = false;
    let movedPieces = false;

    const camLerp = 1 - Math.exp(-dt * 9.5);
    const dyaw = this.targetYaw - this.camYaw;
    const dpitch = this.targetPitch - this.camPitch;
    const ddist = this.targetDist - this.camDist;

    if (Math.abs(dyaw) > 0.0005 || Math.abs(dpitch) > 0.0005 || Math.abs(ddist) > 0.002) {
      this.camYaw += dyaw * camLerp;
      this.camPitch += dpitch * camLerp;
      this.camDist += ddist * camLerp;
      keepAnimating = true;
    } else {
      this.camYaw = this.targetYaw;
      this.camPitch = this.targetPitch;
      this.camDist = this.targetDist;
    }

    const sinP = Math.sin(this.camPitch);
    const cosP = Math.cos(this.camPitch);
    this.camera.position.set(
      Math.sin(this.camYaw) * sinP * this.camDist,
      cosP * this.camDist + 0.15,
      Math.cos(this.camYaw) * sinP * this.camDist
    );
    this.camera.lookAt(this.cameraTarget);

    for (const [pieceId, anim] of this.animations.entries()) {
      const group = this.pieceGroups.get(pieceId);
      if (!group) {
        this.animations.delete(pieceId);
        continue;
      }
      const rawT = Math.min(1, (now - anim.startTime) / anim.duration);
      const t = easeInOutCubic(rawT);

      const x = anim.startPos.x + (anim.endPos.x - anim.startPos.x) * t;
      const z = anim.startPos.z + (anim.endPos.z - anim.startPos.z) * t;
      const baseY = anim.startPos.y + (anim.endPos.y - anim.startPos.y) * t;
      const arc = Math.sin(rawT * Math.PI) * anim.arcHeight;
      group.position.set(x, baseY + arc, z);

      const sc = anim.startScale + (anim.endScale - anim.startScale) * easeOutCubic(rawT);
      group.scale.setScalar(sc);
      movedPieces = true;

      if (rawT >= 1) {
        group.position.copy(anim.endPos);
        group.scale.setScalar(anim.endScale);
        this.animations.delete(pieceId);
      } else {
        keepAnimating = true;
      }
    }

    if (this.selectedPieceId && !this.draggingPieceId) {
      const group = this.pieceGroups.get(this.selectedPieceId);
      const st = this.pieceStateMap.get(this.selectedPieceId);
      if (group && st) {
        const restPos = boardToWorld(st.col, st.row);
        const liftY = restPos.y + LIFT_SELECT_Y;
        const diffY = liftY - group.position.y;
        const diffS = 1.03 - group.scale.x;
        if (Math.abs(diffY) > 0.003 || Math.abs(diffS) > 0.002) {
          group.position.y += diffY * Math.min(1, dt * 15);
          group.scale.setScalar(group.scale.x + diffS * Math.min(1, dt * 13));
          movedPieces = true;
          keepAnimating = true;
        } else {
          group.position.y = liftY;
          group.scale.setScalar(1.03);
        }
      }
    }

    for (const [pieceId, drag] of this.remoteDrags.entries()) {
      if (now - drag.updatedAt > 2000) {
        this.remoteDrags.delete(pieceId);
        this._settlePieceIfIdle(pieceId);
        keepAnimating = true;
        continue;
      }
      const group = this.pieceGroups.get(pieceId);
      if (group && this.draggingPieceId !== pieceId) {
        const lerp = Math.min(1, dt * 14);
        group.position.x += (drag.x - group.position.x) * lerp;
        group.position.z += (drag.z - group.position.z) * lerp;
        group.position.y += (LIFT_DRAG_Y - group.position.y) * lerp;
        const sc = group.scale.x + (1.02 - group.scale.x) * lerp;
        group.scale.setScalar(sc);
        movedPieces = true;
        keepAnimating = true;
      }
    }

    for (const [pieceId, group] of this.pieceGroups.entries()) {
      const halo = group.userData.halo;
      const isSelected = pieceId === this.selectedPieceId || pieceId === this.draggingPieceId;
      const isRemoteDrag = this.remoteDrags.has(pieceId);
      const isHovered = pieceId === this.hoveredPieceId && !this.draggingPieceId && !this.selectedPieceId;

      if (halo) {
        halo.visible = isSelected || isHovered || isRemoteDrag;
        if (halo.visible) {
          halo.material.opacity = isSelected ? 0.92 : isRemoteDrag ? 0.78 : 0.52;
          halo.material.color.set(isRemoteDrag ? '#7dd3a0' : '#f2b84b');
        }
      }

      if (
        !isSelected &&
        !isRemoteDrag &&
        !this.animations.has(pieceId) &&
        this.pieceStateMap.has(pieceId)
      ) {
        const st = this.pieceStateMap.get(pieceId);
        const restPos = st.zone === 'board' ? boardToWorld(st.col, st.row) : trayToWorld(st.color, st.traySlot);
        const targetY = restPos.y + (isHovered ? 0.075 : 0);
        const diffY = targetY - group.position.y;
        if (Math.abs(diffY) > 0.002) {
          group.position.y += diffY * Math.min(1, dt * 16);
          keepAnimating = true;
        } else {
          group.position.y = targetY;
        }
      }
    }

    if (this.shadowDirty || movedPieces) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }

    this.renderer.render(this.scene, this.camera);
    this.needsRender = false;

    if (keepAnimating && !this.disposed && !document.hidden) {
      this.rafId = requestAnimationFrame(() => this._tick());
    }
  }

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const dom = this.renderer.domElement;
    dom.removeEventListener('contextmenu', this._onContextMenu);
    dom.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    dom.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.envRT?.dispose();
    this.renderer.dispose();
  }
}
