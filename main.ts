// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// A from-scratch implementation of Kociemba's two-phase algorithm, written
// for this entry. One program answers 10 scrambled cubes in a single run:
// it reads /input/<id>/cube.txt (54-letter facelet strings, Kociemba order)
// and writes /output/<id>/solution.txt.
//
// Method: phase 1 drives the cube into the subgroup G1 (all corners and
// edges oriented, E-slice edges in the E slice) using the twist/flip/slice
// coordinates with combined pruning tables; phase 2 finishes inside G1
// using corner-permutation, UD-edge-permutation and E-slice-permutation
// coordinates, again with combined pruning tables. The search is an
// iterative-deepening depth-first search over the total solution length,
// so it returns the shortest two-phase solution it can find within a fixed
// node budget. All budgets are node counts, never the wall clock, so two
// runs on the same set write identical bytes.
//
// Half-turn metric: U, U2 and U' each count as one move.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------

// Faces in Kociemba order: U, R, F, D, L, B.
const FACES = 'URFDLB';
// Corner positions: URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
// Edge positions: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Facelet indices (0-based into the 54-letter string) of each corner, in the
// order of that corner's colours, U/D face first; and of each edge, primary
// (U/D, or F/B for the middle slice) face first.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];

// The six quarter turns as cubie permutations. Applying a turn to a state
// (cp, co, ep, eo) gives, for every target slot t:
//   cp'[t] = cp[cpM[t]],  co'[t] = (co[cpM[t]] + coM[t]) % 3
//   ep'[t] = ep[epM[t]],  eo'[t] = (eo[epM[t]] + eoM[t]) % 2
// Order of faces: U, R, F, D, L, B.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// 18 moves: move m = face * 3 + power, power 0 = quarter, 1 = half, 2 = counter.
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
}
// Moves that stay inside G1 (U, D any power; R, L, F, B half turns only).
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const G1_FACE = G1_MOVES.map((m) => (m / 3) | 0);

/** Parse a 54-letter facelet string into cubie arrays. */
function fromFacelets(s) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const a = s[CORNER_FACELET[i][0]];
    const b = s[CORNER_FACELET[i][1]];
    const c = s[CORNER_FACELET[i][2]];
    let cubie = -1;
    for (let k = 0; k < 8; k++) {
      const col = CORNER_COLOR[k];
      if ((col[0] === a || col[0] === b || col[0] === c) &&
          (col[1] === a || col[1] === b || col[1] === c) &&
          (col[2] === a || col[2] === b || col[2] === c)) { cubie = k; break; }
    }
    if (cubie < 0) throw new Error('bad corner at position ' + i);
    cp[i] = cubie;
    // Orientation: the slot holding the cubie's U/D colour.
    const ud = CORNER_COLOR[cubie][0];
    co[i] = a === ud ? 0 : b === ud ? 1 : 2;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let edge = -1;
    for (let k = 0; k < 12; k++) {
      const col = EDGE_COLOR[k];
      if ((col[0] === a && col[1] === b) || (col[0] === b && col[1] === a)) { edge = k; break; }
    }
    if (edge < 0) throw new Error('bad edge at position ' + i);
    ep[i] = edge;
    // Orientation: 0 when the cubie's primary colour (U/D, or F/B for the
    // middle slice) sits on the position's primary face.
    eo[i] = a === EDGE_COLOR[edge][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

/** Apply one quarter turn of face f to cubie arrays, in place via copies. */
function quarterTurn(state, f) {
  const cpM = BASIC_CP[f];
  const coM = BASIC_CO[f];
  const epM = BASIC_EP[f];
  const eoM = BASIC_EO[f];
  const { cp, co, ep, eo } = state;
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let t = 0; t < 8; t++) {
    ncp[t] = cp[cpM[t]];
    nco[t] = (co[cpM[t]] + coM[t]) % 3;
  }
  for (let t = 0; t < 12; t++) {
    nep[t] = ep[epM[t]];
    neo[t] = (eo[epM[t]] + eoM[t]) % 2;
  }
  state.cp = ncp;
  state.co = nco;
  state.ep = nep;
  state.eo = neo;
}

/** Apply move m (0..17) to a cubie state. */
function applyMove(state, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(state, face);
}

