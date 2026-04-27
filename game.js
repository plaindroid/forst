'use strict';

// ===== Constants =====
const GRID_COLS = 10;
const GRID_ROWS = 8;
const CELL_SIZE = 64;

const PHASE_NONE   = null;
const PHASE_MOVE   = 'move';
const PHASE_ATTACK = 'attack';
const PHASE_DONE   = 'done';

// ===== Cheese Definitions =====
const CHEESE_TYPES = {
  cheddar: {
    name: 'Cheddar', emoji: '🧀', color: '#E8A030',
    hp: 80, atk: 25, def: 20, move: 3, range: 1,
    ability: 'none',
    abilityDesc: null,
    flavor: 'Reliable. Solid. A real team player.'
  },
  brie: {
    name: 'Brie', emoji: '🫕', color: '#F5E6C8',
    hp: 55, atk: 18, def: 10, move: 3, range: 1,
    ability: 'aura_heal',
    abilityDesc: 'Aura Heal: Heals adjacent allies for 8 HP at the start of each turn.',
    flavor: 'Soft on the outside, soft on the inside.'
  },
  gouda: {
    name: 'Gouda', emoji: '🔴', color: '#C0392B',
    hp: 120, atk: 18, def: 35, move: 2, range: 1,
    ability: 'none',
    abilityDesc: null,
    flavor: 'Immovable. Impenetrable. Aged to perfection.'
  },
  parmesan: {
    name: 'Parmesan', emoji: '⚡', color: '#F0D060',
    hp: 45, atk: 40, def: 8, move: 3, range: 1,
    ability: 'none',
    abilityDesc: null,
    flavor: 'Hard, sharp, and absolutely deadly.'
  },
  stilton: {
    name: 'Stilton', emoji: '💀', color: '#7D8A5A',
    hp: 65, atk: 20, def: 15, move: 3, range: 1,
    ability: 'mold_dot',
    abilityDesc: 'Mold: Attacks apply a 5-damage-per-turn mold for 2 turns.',
    flavor: "You can smell it before you see it."
  },
  mozzarella: {
    name: 'Mozzarella', emoji: '🫧', color: '#E0E8FF',
    hp: 60, atk: 22, def: 12, move: 3, range: 3,
    ability: 'none',
    abilityDesc: null,
    flavor: 'Stretches across the board to ruin your day.'
  }
};

const CHEESE_ORDER = ['cheddar', 'brie', 'gouda', 'parmesan', 'stilton', 'mozzarella'];

// Starting positions [col, row] for each unit index (0-5)
// Team 0 on left (cols 0-1), Team 1 on right (cols 8-9)
const START_POSITIONS = [
  [0, 0], [1, 2], [0, 4], [1, 6], [0, 2], [1, 4]
];

// ===== Game State =====
const GS = {
  phase: 'setup',
  turn: 1,
  activeTeam: 0,
  mode: 'pve',
  units: [],
  grid: [],
  selectedId: null,
  actionPhase: PHASE_NONE,
  highlights: new Set(),
  log: [],
  winner: null,
  aiRunning: false
};

let _unitIdCounter = 0;

// ===== Unit Factory =====
function createUnit(type, team, col, row) {
  const t = CHEESE_TYPES[type];
  return {
    id: `unit_${++_unitIdCounter}`,
    type, team, col, row,
    hp: t.hp, maxHp: t.hp,
    atk: t.atk, def: t.def,
    move: t.move, range: t.range,
    ability: t.ability,
    dot: { damage: 0, turns: 0 },
    hasMoved: false,
    hasActed: false
  };
}

// ===== Grid Helpers =====
function cellIndex(col, row) { return row * GRID_COLS + col; }
function inBounds(col, row) { return col >= 0 && col < GRID_COLS && row >= 0 && row < GRID_ROWS; }
function getCell(col, row) { return GS.grid[cellIndex(col, row)]; }

function initGrid() {
  GS.grid = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      GS.grid.push({ col: c, row: r, terrain: 'plain', unitId: null });
    }
  }
}

