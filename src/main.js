import './style.css';
import {
  createInitialPieces,
  clonePieces,
  applyMoveToBoard,
  applyMoveToTray,
  applyPromotePiece,
  formatMoveDescription,
  getFullPieceName,
  isValidPiecesPayload,
  ROLE_LABELS
} from './game/state.js';
import { ChessBoardScene } from './scene/boardScene.js';
import { RealtimeSync, sanitizeRoomCode } from './net/sync.js';
import { sound } from './audio/sound.js';

const DEFAULT_ROOM = 'unser-tisch-7492';
const MAX_HISTORY = 60;

function getRoomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tisch');
  return raw ? sanitizeRoomCode(raw) : DEFAULT_ROOM;
}

function getRoomDisplayName(roomCode) {
  if (roomCode === DEFAULT_ROOM) return 'Unser Tisch';
  return `Tisch „${roomCode}“`;
}

function loadCachedGame(roomCode) {
  try {
    const raw = localStorage.getItem(`eos_game_${roomCode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.rev !== 'number' || !isValidPiecesPayload(parsed.pieces)) {
      return null;
    }
    // Discard very stale local cache (> 24h) so fresh games start cleanly if broker was restarted
    if (typeof parsed.ts === 'number' && Date.now() - parsed.ts > 24 * 60 * 60 * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedGame(roomCode, state) {
  try {
    localStorage.setItem(`eos_game_${roomCode}`, JSON.stringify(state));
  } catch {
    // ignore quota issues
  }
}

class App {
  constructor() {
    this.roomCode = getRoomFromUrl();
    this.role = null; // 'elias' | 'opa'
    this.connected = false;
    this.peers = [];

    const cached = loadCachedGame(this.roomCode);
    this.state = cached || {
      rev: 0,
      ts: 0,
      pieces: createInitialPieces(),
      lastMove: null
    };

    this.undoStack = []; // local history of { pieces, lastMove }
    this.pendingPromoPieceId = null;
    this.toastTimer = null;

    this._cacheElements();
    this._initScene();
    this._bindUI();
    this._initWelcome();
    this._syncSoundButton();
    this._updateUndoButton();
    this._renderLastMove();
  }

  _cacheElements() {
    this.elStage = document.getElementById('board-stage');
    this.elRoomLabel = document.getElementById('room-label');
    this.elStatusDot = document.getElementById('status-dot');
    this.elPresenceText = document.getElementById('presence-text');
    this.elLastMove = document.getElementById('last-move-line');
    this.elRoleIcon = document.getElementById('role-icon');
    this.elRoleName = document.getElementById('role-name');
    this.elToast = document.getElementById('toast');

    this.elActionHint = document.getElementById('action-hint');
    this.elActionHintText = document.getElementById('action-hint-text');
    this.btnCancelSelect = document.getElementById('btn-cancel-select');

    this.elPromoBar = document.getElementById('promo-bar');
    this.btnPromoDismiss = document.getElementById('btn-promo-dismiss');

    this.btnSwitchRole = document.getElementById('btn-switch-role');
    this.btnShare = document.getElementById('btn-share');
    this.btnHelp = document.getElementById('btn-help');

    this.btnUndo = document.getElementById('btn-undo');
    this.btnFlip = document.getElementById('btn-flip');
    this.btnView = document.getElementById('btn-view');
    this.elViewLabel = document.getElementById('view-label');
    this.btnWave = document.getElementById('btn-wave');
    this.btnSound = document.getElementById('btn-sound');
    this.elSoundOn = document.getElementById('sound-icon-on');
    this.elSoundOff = document.getElementById('sound-icon-off');
    this.elSoundLabel = document.getElementById('sound-label');
    this.btnNewGame = document.getElementById('btn-new-game');

    this.modalWelcome = document.getElementById('welcome-modal');
    this.btnPickElias = document.getElementById('pick-elias');
    this.btnPickOpa = document.getElementById('pick-opa');
    this.badgeElias = document.getElementById('badge-elias');
    this.badgeOpa = document.getElementById('badge-opa');

    this.modalReset = document.getElementById('reset-modal');
    this.btnResetCancel = document.getElementById('btn-reset-cancel');
    this.btnResetConfirm = document.getElementById('btn-reset-confirm');

    this.modalShare = document.getElementById('share-modal');
    this.inputShareUrl = document.getElementById('share-url-input');
    this.btnCopyLink = document.getElementById('btn-copy-link');
    this.formRoom = document.getElementById('room-form');
    this.inputRoomCode = document.getElementById('room-code-input');
    this.btnShareClose = document.getElementById('btn-share-close');

    this.modalHelp = document.getElementById('help-modal');
    this.btnHelpClose = document.getElementById('btn-help-close');

    this.elRoomLabel.textContent = getRoomDisplayName(this.roomCode);
  }

  _initScene() {
    this.boardScene = new ChessBoardScene(this.elStage, {
      onPickup: () => {
        sound.playPickup();
      },
      onHoverPiece: (pieceId) => {
        if (this.boardScene.selectedPieceId || this.boardScene.draggingPieceId) return;
        if (!pieceId) {
          this._hideActionHint();
          return;
        }
        const piece = this.state.pieces.find((p) => p.id === pieceId);
        if (piece) {
          this._showActionHint(getFullPieceName(piece.color, piece.type), false);
        }
      },
      onSelectionChange: (pieceId) => {
        if (!pieceId) {
          this._hideActionHint();
          return;
        }
        const piece = this.state.pieces.find((p) => p.id === pieceId);
        if (piece) {
          const name = getFullPieceName(piece.color, piece.type);
          this._showActionHint(`${name} – klicke auf ein Feld zum Absetzen (oder auf die Ablage)`, true);
        }
      },
      onDragMove: (dragData) => {
        this.sync?.publishDrag(dragData);
      },
      onMoveToBoard: (pieceId, col, row) => {
        this._handleLocalMoveToBoard(pieceId, col, row);
      },
      onMoveToTray: (pieceId) => {
        this._handleLocalMoveToTray(pieceId);
      }
    });

    this.boardScene.syncPieces(this.state.pieces, {
      animate: false,
      lastMove: this.state.lastMove
    });
  }

  _initWelcome() {
    let savedRole = null;
    try {
      savedRole = localStorage.getItem('eos_role');
    } catch {
      // ignore
    }

    if (savedRole === 'elias') {
      this.badgeElias.hidden = false;
    } else if (savedRole === 'opa') {
      this.badgeOpa.hidden = false;
    }

    this.btnPickElias.addEventListener('click', () => this._enterAs('elias'));
    this.btnPickOpa.addEventListener('click', () => this._enterAs('opa'));
  }

  _enterAs(role) {
    const firstJoin = !this.role;
    this.role = role;

    try {
      localStorage.setItem('eos_role', role);
    } catch {
      // ignore
    }

    this.modalWelcome.hidden = true;
    this.elRoleName.textContent = ROLE_LABELS[role];
    this.elRoleIcon.textContent = role === 'elias' ? '♔' : '♚';

    // Default orientation: Elias sits with White at bottom, Opa sits with Black at bottom!
    this.boardScene.setFlipped(role === 'opa', { immediate: firstJoin });
    sound.playPickup();

    if (!this.sync) {
      this._startSync();
    } else {
      this.sync.setRole(role);
      this._renderPresence();
    }
  }

  _startSync() {
    this.sync = new RealtimeSync({
      roomCode: this.roomCode,
      role: this.role,
      callbacks: {
        onConnectionChange: ({ connected }) => {
          this.connected = connected;
          this._renderPresence();
        },
        onPeersChange: (peers, newlyJoinedRole) => {
          this.peers = peers;
          this._renderPresence();
          if (newlyJoinedRole && ROLE_LABELS[newlyJoinedRole]) {
            sound.playJoin();
            this._showToast(`${ROLE_LABELS[newlyJoinedRole]} ist jetzt am Brett!`);
          }
        },
        onRemoteState: (remoteState) => {
          this._applyRemoteState(remoteState);
        },
        onRemoteDrag: (dragData) => {
          this.boardScene.applyRemoteDrag(dragData);
        },
        onWave: (fromRole) => {
          const who = ROLE_LABELS[fromRole] || 'Dein Mitspieler';
          sound.playWave();
          this._showToast(`👋 ${who} winkt dir zu!`, 5500);
        }
      }
    });

    this.sync.start(this.state);
  }

  _nextRevision() {
    return Math.max((this.state.rev || 0) + 1, Date.now());
  }

  _pushUndoSnapshot() {
    this.undoStack.push({
      pieces: clonePieces(this.state.pieces),
      lastMove: this.state.lastMove ? { ...this.state.lastMove } : null
    });
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this._updateUndoButton();
  }

  _commitLocalState(nextPieces, lastMove) {
    this.state = {
      rev: this._nextRevision(),
      ts: Date.now(),
      pieces: nextPieces,
      lastMove
    };

    saveCachedGame(this.roomCode, this.state);
    this.boardScene.syncPieces(this.state.pieces, {
      animate: true,
      lastMove: this.state.lastMove
    });
    this._renderLastMove();
    this.sync?.publishState(this.state);
  }

  _handleLocalMoveToBoard(pieceId, col, row) {
    this._hidePromoBar();
    const res = applyMoveToBoard(this.state.pieces, pieceId, col, row);
    if (!res) return;

    this._pushUndoSnapshot();

    const lastMove = {
      action: 'move',
      by: this.role || 'elias',
      pieceId: res.movingPiece.id,
      pieceType: res.movingPiece.type,
      pieceColor: res.movingPiece.color,
      from: res.from,
      to: res.to,
      capturedType: res.capturedPiece ? res.capturedPiece.type : null
    };

    if (res.capturedPiece) {
      sound.playCapture();
    } else {
      sound.playPlace();
    }

    this._commitLocalState(res.pieces, lastMove);

    // Friendly optional pawn promotion helper when a pawn reaches the last rank
    if (
      res.movingPiece.type === 'p' &&
      ((res.movingPiece.color === 'w' && row === 7) ||
        (res.movingPiece.color === 'b' && row === 0))
    ) {
      this._showPromoBar(res.movingPiece.id);
    }
  }

  _handleLocalMoveToTray(pieceId) {
    this._hidePromoBar();
    const res = applyMoveToTray(this.state.pieces, pieceId);
    if (!res) return;

    this._pushUndoSnapshot();

    const lastMove = {
      action: 'move',
      by: this.role || 'elias',
      pieceId: res.movingPiece.id,
      pieceType: res.movingPiece.type,
      pieceColor: res.movingPiece.color,
      from: res.from,
      to: res.to,
      capturedType: null
    };

    sound.playPlace();
    this._commitLocalState(res.pieces, lastMove);
  }

  _handleLocalPromote(newType) {
    if (!this.pendingPromoPieceId) return;
    const pieceId = this.pendingPromoPieceId;
    this._hidePromoBar();

    const res = applyPromotePiece(this.state.pieces, pieceId, newType);
    if (!res) return;

    this._pushUndoSnapshot();

    const lastMove = {
      action: 'promote',
      by: this.role || 'elias',
      pieceId: res.piece.id,
      pieceType: res.piece.type,
      pieceColor: res.piece.color,
      from: null,
      to: res.piece.zone === 'board' ? { zone: 'board', col: res.piece.col, row: res.piece.row } : null,
      capturedType: null
    };

    sound.playPlace();
    this._commitLocalState(res.pieces, lastMove);
  }

  _handleUndo() {
    if (this.undoStack.length === 0) return;
    this._hidePromoBar();
    this.boardScene.clearSelection();

    const prev = this.undoStack.pop();
    this._updateUndoButton();

    const lastMove = {
      action: 'undo',
      by: this.role || 'elias'
    };

    sound.playUndo();
    this._commitLocalState(prev.pieces, lastMove);
  }

  _handleResetConfirm() {
    this.modalReset.hidden = true;
    this._hidePromoBar();
    this.boardScene.clearSelection();

    this._pushUndoSnapshot();

    const lastMove = {
      action: 'reset',
      by: this.role || 'elias'
    };

    sound.playReset();
    this._commitLocalState(createInitialPieces(), lastMove);
    this._showToast('Neues Spiel ist aufgebaut!');
  }

  _applyRemoteState(remoteState) {
    // Save current board into local undo stack so either player can undo even move 1
    if (this.state.pieces && this.state.pieces.length === 32) {
      this._pushUndoSnapshot();
    }

    this._hidePromoBar();
    this.boardScene.clearSelection();

    this.state = {
      rev: remoteState.rev,
      ts: remoteState.ts || Date.now(),
      pieces: clonePieces(remoteState.pieces),
      lastMove: remoteState.lastMove || null
    };

    saveCachedGame(this.roomCode, this.state);
    this.boardScene.syncPieces(this.state.pieces, {
      animate: true,
      lastMove: this.state.lastMove
    });
    this._renderLastMove();

    const action = this.state.lastMove?.action;
    if (action === 'reset') {
      sound.playReset();
      this._showToast(formatMoveDescription(this.state.lastMove));
    } else if (action === 'undo') {
      sound.playUndo();
    } else if (this.state.lastMove?.capturedType) {
      sound.playCapture();
    } else if (action === 'move' || action === 'promote') {
      sound.playPlace();
    }
  }

  _renderPresence() {
    const partnerRole = this.role === 'opa' ? 'elias' : 'opa';
    const partnerName = ROLE_LABELS[partnerRole];

    if (!this.connected) {
      this.elStatusDot.className = 'status-dot connecting';
      this.elPresenceText.textContent = 'Verbinde mit dem Tisch…';
      return;
    }

    const partnerOnline = this.peers.some((p) => p.role === partnerRole);
    const anyPeerOnline = this.peers.length > 0;

    if (partnerOnline) {
      this.elStatusDot.className = 'status-dot online';
      this.elPresenceText.textContent = `${partnerName} ist am Brett`;
    } else if (anyPeerOnline) {
      this.elStatusDot.className = 'status-dot online';
      this.elPresenceText.textContent = 'Zweiter Computer verbunden';
    } else {
      this.elStatusDot.className = 'status-dot waiting';
      this.elPresenceText.textContent = `Online · Warte auf ${partnerName}`;
    }
  }

  _renderLastMove() {
    this.elLastMove.textContent = formatMoveDescription(this.state.lastMove);
  }

  _updateUndoButton() {
    this.btnUndo.disabled = this.undoStack.length === 0;
  }

  _syncSoundButton() {
    const on = sound.enabled;
    this.btnSound.setAttribute('aria-pressed', String(on));
    this.elSoundOn.hidden = !on;
    this.elSoundOff.hidden = on;
    this.elSoundLabel.textContent = on ? 'Ton an' : 'Ton aus';
  }

  _showActionHint(text, showCancel) {
    if (!this.elPromoBar.hidden) return;
    this.elActionHintText.textContent = text;
    this.btnCancelSelect.hidden = !showCancel;
    this.elActionHint.hidden = false;
  }

  _hideActionHint() {
    this.elActionHint.hidden = true;
  }

  _showPromoBar(pieceId) {
    this.pendingPromoPieceId = pieceId;
    this._hideActionHint();
    this.elPromoBar.hidden = false;
  }

  _hidePromoBar() {
    this.pendingPromoPieceId = null;
    this.elPromoBar.hidden = true;
  }

  _showToast(message, duration = 3000) {
    clearTimeout(this.toastTimer);
    this.elToast.textContent = message;
    this.elToast.hidden = false;
    // Restart animation cleanly
    this.elToast.style.animation = 'none';
    void this.elToast.offsetHeight;
    this.elToast.style.animation = '';

    this.toastTimer = setTimeout(() => {
      this.elToast.hidden = true;
    }, duration);
  }

  _getShareUrl() {
    const url = new URL(window.location.href);
    if (this.roomCode === DEFAULT_ROOM) {
      url.searchParams.delete('tisch');
    } else {
      url.searchParams.set('tisch', this.roomCode);
    }
    return url.toString();
  }

  _bindUI() {
    this.btnCancelSelect.addEventListener('click', () => {
      this.boardScene.clearSelection();
    });

    this.btnUndo.addEventListener('click', () => this._handleUndo());

    this.btnFlip.addEventListener('click', () => {
      const flipped = this.boardScene.toggleFlip();
      sound.playPickup();
      this._showToast(flipped ? 'Brett gedreht – Schwarz unten' : 'Brett gedreht – Weiß unten', 2000);
    });

    this.btnView.addEventListener('click', () => {
      const topDown = this.boardScene.toggleTopDown();
      this.elViewLabel.textContent = topDown ? '3D-Sicht' : 'Von oben';
      this.btnView.classList.toggle('is-active', topDown);
      sound.playPickup();
    });

    this.btnWave.addEventListener('click', () => {
      sound.playWave();
      this.sync?.sendWave();
      const partnerName = this.role === 'opa' ? 'Elias' : 'Opa';
      this._showToast(`👋 Du winkst ${partnerName} zu!`);
    });

    this.btnSound.addEventListener('click', () => {
      sound.toggle();
      this._syncSoundButton();
    });

    // New game confirmation modal
    this.btnNewGame.addEventListener('click', () => {
      this.modalReset.hidden = false;
    });
    this.btnResetCancel.addEventListener('click', () => {
      this.modalReset.hidden = true;
    });
    this.btnResetConfirm.addEventListener('click', () => this._handleResetConfirm());

    // Role switcher
    this.btnSwitchRole.addEventListener('click', () => {
      this.modalWelcome.hidden = false;
    });

    // Share modal
    this.btnShare.addEventListener('click', () => {
      this.inputShareUrl.value = this._getShareUrl();
      this.inputRoomCode.value = this.roomCode === DEFAULT_ROOM ? '' : this.roomCode;
      this.modalShare.hidden = false;
    });
    this.btnShareClose.addEventListener('click', () => {
      this.modalShare.hidden = true;
    });
    this.btnCopyLink.addEventListener('click', async () => {
      const link = this._getShareUrl();
      try {
        await navigator.clipboard.writeText(link);
        this._showToast('✓ Link kopiert! Einfach an den anderen PC schicken.');
      } catch {
        this.inputShareUrl.select();
        document.execCommand('copy');
        this._showToast('✓ Link kopiert!');
      }
      this.modalShare.hidden = true;
    });
    this.formRoom.addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = this.inputRoomCode.value.trim();
      const url = new URL(window.location.href);
      if (!entered) {
        url.searchParams.delete('tisch');
      } else {
        url.searchParams.set('tisch', sanitizeRoomCode(entered));
      }
      window.location.href = url.toString();
    });

    // Help modal
    this.btnHelp.addEventListener('click', () => {
      this.modalHelp.hidden = false;
    });
    this.btnHelpClose.addEventListener('click', () => {
      this.modalHelp.hidden = true;
    });

    // Promotion buttons
    this.elPromoBar.querySelectorAll('[data-promote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._handleLocalPromote(btn.dataset.promote);
      });
    });
    this.btnPromoDismiss.addEventListener('click', () => this._hidePromoBar());

    // Click backdrop to close secondary modals
    [this.modalReset, this.modalShare, this.modalHelp].forEach((modal) => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.hidden = true;
      });
    });

    // Escape closes secondary modals
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.modalReset.hidden = true;
        this.modalShare.hidden = true;
        this.modalHelp.hidden = true;
      }
    });
  }
}

new App();