function isSolved(state) {
  for (let i = 0; i < 8; i++) if (state.cp[i] !== i || state.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (state.ep[i] !== i || state.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// --- twist: base-3 digits of co[0..6] (co[7] follows from the sum). ---
function twistEncode(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistDecode(v) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    sum += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// --- flip: base-2 digits of eo[0..10] (eo[11] follows from parity). ---
function flipEncode(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipDecode(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    sum += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

// --- slice: combinatorial rank of the 4 slots holding E-slice edges,
// counted down from the solved position so the solved cube has slice 0. ---
const SLICE_MAX = 494;
function sliceEncode(ep) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) slots.push(i);
  return SLICE_MAX - (binom(slots[0], 1) + binom(slots[1], 2) + binom(slots[2], 3) + binom(slots[3], 4));
}
function sliceDecode(v) {
  const slots = [];
  let rest = SLICE_MAX - v;
  for (let k = 4; k >= 1; k--) {
    let s = k - 1;
    while (binom(s + 1, k) <= rest) s++;
    slots.unshift(s);
    rest -= binom(s, k);
  }
  const ep = new Array(12);
  let ud = 0;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) ep[i] = 8 + slots.indexOf(i);
    else ep[i] = ud++;
  }
  return ep;
}

// --- corner permutation: factorial (Lehmer) rank of cp. ---
function cpEncode(cp) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
function cpDecode(v) {
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  const cp = new Array(8);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = (v / f) | 0;
    v -= d * f;
    cp[i] = rest.splice(d, 1)[0];
  }
  return cp;
}

// --- UD-edge permutation: Lehmer rank of the 8 U/D edges in slots 0..7. ---
function epEncode(ep) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
function epDecode(v) {
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = (v / f) | 0;
    v -= d * f;
    ep[i] = rest.splice(d, 1)[0];
  }
  for (let i = 8; i < 12; i++) ep[i] = i;
  return ep;
}

// --- E-slice permutation: Lehmer rank of the 4 E edges in slots 8..11. ---
function spEncode(ep) {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) smaller++;
    v += smaller * FACT[3 - i];
  }
  return v;
}
function spDecode(v) {
  const rest = [8, 9, 10, 11];
  const ep = new Array(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const d = (v / f) | 0;
    v -= d * f;
    ep[8 + i] = rest.splice(d, 1)[0];
  }
  return ep;
}

// ---------------------------------------------------------------------------
// Move tables (built once at startup from the cubie moves above)
// ---------------------------------------------------------------------------

// One quarter turn of face f applied to a corner-orientation array.
function coQuarter(co, f) {
  const cpM = BASIC_CP[f];
  const coM = BASIC_CO[f];
  const out = new Array(8);
  for (let t = 0; t < 8; t++) out[t] = (co[cpM[t]] + coM[t]) % 3;
  return out;
}
// One quarter turn of face f applied to an edge-orientation array.
function eoQuarter(eo, f) {
  const epM = BASIC_EP[f];
  const eoM = BASIC_EO[f];
  const out = new Array(12);
  for (let t = 0; t < 12; t++) out[t] = (eo[epM[t]] + eoM[t]) % 2;
  return out;
}
// One quarter turn of face f applied to a corner-permutation array.
function cpQuarter(cp, f) {
  const cpM = BASIC_CP[f];
  const out = new Array(8);
  for (let t = 0; t < 8; t++) out[t] = cp[cpM[t]];
  return out;
}
// One quarter turn of face f applied to an edge-permutation array.
function epQuarter(ep, f) {
  const epM = BASIC_EP[f];
  const out = new Array(12);
  for (let t = 0; t < 12; t++) out[t] = ep[epM[t]];
  return out;
}