function generateTerrain() {
  // Avoid columns 0-2 (team 0 start) and 7-9 (team 1 start)
  const safeCol = (c) => c >= 3 && c <= 6;
  const candidates = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 3; c <= 6; c++) {
      candidates.push([c, r]);
    }
  }
  // Shuffle
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  // Place ~4 walls and ~6 rough
  let walls = 0, rough = 0;
  for (const [c, r] of candidates) {
    if (walls < 4) {
      getCell(c, r).terrain = 'wall';
      walls++;
    } else if (rough < 6) {
      getCell(c, r).terrain = 'rough';
      rough++;
    }
    if (walls >= 4 && rough >= 6) break;
  }
}

// ===== BFS Movement =====
function getReachableCells(unit) {
  const reachable = new Set();
  const queue = [{ col: unit.col, row: unit.row, rem: unit.move }];
  const visited = new Map();
  visited.set(`${unit.col},${unit.row}`, unit.move);

  while (queue.length > 0) {
    const { col, row, rem } = queue.shift();
    reachable.add(`${col},${row}`);

    const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    for (const [dc, dr] of dirs) {
      const nc = col + dc, nr = row + dr;
      if (!inBounds(nc, nr)) continue;
      const cell = getCell(nc, nr);
      if (cell.terrain === 'wall') continue;
      const cost = cell.terrain === 'rough' ? 2 : 1;
      const newRem = rem - cost;
      if (newRem < 0) continue;
      // Can only pass through cells without enemy units; can land on empty
      const occupant = cell.unitId ? getUnitById(cell.unitId) : null;
      if (occupant && occupant.team !== unit.team) continue;
      // Allow passing through friendly units but not stopping on them (unless it's our own)
      const key = `${nc},${nr}`;
      const prev = visited.get(key) ?? -1;
      if (newRem > prev) {
        visited.set(key, newRem);
        queue.push({ col: nc, row: nr, rem: newRem });
      }
    }
  }

  // Remove current position (can't "move" to self in move highlights, but keep for attack calc)
  reachable.delete(`${unit.col},${unit.row}`);

  // Remove cells occupied by any unit
  const filtered = new Set();
  for (const key of reachable) {
    const [c, r] = key.split(',').map(Number);
    const cell = getCell(c, r);
    if (!cell.unitId) filtered.add(key);
  }
  return filtered;
}

// ===== Attack Range =====
function getAttackableCells(unit, fromCol, fromRow) {
  const targets = [];
  for (const u of GS.units) {
    if (u.team === unit.team) continue;
    const dist = Math.max(Math.abs(u.col - fromCol), Math.abs(u.row - fromRow));
    if (dist <= unit.range) {
      targets.push(u.id);
    }
  }
  return targets;
}

function getAttackHighlightCells(unit, fromCol, fromRow) {
  const cells = new Set();
  for (const u of GS.units) {
    if (u.team === unit.team) continue;
    const dist = Math.max(Math.abs(u.col - fromCol), Math.abs(u.row - fromRow));
    if (dist <= unit.range) {
      cells.add(`${u.col},${u.row}`);
    }
  }
  return cells;
}

// ===== Unit Lookup =====
function getUnitById(id) {
  return GS.units.find(u => u.id === id) || null;
}

function getSelectedUnit() {
  return GS.selectedId ? getUnitById(GS.selectedId) : null;
}

function getTeamUnits(team) {
  return GS.units.filter(u => u.team === team);
}

function getAdjacentUnits(unit, sameTeam) {
  return GS.units.filter(u => {
    if (u.id === unit.id) return false;
    if (sameTeam && u.team !== unit.team) return false;
    if (!sameTeam && u.team === unit.team) return false;
    return Math.abs(u.col - unit.col) <= 1 && Math.abs(u.row - unit.row) <= 1;
  });
}

