import { Chess } from 'chess.js';

export const PIECE_TYPES = ['p', 'r', 'n', 'b', 'q', 'k'];

export const PIECE_INFO = {
  k: { name: 'König', gender: 'm', symbolW: '♔', symbolB: '♚' },
  q: { name: 'Dame', gender: 'f', symbolW: '♕', symbolB: '♛' },
  r: { name: 'Turm', gender: 'm', symbolW: '♖', symbolB: '♜' },
  b: { name: 'Läufer', gender: 'm', symbolW: '♗', symbolB: '♝' },
  n: { name: 'Springer', gender: 'm', symbolW: '♘', symbolB: '♞' },
  p: { name: 'Bauer', gender: 'm', symbolW: '♙', symbolB: '♟' }
};

export const ROLE_LABELS = {
  eliah: 'Eliah',
  opa: 'Opa'
};

export function normalizeRole(raw) {
  if (raw === 'opa') return 'opa';
  if (raw === 'eliah' || raw === 'elias') return 'eliah';
  return null;
}

export function roleForColor(color) {
  return color === 'w' ? 'eliah' : 'opa';
}

export function colorForRole(role) {
  return role === 'opa' ? 'b' : 'w';
}

export function getFullPieceName(color, type) {
  const info = PIECE_INFO[type] || PIECE_INFO.p;
  if (color === 'w') {
    return info.gender === 'f' ? `Weiße ${info.name}` : `Weißer ${info.name}`;
  }
  return info.gender === 'f' ? `Schwarze ${info.name}` : `Schwarzer ${info.name}`;
}

export function getAccusativePieceName(type) {
  const info = PIECE_INFO[type] || PIECE_INFO.p;
  return info.gender === 'f' ? `die ${info.name}` : `den ${info.name}`;
}

export function squareName(col, row) {
  if (col < 0 || col > 7 || row < 0 || row > 7) return '';
  const files = 'abcdefgh';
  return `${files[col]}${row + 1}`;
}

export function squareToCoords(sq) {
  if (typeof sq !== 'string' || sq.length !== 2) return null;
  const col = sq.charCodeAt(0) - 97;
  const row = parseInt(sq[1], 10) - 1;
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return { col, row };
}

export function createInitialPieces() {
  const backRank = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  const backIds = ['r1', 'n1', 'b1', 'q', 'k', 'b2', 'n2', 'r2'];
  const pieces = [];

  for (let col = 0; col < 8; col++) {
    pieces.push({
      id: `w_${backIds[col]}`,
      color: 'w',
      type: backRank[col],
      zone: 'board',
      col,
      row: 0,
      traySlot: -1
    });
    pieces.push({
      id: `w_p${col + 1}`,
      color: 'w',
      type: 'p',
      zone: 'board',
      col,
      row: 1,
      traySlot: -1
    });
    pieces.push({
      id: `b_p${col + 1}`,
      color: 'b',
      type: 'p',
      zone: 'board',
      col,
      row: 6,
      traySlot: -1
    });
    pieces.push({
      id: `b_${backIds[col]}`,
      color: 'b',
      type: backRank[col],
      zone: 'board',
      col,
      row: 7,
      traySlot: -1
    });
  }

  return pieces;
}

function findFreeTraySlot(pieces, color) {
  const used = new Set();
  for (const p of pieces) {
    if (p.color === color && p.zone === 'tray' && p.traySlot >= 0) {
      used.add(p.traySlot);
    }
  }
  for (let i = 0; i < 16; i++) {
    if (!used.has(i)) return i;
  }
  return 0;
}

export function parseUci(uci) {
  if (typeof uci !== 'string' || uci.length < 4 || uci.length > 5) return null;
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length === 5 ? uci[4] : undefined;
  if (!squareToCoords(from) || !squareToCoords(to)) return null;
  if (promotion && !['q', 'r', 'b', 'n'].includes(promotion)) return null;
  return { from, to, promotion };
}