function buildMoveTables() {
  // twist: 2187 x 18, flip: 2048 x 18, slice: 495 x 18
  const twMove = new Uint16Array(2187 * 18);
  const flMove = new Uint16Array(2048 * 18);
  const slMove = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      let c = co;
      for (let k = 0; k <= m % 3; k++) c = coQuarter(c, (m / 3) | 0);
      twMove[t * 18 + m] = twistEncode(c);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = flipDecode(f);
    for (let m = 0; m < 18; m++) {
      let e = eo;
      for (let k = 0; k <= m % 3; k++) e = eoQuarter(e, (m / 3) | 0);
      flMove[f * 18 + m] = flipEncode(e);
    }
  }
  for (let s = 0; s < 495; s++) {
    const ep = sliceDecode(s);
    for (let m = 0; m < 18; m++) {
      let e = ep;
      for (let k = 0; k <= m % 3; k++) e = epQuarter(e, (m / 3) | 0);
      slMove[s * 18 + m] = sliceEncode(e);
    }
  }
  // Phase-2 tables over the 10 G1 moves: cp 40320 x 10, ep 40320 x 10, sp 24 x 10.
  const cpMove = new Uint16Array(40320 * 10);
  const epMove = new Uint16Array(40320 * 10);
  const spMove = new Uint16Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = cpDecode(c);
    for (let g = 0; g < 10; g++) {
      const m = G1_MOVES[g];
      let p = cp;
      for (let k = 0; k <= m % 3; k++) p = cpQuarter(p, (m / 3) | 0);
      cpMove[c * 10 + g] = cpEncode(p);
    }
  }
  for (let e = 0; e < 40320; e++) {
    const ep = epDecode(e);
    for (let g = 0; g < 10; g++) {
      const m = G1_MOVES[g];
      let p = ep;
      for (let k = 0; k <= m % 3; k++) p = epQuarter(p, (m / 3) | 0);
      epMove[e * 10 + g] = epEncode(p);
    }
  }
  for (let s = 0; s < 24; s++) {
    const ep = spDecode(s);
    for (let g = 0; g < 10; g++) {
      const m = G1_MOVES[g];
      let p = ep;
      for (let k = 0; k <= m % 3; k++) p = epQuarter(p, (m / 3) | 0);
      spMove[s * 10 + g] = spEncode(p);
    }
  }
  return { twMove, flMove, slMove, cpMove, epMove, spMove };
}

// ---------------------------------------------------------------------------
// Pruning tables (breadth-first search from the solved state)
// ---------------------------------------------------------------------------