// ===== Combat =====
function resolveAttack(attackerId, targetId) {
  const attacker = getUnitById(attackerId);
  const target = getUnitById(targetId);
  if (!attacker || !target) return;

  const rawDmg = attacker.atk - Math.floor(target.def * 0.5);
  const dmg = Math.max(rawDmg, 1);
  target.hp -= dmg;

  addLog(`${CHEESE_TYPES[attacker.type].name} hit ${CHEESE_TYPES[target.type].name} for ${dmg} dmg!`, attacker.team === 0 ? 'log-team0' : 'log-team1');

  if (attacker.ability === 'mold_dot') {
    target.dot = { damage: 5, turns: 2 };
    addLog(`${CHEESE_TYPES[target.type].name} is now moldy! (5 dmg/turn)`, 'log-dot');
  }

  animateHit(target.col, target.row);

  if (target.hp <= 0) {
    killUnit(target);
  }
}

function applyDots() {
  const toKill = [];
  for (const u of GS.units) {
    if (u.dot.turns > 0) {
      u.hp -= u.dot.damage;
      u.dot.turns--;
      addLog(`${CHEESE_TYPES[u.type].name} takes ${u.dot.damage} mold damage!`, 'log-dot');
      if (u.hp <= 0) toKill.push(u);
    }
  }
  for (const u of toKill) killUnit(u);
}

function applyAuraHeals() {
  for (const unit of GS.units) {
    if (unit.team !== GS.activeTeam) continue;
    if (unit.ability !== 'aura_heal') continue;
    const allies = getAdjacentUnits(unit, true);
    for (const ally of allies) {
      if (ally.hp < ally.maxHp) {
        const healed = Math.min(8, ally.maxHp - ally.hp);
        ally.hp += healed;
        addLog(`${CHEESE_TYPES[unit.type].name} healed ${CHEESE_TYPES[ally.type].name} for ${healed} HP.`, 'log-heal');
      }
    }
  }
}

function killUnit(unit) {
  addLog(`${CHEESE_TYPES[unit.type].name} was defeated!`, 'log-death');
  animateDeath(unit.col, unit.row);
  getCell(unit.col, unit.row).unitId = null;
  GS.units = GS.units.filter(u => u.id !== unit.id);
  if (GS.selectedId === unit.id) {
    GS.selectedId = null;
    GS.actionPhase = PHASE_NONE;
    GS.highlights = new Set();
  }
  checkWinCondition();
}

// ===== Turn Management =====
function startTurnForTeam(team) {
  GS.activeTeam = team;
  GS.selectedId = null;
  GS.actionPhase = PHASE_NONE;
  GS.highlights = new Set();

  // Reset unit flags
  for (const u of GS.units) {
    if (u.team === team) {
      u.hasMoved = false;
      u.hasActed = false;
    }
  }

  // Apply start-of-turn effects
  applyDots();
  applyAuraHeals();

  if (GS.phase !== 'playing') return;

  if (GS.mode === 'pvp') {
    showPassModal(team);
  } else {
    if (team === 1) {
      setTimeout(runAiTurn, 500);
    }
  }
}

function endTurn() {
  if (GS.phase !== 'playing') return;
  if (GS.aiRunning) return;

  GS.selectedId = null;
  GS.actionPhase = PHASE_NONE;
  GS.highlights = new Set();

  const nextTeam = GS.activeTeam === 0 ? 1 : 0;
  if (nextTeam === 0) {
    GS.turn++;
    addLog(`--- Round ${GS.turn} ---`, 'log-round');
  }
  renderAll();
  startTurnForTeam(nextTeam);
  renderAll();
}

