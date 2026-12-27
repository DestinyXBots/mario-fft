/**
 * levels.js — Classic Side-Scrolling Worlds (World 1, World 2, World 3)
 * Tile size: 32px, World height: 15 tiles (480px). Ground surface sits at row 13 (y = 416).
 * Clean builder helpers make level geometry easy to read and customize.
 */
(function (global) {
  'use strict';

  const TILE = 32;
  const ROWS = 15;
  const WORLD_HEIGHT = ROWS * TILE; // 480px

  // Tile type constants
  const T = {
    EMPTY: 0,
    GROUND: 1,
    BRICK: 2,
    Q_COIN: 3,      // '?' block containing a coin
    Q_MUSHROOM: 4,  // '?' block containing a Super Mushroom
    Q_STAR: 5,      // '?' block containing a Starman
    USED: 6,        // Spent '?' block
    STONE: 7,       // Hard step / staircase / cloud-base block
    PIPE_TL: 8,
    PIPE_TR: 9,
    PIPE_BL: 10,
    PIPE_BR: 11,
    CLOUD_PLAT: 12, // One-way or solid bright sky bridge tile
  };

  function isSolidTile(t) {
    return t !== T.EMPTY;
  }

  function createGrid(cols) {
    const grid = [];
    for (let r = 0; r < ROWS; r++) {
      grid.push(new Uint8Array(cols));
    }
    return grid;
  }

  function fillRect(grid, c0, r0, w, h, tile) {
    const rows = grid.length;
    const cols = grid[0].length;
    for (let r = r0; r < r0 + h; r++) {
      if (r < 0 || r >= rows) continue;
      for (let c = c0; c < c0 + w; c++) {
        if (c < 0 || c >= cols) continue;
        grid[r][c] = tile;
      }
    }
  }

  function addGroundWithPits(grid, cols, pits) {
    fillRect(grid, 0, 13, cols, 2, T.GROUND);
    for (const [startCol, width] of pits) {
      fillRect(grid, startCol, 13, width, 2, T.EMPTY);
    }
  }

  function addPipe(grid, col, heightTiles) {
    const topRow = 13 - heightTiles;
    grid[topRow][col] = T.PIPE_TL;
    grid[topRow][col + 1] = T.PIPE_TR;
    for (let r = topRow + 1; r < 13; r++) {
      grid[r][col] = T.PIPE_BL;
      grid[r][col + 1] = T.PIPE_BR;
    }
  }

  function addStairs(grid, startCol, height, ascending = true, tile = T.STONE) {
    for (let i = 0; i < height; i++) {
      const h = ascending ? i + 1 : height - i;
      fillRect(grid, startCol + i, 13 - h, 1, h, tile);
    }
  }

  function addCoinRow(coins, startCol, row, count, spacing = 1) {
    for (let i = 0; i < count; i++) {
      const c = startCol + i * spacing;
      coins.push({
        id: `c_${c}_${row}_${coins.length}`,
        x: c * TILE + 8,
        y: row * TILE + 6,
      });
    }
  }

  function addCoinArc(coins, centerCol, peakRow, count) {
    const half = (count - 1) / 2;
    for (let i = 0; i < count; i++) {
      const dx = i - half;
      const c = centerCol + dx;
      const r = peakRow + (dx * dx) * 0.28;
      coins.push({
        id: `ca_${Math.round(c * 10)}_${coins.length}`,
        x: c * TILE + 8,
        y: Math.round(r * TILE + 6),
      });
    }
  }

  function buildWorld1() {
    const cols = 124;
    const grid = createGrid(cols);
    const coins = [];
    const enemies = [];
    const movingPlatforms = [];

    // Ground with safe, fun 2-3 tile pits
    addGroundWithPits(grid, cols, [
      [33, 2],
      [54, 3],
      [78, 3],
      [96, 2],
    ]);

    // Intro block cluster (easy reach right after spawn)
    grid[9][8] = T.BRICK;
    grid[9][9] = T.Q_COIN;
    grid[9][10] = T.BRICK;
    grid[9][11] = T.Q_MUSHROOM;
    grid[9][12] = T.BRICK;
    grid[5][10] = T.Q_COIN;
    addCoinRow(coins, 9, 7, 3);

    // Early patrol Goomba so stomping works right away
    enemies.push({ id: 'e1', kind: 'goomba', x: 15 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'e2', kind: 'goomba', x: 23 * TILE, y: 12 * TILE, dir: -1 });

    // Classic Green Pipes
    addPipe(grid, 19, 2);
    addPipe(grid, 26, 3);
    addCoinArc(coins, 23, 8.5, 5);

    // Pit #1 + brick island bridge
    fillRect(grid, 31, 9, 6, 1, T.BRICK);
    grid[9][33] = T.Q_COIN;
    grid[9][34] = T.Q_COIN;
    addCoinRow(coins, 32, 7, 4);
    enemies.push({ id: 'e3', kind: 'koopa', x: 40 * TILE, y: 12 * TILE, dir: -1 });

    // Mid-course terraced platforms & Starman block
    fillRect(grid, 43, 9, 4, 1, T.BRICK);
    grid[9][45] = T.Q_STAR;
    fillRect(grid, 48, 6, 5, 1, T.BRICK);
    addCoinRow(coins, 48, 4.5, 5);
    enemies.push({ id: 'e4', kind: 'goomba', x: 45 * TILE, y: 8 * TILE, dir: 1 });

    // Pit #2 with horizontal moving platform over the gap
    movingPlatforms.push({
      id: 'mp1',
      x: 52.5 * TILE,
      y: 11 * TILE,
      w: 3 * TILE,
      h: 14,
      axis: 'x',
      min: 52 * TILE,
      max: 56 * TILE,
      speed: 58,
      dir: 1,
    });
    addCoinArc(coins, 55, 8.5, 5);

    // Pipe corridor + Koopa + upper coin path
    addPipe(grid, 61, 2);
    addPipe(grid, 68, 3);
    grid[9][64] = T.Q_COIN;
    grid[9][65] = T.Q_MUSHROOM;
    enemies.push({ id: 'e5', kind: 'goomba', x: 64 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'e6', kind: 'koopa', x: 73 * TILE, y: 12 * TILE, dir: -1 });

    // Pit #3 with dual elevated brick stepping stones
    fillRect(grid, 76, 10, 2, 1, T.STONE);
    fillRect(grid, 79, 8, 2, 1, T.STONE);
    addCoinRow(coins, 76, 8, 5);

    // Staircase + high-speed coin dash zone
    addStairs(grid, 84, 4, true, T.STONE);
    fillRect(grid, 89, 8, 6, 1, T.BRICK);
    grid[8][91] = T.Q_COIN;
    grid[8][93] = T.Q_COIN;
    addCoinRow(coins, 89, 6.5, 6);
    enemies.push({ id: 'e7', kind: 'goomba', x: 91 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'e8', kind: 'goomba', x: 94 * TILE, y: 12 * TILE, dir: -1, hardOnly: true });

    // Final Pit #4 + final staircase before Flagpole
    addCoinArc(coins, 96.5, 9, 3);
    enemies.push({ id: 'e9', kind: 'koopa', x: 101 * TILE, y: 12 * TILE, dir: -1 });
    addStairs(grid, 104, 5, true, T.STONE);

    // Flagpole & Castle
    const flagpoleCol = 113;
    const castleCol = 117;

    return {
      id: 1,
      name: 'World 1: Sunny Grasslands',
      shortName: 'W1 Grasslands',
      theme: 'grass',
      cols,
      rows: ROWS,
      width: cols * TILE,
      height: WORLD_HEIGHT,
      grid,
      coins,
      enemies,
      movingPlatforms,
      spawnX: 3 * TILE,
      spawnY: 11 * TILE,
      flagpoleX: flagpoleCol * TILE + 12,
      flagpoleTopY: 4 * TILE,
      flagpoleBottomY: 13 * TILE,
      castleX: castleCol * TILE,
    };
  }

  function buildWorld2() {
    const cols = 126;
    const grid = createGrid(cols);
    const coins = [];
    const enemies = [];
    const movingPlatforms = [];

    // Underground cavern ceiling (leaves open sky pockets near flagpole & start)
    fillRect(grid, 6, 0, 100, 2, T.BRICK);

    addGroundWithPits(grid, cols, [
      [28, 3],
      [50, 3],
      [74, 3],
      [97, 2],
    ]);

    // Intro underground blocks & coins
    grid[9][8] = T.Q_COIN;
    grid[9][9] = T.Q_MUSHROOM;
    grid[9][10] = T.BRICK;
    grid[9][11] = T.Q_COIN;
    addCoinRow(coins, 8, 11, 5);
    enemies.push({ id: 'u1', kind: 'goomba', x: 14 * TILE, y: 12 * TILE, dir: -1 });

    // Twin pipe plaza with upper brick shortcut
    addPipe(grid, 17, 3);
    addPipe(grid, 23, 2);
    fillRect(grid, 17, 6, 8, 1, T.BRICK);
    addCoinRow(coins, 18, 4.5, 6);
    enemies.push({ id: 'u2', kind: 'koopa', x: 20 * TILE, y: 12 * TILE, dir: 1 });

    // Pit #1 with vertical lift platform
    movingPlatforms.push({
      id: 'ump1',
      x: 28.2 * TILE,
      y: 11 * TILE,
      w: 2.6 * TILE,
      h: 14,
      axis: 'y',
      min: 7.5 * TILE,
      max: 12 * TILE,
      speed: 55,
      dir: -1,
    });
    addCoinRow(coins, 28, 6.5, 3);

    // Underground brick cavern & coin vault
    fillRect(grid, 34, 9, 12, 1, T.BRICK);
    grid[9][36] = T.Q_COIN;
    grid[9][40] = T.Q_STAR;
    grid[9][43] = T.Q_COIN;
    addCoinRow(coins, 35, 7, 10);
    enemies.push({ id: 'u3', kind: 'goomba', x: 37 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'u4', kind: 'goomba', x: 42 * TILE, y: 12 * TILE, dir: 1 });
    enemies.push({ id: 'u5', kind: 'koopa', x: 39 * TILE, y: 8 * TILE, dir: -1 });

    // Pit #2 + horizontal shuttle
    movingPlatforms.push({
      id: 'ump2',
      x: 49.5 * TILE,
      y: 10.5 * TILE,
      w: 3 * TILE,
      h: 14,
      axis: 'x',
      min: 49 * TILE,
      max: 52 * TILE,
      speed: 62,
      dir: 1,
    });

    // Multi-pipe subterranean gauntlet
    addPipe(grid, 56, 2);
    addPipe(grid, 62, 3);
    addPipe(grid, 68, 4);
    grid[8][59] = T.Q_MUSHROOM;
    grid[7][65] = T.Q_COIN;
    addCoinRow(coins, 58, 11, 3);
    addCoinRow(coins, 64, 11, 3);
    enemies.push({ id: 'u6', kind: 'koopa', x: 59 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'u7', kind: 'goomba', x: 65 * TILE, y: 12 * TILE, dir: -1 });

    // Pit #3 stepping bridge + brick ceiling smash
    fillRect(grid, 73, 9, 5, 1, T.STONE);
    addCoinArc(coins, 75.5, 6.5, 5);

    // Final underground chamber
    fillRect(grid, 81, 9, 7, 1, T.BRICK);
    grid[9][84] = T.Q_COIN;
    grid[9][86] = T.Q_COIN;
    addCoinRow(coins, 82, 7.5, 5);
    enemies.push({ id: 'u8', kind: 'goomba', x: 84 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'u9', kind: 'koopa', x: 90 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 'u10', kind: 'goomba', x: 91 * TILE, y: 12 * TILE, dir: -1, hardOnly: true });

    // Exit pipe + pit + stairs to surface Flagpole
    addPipe(grid, 93, 2);
    addCoinArc(coins, 97.5, 9.5, 3);
    addStairs(grid, 106, 5, true, T.STONE);

    return {
      id: 2,
      name: 'World 2: Underground Pipes',
      shortName: 'W2 Underground',
      theme: 'underground',
      cols,
      rows: ROWS,
      width: cols * TILE,
      height: WORLD_HEIGHT,
      grid,
      coins,
      enemies,
      movingPlatforms,
      spawnX: 3 * TILE,
      spawnY: 11 * TILE,
      flagpoleX: 115 * TILE + 12,
      flagpoleTopY: 4 * TILE,
      flagpoleBottomY: 13 * TILE,
      castleX: 119 * TILE,
    };
  }

  function buildWorld3() {
    const cols = 128;
    const grid = createGrid(cols);
    const coins = [];
    const enemies = [];
    const movingPlatforms = [];

    // Sky bridges: starting deck, island decks, and finish deck (lots of open sky!)
    addGroundWithPits(grid, cols, [
      [14, 3],
      [25, 3],
      [38, 4],
      [50, 4],
      [64, 4],
      [78, 4],
      [92, 4],
      [104, 3],
    ]);

    // Intro blocks + Mushroom
    grid[9][7] = T.Q_COIN;
    grid[9][8] = T.Q_MUSHROOM;
    grid[9][9] = T.Q_COIN;
    addCoinRow(coins, 6, 7.5, 4);
    enemies.push({ id: 's1', kind: 'goomba', x: 11 * TILE, y: 12 * TILE, dir: -1 });

    // Sky Bridge #1 over pit [14..16]
    fillRect(grid, 13, 10, 5, 1, T.CLOUD_PLAT);
    addCoinArc(coins, 15.5, 7.5, 5);

    // Cloud Island Deck + Koopa
    grid[9][20] = T.Q_COIN;
    grid[9][21] = T.BRICK;
    grid[9][22] = T.Q_COIN;
    enemies.push({ id: 's2', kind: 'koopa', x: 21 * TILE, y: 12 * TILE, dir: -1 });

    // Sky Bridge #2 over pit [25..27]
    fillRect(grid, 24, 9, 5, 1, T.CLOUD_PLAT);
    addCoinRow(coins, 25, 7, 4);

    // Mid-sky platform tower + Starman
    fillRect(grid, 31, 10, 5, 1, T.CLOUD_PLAT);
    grid[6][33] = T.Q_STAR;
    enemies.push({ id: 's3', kind: 'goomba', x: 33 * TILE, y: 9 * TILE, dir: 1 });
    enemies.push({ id: 's4', kind: 'koopa', x: 35 * TILE, y: 12 * TILE, dir: -1 });

    // Moving Sky Elevator across [38..41]
    movingPlatforms.push({
      id: 'smp1',
      x: 38 * TILE,
      y: 10.5 * TILE,
      w: 3 * TILE,
      h: 14,
      axis: 'x',
      min: 37.5 * TILE,
      max: 40.5 * TILE,
      speed: 64,
      dir: 1,
    });
    addCoinArc(coins, 39.5, 8, 5);

    // Sky deck [42..49] with double cloud bridges
    addPipe(grid, 45, 2);
    fillRect(grid, 44, 6, 4, 1, T.CLOUD_PLAT);
    addCoinRow(coins, 44, 4.5, 4);
    enemies.push({ id: 's5', kind: 'goomba', x: 48 * TILE, y: 12 * TILE, dir: -1 });

    // Moving platform + stepping cloud over [50..53]
    fillRect(grid, 50, 10, 2, 1, T.CLOUD_PLAT);
    movingPlatforms.push({
      id: 'smp2',
      x: 52.5 * TILE,
      y: 9.5 * TILE,
      w: 2.8 * TILE,
      h: 14,
      axis: 'y',
      min: 7 * TILE,
      max: 11.5 * TILE,
      speed: 58,
      dir: -1,
    });
    addCoinRow(coins, 50, 8, 4);

    // Cloud plaza [54..63]
    grid[9][57] = T.Q_MUSHROOM;
    grid[9][58] = T.BRICK;
    grid[9][59] = T.Q_COIN;
    grid[9][60] = T.BRICK;
    enemies.push({ id: 's6', kind: 'koopa', x: 58 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 's7', kind: 'goomba', x: 61 * TILE, y: 12 * TILE, dir: 1 });

    // Long sky bridge [64..67]
    fillRect(grid, 64, 10, 4, 1, T.CLOUD_PLAT);
    fillRect(grid, 65, 6, 3, 1, T.CLOUD_PLAT);
    addCoinRow(coins, 65, 4.5, 3);

    // Cloud ridge [68..77]
    addPipe(grid, 72, 3);
    enemies.push({ id: 's8', kind: 'goomba', x: 70 * TILE, y: 12 * TILE, dir: -1 });
    enemies.push({ id: 's9', kind: 'koopa', x: 75 * TILE, y: 12 * TILE, dir: -1, hardOnly: true });

    // Moving horizontal shuttle over [78..81]
    movingPlatforms.push({
      id: 'smp3',
      x: 78 * TILE,
      y: 10.5 * TILE,
      w: 3 * TILE,
      h: 14,
      axis: 'x',
      min: 77.5 * TILE,
      max: 80.5 * TILE,
      speed: 68,
      dir: 1,
    });
    addCoinArc(coins, 79.5, 7.5, 5);

    // Upper bridge sprint [82..95]
    fillRect(grid, 84, 9, 6, 1, T.CLOUD_PLAT);
    grid[9][86] = T.Q_COIN;
    grid[9][88] = T.Q_COIN;
    addCoinRow(coins, 84, 7.5, 6);
    enemies.push({ id: 's10', kind: 'goomba', x: 86 * TILE, y: 12 * TILE, dir: -1 });
    fillRect(grid, 92, 10, 4, 1, T.CLOUD_PLAT);
    addCoinRow(coins, 92, 8.5, 4);

    // Final bridge + stairs to Sky Flagpole
    fillRect(grid, 103, 10, 4, 1, T.CLOUD_PLAT);
    addCoinArc(coins, 105, 7.5, 5);
    enemies.push({ id: 's11', kind: 'koopa', x: 100 * TILE, y: 12 * TILE, dir: -1 });
    addStairs(grid, 109, 5, true, T.STONE);

    return {
      id: 3,
      name: 'World 3: Sky Bridges & Clouds',
      shortName: 'W3 Sky Bridges',
      theme: 'sky',
      cols,
      rows: ROWS,
      width: cols * TILE,
      height: WORLD_HEIGHT,
      grid,
      coins,
      enemies,
      movingPlatforms,
      spawnX: 3 * TILE,
      spawnY: 11 * TILE,
      flagpoleX: 117 * TILE + 12,
      flagpoleTopY: 4 * TILE,
      flagpoleBottomY: 13 * TILE,
      castleX: 121 * TILE,
    };
  }

  function createWorldInstance(worldId, mode = 'flag_race', difficulty = 'normal') {
    let base;
    if (Number(worldId) === 2) base = buildWorld2();
    else if (Number(worldId) === 3) base = buildWorld3();
    else base = buildWorld1();

    // Clone grid so brick breaks and '?' hits do not mutate template
    const grid = base.grid.map((row) => new Uint8Array(row));
    const coins = base.coins.map((c) => ({ ...c, collected: false }));

    // Add bonus floating coins in Coin Rush mode
    if (mode === 'coin_rush') {
      for (let c = 14; c < base.cols - 16; c += 12) {
        for (let i = 0; i < 3; i++) {
          const col = c + i;
          if (grid[5][col] === T.EMPTY && grid[6][col] === T.EMPTY) {
            coins.push({
              id: `cr_${col}_5_${coins.length}`,
              x: col * TILE + 8,
              y: 5 * TILE + 6,
              collected: false,
            });
          }
        }
      }
    }

    const speedMult = difficulty === 'hard' ? 1.32 : difficulty === 'easy' ? 0.78 : 1.0;
    const enemies = base.enemies
      .filter((e) => difficulty === 'hard' || !e.hardOnly)
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        w: 26,
        h: e.kind === 'koopa' ? 30 : 26,
        vx: (e.dir || -1) * (e.kind === 'koopa' ? 68 : 56) * speedMult,
        vy: 0,
        dir: e.dir || -1,
        alive: true,
        squishTimer: 0,
        shell: false,
        shellMoving: false,
        onGround: false,
      }));

    const movingPlatforms = base.movingPlatforms.map((mp) => ({ ...mp }));

    return {
      ...base,
      grid,
      coins,
      enemies,
      movingPlatforms,
      powerups: [],
      boncedTiles: new Map(), // key "r,c" -> bump animation timer
    };
  }

  global.GameLevels = {
    TILE,
    ROWS,
    WORLD_HEIGHT,
    T,
    isSolidTile,
    createWorldInstance,
    WORLDS: [
      { id: 1, name: 'World 1: Sunny Grasslands', shortName: 'World 1 — Grasslands' },
      { id: 2, name: 'World 2: Underground Pipes', shortName: 'World 2 — Underground' },
      { id: 3, name: 'World 3: Sky Bridges & Clouds', shortName: 'World 3 — Sky Bridges' },
    ],
  };
})(window);