// Combined table over two coordinates: state = a * sizeB + b.
function bfsCombined(sizeA, sizeB, movesA, movesB, nMoves) {
  const size = sizeA * sizeB;
  const prun = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  prun[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = movesA[baseA + m] * sizeB + movesB[baseB + m];
      if (prun[ns] === 255) {
        prun[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

// ---------------------------------------------------------------------------
// Two-phase search
// ---------------------------------------------------------------------------

// Node budget, counted in search nodes visited, so the run is deterministic:
// the same set always takes the same path, independent of machine speed.
const FIRST_BUDGET = 3000000; // nodes for the first (length-22) attempt
const IMPROVE_BUDGET = 6000000; // nodes per shorter-length attempt
const MAX_PHASE1 = 12; // every cube reaches G1 within 12 moves

let T = null; // move + pruning tables, built once
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let foundLength = 0; // length of the solution found by the current attempt

function h1(tw, fl, sl) {
  const a = T.twSlPrun[tw * 495 + sl];
  const b = T.flSlPrun[fl * 495 + sl];
  const c = T.twFlPrun[tw * 2048 + fl];
  let m = a > b ? a : b;
  return c > m ? c : m;
}
function h2(cp, ep, sp) {
  const a = T.slCpPrun[sp * 40320 + cp];
  const b = T.slEpPrun[sp * 40320 + ep];
  return a > b ? a : b;
}

// Phase-2 depth-first search inside G1. `moves` holds the full move list;
// phase-2 moves are appended at positions >= split. Returns true on success.
function phase2(cp, ep, sp, depth, maxDepth, moves, split, prevFace) {
  if (aborted) return false;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) {
    foundLength = split + depth;
    return true;
  }
  const h = h2(cp, ep, sp);
  if (depth + h > maxDepth) return false;
  if (depth === maxDepth) return false;
  for (let g = 0; g < 10; g++) {
    const face = G1_FACE[g];
    if (face === prevFace) continue;
    // Canonical order for opposite faces (U before D, R before L, F before B).
    if (prevFace >= 0 && face < prevFace && ((face === 0 && prevFace === 3) || (face === 1 && prevFace === 4) || (face === 2 && prevFace === 5))) continue;
    const ncp = T.cpMove[cp * 10 + g];
    const nep = T.epMove[ep * 10 + g];
    const nsp = T.spMove[sp * 10 + g];
    moves[split + depth] = G1_MOVES[g];
    if (phase2(ncp, nep, nsp, depth + 1, maxDepth, moves, split, face)) return true;
    if (aborted) return false;
  }
  return false;
}

// Phase-1 depth-first search. At every G1 state reached, try phase 2 with
// the remaining length. `start` is the scrambled cubie state, used to replay
// the phase-1 moves and recover the phase-2 coordinates.
function phase1(tw, fl, sl, depth, maxDepth, maxTotal, moves, prevFace, start) {
  if (aborted) return false;
  if (++nodes > nodeLimit) { aborted = true; return false; }
  const h = h1(tw, fl, sl);
  if (h === 0) {
    // In G1: replay the phase-1 moves to get the phase-2 coordinates.
    const st = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
    for (let i = 0; i < depth; i++) applyMove(st, moves[i]);
    const cp = cpEncode(st.cp);
    const ep = epEncode(st.ep);
    const sp = spEncode(st.ep);
    if (phase2(cp, ep, sp, 0, maxTotal - depth, moves, depth, -1)) return true;
    if (aborted) return false;
  }
  if (depth === maxDepth) return false;
  if (depth + h > maxDepth) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face < prevFace && ((face === 0 && prevFace === 3) || (face === 1 && prevFace === 4) || (face === 2 && prevFace === 5))) continue;
    moves[depth] = m;
    if (phase1(T.twMove[tw * 18 + m], T.flMove[fl * 18 + m], T.slMove[sl * 18 + m],
        depth + 1, maxDepth, maxTotal, moves, face, start)) return true;
    if (aborted) return false;
  }
  return false;
}

// One attempt: find a solution of length at most `total` within `budget`
// nodes. Returns the move list, or null.
function attempt(start, total, budget) {
  const tw = twistEncode(start.co);
  const fl = flipEncode(start.eo);
  const sl = sliceEncode(start.ep);
  const moves = new Array(total).fill(-1);
  nodes = 0;
  nodeLimit = budget;
  aborted = false;
  const d1 = total < MAX_PHASE1 ? total : MAX_PHASE1;
  if (phase1(tw, fl, sl, 0, d1, total, moves, -1, start)) {
    return simplify(moves.slice(0, foundLength));
  }
  return null;
}

// Merge adjacent moves on the same face (the phase-1/phase-2 join can put
// two on the same face next to each other).
function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const power = m % 3; // 0 = 1 quarter, 1 = 2, 2 = 3
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const prev = out.pop();
      const total = ((prev % 3) + 1) + (power + 1);
      const rem = total % 4;
      if (rem !== 0) out.push(face * 3 + (rem - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

/** Solve one scrambled cube; returns the move list. */
function solveCube(facelets) {
  const start = fromFacelets(facelets);
  if (isSolved(start)) return [];
  let best = attempt(start, 22, FIRST_BUDGET);
  if (best === null) best = attempt(start, 22, FIRST_BUDGET * 20);
  if (best === null) throw new Error('no solution found at length 22');
  // Improve: try ever-shorter lengths while the budget allows.
  for (let L = best.length - 1; L >= 15; L--) {
    const found = attempt(start, L, IMPROVE_BUDGET);
    if (found === null) break;
    best = found;
  }
  // Safety net: replay the answer on the scrambled cube.
  const check = { cp: start.cp.slice(), co: start.co.slice(), ep: start.ep.slice(), eo: start.eo.slice() };
  for (const m of best) applyMove(check, m);
  if (!isSolved(check)) throw new Error('internal error: solution does not solve the cube');
  return best;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function main() {
  T = buildMoveTables();
  T.twSlPrun = bfsCombined(2187, 495, T.twMove, T.slMove, 18);
  T.flSlPrun = bfsCombined(2048, 495, T.flMove, T.slMove, 18);
  T.slCpPrun = bfsCombined(24, 40320, T.spMove, T.cpMove, 10);
  T.slEpPrun = bfsCombined(24, 40320, T.spMove, T.epMove, 10);
  T.twFlPrun = bfsCombined(2187, 2048, T.twMove, T.flMove, 18);

  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const cube = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(cube);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

main();