// ===== AI =====
function runAiTurn() {
  if (GS.phase !== 'playing') return;
  GS.aiRunning = true;

  const aiUnits = getTeamUnits(1).filter(u => !u.hasActed);
  if (aiUnits.length === 0) {
    GS.aiRunning = false;
    renderAll();
    setTimeout(() => endTurn(), 400);
    return;
  }

  const unit = aiUnits[0];

  // Try to attack from current position first
  const attackTargets = getAttackableCells(unit, unit.col, unit.row);
  if (attackTargets.length > 0) {
    const target = pickLowestHpTarget(attackTargets);
    resolveAttack(unit.id, target.id);
    unit.hasMoved = true;
    unit.hasActed = true;
    renderAll();
    setTimeout(runAiTurn, 400);
    return;
  }

  // Move toward nearest enemy
  const reachable = getReachableCells(unit);
  const nearestEnemy = getNearestEnemy(unit);
  if (nearestEnemy && reachable.size > 0) {
    const bestCell = pickCellClosestTo(reachable, nearestEnemy.col, nearestEnemy.row, unit);
    if (bestCell) {
      moveUnit(unit.id, bestCell.col, bestCell.row);
    }
  }
  unit.hasMoved = true;

  // Try attack after moving
  const attackTargetsAfter = getAttackableCells(unit, unit.col, unit.row);
  if (attackTargetsAfter.length > 0) {
    const target = pickLowestHpTarget(attackTargetsAfter);
    resolveAttack(unit.id, target.id);
  }

  unit.hasActed = true;
  renderAll();
  setTimeout(runAiTurn, 400);
}

function getNearestEnemy(unit) {
  const enemies = getTeamUnits(unit.team === 0 ? 1 : 0);
  if (enemies.length === 0) return null;
  return enemies.reduce((best, e) => {
    const d = Math.abs(e.col - unit.col) + Math.abs(e.row - unit.row);
    const bd = Math.abs(best.col - unit.col) + Math.abs(best.row - unit.row);
    return d < bd ? e : best;
  });
}

function pickLowestHpTarget(targetIds) {
  return targetIds
    .map(id => getUnitById(id))
    .filter(Boolean)
    .reduce((best, u) => u.hp < best.hp ? u : best);
}

function pickCellClosestTo(reachableSet, targetCol, targetRow, unit) {
  let best = null, bestDist = Infinity;
  for (const key of reachableSet) {
    const [c, r] = key.split(',').map(Number);
    const dist = Math.abs(c - targetCol) + Math.abs(r - targetRow);
    if (dist < bestDist) {
      bestDist = dist;
      best = { col: c, row: r };
    }
  }
  return best;
}

// ===== Move / Select =====
function selectUnit(unitId) {
  const unit = getUnitById(unitId);
  if (!unit) return;
  if (unit.team !== GS.activeTeam) return;
  if (unit.hasActed) return;
  if (GS.aiRunning) return;

  GS.selectedId = unitId;
  GS.actionPhase = PHASE_MOVE;
  GS.highlights = getReachableCells(unit);
  renderAll();
}

function moveUnit(unitId, col, row) {
  const unit = getUnitById(unitId);
  if (!unit) return;
  getCell(unit.col, unit.row).unitId = null;
  unit.col = col;
  unit.row = row;
  getCell(col, row).unitId = unit.id;
}

// ===== Win Condition =====
function checkWinCondition() {
  if (GS.phase !== 'playing') return;
  const t0 = getTeamUnits(0).length;
  const t1 = getTeamUnits(1).length;
  if (t0 === 0) triggerGameOver(1);
  else if (t1 === 0) triggerGameOver(0);
}

function triggerGameOver(winner) {
  GS.phase = 'gameover';
  GS.winner = winner;
  GS.aiRunning = false;

  const title = document.getElementById('gameover-title');
  const sub = document.getElementById('gameover-subtitle');
  if (winner === 0) {
    title.textContent = '🧀 Victory!';
    sub.textContent = 'Your cheeses triumphed! The board smells of success.';
  } else {
    const label = GS.mode === 'pve' ? 'The AI' : 'Team Red';
    title.textContent = '💀 Defeat!';
    sub.textContent = `${label} has conquered the board. The dairy is ruined.`;
  }
  document.getElementById('modal-gameover').classList.remove('hidden');
  renderAll();
}