export function replayHistory(history = []) {
  const chess = new Chess();
  const pieces = createInitialPieces();

  if (!Array.isArray(history)) {
    return { valid: false };
  }

  let lastVerbose = null;

  for (const uci of history) {
    const parsed = parseUci(uci);
    if (!parsed) return { valid: false };

    let move;
    try {
      move = chess.move(parsed);
    } catch {
      return { valid: false };
    }
    if (!move) return { valid: false };
    lastVerbose = move;

    const fromC = squareToCoords(move.from);
    const toC = squareToCoords(move.to);

    const moving = pieces.find(
      (p) => p.zone === 'board' && p.col === fromC.col && p.row === fromC.row
    );
    if (!moving) return { valid: false };

    // Handle capture (standard or en passant)
    if (move.flags.includes('e')) {
      const capRow = fromC.row;
      const capCol = toC.col;
      const captured = pieces.find(
        (p) => p.zone === 'board' && p.col === capCol && p.row === capRow
      );
      if (captured) {
        captured.zone = 'tray';
        captured.col = -1;
        captured.row = -1;
        captured.traySlot = findFreeTraySlot(pieces, captured.color);
      }
    } else if (move.captured) {
      const captured = pieces.find(
        (p) => p.zone === 'board' && p.col === toC.col && p.row === toC.row && p.id !== moving.id
      );
      if (captured) {
        captured.zone = 'tray';
        captured.col = -1;
        captured.row = -1;
        captured.traySlot = findFreeTraySlot(pieces, captured.color);
      }
    }

    // Move main piece
    moving.col = toC.col;
    moving.row = toC.row;

    // Handle pawn promotion
    if (move.promotion) {
      moving.type = move.promotion;
    }

    // Handle castling rook movement
    if (move.flags.includes('k')) {
      const rookRow = move.color === 'w' ? 0 : 7;
      const rook = pieces.find((p) => p.zone === 'board' && p.col === 7 && p.row === rookRow);
      if (rook) {
        rook.col = 5;
        rook.row = rookRow;
      }
    } else if (move.flags.includes('q')) {
      const rookRow = move.color === 'w' ? 0 : 7;
      const rook = pieces.find((p) => p.zone === 'board' && p.col === 0 && p.row === rookRow);
      if (rook) {
        rook.col = 3;
        rook.row = rookRow;
      }
    }
  }

  const turn = chess.turn();
  const inCheck = chess.inCheck();
  const isCheckmate = chess.isCheckmate();
  const isStalemate = chess.isStalemate();
  const isDraw = chess.isDraw();
  const isGameOver = chess.isGameOver();

  let checkedKingSquare = null;
  if (inCheck) {
    const king = pieces.find((p) => p.zone === 'board' && p.color === turn && p.type === 'k');
    if (king) {
      checkedKingSquare = { col: king.col, row: king.row };
    }
  }

  return {
    valid: true,
    chess,
    pieces,
    turn,
    inCheck,
    isCheckmate,
    isStalemate,
    isDraw,
    isGameOver,
    checkedKingSquare,
    lastVerbose
  };
}

export function getLegalTargetsForSquare(chess, square) {
  if (!chess || !square) return [];
  const verbose = chess.moves({ square, verbose: true });
  const byTarget = new Map();

  for (const mv of verbose) {
    const coords = squareToCoords(mv.to);
    if (!coords) continue;
    const existing = byTarget.get(mv.to);
    if (!existing) {
      byTarget.set(mv.to, {
        square: mv.to,
        col: coords.col,
        row: coords.row,
        isCapture: Boolean(mv.captured || mv.flags.includes('e')),
        isPromotion: Boolean(mv.promotion),
        isCastling: mv.flags.includes('k') || mv.flags.includes('q')
      });
    } else if (mv.promotion) {
      existing.isPromotion = true;
    }
  }

  return Array.from(byTarget.values());
}

export function formatMoveDescription(lastMove, gameStatus = {}) {
  if (!lastMove) {
    return 'Weiß beginnt – Eliah macht den ersten Zug.';
  }

  const actor = ROLE_LABELS[normalizeRole(lastMove.by)] || 'Spieler';

  if (lastMove.action === 'reset') {
    return `${actor} hat ein neues Spiel aufgebaut.`;
  }

  if (lastMove.action === 'undo') {
    return `${actor} hat den letzten Zug rückgängig gemacht.`;
  }

  let suffix = '';
  if (gameStatus.isCheckmate) {
    suffix = ' – Schachmatt!';
  } else if (gameStatus.inCheck) {
    suffix = ' – Schach!';
  } else if (gameStatus.isStalemate) {
    suffix = ' – Patt!';
  }

  if (lastMove.flags && lastMove.flags.includes('k')) {
    return `${actor} rochiert kurz${suffix}`;
  }
  if (lastMove.flags && lastMove.flags.includes('q')) {
    return `${actor} rochiert lang${suffix}`;
  }

  const pieceAcc = getAccusativePieceName(lastMove.pieceType || 'p');

  if (lastMove.promotion) {
    const newInfo = PIECE_INFO[lastMove.promotion] || PIECE_INFO.q;
    const article = newInfo.gender === 'f' ? 'eine' : 'einen';
    return `${actor} verwandelt auf ${lastMove.to} in ${article} ${newInfo.name}${suffix}`;
  }

  if (lastMove.capturedType) {
    const capAcc = getAccusativePieceName(lastMove.capturedType);
    return `${actor} schlägt ${capAcc} auf ${lastMove.to} (${lastMove.from} → ${lastMove.to})${suffix}`;
  }

  return `${actor} zieht ${pieceAcc}: ${lastMove.from} → ${lastMove.to}${suffix}`;
}
