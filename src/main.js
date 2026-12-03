import './style.css';
import {
  replayHistory,
  getLegalTargetsForSquare,
  formatMoveDescription,
  getFullPieceName,
  squareName,
  normalizeRole,
  roleForColor,
  colorForRole,
  ROLE_LABELS
} from './game/state.js';
import { ChessBoardScene } from './scene/boardScene.js';
import { RealtimeSync, sanitizeRoomCode } from './net/sync.js';
import { sound } from './audio/sound.js';

const DEFAULT_ROOM = 'eliah-opa-7492';

function getRoomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tisch');
  return raw ? sanitizeRoomCode(raw) : DEFAULT_ROOM;
}

function loadCachedGame(roomCode) {
  try {
    const raw = localStorage.getItem(`eos2_game_${roomCode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.rev !== 'number' || !Array.isArray(parsed.history)) {
      return null;
    }
    if (typeof parsed.ts === 'number' && Date.now() - parsed.ts > 24 * 60 * 60 * 1000) {
      return null;
    }
    const replayed = replayHistory(parsed.history);
    if (!replayed.valid) return null;
    return { state: parsed, replayed };
  } catch {
    return null;
  }
}

function saveCachedGame(roomCode, state) {
  try {
    localStorage.setItem(`eos2_game_${roomCode}`, JSON.stringify(state));
  } catch {
    // ignore
  }
}

class App {
  constructor() {
    this.roomCode = getRoomFromUrl();
    this.role = null; // 'eliah' | 'opa'

    const cached = loadCachedGame(this.roomCode);
    if (cached) {
      this.state = cached.state;
      this.game = cached.replayed;
    } else {
      this.state = {
        rev: 0,
        ts: 0,
        history: [],
        lastMove: null
      };
      this.game = replayHistory([]);
    }

    this.pendingPromotion = null; // { from, to }
    this.toastTimer = null;

    this._cacheElements();
    this._initScene();
    this._bindUI();
    this._initWelcome();
    this._updateTurnBox();
    this._updateUndoButton();
    this._renderLastMove();
  }

  _cacheElements() {
    this.elStage = document.getElementById('board-stage');
    this.elTurnBox = document.getElementById('turn-box');
    this.elTurnPiece = document.getElementById('turn-piece');
    this.elTurnTitle = document.getElementById('turn-title');
    this.elTurnSub = document.getElementById('turn-sub');
    this.elTurnBadge = document.getElementById('turn-badge');
    this.elLastMove = document.getElementById('last-move-line');

    this.elRoleIcon = document.getElementById('role-icon');
    this.elRoleName = document.getElementById('role-name');
    this.elToast = document.getElementById('toast');

    this.elActionHint = document.getElementById('action-hint');
    this.elActionHintText = document.getElementById('action-hint-text');
    this.btnCancelSelect = document.getElementById('btn-cancel-select');

    this.elPromoBar = document.getElementById('promo-bar');
    this.btnPromoCancel = document.getElementById('btn-promo-cancel');

    this.btnSwitchRole = document.getElementById('btn-switch-role');
    this.btnUndo = document.getElementById('btn-undo');
    this.btnView = document.getElementById('btn-view');
    this.elViewLabel = document.getElementById('view-label');
    this.btnNewGame = document.getElementById('btn-new-game');

    this.modalWelcome = document.getElementById('welcome-modal');
    this.btnPickEliah = document.getElementById('pick-eliah');
    this.btnPickOpa = document.getElementById('pick-opa');
    this.badgeEliah = document.getElementById('badge-eliah');
    this.badgeOpa = document.getElementById('badge-opa');

    this.modalReset = document.getElementById('reset-modal');
    this.btnResetCancel = document.getElementById('btn-reset-cancel');
    this.btnResetConfirm = document.getElementById('btn-reset-confirm');
  }

  _getPieceById(pieceId) {
    return this.game.pieces.find((p) => p.id === pieceId) || null;
  }

  _canMovePiece(pieceId) {
    if (this.game.isGameOver || this.pendingPromotion) return false;
    const piece = this._getPieceById(pieceId);
    if (!piece || piece.zone !== 'board') return false;

    // Must be this color's turn AND match the player's side (Eliah = White, Opa = Black)
    if (piece.color !== this.game.turn) return false;
    if (this.role && colorForRole(this.role) !== piece.color) return false;

    const sq = squareName(piece.col, piece.row);
    const legal = getLegalTargetsForSquare(this.game.chess, sq);
    return legal.length > 0;
  }

  _initScene() {
    this.boardScene = new ChessBoardScene(this.elStage, {
      canSelectPiece: (pieceId) => this._canMovePiece(pieceId),
      onBlockedPieceClick: (pieceId) => {
        if (this.game.isGameOver) {
          this._showToast('Die Partie ist beendet – startet einfach ein neues Spiel.');
          return;
        }
        const piece = this._getPieceById(pieceId);
        if (!piece || piece.zone !== 'board') return;

        const turnRole = roleForColor(this.game.turn);
        const turnName = ROLE_LABELS[turnRole];

        if (this.role && colorForRole(this.role) !== this.game.turn) {
          this._showToast(`Gerade ist ${turnName} am Zug.`, 2200);
          return;
        }
        if (piece.color !== this.game.turn) {
          this._showToast(`Du spielst mit ${this.game.turn === 'w' ? 'Weiß' : 'Schwarz'}.`, 2000);
          return;
        }

        const name = getFullPieceName(piece.color, piece.type);
        this._showToast(`${name} hat gerade keinen gültigen Zug.`, 2200);
      },
      onPickup: () => {
        sound.playPickup();
      },
      onHoverPiece: (pieceId) => {
        if (this.boardScene.selectedPieceId || this.boardScene.draggingPieceId) return;
        if (!pieceId) {
          this._hideActionHint();
          return;
        }
        const piece = this._getPieceById(pieceId);
        if (piece) {
          this._showActionHint(getFullPieceName(piece.color, piece.type), false);
        }
      },
      onSelectionChange: (pieceId) => {
        if (!pieceId) {
          this.boardScene.setLegalTargets([]);
          this._hideActionHint();
          return;
        }
        const piece = this._getPieceById(pieceId);
        if (!piece || piece.zone !== 'board') {
          this.boardScene.setLegalTargets([]);
          return;
        }
        const sq = squareName(piece.col, piece.row);
        const targets = getLegalTargetsForSquare(this.game.chess, sq);
        this.boardScene.setLegalTargets(targets);

        const name = getFullPieceName(piece.color, piece.type);
        this._showActionHint(`${name} – wähle ein markiertes Zielfeld`, true);
      },
      onDragMove: (dragData) => {
        this.sync?.publishDrag(dragData);
      },
      onAttemptMove: (fromSq, toSq) => {
        this._attemptLocalMove(fromSq, toSq);
      }
    });

    this.boardScene.syncPieces(this.game.pieces, {
      animate: false,
      lastMove: this.state.lastMove,
      checkedKingSquare: this.game.checkedKingSquare
    });
  }

  _initWelcome() {
    let savedRole = null;
    try {
      savedRole = normalizeRole(localStorage.getItem('eos_role'));
    } catch {
      // ignore
    }

    if (savedRole === 'eliah') {
      this.badgeEliah.hidden = false;
    } else if (savedRole === 'opa') {
      this.badgeOpa.hidden = false;
    }

    this.btnPickEliah.addEventListener('click', () => this._enterAs('eliah'));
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
    this.elRoleIcon.textContent = role === 'eliah' ? '♔' : '♚';

    this.boardScene.clearSelection();
    this.boardScene.setFlipped(role === 'opa', { immediate: firstJoin });
    this._updateTurnBox();
    sound.playPickup();

    if (!this.sync) {
      this._startSync();
    } else {
      this.sync.setRole(role);
    }
  }

  _startSync() {
    this.sync = new RealtimeSync({
      roomCode: this.roomCode,
      role: this.role,
      callbacks: {
        onRemoteState: (remoteState, replayed) => {
          this._applyRemoteState(remoteState, replayed);
        },
        onRemoteDrag: (dragData) => {
          this.boardScene.applyRemoteDrag(dragData);
        }
      }
    });

    this.sync.start(this.state);
  }

  _nextRevision() {
    return Math.max((this.state.rev || 0) + 1, Date.now());
  }

  _attemptLocalMove(fromSq, toSq) {
    const targets = getLegalTargetsForSquare(this.game.chess, fromSq);
    const chosen = targets.find((t) => t.square === toSq);
    if (!chosen) return;

    if (chosen.isPromotion) {
      this.pendingPromotion = { from: fromSq, to: toSq };
      this._hideActionHint();
      this.elPromoBar.hidden = false;
      return;
    }

    this._commitLegalMove(fromSq, toSq);
  }

  _commitLegalMove(fromSq, toSq, promotion = undefined) {
    const uci = promotion ? `${fromSq}${toSq}${promotion}` : `${fromSq}${toSq}`;
    const nextHistory = [...this.state.history, uci];
    const nextGame = replayHistory(nextHistory);
    if (!nextGame.valid) return;

    const mv = nextGame.lastVerbose;
    const lastMove = {
      action: 'move',
      by: this.role || roleForColor(mv.color),
      from: mv.from,
      to: mv.to,
      pieceType: mv.piece,
      pieceColor: mv.color,
      capturedType: mv.captured || null,
      promotion: mv.promotion || null,
      flags: mv.flags || ''
    };

    if (mv.captured || (mv.flags && mv.flags.includes('e'))) {
      sound.playCapture();
    } else {
      sound.playPlace();
    }

    this._commitState(nextHistory, nextGame, lastMove);

    if (nextGame.isCheckmate) {
      const winner = ROLE_LABELS[roleForColor(mv.color)];
      this._showToast(`🏆 Schachmatt! ${winner} hat gewonnen!`, 5500);
    } else if (nextGame.isStalemate) {
      this._showToast('Unentschieden – Patt!', 5000);
    } else if (nextGame.inCheck) {
      this._showToast('Schach!', 2400);
    }
  }

  _commitState(nextHistory, nextGame, lastMove) {
    this.pendingPromotion = null;
    this.elPromoBar.hidden = true;
    this.boardScene.clearSelection();

    this.game = nextGame;
    this.state = {
      rev: this._nextRevision(),
      ts: Date.now(),
      history: nextHistory,
      lastMove
    };

    saveCachedGame(this.roomCode, this.state);
    this.boardScene.syncPieces(this.game.pieces, {
      animate: true,
      lastMove: this.state.lastMove,
      checkedKingSquare: this.game.checkedKingSquare
    });

    this._updateTurnBox();
    this._updateUndoButton();
    this._renderLastMove();
    this.sync?.publishState(this.state);
  }

  _handleUndo() {
    if (this.state.history.length === 0) return;

    const nextHistory = this.state.history.slice(0, -1);
    const nextGame = replayHistory(nextHistory);
    if (!nextGame.valid) return;

    const lastMove = {
      action: 'undo',
      by: this.role || 'eliah'
    };

    sound.playUndo();
    this._commitState(nextHistory, nextGame, lastMove);
  }

  _handleResetConfirm() {
    this.modalReset.hidden = true;
    const nextGame = replayHistory([]);

    const lastMove = {
      action: 'reset',
      by: this.role || 'eliah'
    };

    sound.playReset();
    this._commitState([], nextGame, lastMove);
    this._showToast('Neues Spiel ist aufgebaut!');
  }

  _applyRemoteState(remoteState, replayed) {
    this.pendingPromotion = null;
    this.elPromoBar.hidden = true;
    this.boardScene.clearSelection();

    this.game = replayed;
    this.state = {
      rev: remoteState.rev,
      ts: remoteState.ts || Date.now(),
      history: [...remoteState.history],
      lastMove: remoteState.lastMove || null
    };

    saveCachedGame(this.roomCode, this.state);
    this.boardScene.syncPieces(this.game.pieces, {
      animate: true,
      lastMove: this.state.lastMove,
      checkedKingSquare: this.game.checkedKingSquare
    });

    this._updateTurnBox();
    this._updateUndoButton();
    this._renderLastMove();

    const action = this.state.lastMove?.action;
    if (action === 'reset') {
      sound.playReset();
      this._showToast(formatMoveDescription(this.state.lastMove, this.game));
    } else if (action === 'undo') {
      sound.playUndo();
    } else if (this.state.lastMove?.capturedType) {
      sound.playCapture();
    } else if (action === 'move') {
      sound.playPlace();
    }

    if (this.game.isCheckmate && this.state.lastMove?.pieceColor) {
      const winner = ROLE_LABELS[roleForColor(this.state.lastMove.pieceColor)];
      this._showToast(`🏆 Schachmatt! ${winner} hat gewonnen!`, 5500);
    } else if (this.game.isStalemate) {
      this._showToast('Unentschieden – Patt!', 5000);
    } else if (this.game.inCheck) {
      this._showToast('Schach!', 2400);
    }
  }

  _updateTurnBox() {
    const turnColor = this.game.turn; // 'w' | 'b'
    const turnRole = roleForColor(turnColor);
    const turnName = ROLE_LABELS[turnRole];
    const isMyTurn = Boolean(this.role && this.role === turnRole);

    this.elTurnBox.className = 'turn-box';

    if (this.game.isCheckmate) {
      const winnerRole = roleForColor(turnColor === 'w' ? 'b' : 'w');
      const winnerName = ROLE_LABELS[winnerRole];
      this.elTurnBox.classList.add('turn-gameover');
      this.elTurnPiece.textContent = '🏆';
      this.elTurnTitle.textContent = `Schachmatt! ${winnerName} gewinnt`;
      this.elTurnSub.textContent = 'Partie beendet';
      this.elTurnBadge.hidden = true;
      return;
    }

    if (this.game.isStalemate || this.game.isDraw) {
      this.elTurnBox.classList.add('turn-gameover');
      this.elTurnPiece.textContent = '½';
      this.elTurnTitle.textContent = this.game.isStalemate ? 'Unentschieden (Patt)' : 'Unentschieden';
      this.elTurnSub.textContent = 'Partie beendet';
      this.elTurnBadge.hidden = true;
      return;
    }

    this.elTurnBox.classList.add(turnColor === 'w' ? 'turn-white' : 'turn-black');
    this.elTurnPiece.textContent = turnColor === 'w' ? '♔' : '♚';

    if (this.game.inCheck) {
      this.elTurnBox.classList.add('turn-check');
      this.elTurnTitle.textContent = `Schach! ${turnName} ist am Zug`;
      this.elTurnSub.textContent = turnColor === 'w' ? 'Weiße Figuren · König schützen' : 'Schwarze Figuren · König schützen';
      this.elTurnBadge.textContent = isMyTurn ? 'Schach!' : 'Warten';
      this.elTurnBadge.hidden = !isMyTurn;
      return;
    }

    this.elTurnTitle.textContent = `${turnName} ist am Zug`;
    this.elTurnSub.textContent = turnColor === 'w' ? 'Weiße Figuren' : 'Schwarze Figuren';
    this.elTurnBadge.textContent = 'Du bist dran';
    this.elTurnBadge.hidden = !isMyTurn;
  }

  _renderLastMove() {
    this.elLastMove.textContent = formatMoveDescription(this.state.lastMove, this.game);
  }

  _updateUndoButton() {
    this.btnUndo.disabled = this.state.history.length === 0;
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

  _showToast(message, duration = 3000) {
    clearTimeout(this.toastTimer);
    this.elToast.textContent = message;
    this.elToast.hidden = false;
    this.elToast.style.animation = 'none';
    void this.elToast.offsetHeight;
    this.elToast.style.animation = '';

    this.toastTimer = setTimeout(() => {
      this.elToast.hidden = true;
    }, duration);
  }

  _bindUI() {
    this.btnCancelSelect.addEventListener('click', () => {
      this.boardScene.clearSelection();
    });

    this.btnUndo.addEventListener('click', () => this._handleUndo());

    this.btnView.addEventListener('click', () => {
      const topDown = this.boardScene.toggleTopDown();
      this.elViewLabel.textContent = topDown ? '3D-Sicht' : 'Von oben';
      this.btnView.classList.toggle('is-active', topDown);
      sound.playPickup();
    });

    this.btnNewGame.addEventListener('click', () => {
      this.modalReset.hidden = false;
    });
    this.btnResetCancel.addEventListener('click', () => {
      this.modalReset.hidden = true;
    });
    this.btnResetConfirm.addEventListener('click', () => this._handleResetConfirm());

    this.btnSwitchRole.addEventListener('click', () => {
      this.modalWelcome.hidden = false;
    });

    // Promotion choice buttons
    this.elPromoBar.querySelectorAll('[data-promote]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.pendingPromotion) return;
        const { from, to } = this.pendingPromotion;
        this._commitLegalMove(from, to, btn.dataset.promote);
      });
    });

    this.btnPromoCancel.addEventListener('click', () => {
      this.pendingPromotion = null;
      this.elPromoBar.hidden = true;
      this.boardScene.syncPieces(this.game.pieces, {
        animate: true,
        lastMove: this.state.lastMove,
        checkedKingSquare: this.game.checkedKingSquare
      });
    });

    this.modalReset.addEventListener('click', (e) => {
      if (e.target === this.modalReset) this.modalReset.hidden = true;
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.modalReset.hidden = true;
        if (this.pendingPromotion) {
          this.pendingPromotion = null;
          this.elPromoBar.hidden = true;
        }
      }
    });
  }
}

new App();