// ===== Input Handler =====
function handleCellClick(col, row) {
  if (GS.phase !== 'playing') return;
  if (GS.aiRunning && GS.activeTeam === 1) return;

  const cell = getCell(col, row);
  const key = `${col},${row}`;

  if (GS.actionPhase === PHASE_NONE) {
    // Select a friendly unit
    if (cell.unitId) {
      const unit = getUnitById(cell.unitId);
      if (unit && unit.team === GS.activeTeam && !unit.hasActed) {
        selectUnit(unit.id);
      }
    }
    return;
  }

  const selected = getSelectedUnit();
  if (!selected) return;

  if (GS.actionPhase === PHASE_MOVE) {
    if (GS.highlights.has(key)) {
      // Move there
      moveUnit(selected.id, col, row);
      selected.hasMoved = true;
      GS.actionPhase = PHASE_ATTACK;
      GS.highlights = getAttackHighlightCells(selected, selected.col, selected.row);
      if (GS.highlights.size === 0) {
        // No targets in range; done
        finishUnitAction(selected);
      }
      renderAll();
    } else if (cell.unitId === selected.id) {
      // Clicked own unit — deselect
      GS.selectedId = null;
      GS.actionPhase = PHASE_NONE;
      GS.highlights = new Set();
      renderAll();
    }
    return;
  }

  if (GS.actionPhase === PHASE_ATTACK) {
    if (GS.highlights.has(key) && cell.unitId) {
      const target = getUnitById(cell.unitId);
      if (target && target.team !== selected.team) {
        resolveAttack(selected.id, target.id);
        finishUnitAction(selected);
        renderAll();
      }
    }
    return;
  }
}

function finishUnitAction(unit) {
  unit.hasActed = true;
  unit.hasMoved = true;
  GS.selectedId = null;
  GS.actionPhase = PHASE_NONE;
  GS.highlights = new Set();

  // Auto-end turn if all units done
  const remaining = getTeamUnits(GS.activeTeam).filter(u => !u.hasActed);
  if (remaining.length === 0) {
    setTimeout(endTurn, 200);
  }
}

// ===== Skip Buttons =====
function skipMove() {
  const unit = getSelectedUnit();
  if (!unit || GS.actionPhase !== PHASE_MOVE) return;
  unit.hasMoved = true;
  GS.actionPhase = PHASE_ATTACK;
  GS.highlights = getAttackHighlightCells(unit, unit.col, unit.row);
  if (GS.highlights.size === 0) {
    finishUnitAction(unit);
  }
  renderAll();
}

function skipAttack() {
  const unit = getSelectedUnit();
  if (!unit || GS.actionPhase !== PHASE_ATTACK) return;
  finishUnitAction(unit);
  renderAll();
}

// ===== Log =====
function addLog(msg, cssClass = '') {
  GS.log.unshift({ msg, cssClass });
  if (GS.log.length > 8) GS.log.pop();
  renderLog();
}

// ===== Animations =====
function animateHit(col, row) {
  const div = getCellDiv(col, row);
  if (!div) return;
  div.classList.add('shake');
  setTimeout(() => div.classList.remove('shake'), 350);
}

function animateDeath(col, row) {
  const div = getCellDiv(col, row);
  if (!div) return;
  div.classList.add('dying');
  setTimeout(() => {
    div.classList.remove('dying');
    renderCell(col, row);
  }, 520);
}

// ===== Pass Modal (PvP) =====
function showPassModal(team) {
  const teamName = team === 0 ? 'Blue' : 'Red';
  document.getElementById('pass-title').textContent = `Pass to ${teamName} Team`;
  document.getElementById('pass-subtitle').textContent = `${teamName} Team's turn is about to begin.`;
  document.getElementById('modal-pass').classList.remove('hidden');
}

