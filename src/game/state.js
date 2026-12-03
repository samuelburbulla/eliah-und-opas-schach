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
  elias: 'Elias',
  opa: 'Opa'
};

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

export function clonePieces(pieces) {
  return pieces.map((p) => ({ ...p }));
}

export function findFreeTraySlot(pieces, color, excludeId = null) {
  const used = new Set();
  for (const p of pieces) {
    if (p.id !== excludeId && p.color === color && p.zone === 'tray' && p.traySlot >= 0) {
      used.add(p.traySlot);
    }
  }
  for (let i = 0; i < 16; i++) {
    if (!used.has(i)) return i;
  }
  return 0;
}

export function applyMoveToBoard(pieces, pieceId, targetCol, targetRow) {
  const next = clonePieces(pieces);
  const moving = next.find((p) => p.id === pieceId);
  if (!moving) return null;

  if (moving.zone === 'board' && moving.col === targetCol && moving.row === targetRow) {
    return null;
  }

  const from = moving.zone === 'board'
    ? { zone: 'board', col: moving.col, row: moving.row }
    : { zone: 'tray', traySlot: moving.traySlot };

  const occupant = next.find(
    (p) => p.id !== pieceId && p.zone === 'board' && p.col === targetCol && p.row === targetRow
  );

  let capturedPiece = null;
  if (occupant) {
    capturedPiece = { id: occupant.id, color: occupant.color, type: occupant.type };
    occupant.zone = 'tray';
    occupant.col = -1;
    occupant.row = -1;
    occupant.traySlot = findFreeTraySlot(next, occupant.color, occupant.id);
  }

  moving.zone = 'board';
  moving.col = targetCol;
  moving.row = targetRow;
  moving.traySlot = -1;

  return {
    pieces: next,
    movingPiece: { ...moving },
    capturedPiece,
    from,
    to: { zone: 'board', col: targetCol, row: targetRow }
  };
}

export function applyMoveToTray(pieces, pieceId, preferredSlot = -1) {
  const next = clonePieces(pieces);
  const moving = next.find((p) => p.id === pieceId);
  if (!moving) return null;

  if (moving.zone === 'tray') {
    return null;
  }

  const from = { zone: 'board', col: moving.col, row: moving.row };

  let slot = preferredSlot;
  if (
    slot < 0 ||
    slot > 15 ||
    next.some((p) => p.id !== pieceId && p.color === moving.color && p.zone === 'tray' && p.traySlot === slot)
  ) {
    slot = findFreeTraySlot(next, moving.color, pieceId);
  }

  moving.zone = 'tray';
  moving.col = -1;
  moving.row = -1;
  moving.traySlot = slot;

  return {
    pieces: next,
    movingPiece: { ...moving },
    capturedPiece: null,
    from,
    to: { zone: 'tray', traySlot: slot }
  };
}

export function applyPromotePiece(pieces, pieceId, newType) {
  if (!PIECE_TYPES.includes(newType)) return null;
  const next = clonePieces(pieces);
  const target = next.find((p) => p.id === pieceId);
  if (!target || target.type === newType) return null;

  const oldType = target.type;
  target.type = newType;

  return {
    pieces: next,
    piece: { ...target },
    oldType
  };
}

export function isValidPiecesPayload(pieces) {
  if (!Array.isArray(pieces) || pieces.length !== 32) return false;
  return pieces.every(
    (p) =>
      p &&
      typeof p.id === 'string' &&
      (p.color === 'w' || p.color === 'b') &&
      PIECE_TYPES.includes(p.type) &&
      (p.zone === 'board' || p.zone === 'tray')
  );
}

export function formatMoveDescription(lastMove) {
  if (!lastMove) return 'Zieht einfach eine Figur – das Brett ist bereit.';

  const actor = ROLE_LABELS[lastMove.by] || 'Jemand';

  if (lastMove.action === 'reset') {
    return `${actor} hat ein neues Spiel aufgebaut.`;
  }

  if (lastMove.action === 'undo') {
    return `${actor} hat den letzten Zug rückgängig gemacht.`;
  }

  if (lastMove.action === 'promote') {
    const newInfo = PIECE_INFO[lastMove.pieceType] || PIECE_INFO.q;
    const sq = lastMove.to?.zone === 'board' ? ` auf ${squareName(lastMove.to.col, lastMove.to.row)}` : '';
    const article = newInfo.gender === 'f' ? 'eine' : 'einen';
    return `${actor} verwandelt den Bauer${sq} in ${article} ${newInfo.name}.`;
  }

  const pieceAcc = getAccusativePieceName(lastMove.pieceType);

  if (lastMove.to?.zone === 'tray') {
    const fromSq = lastMove.from?.zone === 'board' ? ` (${squareName(lastMove.from.col, lastMove.from.row)})` : '';
    return `${actor} nimmt ${pieceAcc}${fromSq} vom Brett.`;
  }

  const toSq = squareName(lastMove.to?.col ?? -1, lastMove.to?.row ?? -1);

  if (lastMove.from?.zone === 'tray') {
    return `${actor} stellt ${pieceAcc} auf ${toSq} zurück.`;
  }

  const fromSq = squareName(lastMove.from?.col ?? -1, lastMove.from?.row ?? -1);

  if (lastMove.capturedType) {
    const capAcc = getAccusativePieceName(lastMove.capturedType);
    return `${actor} schlägt ${capAcc} auf ${toSq} (${fromSq} → ${toSq}).`;
  }

  return `${actor} zieht ${pieceAcc}: ${fromSq} → ${toSq}`;
}
