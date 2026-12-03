import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createWoodTextures,
  createFeltTexture,
  createCoordinateTexture,
  createTabletopTexture
} from './textures.js';
import { createPieceMesh } from './pieces.js';

const SQUARE_SIZE = 1.0;
const BOARD_TOP_Y = 0.0;
const LIFT_SELECT_Y = 0.52;
const LIFT_DRAG_Y = 0.78;
const TRAY_PIECE_SCALE = 0.80;

// Tray center X coordinates (left = white tray, right = black tray)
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
  const subCol = safeSlot % 2; // 0 or 1
  const subRow = Math.floor(safeSlot / 2); // 0..7
  const xOffset = (subCol - 0.5) * 0.78;
  const zOffset = (3.5 - subRow) * 0.90;
  return new THREE.Vector3(baseX + xOffset, TRAY_SURFACE_Y, zOffset);
}

export class ChessBoardScene {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.pieceGroups = new Map(); // pieceId -> THREE.Group
    this.pieceStateMap = new Map(); // pieceId -> latest canonical piece data
    this.animations = new Map(); // pieceId -> { startPos, endPos, startScale, endScale, startTime, duration, arcHeight }
    this.remoteDrags = new Map(); // pieceId -> { x, z, updatedAt }

    // Camera spherical orbit state (smoothly interpolated)
    // Looking slightly below y=0 gently lifts the board in the viewport so bottom A–H labels sit cleanly above the dock
    this.cameraTarget = new THREE.Vector3(0, -0.18, 0);
    this.camYaw = 0; // 0 = White at bottom, Math.PI = Black at bottom
    this.targetYaw = 0;
    this.camPitch = 0.78; // ~45 deg from vertical -> lush 3D depth with zero overlap
    this.targetPitch = 0.78;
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
    this.hoverSquare = null; // { col, row } | { tray: true } | null

    // Right-click gentle orbit state
    this.isOrbiting = false;
    this.orbitLastPos = { x: 0, y: 0 };