// ===== Init =====
function initGame(mode) {
  GS.mode = mode;
  GS.phase = 'playing';
  GS.turn = 1;
  GS.activeTeam = 0;
  GS.units = [];
  GS.selectedId = null;
  GS.actionPhase = PHASE_NONE;
  GS.highlights = new Set();
  GS.log = [];
  GS.winner = null;
  GS.aiRunning = false;
  _unitIdCounter = 0;

  initGrid();
  generateTerrain();

  // Place units
  CHEESE_ORDER.forEach((type, i) => {
    const [c0, r0] = START_POSITIONS[i];
    const u0 = createUnit(type, 0, c0, r0);
    getCell(c0, r0).unitId = u0.id;
    GS.units.push(u0);

    const c1 = GRID_COLS - 1 - c0;
    const r1 = r0;
    const u1 = createUnit(type, 1, c1, r1);
    getCell(c1, r1).unitId = u1.id;
    GS.units.push(u1);
  });

  buildGridDom();
  addLog(`--- Round ${GS.turn} ---`, 'log-round');
  addLog('Team Blue goes first!', 'log-team0');
  renderAll();

  document.getElementById('modal-setup').classList.add('hidden');
}

// ===== DOM Building =====
function buildGridDom() {
  const container = document.getElementById('grid-container');
  container.innerHTML = '';
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const div = document.createElement('div');
      div.className = 'cell';
      div.dataset.col = c;
      div.dataset.row = r;
      div.addEventListener('click', () => handleCellClick(c, r));
      container.appendChild(div);
    }
  }
}

function getCellDiv(col, row) {
  return document.querySelector(`#grid-container .cell[data-col="${col}"][data-row="${row}"]`);
}

// ===== Rendering =====
function renderAll() {
  renderHeader();
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      renderCell(c, r);
    }
  }
  renderUnitPanel();
  renderButtons();
}

function renderHeader() {
  document.getElementById('turn-info').textContent = `Round ${GS.turn}`;
  const teamInfo = document.getElementById('team-info');
  if (GS.phase === 'playing') {
    if (GS.activeTeam === 0) {
      teamInfo.textContent = GS.mode === 'pvp' ? "Blue Team's Turn" : "Your Turn";
      teamInfo.className = 'team-0';
    } else {
      teamInfo.textContent = GS.mode === 'pvp' ? "Red Team's Turn" : "AI's Turn";
      teamInfo.className = 'team-1';
    }
  } else {
    teamInfo.textContent = '';
    teamInfo.className = '';
  }
}

function renderCell(col, row) {
  const div = getCellDiv(col, row);
  if (!div) return;
  const cell = getCell(col, row);
  const key = `${col},${row}`;

  // Base classes
  let classes = ['cell'];

  if (cell.terrain === 'wall') classes.push('terrain-wall');
  else if (cell.terrain === 'rough') classes.push('terrain-rough');

  if (GS.highlights.has(key)) {
    if (GS.actionPhase === PHASE_MOVE) classes.push('highlight-move');
    else if (GS.actionPhase === PHASE_ATTACK) classes.push('highlight-attack');
  }

  if (cell.unitId) {
    const unit = getUnitById(cell.unitId);
    if (unit) {
      classes.push(`team-${unit.team}`);
      if (unit.hasActed) classes.push('unit-done');
      if (GS.selectedId === unit.id) classes.push('selected');
    }
  }

  // Preserve animation classes
  if (div.classList.contains('shake')) classes.push('shake');
  if (div.classList.contains('dying')) classes.push('dying');

  div.className = classes.join(' ');

  // Contents
  if (cell.terrain === 'wall') {
    div.innerHTML = '';
    return;
  }

  if (cell.unitId) {
    const unit = getUnitById(cell.unitId);
    if (unit) {
      const pct = Math.max(0, unit.hp / unit.maxHp);
      const hpClass = pct > 0.5 ? '' : pct > 0.25 ? 'hp-medium' : 'hp-low';
      const dotHtml = unit.dot.turns > 0 ? `<span class="dot-indicator">🟢${unit.dot.turns}</span>` : '';
      div.innerHTML = `
        <span class="unit-emoji">${CHEESE_TYPES[unit.type].emoji}</span>
        ${dotHtml}
        <div class="hp-bar"><div class="hp-fill ${hpClass}" style="width:${Math.round(pct*100)}%"></div></div>
      `;
    } else {
      div.innerHTML = '';
    }
  } else {
    div.innerHTML = '';
  }
}