    // Last drag broadcast throttle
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
      this.clock.getDelta(); // reset delta to avoid jump after idle pause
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
    this.renderer.toneMappingExposure = 0.96;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Subtle studio parlor reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.36;
    roomEnv.dispose();
    pmrem.dispose();
  }

  _initLighting() {
    // Warm sunlit sky + cozy wooden table bounce
    const hemi = new THREE.HemisphereLight('#fffaf0', '#7e5a3c', 0.72);
    this.scene.add(hemi);

    // Primary warm sunlight key light casting crisp soft shadows (angled to sculpt white & black curves!)
    const sun = new THREE.DirectionalLight('#fff2db', 1.38);
    sun.position.set(9.5, 13.5, 5.5);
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

    // Warm rim fill from opposite side so ebony pieces gleam cleanly without washing out ivory curves
    const rim = new THREE.DirectionalLight('#ffe8c8', 0.50);
    rim.position.set(-9.5, 7.5, -8.0);
    this.scene.add(rim);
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
      baseHex: '#e6d3b0',
      grainHex: '#c8a875',
      highlightHex: '#f5e7cc',
      seed: 311,
      size: 256,
      ringFreq: 4,
      streakFreq: 28,
      grainStrength: 0.30
    });

    const blackPieceTex = createWoodTextures({
      baseHex: '#35251d',
      grainHex: '#1b110c',
      highlightHex: '#543c2e',
      seed: 419,
      size: 256,
      ringFreq: 5,
      streakFreq: 28,
      grainStrength: 0.34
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
      whitePiece: new THREE.MeshStandardMaterial({
        map: whitePieceTex.map,
        bumpMap: whitePieceTex.bumpMap,
        bumpScale: 0.006,
        roughness: 0.35,
        metalness: 0.02
      }),
      blackPiece: new THREE.MeshStandardMaterial({
        map: blackPieceTex.map,
        bumpMap: blackPieceTex.bumpMap,
        bumpScale: 0.007,
        roughness: 0.25,
        metalness: 0.09
      }),
      bishopSlotLight: new THREE.MeshStandardMaterial({
        color: '#8c6940',
        roughness: 0.65,
        metalness: 0.02
      }),
      bishopSlotDark: new THREE.MeshStandardMaterial({
        color: '#120b08',
        roughness: 0.7,
        metalness: 0.04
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
    // Cozy sunlit wooden tabletop surrounding the board
    const tableGeo = new THREE.CylinderGeometry(28, 28, 0.5, 64);
    const tableMesh = new THREE.Mesh(tableGeo, this.materials.tabletop);
    tableMesh.position.y = -0.57;
    tableMesh.receiveShadow = true;
    this.scene.add(tableMesh);

    const boardGroup = new THREE.Group();
    this.scene.add(boardGroup);

    // Outer tiered mahogany frame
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

    // Thin inlaid brass border strip framing the 8x8 playing field
    const inlaySize = 8.10;
    const inlay = new THREE.Mesh(
      new THREE.BoxGeometry(inlaySize, 0.015, inlaySize),
      this.materials.brassInlay
    );
    inlay.position.y = -0.008;
    inlay.receiveShadow = true;
    boardGroup.add(inlay);

    // 64 individual inlaid wood squares with tiny organic UV offset per square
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

    // Crisp brass-gold A-H and 1-8 coordinate labels on all four borders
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

    // White bottom edge (A-H)
    addCoordStrip(files, 0, 4.35, 0);
    // Black top edge (A-H readable when sitting on Black side)
    addCoordStrip([...files].reverse(), 0, -4.35, Math.PI);
    // Left edge (8..1 from top to bottom for White)
    addCoordStrip(ranks, -4.35, 0, -Math.PI / 2, -Math.PI / 2);
    // Right edge (1..8 readable from Black side)
    addCoordStrip([...ranks].reverse(), 4.35, 0, Math.PI / 2, -Math.PI / 2);

    // Carved wooden side trays for captured / off-board pieces
    this.trayHitMeshes = [];
    this._buildSideTray(LEFT_TRAY_X, 'w');
    this._buildSideTray(RIGHT_TRAY_X, 'b');
  }

  _buildSideTray(centerX, colorLabel) {
    const trayGroup = new THREE.Group();
    trayGroup.position.set(centerX, -0.22, 0);

    // Outer wooden tray shell
    const outerW = 2.04;
    const outerD = 8.10;
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(outerW, 0.16, outerD),
      this.materials.frame
    );
    base.castShadow = true;
    base.receiveShadow = true;
    trayGroup.add(base);

    // Raised wooden rim walls around tray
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

    // Baize green felt liner inside tray
    const felt = new THREE.Mesh(
      new THREE.PlaneGeometry(outerW - rimT * 2, outerD - rimT * 2),
      this.materials.trayFelt
    );
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.082;
    felt.receiveShadow = true;
    trayGroup.add(felt);

    // Interactive click target covering the whole tray
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(outerW + 0.2, 0.3, outerD + 0.2),
      this.materials.invisibleHit
    );
    hit.position.y = 0.12;
    hit.userData.trayColor = colorLabel;
    trayGroup.add(hit);
    this.trayHitMeshes.push(hit);

    this.scene.add(trayGroup);
  }

  _buildOverlays() {
    // Last-move warm amber highlight tiles (from & to)
    const hlGeo = new THREE.PlaneGeometry(SQUARE_SIZE * 0.94, SQUARE_SIZE * 0.94);
    const fromMat = new THREE.MeshBasicMaterial({
      color: '#e8b64c',
      transparent: true,
      opacity: 0.34,
      depthWrite: false
    });
    const toMat = new THREE.MeshBasicMaterial({
      color: '#f2c14e',
      transparent: true,
      opacity: 0.48,
      depthWrite: false
    });

    this.lastFromHighlight = new THREE.Mesh(hlGeo, fromMat);
    this.lastFromHighlight.rotation.x = -Math.PI / 2;
    this.lastFromHighlight.position.y = 0.008;
    this.lastFromHighlight.visible = false;
    this.scene.add(this.lastFromHighlight);

    this.lastToHighlight = new THREE.Mesh(hlGeo, toMat);
    this.lastToHighlight.rotation.x = -Math.PI / 2;
    this.lastToHighlight.position.y = 0.009;
    this.lastToHighlight.visible = false;
    this.scene.add(this.lastToHighlight);

    // Active target square glow frame while dragging or placing a selected piece
    this.targetHighlight = new THREE.Group();
    const targetFill = new THREE.Mesh(
      new THREE.PlaneGeometry(SQUARE_SIZE * 0.96, SQUARE_SIZE * 0.96),
      new THREE.MeshBasicMaterial({
        color: '#ffcf5c',
        transparent: true,
        opacity: 0.36,
        depthWrite: false
      })
    );
    targetFill.rotation.x = -Math.PI / 2;
    this.targetHighlight.add(targetFill);

    const frameShape = new THREE.RingGeometry(0.38, 0.47, 4);
    const targetRing = new THREE.Mesh(
      frameShape,
      new THREE.MeshBasicMaterial({
        color: '#fff1b8',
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

    this.targetHighlight.position.y = 0.012;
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
    this.dragShadow.position.y = 0.015;
    this.dragShadow.visible = false;
    this.scene.add(this.dragShadow);

    // Tray drop glow highlight when dragging/selecting over a side tray
    this.trayGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.76, 7.82),
      new THREE.MeshBasicMaterial({
        color: '#f2c14e',
        transparent: true,
        opacity: 0.26,
        depthWrite: false
      })
    );
    this.trayGlow.rotation.x = -Math.PI / 2;
    this.trayGlow.position.set(LEFT_TRAY_X, -0.125, 0);
    this.trayGlow.visible = false;
    this.scene.add(this.trayGlow);
  }

  // Sync the 3D pieces to canonical state (with smooth parabolic animations!)
  syncPieces(pieces, { animate = true, lastMove = null } = {}) {
    const now = performance.now();

    for (const p of pieces) {
      const targetPos =
        p.zone === 'board' ? boardToWorld(p.col, p.row) : trayToWorld(p.color, p.traySlot);
      const targetScale = p.zone === 'tray' ? TRAY_PIECE_SCALE : 1.0;

      let group = this.pieceGroups.get(p.id);
      const prevState = this.pieceStateMap.get(p.id);

      // Rebuild mesh if first time or promoted to a different piece type
      if (!group || group.userData.type !== p.type) {
        const oldPos = group ? group.position.clone() : targetPos.clone();
        const oldScale = group ? group.scale.x : targetScale;
        if (group) {
          this.scene.remove(group);
        }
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

      // Clear stale remote drag for this piece once canonical state settles
      this.remoteDrags.delete(p.id);

      // Don't interrupt the piece the local user is actively dragging right now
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
    if (lastMove && lastMove.action === 'move' && lastMove.to?.zone === 'board') {
      const toPos = boardToWorld(lastMove.to.col, lastMove.to.row);
      this.lastToHighlight.position.set(toPos.x, 0.009, toPos.z);
      this.lastToHighlight.visible = true;

      if (lastMove.from?.zone === 'board') {
        const fromPos = boardToWorld(lastMove.from.col, lastMove.from.row);
        this.lastFromHighlight.position.set(fromPos.x, 0.008, fromPos.z);
        this.lastFromHighlight.visible = true;
      } else {
        this.lastFromHighlight.visible = false;
      }
    } else if (lastMove && lastMove.action === 'reset') {
      this.lastFromHighlight.visible = false;
      this.lastToHighlight.visible = false;
      this.clearSelection();
    } else {
      this.lastFromHighlight.visible = false;
      this.lastToHighlight.visible = false;
    }

    this.requestRender(true);
  }

  // Receive live drag preview from the other player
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

  toggleFlip() {
    this.setFlipped(!this.flipped);
    return this.flipped;
  }

  setTopDown(topDown) {
    this.isTopDown = Boolean(topDown);
    this.targetPitch = this.isTopDown ? 0.18 : 0.78;
    this._updateResponsiveDistance();
    this.requestRender(false);
  }

  toggleTopDown() {
    this.setTopDown(!this.isTopDown);
    return this.isTopDown;
  }

  resetCameraAngle() {
    this.targetYaw = this.flipped ? Math.PI : 0;
    this.targetPitch = this.isTopDown ? 0.18 : 0.78;
    this._updateResponsiveDistance();
    this.requestRender(false);
  }

  clearSelection() {
    if (this.selectedPieceId) {
      const oldId = this.selectedPieceId;
      this.selectedPieceId = null;
      this._settlePieceIfIdle(oldId);
      this.callbacks.onSelectionChange?.(null);
    }
    this.targetHighlight.visible = false;
    this.trayGlow.visible = false;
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

    // Ensure full board, all A–H / 1–8 borders, and both side trays fit cleanly between top bar and dock
    const baseDist = this.isTopDown ? 16.8 : 15.6;
    const aspectFactor = aspect < 1.35 ? 1.35 / Math.max(0.65, aspect) : 1.0;
    this.targetDist = Math.min(26.0, Math.max(13.0, baseDist * aspectFactor));
    this.requestRender(false);
  }

  _updatePointerNDC(event) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _pickPiece() {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = Array.from(this.pieceGroups.values());
    const hits = this.raycaster.intersectObjects(targets, true);
    for (const h of hits) {
      let obj = h.object;
      while (obj && !obj.userData.pieceId) {
        obj = obj.parent;
      }
      if (obj && obj.userData.pieceId) {
        return obj.userData.pieceId;
      }
    }
    return null;
  }

  _pickBoardOrTray(useDragPlane = false) {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hitPoint = new THREE.Vector3();
    const plane = useDragPlane ? this.dragPlane : this.boardPlane;
    const ok = this.raycaster.ray.intersectPlane(plane, hitPoint);
    if (!ok) return null;

    // Check if inside the 8x8 board bounds (with tiny forgiving margin)
    const colFloat = hitPoint.x / SQUARE_SIZE + 4.0;
    const rowFloat = 4.0 - hitPoint.z / SQUARE_SIZE;
    const col = Math.floor(colFloat);
    const row = Math.floor(rowFloat);

    if (col >= 0 && col <= 7 && row >= 0 && row <= 7) {
      return { zone: 'board', col, row, point: hitPoint };
    }

    // Check if over left or right side tray (generous drop area beside board)
    if (Math.abs(hitPoint.x) >= 4.45 && Math.abs(hitPoint.x) <= 7.8 && Math.abs(hitPoint.z) <= 4.7) {
      return {
        zone: 'tray',
        side: hitPoint.x < 0 ? 'w' : 'b',
        point: hitPoint
      };
    }

    return { zone: 'outside', point: hitPoint };
  }

  _updateTargetVisuals(pick, activePieceId) {
    const prevTargetVis = this.targetHighlight.visible;
    const prevTargetX = this.targetHighlight.position.x;
    const prevTargetZ = this.targetHighlight.position.z;
    const prevTrayVis = this.trayGlow.visible;

    if (!pick || !activePieceId) {
      this.targetHighlight.visible = false;
      this.trayGlow.visible = false;
    } else if (pick.zone === 'board') {
      const pos = boardToWorld(pick.col, pick.row);
      this.targetHighlight.position.set(pos.x, 0.014, pos.z);
      this.targetHighlight.visible = true;
      this.trayGlow.visible = false;
    } else if (pick.zone === 'tray') {
      const st = this.pieceStateMap.get(activePieceId);
      const trayX = st?.color === 'w' ? LEFT_TRAY_X : RIGHT_TRAY_X;
      this.trayGlow.position.set(trayX, -0.125, 0);
      this.trayGlow.visible = true;
      this.targetHighlight.visible = false;
    } else {
      this.targetHighlight.visible = false;
      this.trayGlow.visible = false;
    }

    if (
      prevTargetVis !== this.targetHighlight.visible ||
      prevTargetX !== this.targetHighlight.position.x ||
      prevTargetZ !== this.targetHighlight.position.z ||
      prevTrayVis !== this.trayGlow.visible
    ) {
      this.requestRender(false);
    }
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onContextMenu = (e) => e.preventDefault();
    dom.addEventListener('contextmenu', this._onContextMenu);

    this._onPointerDown = (e) => {
      this._updatePointerNDC(e);

      // Right-click starts gentle camera orbit (or cancels selection on tap)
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
        // User already clicked a piece earlier -> this click places or switches selection!
        if (hitPieceId === this.selectedPieceId) {
          // Clicking same piece again: allow starting a drag, or deselect on clean click
          this.pendingPieceId = hitPieceId;
          this.wasAlreadySelected = true;
          dom.setPointerCapture(e.pointerId);
          return;
        }

        if (hitPieceId) {
          const selState = this.pieceStateMap.get(this.selectedPieceId);
          const hitState = this.pieceStateMap.get(hitPieceId);

          // If clicking an opponent piece on the board -> capture it!
          if (hitState && hitState.zone === 'board' && selState && hitState.color !== selState.color) {
            const pieceToMove = this.selectedPieceId;
            this.selectedPieceId = null;
            this.callbacks.onSelectionChange?.(null);
            this.targetHighlight.visible = false;
            this.trayGlow.visible = false;
            this.callbacks.onMoveToBoard?.(pieceToMove, hitState.col, hitState.row);
            return;
          }

          // Otherwise switch selection smoothly to the newly clicked piece!
          const prev = this.selectedPieceId;
          this.selectedPieceId = null;
          this._settlePieceIfIdle(prev);
          this.pendingPieceId = hitPieceId;
          this.wasAlreadySelected = false;
          dom.setPointerCapture(e.pointerId);
          return;
        }

        // Clicked empty board square or tray while holding a selected piece!
        const pick = this._pickBoardOrTray(false);
        const pieceToMove = this.selectedPieceId;
        this.selectedPieceId = null;
        this.callbacks.onSelectionChange?.(null);
        this.targetHighlight.visible = false;
        this.trayGlow.visible = false;

        if (pick?.zone === 'board') {
          this.callbacks.onMoveToBoard?.(pieceToMove, pick.col, pick.row);
        } else if (pick?.zone === 'tray') {
          this.callbacks.onMoveToTray?.(pieceToMove);
        } else {
          this._settlePieceIfIdle(pieceToMove);
        }
        return;
      }

      // No piece currently click-selected
      if (hitPieceId) {
        this.pendingPieceId = hitPieceId;
        this.wasAlreadySelected = false;
        dom.setPointerCapture(e.pointerId);
      }
    };

    this._onPointerMove = (e) => {
      this._updatePointerNDC(e);

      // Gentle right-click orbit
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

      // Check if pending click turns into smooth drag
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

      // Actively dragging a piece in 3D!
      if (this.draggingPieceId && e.pointerId === this.activePointerId) {
        const pick = this._pickBoardOrTray(true);
        const group = this.pieceGroups.get(this.draggingPieceId);
        if (pick && group) {
          const clampedX = Math.max(-7.3, Math.min(7.3, pick.point.x));
          const clampedZ = Math.max(-4.8, Math.min(4.8, pick.point.z));
          group.position.set(clampedX, LIFT_DRAG_Y, clampedZ);
          group.scale.setScalar(1.03);

          this.dragShadow.position.set(clampedX, 0.016, clampedZ);
          this.dragShadow.visible = true;
          this._updateTargetVisuals(pick, this.draggingPieceId);
          this.requestRender(true);

          // Broadcast live floating drag position to the other PC (throttled)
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

      // Hover state when not dragging
      if (this.selectedPieceId) {
        const pick = this._pickBoardOrTray(false);
        this._updateTargetVisuals(pick, this.selectedPieceId);
        dom.style.cursor = pick && (pick.zone === 'board' || pick.zone === 'tray') ? 'pointer' : 'default';
      } else {
        const hitId = this._pickPiece();
        if (hitId !== this.hoveredPieceId) {
          this.hoveredPieceId = hitId;
          this.callbacks.onHoverPiece?.(hitId);
          this.requestRender(false);
        }
        dom.style.cursor = hitId ? 'grab' : 'default';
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

      // Finish drag
      if (this.draggingPieceId) {
        const pieceId = this.draggingPieceId;
        this.draggingPieceId = null;
        this.pendingPieceId = null;
        dom.style.cursor = 'grab';
        this.dragShadow.visible = false;
        this.targetHighlight.visible = false;
        this.trayGlow.visible = false;

        this.callbacks.onDragMove?.({ pieceId, active: false });
        this.callbacks.onSelectionChange?.(null);

        this._updatePointerNDC(e);
        const pick = this._pickBoardOrTray(true);
        const st = this.pieceStateMap.get(pieceId);

        if (pick?.zone === 'board') {
          if (st && st.zone === 'board' && st.col === pick.col && st.row === pick.row) {
            this._settlePieceIfIdle(pieceId);
          } else {
            this.callbacks.onMoveToBoard?.(pieceId, pick.col, pick.row);
          }
        } else if (pick?.zone === 'tray' || pick?.zone === 'outside') {
          if (st && st.zone === 'board' && pick.zone === 'tray') {
            this.callbacks.onMoveToTray?.(pieceId);
          } else {
            this._settlePieceIfIdle(pieceId);
          }
        } else {
          this._settlePieceIfIdle(pieceId);
        }
        this.requestRender(true);
        return;
      }

      // Finish clean click on a piece (toggle click-selection!)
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
      this.targetDist = Math.max(9.5, Math.min(23.5, this.targetDist + e.deltaY * 0.008));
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

    // Smooth camera orbit interpolation (snaps cleanly when settled)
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

    // Update parabolic piece movement animations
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

    // Smoothly lift click-selected piece to floating height and settle cleanly
    if (this.selectedPieceId && !this.draggingPieceId) {
      const group = this.pieceGroups.get(this.selectedPieceId);
      const st = this.pieceStateMap.get(this.selectedPieceId);
      if (group && st) {
        const restPos = st.zone === 'board' ? boardToWorld(st.col, st.row) : trayToWorld(st.color, st.traySlot);
        const liftY = Math.max(BOARD_TOP_Y, restPos.y) + LIFT_SELECT_Y;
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

    // Apply live remote drag hovering (when Opa or Elias holds a piece on the other PC!)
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

    // Subtle golden selection/hover halo & micro hover lift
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

      // Tiny tactile hover lift when resting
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