function renderUnitPanel() {
  const empty = document.getElementById('panel-empty');
  const panel = document.getElementById('panel-unit');
  const unit = getSelectedUnit();

  if (!unit) {
    empty.classList.remove('hidden');
    panel.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  panel.classList.remove('hidden');

  const t = CHEESE_TYPES[unit.type];
  document.getElementById('panel-emoji').textContent = t.emoji;
  document.getElementById('panel-name').textContent = t.name;
  document.getElementById('panel-flavor').textContent = t.flavor;

  const pct = Math.max(0, unit.hp / unit.maxHp);
  const hpFill = document.getElementById('panel-hp-fill');
  hpFill.style.width = `${Math.round(pct * 100)}%`;
  hpFill.className = `hp-fill${pct > 0.5 ? '' : pct > 0.25 ? ' hp-medium' : ' hp-low'}`;
  document.getElementById('panel-hp-text').textContent = `${unit.hp}/${unit.maxHp}`;

  document.getElementById('stat-atk').textContent = unit.atk;
  document.getElementById('stat-def').textContent = unit.def;
  document.getElementById('stat-mov').textContent = unit.move;
  document.getElementById('stat-rng').textContent = unit.range;

  const abilEl = document.getElementById('panel-ability');
  if (t.abilityDesc) {
    abilEl.textContent = t.abilityDesc;
    abilEl.classList.add('visible');
  } else {
    abilEl.classList.remove('visible');
  }

  const statusEl = document.getElementById('panel-status');
  if (unit.dot.turns > 0) {
    statusEl.textContent = `🟢 Moldy: ${unit.dot.damage} dmg/turn (${unit.dot.turns} turns left)`;
    statusEl.classList.add('visible');
  } else {
    statusEl.classList.remove('visible');
  }

  // Show/hide skip buttons
  const actionsEl = document.getElementById('panel-actions');
  const skipMove = document.getElementById('btn-skip-move');
  const skipAtk = document.getElementById('btn-skip-attack');

  if (GS.actionPhase === PHASE_MOVE) {
    actionsEl.style.display = 'flex';
    skipMove.disabled = false;
    skipAtk.disabled = true;
  } else if (GS.actionPhase === PHASE_ATTACK) {
    actionsEl.style.display = 'flex';
    skipMove.disabled = true;
    skipAtk.disabled = false;
  } else {
    actionsEl.style.display = 'none';
  }
}

function renderLog() {
  const logEl = document.getElementById('combat-log');
  logEl.innerHTML = GS.log.slice(0, 5).map(e =>
    `<div class="log-entry ${e.cssClass}">${e.msg}</div>`
  ).join('');
}

function renderButtons() {
  const endBtn = document.getElementById('btn-end-turn');
  endBtn.disabled = GS.phase !== 'playing' || (GS.aiRunning && GS.activeTeam === 1);
}

// ===== Event Wiring =====
window.addEventListener('DOMContentLoaded', () => {
  // Setup modal buttons
  document.getElementById('btn-pve').addEventListener('click', () => initGame('pve'));
  document.getElementById('btn-pvp').addEventListener('click', () => initGame('pvp'));

  // Pass modal
  document.getElementById('btn-pass-ready').addEventListener('click', () => {
    document.getElementById('modal-pass').classList.add('hidden');
    renderAll();
  });

  // Game over modal
  document.getElementById('btn-play-again').addEventListener('click', () => {
    document.getElementById('modal-gameover').classList.add('hidden');
    document.getElementById('modal-setup').classList.remove('hidden');
  });

  // Action buttons
  document.getElementById('btn-end-turn').addEventListener('click', endTurn);
  document.getElementById('btn-skip-move').addEventListener('click', skipMove);
  document.getElementById('btn-skip-attack').addEventListener('click', skipAttack);

  // Build empty grid for initial display
  buildGridDom();
  renderLog();
});
