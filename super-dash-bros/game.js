/**
 * game.js — Super Dash Bros. 60 FPS Multiplayer Platformer Engine & UI Controller
 * Fixed-timestep physics, crisp Canvas renderer with parallax worlds, smart bots,
 * Free4Talk postMessage + WebSocket sync with host failover, and responsive HUD.
 */
(function (global) {
  'use strict';

  const { TILE, WORLD_HEIGHT, T, isSolidTile, createWorldInstance, WORLDS } = global.GameLevels;
  const Audio = global.RetroAudio;
  const Bridge = global.F4TBridge;
  const Net = global.NetManager;

  const PREFS_KEY = 'sdb_prefs_v1';
  const FIXED_DT = 1 / 60;

  const PLAYER_PALETTES = [
    { name: 'Red', cap: '#ef4444', shirt: '#dc2626', overalls: '#2563eb', badge: '#ef4444' },
    { name: 'Green', cap: '#22c55e', shirt: '#16a34a', overalls: '#1d4ed8', badge: '#22c55e' },
    { name: 'Sky', cap: '#38bdf8', shirt: '#0284c7', overalls: '#1e3a8a', badge: '#38bdf8' },
    { name: 'Gold', cap: '#facc15', shirt: '#eab308', overalls: '#7e22ce', badge: '#facc15' },
    { name: 'Pink', cap: '#f472b6', shirt: '#ec4899', overalls: '#9d174d', badge: '#f472b6' },
    { name: 'Purple', cap: '#a855f7', shirt: '#9333ea', overalls: '#312e81', badge: '#a855f7' },
    { name: 'Orange', cap: '#fb923c', shirt: '#ea580c', overalls: '#0f766e', badge: '#fb923c' },
    { name: 'Teal', cap: '#2dd4bf', shirt: '#14b8a6', overalls: '#1e293b', badge: '#2dd4bf' },
  ];

  const BOT_NAMES = ['LuigiBot', 'ToadBot', 'PeachBot', 'YoshiBot', 'DaisyBot', 'StarBot'];

  const WORLD_THEMES = {
    grass: {
      skyTop: '#2563eb',
      skyBottom: '#93c5fd',
      hillFar: '#38bdf8',
      hillNear: '#22c55e',
      bush: '#16a34a',
      groundTop: '#22c55e',
      groundFill: '#b45309',
      groundDark: '#78350f',
      brick: '#c2410c',
      brickMortar: '#fed7aa',
      stone: '#64748b',
    },
    underground: {
      skyTop: '#090d1f',
      skyBottom: '#1e1b4b',
      hillFar: '#1e293b',
      hillNear: '#312e81',
      bush: '#3730a3',
      groundTop: '#0ea5e9',
      groundFill: '#1e3a8a',
      groundDark: '#0f172a',
      brick: '#1d4ed8',
      brickMortar: '#93c5fd',
      stone: '#475569',
    },
    sky: {
      skyTop: '#0284c7',
      skyBottom: '#e0f2fe',
      hillFar: '#bae6fd',
      hillNear: '#f8fafc',
      bush: '#e2e8f0',
      groundTop: '#38bdf8',
      groundFill: '#f1f5f9',
      groundDark: '#94a3b8',
      brick: '#d97706',
      brickMortar: '#fef3c7',
      stone: '#cbd5e1',
    },
  };

  // ==================== PREFERENCES ====================
  function loadPrefs() {
    const defaults = {
      deviceId: 'dev_' + Math.random().toString(36).slice(2, 10),
      volume: 55,
      musicEnabled: true,
      sfxEnabled: true,
      controlScale: 100,
      bestTimes: {},
    };
    try {
      const raw = global.localStorage.getItem(PREFS_KEY);
      if (!raw) {
        savePrefs(defaults);
        return defaults;
      }
      const parsed = JSON.parse(raw);
      return {
        deviceId: parsed.deviceId || defaults.deviceId,
        volume: typeof parsed.volume === 'number' ? parsed.volume : defaults.volume,
        musicEnabled: typeof parsed.musicEnabled === 'boolean' ? parsed.musicEnabled : defaults.musicEnabled,
        sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : defaults.sfxEnabled,
        controlScale: typeof parsed.controlScale === 'number' ? parsed.controlScale : defaults.controlScale,
        bestTimes: { ...(parsed.bestTimes || {}) },
      };
    } catch (_) {
      return defaults;
    }
  }

  function savePrefs(prefs) {
    try {
      global.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  function formatTimeMs(ms) {
    const safe = Math.max(0, Math.round(ms));
    const totalSec = safe / 1000;
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    const cs = Math.floor((safe % 1000) / 10);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function formatClockSec(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  // ==================== MAIN GAME CLASS ====================
  class SuperDashGame {
    constructor() {
      this.canvas = document.getElementById('game-canvas');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.prefs = loadPrefs();
      this._cachedSky = { theme: null, grad: null };

      // Match settings
      this.settings = {
        mode: 'flag_race', // 'flag_race' | 'coin_rush' | 'survival'
        world: 1,
        bots: 2,
        timeLimit: 90,
        difficulty: 'normal',
      };

      // Game runtime state
      this.phase = 'lobby'; // 'lobby' | 'playing' | 'paused' | 'results'
      this.world = createWorldInstance(1, 'flag_race', 'normal');
      this.racers = new Map(); // id -> racer object
      this.particles = [];
      this.popups = [];
      this.matchElapsed = 0;
      this.timeLeft = 180;
      this.finishCountdown = null;
      this.hurryTriggered = false;
      this.flagpoleY = 0;
      this.cameraX = 0;
      this.demoScrollX = 0;
      this.stats = { blocksBonked: 0, enemiesStomped: 0, coinsCollected: 0 };
      this.matchId = null;
      this._worldTileEdits = new Map();
      this._lastSyncReqAt = 0;

      // Input state
      this.keys = { left: false, right: false, jump: false, sprint: false };
      this.prevJumpPressed = false;
      this.touchActive = this._detectTouchSupport();
      this.portraitDismissed = false;

      // Timing & networking loops
      this._rafId = null;
      this._lastFrameTs = 0;
      this._accDt = 0;
      this._fpsFrames = 0;
      this._fpsTimer = 0;
      this.currentFps = 60;
      this._lastNetSend = 0;
      this._lastNetIdleSend = 0;
      this._lastSnapshotSend = 0;
      this._toastTimer = null;

      Net.setSessionProvider(() => ({ phase: this.phase, matchId: this.matchId }));

      this._cacheDom();
      this._applyPrefsToAudioAndUi();
      this._bindEvents();
      this._initBootstrap();
      this._startLoop();
    }

    _detectTouchSupport() {
      const qs = new URLSearchParams(global.location.search);
      if (qs.get('touch') === '1') return true;
      const coarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
      const hasTouch = 'ontouchstart' in global || navigator.maxTouchPoints > 0;
      return Boolean(coarse || (hasTouch && global.innerWidth <= 960));
    }

    _cacheDom() {
      this.dom = {
        hud: document.getElementById('hud'),
        hudCoins: document.getElementById('hud-coins'),
        hudScore: document.getElementById('hud-score'),
        hudStatePill: document.getElementById('hud-state-pill'),
        hudStateText: document.getElementById('hud-state-text'),
        hudWorldText: document.getElementById('hud-world-text'),
        hudTimer: document.getElementById('hud-timer'),
        progressPips: document.getElementById('progress-pips'),
        hudRoomPill: document.getElementById('hud-room-pill'),
        hudRoomText: document.getElementById('hud-room-text'),
        btnHudMute: document.getElementById('btn-hud-mute'),
        btnHudRestart: document.getElementById('btn-hud-restart'),
        btnHudPause: document.getElementById('btn-hud-pause'),

        lobbyOverlay: document.getElementById('lobby-overlay'),
        lobbyTransportBadge: document.getElementById('lobby-transport-badge'),
        lobbyRoleBadge: document.getElementById('lobby-role-badge'),
        modePills: document.getElementById('mode-pills'),
        worldPills: document.getElementById('world-pills'),
        lobbyBestTime: document.getElementById('lobby-best-time'),
        survivalOptions: document.getElementById('survival-options'),
        timePills: document.getElementById('time-pills'),
        diffPills: document.getElementById('diff-pills'),
        btnBotsMinus: document.getElementById('btn-bots-minus'),
        btnBotsPlus: document.getElementById('btn-bots-plus'),
        botsCount: document.getElementById('bots-count'),
        btnLobbyMusic: document.getElementById('btn-lobby-music'),
        inputVolume: document.getElementById('input-volume'),
        inputControlScale: document.getElementById('input-control-scale'),
        controlScaleVal: document.getElementById('control-scale-val'),
        roomCodeDisplay: document.getElementById('room-code-display'),
        lobbyPlayers: document.getElementById('lobby-players'),
        btnCreateRoom: document.getElementById('btn-create-room'),
        btnCopyInvite: document.getElementById('btn-copy-invite'),
        joinRoomGroup: document.getElementById('join-room-group'),
        inputRoomCode: document.getElementById('input-room-code'),
        btnJoinRoom: document.getElementById('btn-join-room'),
        btnLeaveRoom: document.getElementById('btn-leave-room'),
        btnLeaderboard: document.getElementById('btn-leaderboard'),
        btnPlay: document.getElementById('btn-play'),

        pauseOverlay: document.getElementById('pause-overlay'),
        pauseVolume: document.getElementById('pause-volume'),
        btnPauseMusic: document.getElementById('btn-pause-music'),
        btnPauseSfx: document.getElementById('btn-pause-sfx'),
        pauseControlScale: document.getElementById('pause-control-scale'),
        btnResume: document.getElementById('btn-resume'),
        btnPauseRestart: document.getElementById('btn-pause-restart'),
        btnPauseLobby: document.getElementById('btn-pause-lobby'),

        leaderboardOverlay: document.getElementById('leaderboard-overlay'),
        lbTitle: document.getElementById('lb-title'),
        lbList: document.getElementById('lb-list'),
        btnLbClose: document.getElementById('btn-lb-close'),

        resultsOverlay: document.getElementById('results-overlay'),
        resultsTitle: document.getElementById('results-title'),
        resultsSubtitle: document.getElementById('results-subtitle'),
        podiumGrid: document.getElementById('podium-grid'),
        standingsList: document.getElementById('standings-list'),
        btnPlayAgain: document.getElementById('btn-play-again'),
        btnNextWorld: document.getElementById('btn-next-world'),
        btnResultsLobby: document.getElementById('btn-results-lobby'),

        touchControls: document.getElementById('touch-controls'),
        touchLeft: document.getElementById('touch-left'),
        touchRight: document.getElementById('touch-right'),
        touchSprint: document.getElementById('touch-sprint'),
        touchJump: document.getElementById('touch-jump'),

        rotateOverlay: document.getElementById('rotate-overlay'),
        btnDismissRotate: document.getElementById('btn-dismiss-rotate'),
        toast: document.getElementById('toast'),
      };
    }

    _applyPrefsToAudioAndUi() {
      this.dom.inputVolume.value = String(this.prefs.volume);
      this.dom.pauseVolume.value = String(this.prefs.volume);
      this.dom.inputControlScale.value = String(this.prefs.controlScale);
      this.dom.pauseControlScale.value = String(this.prefs.controlScale);
      this.dom.controlScaleVal.textContent = `${this.prefs.controlScale}%`;
      document.documentElement.style.setProperty('--ctrl-scale', String(this.prefs.controlScale / 100));

      Audio.setVolume(this.prefs.volume / 100);
      Audio.setMusicEnabled(this.prefs.musicEnabled);
      Audio.setSfxEnabled(this.prefs.sfxEnabled);

      this._syncAudioButtons();
      this._syncLobbySettingsUi();
    }

    _syncAudioButtons() {
      const st = Audio.getState();
      this.dom.btnLobbyMusic.textContent = st.musicEnabled ? '🎵 ON' : '🎵 OFF';
      this.dom.btnLobbyMusic.classList.toggle('active', st.musicEnabled);
      this.dom.btnPauseMusic.textContent = st.musicEnabled ? '🎵 ON' : '🎵 OFF';
      this.dom.btnPauseMusic.classList.toggle('active', st.musicEnabled);
      this.dom.btnPauseSfx.textContent = st.sfxEnabled ? '🔊 ON' : '🔇 OFF';
      this.dom.btnPauseSfx.classList.toggle('active', st.sfxEnabled);
      this.dom.btnHudMute.textContent = st.userMuted ? '🔇' : '🔊';
    }

    _syncLobbySettingsUi() {
      const s = this.settings;
      for (const btn of this.dom.modePills.querySelectorAll('.choice-pill')) {
        btn.classList.toggle('active', btn.dataset.mode === s.mode);
        btn.disabled = !Net.isHost;
      }
      for (const btn of this.dom.worldPills.querySelectorAll('.choice-pill')) {
        btn.classList.toggle('active', Number(btn.dataset.world) === Number(s.world));
        btn.disabled = !Net.isHost;
      }
      for (const btn of this.dom.timePills.querySelectorAll('.choice-pill')) {
        btn.classList.toggle('active', Number(btn.dataset.time) === Number(s.timeLimit));
        btn.disabled = !Net.isHost;
      }
      for (const btn of this.dom.diffPills.querySelectorAll('.choice-pill')) {
        btn.classList.toggle('active', btn.dataset.diff === s.difficulty);
        btn.disabled = !Net.isHost;
      }

      this.dom.survivalOptions.classList.toggle('hidden', s.mode !== 'survival');
      this.dom.botsCount.textContent = String(s.bots);
      this.dom.btnBotsMinus.disabled = !Net.isHost || s.bots <= 0;
      this.dom.btnBotsPlus.disabled = !Net.isHost || s.bots >= 6;

      const bestMs = this.prefs.bestTimes[String(s.world)];
      this.dom.lobbyBestTime.textContent = bestMs ? `Best: ${formatTimeMs(bestMs)}` : 'Best: --';

      this.dom.btnPlay.disabled = !Net.isHost && Net.transport !== 'solo';
      this.dom.btnPlay.textContent = Net.isHost || Net.transport === 'solo' ? '▶ PLAY' : 'Waiting for Host...';

      if (this.dom.btnPlayAgain) {
        this.dom.btnPlayAgain.disabled = !Net.isHost && Net.transport !== 'solo';
        this.dom.btnNextWorld.disabled = !Net.isHost && Net.transport !== 'solo';
      }
    }

    _bindEvents() {
      // Resize + Orientation handling
      const onResize = () => {
        this._resizeCanvas();
        this._checkOrientationPrompt();
      };
      global.addEventListener('resize', onResize);
      onResize();

      // Visibility auto-mute & input reset
      document.addEventListener('visibilitychange', () => {
        Audio.setAutoMuted(document.hidden || Bridge.isMinimized);
        if (document.hidden && this._resetInputs) this._resetInputs();
      });

      // Free4Talk Bridge events
      Bridge.onDisplayModeChange(({ minimized }) => {
        Audio.setAutoMuted(minimized || document.hidden);
        if (minimized && this.phase === 'playing' && Net.transport === 'solo') {
          this.togglePause(true);
        }
      });

      // Network events
      Net.on('status', (st) => this._updateNetworkUi(st));
      Net.on('players', ({ players, ownerId }) => {
        this._renderLobbyPlayers(players, ownerId);
        if (this.phase === 'playing') {
          const activeIds = new Set(players.map((p) => p.clientId));
          for (const r of this.racers.values()) {
            if (!r.isBot && !activeIds.has(r.id)) {
              r.disconnected = true;
            }
          }
          for (const p of players) {
            const existing = this.racers.get(p.clientId);
            if (existing) {
              existing.disconnected = false;
              existing.name = p.name || existing.name;
            } else {
              const newcomer = this._createRacer({
                id: p.clientId,
                name: p.name,
                slot: p.slot,
                isBot: false,
                isLocal: p.clientId === Net.clientId,
                lives: this.settings.difficulty === 'easy' ? 5 : this.settings.difficulty === 'hard' ? 2 : 3,
              });
              this.racers.set(newcomer.id, newcomer);
              if (Net.isHost && Net.transport !== 'solo' && p.clientId !== Net.clientId) {
                Net.sendPacket(this._buildMatchSyncPayload(true), p.clientId);
              }
            }
          }
        }
      });
      Net.on('settings', (nextSettings) => {
        Object.assign(this.settings, nextSettings);
        this._syncLobbySettingsUi();
      });
      Net.on('hostChange', ({ isHost }) => {
        this._syncLobbySettingsUi();
        if (isHost) {
          this.showToast('Host authority transferred to you!');
        }
      });
      Net.on('packet', ({ msg, from }) => this._handleNetPacket(msg, from));
      Net.on('peerHello', ({ clientId, phase, matchId }) => {
        if (
          Net.isHost &&
          this.phase === 'playing' &&
          clientId &&
          clientId !== Net.clientId &&
          (phase !== 'playing' || (matchId && matchId !== this.matchId))
        ) {
          Net.sendPacket(this._buildMatchSyncPayload(true), clientId);
        }
      });
      Net.on('error', (err) => this.showToast(err.message || 'Connection error'));

      // Mode / World / Survival Pills
      this.dom.modePills.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mode]');
        if (!btn || !Net.isHost) return;
        Audio.play('click');
        this.settings.mode = btn.dataset.mode;
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      this.dom.worldPills.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-world]');
        if (!btn || !Net.isHost) return;
        Audio.play('click');
        this.settings.world = Number(btn.dataset.world);
        this.world = createWorldInstance(this.settings.world, this.settings.mode, this.settings.difficulty);
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      this.dom.timePills.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-time]');
        if (!btn || !Net.isHost) return;
        Audio.play('click');
        this.settings.timeLimit = Number(btn.dataset.time);
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      this.dom.diffPills.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-diff]');
        if (!btn || !Net.isHost) return;
        Audio.play('click');
        this.settings.difficulty = btn.dataset.diff;
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      this.dom.btnBotsMinus.addEventListener('click', () => {
        if (!Net.isHost || this.settings.bots <= 0) return;
        Audio.play('click');
        this.settings.bots--;
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      this.dom.btnBotsPlus.addEventListener('click', () => {
        if (!Net.isHost || this.settings.bots >= 6) return;
        Audio.play('click');
        this.settings.bots++;
        this._syncLobbySettingsUi();
        Net.sendSettings(this.settings);
      });

      // Audio & Scale controls
      const updateVol = (val) => {
        this.prefs.volume = Number(val);
        this.dom.inputVolume.value = String(val);
        this.dom.pauseVolume.value = String(val);
        Audio.setVolume(this.prefs.volume / 100);
        savePrefs(this.prefs);
      };
      this.dom.inputVolume.addEventListener('input', (e) => updateVol(e.target.value));
      this.dom.pauseVolume.addEventListener('input', (e) => updateVol(e.target.value));

      const toggleMusic = () => {
        Audio.unlock();
        this.prefs.musicEnabled = !this.prefs.musicEnabled;
        Audio.setMusicEnabled(this.prefs.musicEnabled);
        if (this.prefs.musicEnabled && this.phase === 'playing') {
          Audio.startMusic(this.settings.world);
        }
        savePrefs(this.prefs);
        this._syncAudioButtons();
      };
      this.dom.btnLobbyMusic.addEventListener('click', toggleMusic);
      this.dom.btnPauseMusic.addEventListener('click', toggleMusic);

      this.dom.btnPauseSfx.addEventListener('click', () => {
        this.prefs.sfxEnabled = !this.prefs.sfxEnabled;
        Audio.setSfxEnabled(this.prefs.sfxEnabled);
        savePrefs(this.prefs);
        this._syncAudioButtons();
      });

      const updateScale = (val) => {
        this.prefs.controlScale = Number(val);
        this.dom.inputControlScale.value = String(val);
        this.dom.pauseControlScale.value = String(val);
        this.dom.controlScaleVal.textContent = `${val}%`;
        document.documentElement.style.setProperty('--ctrl-scale', String(Number(val) / 100));
        savePrefs(this.prefs);
      };
      this.dom.inputControlScale.addEventListener('input', (e) => updateScale(e.target.value));
      this.dom.pauseControlScale.addEventListener('input', (e) => updateScale(e.target.value));

      // Room actions
      this.dom.btnCreateRoom.addEventListener('click', async () => {
        Audio.play('click');
        try {
          const info = await Net.joinOrCreateRoom('');
          this.showToast(`Room ${info.room} created!`);
        } catch (err) {
          this.showToast(err.message || 'Could not create room');
        }
      });

      this.dom.btnJoinRoom.addEventListener('click', async () => {
        const code = this.dom.inputRoomCode.value.trim().toUpperCase();
        if (!code) {
          this.showToast('Enter a room code first');
          return;
        }
        Audio.play('click');
        try {
          const info = await Net.joinOrCreateRoom(code);
          this.showToast(`Joined room ${info.room}!`);
        } catch (err) {
          this.showToast(err.message || 'Could not join room');
        }
      });

      this.dom.btnCopyInvite.addEventListener('click', async () => {
        const link = Net.getInviteUrl();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(link);
            this.showToast('Invite link copied!');
          } else {
            this.showToast(link);
          }
        } catch (_) {
          this.showToast('Invite: ?room=' + Net.roomCode);
        }
      });

      this.dom.btnLeaveRoom.addEventListener('click', () => {
        Audio.play('click');
        Net.initSolo();
        this.showToast('Returned to Solo + Bots');
      });

      // Leaderboard modal
      this.dom.btnLeaderboard.addEventListener('click', async () => {
        Audio.play('click');
        this.dom.leaderboardOverlay.classList.remove('hidden');
        if (Net.isStaticHost()) {
          this.dom.lbTitle.textContent = 'YOUR BEST TIMES';
          const localRows = WORLDS.map((w) => {
            const ms = this.prefs.bestTimes[String(w.id)];
            return {
              name: w.shortName,
              timeMs: ms || 0,
              coins: 0,
              isLocalSummary: true,
            };
          });
          this.dom.lbList.innerHTML = localRows
            .map((r) => `<div class="standing-row"><span>${this._esc(r.name)}</span><span>${r.timeMs ? formatTimeMs(r.timeMs) : '--'}</span></div>`)
            .join('');
          return;
        }
        this.dom.lbTitle.textContent = `WORLD ${this.settings.world} TOP TIMES`;
        this.dom.lbList.innerHTML = '<div class="standing-row">Loading...</div>';
        const entries = await Net.fetchLeaderboard(this.settings.mode, this.settings.world);
        this._renderLeaderboard(entries);
      });
      this.dom.btnLbClose.addEventListener('click', () => {
        this.dom.leaderboardOverlay.classList.add('hidden');
      });

      // Play / Pause / Restart / Results buttons
      this.dom.btnPlay.addEventListener('click', () => {
        Audio.unlock();
        Audio.play('click');
        this._tryMobileFullscreen();
        this.startMatchAsHost();
      });

      this.dom.btnHudMute.addEventListener('click', () => {
        Audio.unlock();
        Audio.toggleMute();
        this._syncAudioButtons();
      });
      this.dom.btnHudRestart.addEventListener('click', () => this.quickRestart());
      this.dom.btnHudPause.addEventListener('click', () => this.togglePause());

      this.dom.btnResume.addEventListener('click', () => this.togglePause(false));
      this.dom.btnPauseRestart.addEventListener('click', () => {
        this.togglePause(false);
        this.quickRestart();
      });
      this.dom.btnPauseLobby.addEventListener('click', () => this.returnToLobby(true));

      this.dom.btnPlayAgain.addEventListener('click', () => this.startMatchAsHost());
      this.dom.btnNextWorld.addEventListener('click', () => {
        if (!Net.isHost) return;
        this.settings.world = (Number(this.settings.world) % 3) + 1;
        this._syncLobbySettingsUi();
        this.startMatchAsHost();
      });
      this.dom.btnResultsLobby.addEventListener('click', () => this.returnToLobby(true));

      this.dom.btnDismissRotate.addEventListener('click', () => {
        this.portraitDismissed = true;
        this.dom.rotateOverlay.classList.add('hidden');
      });

      // Keyboard input
      global.addEventListener('keydown', (e) => this._onKeyDown(e));
      global.addEventListener('keyup', (e) => this._onKeyUp(e));
      global.addEventListener('blur', () => {
        if (this._resetInputs) this._resetInputs();
      });

      // Touch controls
      this._bindTouchControls();
      global.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' && !this.touchActive) {
          this.touchActive = true;
          this._updateTouchVisibility();
        }
      }, { passive: true });
    }

    _bindTouchControls() {
      const leftPad = this.dom.touchLeft.parentElement;
      const dirPointers = new Map();
      const actionTrackers = [];

      const updateDirFromPointers = () => {
        let goLeft = false;
        let goRight = false;
        for (const dir of dirPointers.values()) {
          if (dir === 'left') goLeft = true;
          if (dir === 'right') goRight = true;
        }
        this.keys.left = goLeft;
        this.keys.right = goRight;
        this.dom.touchLeft.classList.toggle('active', goLeft);
        this.dom.touchRight.classList.toggle('active', goRight);
      };

      const classifyDir = (ev) => {
        if (ev.target === this.dom.touchLeft && ev.type === 'pointerdown') return 'left';
        if (ev.target === this.dom.touchRight && ev.type === 'pointerdown') return 'right';
        const lRect = this.dom.touchLeft.getBoundingClientRect();
        const rRect = this.dom.touchRight.getBoundingClientRect();
        const midX = (lRect.right + rRect.left) * 0.5;
        return ev.clientX < midX ? 'left' : 'right';
      };

      leftPad.addEventListener('pointerdown', (ev) => {
        if (!ev.target.closest('.dir-btn')) return;
        ev.preventDefault();
        Audio.unlock();
        this.touchActive = true;
        try { leftPad.setPointerCapture(ev.pointerId); } catch (_) {}
        dirPointers.set(ev.pointerId, classifyDir(ev));
        updateDirFromPointers();
      });

      leftPad.addEventListener('pointermove', (ev) => {
        if (!dirPointers.has(ev.pointerId)) return;
        ev.preventDefault();
        dirPointers.set(ev.pointerId, classifyDir(ev));
        updateDirFromPointers();
      });

      const releaseDir = (ev) => {
        if (!dirPointers.has(ev.pointerId)) return;
        ev.preventDefault();
        dirPointers.delete(ev.pointerId);
        updateDirFromPointers();
      };
      leftPad.addEventListener('pointerup', releaseDir);
      leftPad.addEventListener('pointercancel', releaseDir);

      const bindActionHold = (el, keyName) => {
        const activeIds = new Set();
        actionTrackers.push({ el, activeIds });
        const activate = (ev) => {
          ev.preventDefault();
          Audio.unlock();
          this.touchActive = true;
          activeIds.add(ev.pointerId);
          try { el.setPointerCapture(ev.pointerId); } catch (_) {}
          this.keys[keyName] = true;
          el.classList.add('active');
        };
        const deactivate = (ev) => {
          ev.preventDefault();
          activeIds.delete(ev.pointerId);
          if (activeIds.size === 0) {
            this.keys[keyName] = false;
            el.classList.remove('active');
          }
        };
        el.addEventListener('pointerdown', activate);
        el.addEventListener('pointerup', deactivate);
        el.addEventListener('pointercancel', deactivate);
      };

      bindActionHold(this.dom.touchSprint, 'sprint');
      bindActionHold(this.dom.touchJump, 'jump');

      this._resetInputs = () => {
        this.keys.left = false;
        this.keys.right = false;
        this.keys.jump = false;
        this.keys.sprint = false;
        dirPointers.clear();
        this.dom.touchLeft.classList.remove('active');
        this.dom.touchRight.classList.remove('active');
        for (const t of actionTrackers) {
          t.activeIds.clear();
          t.el.classList.remove('active');
        }
      };
    }

    _tryMobileFullscreen() {
      if (!this.touchActive || Bridge.inIframe) return;
      try {
        const el = document.documentElement;
        if (!document.fullscreenElement && el.requestFullscreen) {
          el.requestFullscreen().catch(() => {});
        }
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (_) {}
    }

    _checkOrientationPrompt() {
      const w = global.innerWidth;
      const h = global.innerHeight;
      // Show rotation prompt only on narrow portrait mobile touch devices (keep desktop/iframes & 768x1024 tablets usable)
      const isPortraitPhone = this.touchActive && w < h && w <= 650;
      if (isPortraitPhone && !this.portraitDismissed) {
        this.dom.rotateOverlay.classList.remove('hidden');
      } else {
        this.dom.rotateOverlay.classList.add('hidden');
      }
    }

    async _initBootstrap() {
      Bridge.init();
      const params = new URLSearchParams(global.location.search);
      const roomParam = params.get('room');

      if (roomParam) {
        try {
          await Net.joinOrCreateRoom(roomParam);
          this.showToast(`Joined room ${roomParam.toUpperCase()}!`);
          return;
        } catch (err) {
          this.showToast('Room unavailable — playing Solo');
        }
      }
      Net.initSolo();
    }

    _updateNetworkUi(st) {
      if (st.transport === 'postmessage') {
        this.dom.lobbyTransportBadge.textContent = 'Free4Talk Relay';
        this.dom.roomCodeDisplay.textContent = `ROOM: ${st.roomCode || 'F4T'}`;
        this.dom.roomCodeDisplay.classList.remove('hidden');
        this.dom.btnCreateRoom.classList.add('hidden');
        this.dom.btnCopyInvite.classList.add('hidden');
        this.dom.joinRoomGroup.classList.add('hidden');
        this.dom.btnLeaveRoom.classList.add('hidden');
      } else if (st.transport === 'ws') {
        this.dom.lobbyTransportBadge.textContent = `Online Room`;
        this.dom.roomCodeDisplay.textContent = `ROOM: ${st.roomCode}`;
        this.dom.roomCodeDisplay.classList.remove('hidden');
        this.dom.btnCreateRoom.classList.add('hidden');
        this.dom.btnCopyInvite.classList.remove('hidden');
        this.dom.joinRoomGroup.classList.add('hidden');
        this.dom.btnLeaveRoom.classList.remove('hidden');
      } else {
        const hasWs = Net.hasWsBackend();
        this.dom.lobbyTransportBadge.textContent = hasWs ? 'Solo + Bots' : 'Static · Solo + Bots';
        this.dom.roomCodeDisplay.classList.add('hidden');
        this.dom.btnCreateRoom.classList.toggle('hidden', !hasWs);
        this.dom.btnCopyInvite.classList.add('hidden');
        this.dom.joinRoomGroup.classList.toggle('hidden', !hasWs);
        this.dom.btnLeaveRoom.classList.add('hidden');
      }

      this.dom.lobbyRoleBadge.textContent = st.isHost ? 'HOST' : 'GUEST';
      this.dom.lobbyRoleBadge.className = 'badge ' + (st.isHost ? 'badge-host' : 'badge-guest');

      if (st.transport !== 'solo') {
        this.dom.hudRoomPill.classList.remove('hidden');
        this.dom.hudRoomText.textContent = `${st.isHost ? 'HOST' : 'GUEST'} · ${st.roomCode}`;
      } else {
        this.dom.hudRoomPill.classList.add('hidden');
      }

      this._syncLobbySettingsUi();
    }

    _buildProfileNode(id, fallbackLabel, isBot, textColor = '#f8fafc', maxWidth = '76px') {
      const wrap = document.createElement('span');
      wrap.className = 'standing-player';
      if (!isBot && Bridge.isOfficialFree4Talk && Net.transport === 'postmessage' && id) {
        const av = Bridge.createProfileIframe('avatar', id, { width: '16px', height: '16px' });
        av.className = 'f4t-avatar-frame';
        const nm = Bridge.createProfileIframe('name', id, {
          fontSize: '11px',
          fontWeight: '700',
          color: textColor,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          width: maxWidth,
          height: '15px',
        });
        nm.className = 'f4t-name-frame';
        wrap.appendChild(av);
        wrap.appendChild(nm);
      } else {
        const label = document.createElement('span');
        label.textContent = fallbackLabel;
        if (textColor) label.style.color = textColor;
        wrap.appendChild(label);
      }
      return wrap;
    }

    _renderLobbyPlayers(players, ownerId) {
      const sig =
        (Bridge.isOfficialFree4Talk ? 'f4t' : 'std') +
        '|' +
        players.map((p) => `${p.clientId}:${p.slot}:${p.clientId === ownerId || p.role === 'OWNER'}`).join(',');
      if (this._lastLobbySig === sig) return;
      this._lastLobbySig = sig;

      this.dom.lobbyPlayers.innerHTML = '';
      for (const p of players) {
        const pal = PLAYER_PALETTES[p.slot % PLAYER_PALETTES.length];
        const chip = document.createElement('span');
        chip.className = 'player-chip';
        const dot = document.createElement('span');
        dot.className = 'chip-swatch';
        dot.style.background = pal.cap;
        chip.appendChild(dot);

        const isHost = p.clientId === ownerId || p.role === 'OWNER';
        const fallback = p.clientId === Net.clientId ? `You (P${p.slot + 1})` : `Player ${p.slot + 1}`;
        chip.appendChild(this._buildProfileNode(p.clientId, fallback, false, '#f8fafc', '76px'));
        if (isHost) {
          const star = document.createElement('span');
          star.textContent = '★';
          chip.appendChild(star);
        }
        this.dom.lobbyPlayers.appendChild(chip);
      }
    }

    _renderLeaderboard(entries) {
      if (!entries.length) {
        this.dom.lbList.innerHTML = '<div class="standing-row">No records yet — set the first time!</div>';
        return;
      }
      this.dom.lbList.innerHTML = entries
        .slice(0, 10)
        .map((e, i) => {
          const val = this.settings.mode === 'coin_rush' ? `${e.coins} 🪙` : formatTimeMs(e.timeMs);
          return `<div class="standing-row"><span>#${i + 1} ${this._esc(e.name)}</span><span>${val} · ${e.coins} coins</span></div>`;
        })
        .join('');
    }

    _esc(str) {
      return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // ==================== KEYBOARD HANDLING ====================
    _onKeyDown(e) {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape') document.activeElement.blur();
        return;
      }

      Audio.unlock();

      // Hide on-screen touch buttons if playing with keyboard on a fine-pointer touchscreen laptop
      const isFinePointer = global.matchMedia && global.matchMedia('(pointer: fine)').matches;
      if (this.touchActive && isFinePointer && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'KeyA', 'KeyD', 'KeyW', 'Space'].includes(e.code)) {
        this.touchActive = false;
        this._updateTouchVisibility();
      }

      switch (e.code) {
        case 'ArrowLeft':
        case 'KeyA':
          if (this.phase === 'playing' && e.code === 'ArrowLeft') e.preventDefault();
          this.keys.left = true;
          break;
        case 'ArrowRight':
        case 'KeyD':
          if (this.phase === 'playing' && e.code === 'ArrowRight') e.preventDefault();
          this.keys.right = true;
          break;
        case 'ArrowDown':
          if (this.phase === 'playing') e.preventDefault();
          break;
        case 'Space':
        case 'ArrowUp':
        case 'KeyW':
          if (this.phase === 'playing') e.preventDefault();
          this.keys.jump = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.keys.sprint = true;
          break;
        case 'KeyM':
          if (!e.repeat) {
            Audio.toggleMute();
            this._syncAudioButtons();
          }
          break;
        case 'KeyR':
          if (!e.repeat && (this.phase === 'playing' || this.phase === 'paused')) {
            if (this.phase === 'paused') this.togglePause(false);
            this.quickRestart();
          }
          break;
        case 'Escape':
          if (!e.repeat && (this.phase === 'playing' || this.phase === 'paused')) {
            this.togglePause();
          }
          break;
        default:
          break;
      }
    }

    _onKeyUp(e) {
      switch (e.code) {
        case 'ArrowLeft':
        case 'KeyA':
          this.keys.left = false;
          break;
        case 'ArrowRight':
        case 'KeyD':
          this.keys.right = false;
          break;
        case 'Space':
        case 'ArrowUp':
        case 'KeyW':
          this.keys.jump = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.keys.sprint = false;
          break;
        default:
          break;
      }
    }

    // ==================== MATCH LIFECYCLE ====================
    startMatchAsHost() {
      if (!Net.isHost && Net.transport !== 'solo') return;
      const matchId = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const payload = {
        kind: 'START_MATCH',
        matchId,
        settings: { ...this.settings },
      };
      if (Net.transport !== 'solo') {
        Net.sendPacket(payload);
      }
      this._beginMatch(this.settings, { matchId });
    }

    quickRestart() {
      if (Net.transport !== 'solo' && !Net.isHost) {
        this.showToast('Only Host can restart multiplayer match');
        return;
      }
      this.startMatchAsHost();
    }

    togglePause(forceState) {
      if (this.phase !== 'playing' && this.phase !== 'paused') return;
      const nextPaused = typeof forceState === 'boolean' ? forceState : this.phase === 'playing';
      if (nextPaused && this._resetInputs) this._resetInputs();
      this.phase = nextPaused ? 'paused' : 'playing';
      this.dom.pauseOverlay.classList.toggle('hidden', !nextPaused);
      this._updateTouchVisibility();
    }

    returnToLobby(broadcast = false) {
      if (broadcast && Net.isHost && Net.transport !== 'solo') {
        Net.sendPacket({ kind: 'RETURN_LOBBY' });
      }
      this.phase = 'lobby';
      Audio.stopMusic();
      Audio.setHurry(false);
      this.dom.hud.classList.add('hidden');
      this.dom.pauseOverlay.classList.add('hidden');
      this.dom.resultsOverlay.classList.add('hidden');
      this.dom.lobbyOverlay.classList.remove('hidden');
      this._updateTouchVisibility();
      this._syncLobbySettingsUi();
    }

    _beginMatch(settings, syncData = null) {
      Object.assign(this.settings, settings);
      this.world = createWorldInstance(this.settings.world, this.settings.mode, this.settings.difficulty);
      this.racers.clear();
      if (this._pipNodes) this._pipNodes.clear();
      this.dom.progressPips.innerHTML = '';
      this.particles = [];
      this.popups = [];
      this.matchElapsed = 0;
      this.finishCountdown = null;
      this.hurryTriggered = false;
      this.flagpoleY = this.world.flagpoleTopY + 18;
      this.stats = { blocksBonked: 0, enemiesStomped: 0, coinsCollected: 0 };
      this.matchId = (syncData && syncData.matchId) || `${Date.now()}`;
      this._worldTileEdits.clear();

      if (this.settings.mode === 'coin_rush') {
        this.timeLeft = 90;
      } else if (this.settings.mode === 'survival') {
        this.timeLeft = Number(this.settings.timeLimit) || 90;
      } else {
        this.timeLeft = 180;
      }

      const startingLives =
        this.settings.difficulty === 'easy' ? 5 : this.settings.difficulty === 'hard' ? 2 : 3;

      // Spawn human players
      const humans = Net.getPlayerList();
      const usedSlots = new Set();
      humans.forEach((p, idx) => {
        usedSlots.add(p.slot);
        const racer = this._createRacer({
          id: p.clientId,
          name: p.name,
          slot: p.slot,
          isBot: false,
          isLocal: p.clientId === Net.clientId,
          offsetX: (idx % 4) * 20,
          lives: startingLives,
        });
        this.racers.set(racer.id, racer);
      });

      // Spawn AI bots
      const freeSlots = [];
      for (let i = 0; i < 8; i++) {
        if (!usedSlots.has(i)) freeSlots.push(i);
      }
      for (let b = 0; b < this.settings.bots; b++) {
        const slot = freeSlots[b] !== undefined ? freeSlots[b] : (humans.length + b) % 8;
        const racer = this._createRacer({
          id: `bot_${b}`,
          name: BOT_NAMES[b % BOT_NAMES.length],
          slot,
          isBot: true,
          isLocal: false,
          offsetX: 28 + b * 22,
          lives: startingLives,
          botPace: 0.86 + ((b * 17) % 14) * 0.01,
        });
        this.racers.set(racer.id, racer);
      }

      if (syncData && syncData.lateJoin) {
        if (typeof syncData.elapsed === 'number') this.matchElapsed = syncData.elapsed;
        if (typeof syncData.timeLeft === 'number') this.timeLeft = syncData.timeLeft;
        if (Array.isArray(syncData.tileEdits)) {
          for (const te of syncData.tileEdits) {
            if (this.world.grid[te.row]) {
              this.world.grid[te.row][te.col] = te.tile;
              this._worldTileEdits.set(`${te.row},${te.col}`, te);
            }
          }
        }
        if (Array.isArray(syncData.collectedCoins)) {
          const got = new Set(syncData.collectedCoins);
          for (const c of this.world.coins) {
            if (got.has(c.id)) c.collected = true;
          }
        }
        if (Array.isArray(syncData.enemies)) {
          for (const se of syncData.enemies) {
            const e = this.world.enemies.find((it) => it.id === se.id);
            if (e) {
              e.x = se.x;
              e.y = se.y;
              e.vx = se.vx;
              e.alive = se.alive;
              e.shell = se.shell;
              e.shellMoving = se.shellMoving;
            }
          }
        }
        if (Array.isArray(syncData.bots)) {
          for (const sb of syncData.bots) {
            const bot = this.racers.get(sb.id);
            if (bot) {
              bot.x = sb.x;
              bot.y = sb.y;
              bot.vx = sb.vx;
              bot.facing = sb.facing;
              bot.onGround = sb.onGround;
              bot.coins = sb.coins;
              bot.score = sb.score;
              bot.finished = sb.finished;
              bot.finishTimeMs = sb.finishTimeMs;
            }
          }
        }
        if (Array.isArray(syncData.racers)) {
          for (const sr of syncData.racers) {
            if (!sr.id || sr.id === Net.clientId) continue;
            let r = this.racers.get(sr.id);
            if (!r) {
              r = this._createRacer({
                id: sr.id,
                name: sr.name || 'Player',
                slot: typeof sr.slot === 'number' ? sr.slot : 1,
                isBot: false,
                isLocal: false,
                lives: sr.lives || startingLives,
              });
              this.racers.set(sr.id, r);
            }
            r.x = sr.x;
            r.y = sr.y;
            r.vx = sr.vx || 0;
            r.vy = sr.vy || 0;
            r.facing = sr.facing || 1;
            r.power = sr.power || 'small';
            r.h = r.power === 'super' ? 38 : 28;
            r.lives = sr.lives ?? r.lives;
            r.coins = sr.coins ?? r.coins;
            r.score = sr.score ?? r.score;
            r.finished = Boolean(sr.finished);
            r.finishTimeMs = sr.finishTimeMs ?? null;
            r.eliminated = Boolean(sr.eliminated);
          }
        }
      }

      this.cameraX = 0;
      this.phase = 'playing';
      this.dom.lobbyOverlay.classList.add('hidden');
      this.dom.pauseOverlay.classList.add('hidden');
      this.dom.resultsOverlay.classList.add('hidden');
      this.dom.leaderboardOverlay.classList.add('hidden');
      this.dom.hud.classList.remove('hidden');

      const wMeta = WORLDS.find((w) => w.id === Number(this.settings.world));
      this.dom.hudWorldText.textContent = wMeta ? `W${wMeta.id}` : 'W1';

      Audio.setHurry(false);
      Audio.stopMusic();
      Audio.startMusic(this.settings.world);
      this._updateTouchVisibility();
      this._updateHud();
    }

    _createRacer(opts) {
      return {
        id: opts.id,
        name: opts.name,
        slot: opts.slot,
        isBot: Boolean(opts.isBot),
        isLocal: Boolean(opts.isLocal),
        x: this.world.spawnX + (opts.offsetX || 0),
        y: this.world.spawnY,
        vx: 0,
        vy: 0,
        w: 24,
        h: 28,
        facing: 1,
        onGround: false,
        coyoteTimer: 0,
        jumpBuffer: 0,
        power: 'small', // 'small' | 'super'
        starTimer: 0,
        hurtTimer: 0,
        respawnTimer: 0,
        lives: opts.lives || 3,
        eliminated: false,
        coins: 0,
        score: 0,
        finished: false,
        finishTimeMs: null,
        flagSliding: false,
        checkpointX: this.world.spawnX,
        checkpointY: this.world.spawnY,
        animTime: 0,
        botPace: opts.botPace || 0.92,
        botJumpCooldown: 0,
        targetX: null,
        targetY: null,
      };
    }

    _updateTouchVisibility() {
      const show = this.touchActive && this.phase === 'playing';
      this.dom.touchControls.classList.toggle('hidden', !show);
    }

    // ==================== PHYSICS & SIMULATION ====================
    _stepSimulation(dt) {
      if (this.phase === 'lobby') {
        this.demoScrollX = (this.demoScrollX + 38 * dt) % (this.world.width * 0.5);
        return;
      }
      if (this.phase !== 'playing') return;

      this.matchElapsed += dt;
      this.timeLeft = Math.max(0, this.timeLeft - dt);

      if (this.timeLeft <= 20 && !this.hurryTriggered && this.timeLeft > 0) {
        this.hurryTriggered = true;
        Audio.setHurry(true);
        Audio.play('hurry');
        this.showToast('Hurry! 20 seconds left!');
      }

      // Update moving platforms
      for (const mp of this.world.movingPlatforms) {
        mp.prevX = mp.x;
        mp.prevY = mp.y;
        if (mp.axis === 'x') {
          mp.x += mp.dir * mp.speed * dt;
          if (mp.x >= mp.max) {
            mp.x = mp.max;
            mp.dir = -1;
          } else if (mp.x <= mp.min) {
            mp.x = mp.min;
            mp.dir = 1;
          }
        } else {
          mp.y += mp.dir * mp.speed * dt;
          if (mp.y >= mp.max) {
            mp.y = mp.max;
            mp.dir = -1;
          } else if (mp.y <= mp.min) {
            mp.y = mp.min;
            mp.dir = 1;
          }
        }
        mp.dx = mp.x - mp.prevX;
        mp.dy = mp.y - mp.prevY;
      }

      // Update bonked block animations
      for (const [k, timer] of this.world.boncedTiles.entries()) {
        const next = timer - dt;
        if (next <= 0) this.world.boncedTiles.delete(k);
        else this.world.boncedTiles.set(k, next);
      }

      // Update powerups
      this._stepPowerups(dt);

      // Update enemies (Host authoritative, guests gently predict moving ones)
      this._stepEnemies(dt);

      // Update local player & bots (if Host) + interpolate remote humans
      const localRacer = this.racers.get(Net.clientId);
      const jumpJustPressed = this.keys.jump && !this.prevJumpPressed;
      this.prevJumpPressed = this.keys.jump;

      for (const racer of this.racers.values()) {
        if (racer.isLocal) {
          this._stepRacer(racer, this.keys, jumpJustPressed, dt);
        } else if (racer.isBot) {
          if (Net.isHost) {
            const botInput = this._computeBotInput(racer, dt);
            this._stepRacer(racer, botInput, botInput.justJump, dt);
          } else {
            this._interpolateRacer(racer, dt);
          }
        } else {
          this._interpolateRacer(racer, dt);
        }
      }

      // Friendly head bounce between racers
      this._stepPlayerHeadBounces();

      // Update particles & popups
      this._stepParticles(dt);

      // Camera follows local player smoothly
      if (localRacer) {
        const viewW = this._getLogicalViewport().width;
        const desiredCam = Math.max(0, Math.min(this.world.width - viewW, localRacer.x - viewW * 0.34));
        this.cameraX += (desiredCam - this.cameraX) * Math.min(1, dt * 10);
      }

      // Check win/timeout conditions on Host
      if (Net.isHost) {
        this._checkMatchEndConditions(dt);
        this._broadcastHostSnapshots();
      }

      this._broadcastLocalState();
      this._updateHud();
    }

    _stepRacer(r, input, jumpJustPressed, dt) {
      if (r.eliminated) return;

      if (r.hurtTimer > 0) r.hurtTimer = Math.max(0, r.hurtTimer - dt);
      if (r.starTimer > 0) r.starTimer = Math.max(0, r.starTimer - dt);

      if (r.respawnTimer > 0) {
        r.respawnTimer -= dt;
        if (r.respawnTimer <= 0) {
          r.x = r.checkpointX;
          r.y = r.checkpointY;
          r.vx = 0;
          r.vy = 0;
          r.hurtTimer = 1.6;
        }
        return;
      }

      if (r.flagSliding) {
        r.vx = 0;
        r.vy = 160;
        r.y += r.vy * dt;
        const targetY = this.world.flagpoleBottomY - r.h;
        if (r.y >= targetY) {
          r.y = targetY;
          r.flagSliding = false;
        }
        this.flagpoleY = Math.min(this.world.flagpoleBottomY - 22, this.flagpoleY + 180 * dt);
        return;
      }

      if (r.finished) {
        // Walk gently toward castle after landing
        if (r.x < this.world.castleX + 20) {
          r.vx = 95;
          r.x += r.vx * dt;
          r.animTime += dt * 8;
        } else {
          r.vx = 0;
        }
        return;
      }

      // Coyote time & jump buffer
      if (r.onGround) {
        r.coyoteTimer = 0.11;
      } else {
        r.coyoteTimer = Math.max(0, r.coyoteTimer - dt);
      }

      if (jumpJustPressed) {
        r.jumpBuffer = 0.12;
      } else {
        r.jumpBuffer = Math.max(0, r.jumpBuffer - dt);
      }

      // Horizontal physics
      const maxSpeed = (input.sprint ? 335 : 225) * (r.starTimer > 0 ? 1.15 : 1.0) * (r.isBot ? r.botPace : 1.0);
      const accel = r.onGround ? (input.sprint ? 1950 : 1450) : 1120;
      const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

      if (moveDir !== 0) {
        const reversing = r.vx !== 0 && Math.sign(r.vx) !== moveDir;
        r.vx += moveDir * (reversing ? 2400 : accel) * dt;
        if (r.vx > maxSpeed) r.vx = maxSpeed;
        if (r.vx < -maxSpeed) r.vx = -maxSpeed;
        r.facing = moveDir;
      } else {
        const decel = r.onGround ? 1650 : 280;
        if (Math.abs(r.vx) <= decel * dt) r.vx = 0;
        else r.vx -= Math.sign(r.vx) * decel * dt;
      }

      // Execute Jump
      if (r.jumpBuffer > 0 && r.coyoteTimer > 0) {
        r.vy = -545;
        r.onGround = false;
        r.coyoteTimer = 0;
        r.jumpBuffer = 0;
        if (r.isLocal) {
          Audio.play(r.power === 'super' ? 'bigJump' : 'jump');
          this._spawnParticles(r.x + r.w / 2, r.y + r.h, '#e2e8f0', 4, 70);
        }
      }

      // Variable jump height & gravity
      let grav = 1580;
      if (r.vy < 0 && input.jump) {
        grav *= 0.56;
      } else if (r.vy < -140 && !input.jump) {
        r.vy *= 0.88;
      }
      r.vy = Math.min(720, r.vy + grav * dt);

      // Carry on moving platform if standing on one
      if (r.standingPlatform) {
        r.x += r.standingPlatform.dx || 0;
        r.y += r.standingPlatform.dy || 0;
      }

      // Move X + Solid Tile Collision
      r.x += r.vx * dt;
      if (r.x < 0) {
        r.x = 0;
        r.vx = 0;
      }
      if (r.x + r.w > this.world.width) {
        r.x = this.world.width - r.w;
        r.vx = 0;
      }
      this._resolveHorizontalTiles(r);

      // Move Y + Solid Tile & Moving Platform Collision
      const prevBottom = r.y + r.h;
      r.y += r.vy * dt;
      r.onGround = false;
      r.standingPlatform = null;
      this._resolveVerticalTiles(r, prevBottom);
      this._resolveMovingPlatforms(r, prevBottom);

      // Update safe checkpoint only when standing firmly on solid ground tiles
      if (r.onGround && !r.standingPlatform && Math.abs(r.y + r.h - 13 * TILE) <= 2) {
        const groundCol = Math.max(0, Math.min(this.world.cols - 1, Math.floor((r.x + r.w * 0.5) / TILE)));
        if (this.world.grid[13][groundCol] === T.GROUND) {
          r.checkpointX = Math.max(this.world.spawnX, groundCol * TILE + 4);
          r.checkpointY = 13 * TILE - r.h - 1;
        }
      }

      // Bottomless pit check
      if (r.y > WORLD_HEIGHT + 40) {
        this._damageRacer(r, true);
        return;
      }

      // Coins, Powerups, Enemies, Flagpole
      this._checkCoinPickups(r);
      this._checkPowerupPickups(r);
      this._checkEnemyCollisions(r, prevBottom);
      this._checkFlagpole(r);

      if (r.onGround && Math.abs(r.vx) > 20) {
        r.animTime += dt * (Math.abs(r.vx) / 36);
      }
    }

    _resolveHorizontalTiles(ent) {
      const topRow = Math.max(0, Math.floor((ent.y + 3) / TILE));
      const botRow = Math.min(this.world.rows - 1, Math.floor((ent.y + ent.h - 3) / TILE));
      const leftCol = Math.max(0, Math.floor(ent.x / TILE));
      const rightCol = Math.min(this.world.cols - 1, Math.floor((ent.x + ent.w) / TILE));

      for (let r = topRow; r <= botRow; r++) {
        for (let c = leftCol; c <= rightCol; c++) {
          const t = this.world.grid[r][c];
          if (!isSolidTile(t) || t === T.CLOUD_PLAT) continue;
          const tileX = c * TILE;
          if (ent.vx > 0) {
            ent.x = tileX - ent.w - 0.01;
            ent.vx = 0;
            return true;
          } else if (ent.vx < 0) {
            ent.x = tileX + TILE + 0.01;
            ent.vx = 0;
            return true;
          }
        }
      }
      return false;
    }

    _resolveVerticalTiles(racer, prevBottom) {
      const leftCol = Math.max(0, Math.floor((racer.x + 3) / TILE));
      const rightCol = Math.min(this.world.cols - 1, Math.floor((racer.x + racer.w - 3) / TILE));

      if (racer.vy >= 0) {
        const botRow = Math.floor((racer.y + racer.h) / TILE);
        if (botRow >= 0 && botRow < this.world.rows) {
          for (let c = leftCol; c <= rightCol; c++) {
            const t = this.world.grid[botRow][c];
            if (!isSolidTile(t)) continue;
            // One-way behavior for sky cloud platforms
            if (t === T.CLOUD_PLAT && prevBottom > botRow * TILE + 8) continue;
            racer.y = botRow * TILE - racer.h;
            racer.vy = 0;
            racer.onGround = true;
            return;
          }
        }
      } else {
        const topRow = Math.floor(racer.y / TILE);
        if (topRow >= 0 && topRow < this.world.rows) {
          const hitCols = [];
          for (let c = leftCol; c <= rightCol; c++) {
            const t = this.world.grid[topRow][c];
            if (isSolidTile(t) && t !== T.CLOUD_PLAT) {
              hitCols.push(c);
            }
          }
          if (hitCols.length > 0) {
            // Corner correction nudge for smooth jumps between blocks
            if (hitCols.length === 1) {
              const col = hitCols[0];
              const tileLeft = col * TILE;
              const tileRight = tileLeft + TILE;
              if (racer.x + racer.w - tileLeft <= 7 && col > 0 && !isSolidTile(this.world.grid[topRow][col - 1])) {
                racer.x = tileLeft - racer.w - 0.5;
                return;
              }
              if (tileRight - racer.x <= 7 && col + 1 < this.world.cols && !isSolidTile(this.world.grid[topRow][col + 1])) {
                racer.x = tileRight + 0.5;
                return;
              }
            }
            racer.y = (topRow + 1) * TILE + 0.1;
            racer.vy = 40;
            // Bonk the tile closest to player's horizontal center
            const centerCol = Math.floor((racer.x + racer.w * 0.5) / TILE);
            const bonkCol = hitCols.includes(centerCol) ? centerCol : hitCols[0];
            this._bonkBlock(racer, topRow, bonkCol, true);
          }
        }
      }
    }

    _resolveMovingPlatforms(racer, prevBottom) {
      if (racer.vy < 0) return;
      for (const mp of this.world.movingPlatforms) {
        const withinX = racer.x + racer.w > mp.x + 2 && racer.x < mp.x + mp.w - 2;
        const crossedTop = prevBottom <= mp.y + 10 && racer.y + racer.h >= mp.y;
        if (withinX && crossedTop) {
          racer.y = mp.y - racer.h;
          racer.vy = 0;
          racer.onGround = true;
          racer.standingPlatform = mp;
          return;
        }
      }
    }

    _bonkBlock(racer, row, col, broadcast = true) {
      const t = this.world.grid[row][col];
      if (!isSolidTile(t)) return;

      this.world.boncedTiles.set(`${row},${col}`, 0.16);

      // Defeat any enemy standing right above the bonked tile
      for (const e of this.world.enemies) {
        if (!e.alive) continue;
        const ex = e.x + e.w * 0.5;
        if (ex >= col * TILE - 4 && ex <= (col + 1) * TILE + 4 && Math.abs(e.y + e.h - row * TILE) < 12) {
          e.alive = false;
          e.squishTimer = 0.25;
          racer.score += 100;
          this._spawnParticles(ex, e.y, '#fbbf24', 6, 130);
        }
      }

      let changedTo = null;
      if (t === T.Q_COIN || t === T.Q_MUSHROOM || t === T.Q_STAR) {
        changedTo = T.USED;
        this.world.grid[row][col] = T.USED;
        this.stats.blocksBonked++;

        const bx = col * TILE + 16;
        const by = row * TILE;
        if (t === T.Q_COIN) {
          racer.coins++;
          racer.score += 100;
          this.stats.coinsCollected++;
          this._addPopup(bx, by - 10, '+1 🪙', '#fde047');
          this._spawnParticles(bx, by, '#facc15', 7, 150);
          if (racer.isLocal) Audio.play('coin');
        } else if (t === T.Q_MUSHROOM) {
          this.world.powerups.push({
            id: `pu_${row}_${col}`,
            kind: 'mushroom',
            x: col * TILE + 4,
            y: row * TILE - 26,
            w: 24,
            h: 24,
            vx: 95,
            vy: -120,
          });
          if (racer.isLocal) Audio.play('powerup');
        } else if (t === T.Q_STAR) {
          this.world.powerups.push({
            id: `pu_${row}_${col}`,
            kind: 'star',
            x: col * TILE + 4,
            y: row * TILE - 26,
            w: 24,
            h: 24,
            vx: 115,
            vy: -240,
          });
          if (racer.isLocal) Audio.play('powerup');
        }
      } else if (t === T.BRICK) {
        this.stats.blocksBonked++;
        if (racer.power === 'super' || racer.starTimer > 0) {
          changedTo = T.EMPTY;
          this.world.grid[row][col] = T.EMPTY;
          racer.score += 50;
          this._spawnParticles(col * TILE + 16, row * TILE + 16, '#ea580c', 10, 210);
          if (racer.isLocal) Audio.play('break');
        } else {
          this._spawnParticles(col * TILE + 16, row * TILE + 6, '#fdba74', 4, 80);
          if (racer.isLocal) Audio.play('bump');
        }
      } else {
        if (racer.isLocal) Audio.play('bump');
      }

      if (changedTo !== null && changedTo !== undefined) {
        this._worldTileEdits.set(`${row},${col}`, { row, col, tile: changedTo });
      }

      if (broadcast && Net.transport !== 'solo' && (racer.isLocal || Net.isHost)) {
        Net.sendPacket({
          kind: 'GAME_EVENT',
          event: 'BLOCK_BONK',
          row,
          col,
          newTile: changedTo,
          actorId: racer.id,
        });
      }
    }

    _stepPowerups(dt) {
      for (let i = this.world.powerups.length - 1; i >= 0; i--) {
        const p = this.world.powerups[i];
        p.vy = Math.min(600, p.vy + 1200 * dt);
        p.x += p.vx * dt;

        // Wall bounce
        const rowMid = Math.floor((p.y + p.h * 0.5) / TILE);
        const colLeft = Math.floor(p.x / TILE);
        const colRight = Math.floor((p.x + p.w) / TILE);
        if (rowMid >= 0 && rowMid < this.world.rows) {
          if (p.vx > 0 && colRight < this.world.cols && isSolidTile(this.world.grid[rowMid][colRight])) {
            p.x = colRight * TILE - p.w - 0.1;
            p.vx = -Math.abs(p.vx);
          } else if (p.vx < 0 && colLeft >= 0 && isSolidTile(this.world.grid[rowMid][colLeft])) {
            p.x = (colLeft + 1) * TILE + 0.1;
            p.vx = Math.abs(p.vx);
          }
        }

        p.y += p.vy * dt;
        const botRow = Math.floor((p.y + p.h) / TILE);
        const c1 = Math.max(0, Math.floor((p.x + 3) / TILE));
        const c2 = Math.min(this.world.cols - 1, Math.floor((p.x + p.w - 3) / TILE));
        if (botRow >= 0 && botRow < this.world.rows) {
          for (let c = c1; c <= c2; c++) {
            if (isSolidTile(this.world.grid[botRow][c])) {
              p.y = botRow * TILE - p.h;
              p.vy = p.kind === 'star' ? -330 : 0;
              break;
            }
          }
        }

        if (p.y > WORLD_HEIGHT + 50) {
          this.world.powerups.splice(i, 1);
        }
      }
    }

    _stepEnemies(dt) {
      for (const e of this.world.enemies) {
        if (!e.alive) {
          if (e.squishTimer > 0) e.squishTimer = Math.max(0, e.squishTimer - dt);
          continue;
        }
        if (e.kickGrace > 0) e.kickGrace = Math.max(0, e.kickGrace - dt);

        e.vy = Math.min(620, e.vy + 1400 * dt);
        e.x += e.vx * dt;

        // Horizontal solid bounce
        const rowCheck = Math.max(0, Math.min(this.world.rows - 1, Math.floor((e.y + e.h * 0.5) / TILE)));
        const colL = Math.floor(e.x / TILE);
        const colR = Math.floor((e.x + e.w) / TILE);
        if (e.vx > 0 && colR < this.world.cols && isSolidTile(this.world.grid[rowCheck][colR])) {
          e.x = colR * TILE - e.w - 0.1;
          e.vx = -Math.abs(e.vx);
          e.dir = -1;
        } else if (e.vx < 0 && (colL < 0 || isSolidTile(this.world.grid[rowCheck][colL]))) {
          e.x = (colL + 1) * TILE + 0.1;
          e.vx = Math.abs(e.vx);
          e.dir = 1;
        }

        // Ledge avoidance for walking Koopas (not moving shells)
        if (e.kind === 'koopa' && !e.shell && e.onGround) {
          const probeCol = e.vx > 0 ? Math.floor((e.x + e.w + 2) / TILE) : Math.floor((e.x - 2) / TILE);
          const belowRow = Math.floor((e.y + e.h + 4) / TILE);
          if (probeCol >= 0 && probeCol < this.world.cols && belowRow < this.world.rows) {
            if (!isSolidTile(this.world.grid[belowRow][probeCol])) {
              e.vx = -e.vx;
              e.dir = Math.sign(e.vx);
            }
          }
        }

        e.y += e.vy * dt;
        e.onGround = false;
        const botRow = Math.floor((e.y + e.h) / TILE);
        const c1 = Math.max(0, Math.floor((e.x + 2) / TILE));
        const c2 = Math.min(this.world.cols - 1, Math.floor((e.x + e.w - 2) / TILE));
        if (botRow >= 0 && botRow < this.world.rows) {
          for (let c = c1; c <= c2; c++) {
            if (isSolidTile(this.world.grid[botRow][c])) {
              e.y = botRow * TILE - e.h;
              e.vy = 0;
              e.onGround = true;
              break;
            }
          }
        }

        if (e.y > WORLD_HEIGHT + 60) {
          e.alive = false;
        }

        // Sliding shell hits other enemies
        if (e.shell && e.shellMoving) {
          for (const other of this.world.enemies) {
            if (other === e || !other.alive) continue;
            if (this._aabb(e.x, e.y, e.w, e.h, other.x, other.y, other.w, other.h)) {
              other.alive = false;
              other.squishTimer = 0.25;
              this._spawnParticles(other.x + 13, other.y + 13, '#fb923c', 6, 150);
            }
          }
        }
      }
    }

    _checkCoinPickups(racer) {
      for (const c of this.world.coins) {
        if (c.collected) continue;
        if (this._aabb(racer.x, racer.y, racer.w, racer.h, c.x, c.y, 16, 20)) {
          c.collected = true;
          racer.coins++;
          racer.score += 50;
          this.stats.coinsCollected++;
          this._addPopup(c.x + 8, c.y - 4, '+1', '#fde047');
          this._spawnParticles(c.x + 8, c.y + 10, '#facc15', 5, 110);
          if (racer.isLocal) Audio.play('coin');
          if (Net.transport !== 'solo' && (racer.isLocal || Net.isHost)) {
            Net.sendPacket({
              kind: 'GAME_EVENT',
              event: 'COIN',
              coinId: c.id,
              actorId: racer.id,
            });
          }
        }
      }
    }

    _checkPowerupPickups(racer) {
      for (let i = this.world.powerups.length - 1; i >= 0; i--) {
        const p = this.world.powerups[i];
        if (!this._aabb(racer.x, racer.y, racer.w, racer.h, p.x, p.y, p.w, p.h)) continue;
        this.world.powerups.splice(i, 1);

        if (p.kind === 'mushroom') {
          if (racer.power !== 'super') {
            racer.y -= 10;
            racer.h = 38;
            racer.power = 'super';
          }
          racer.score += 300;
          this._addPopup(racer.x + 12, racer.y - 8, 'SUPER!', '#f87171');
          if (racer.isLocal) Audio.play('powerup');
        } else if (p.kind === 'star') {
          racer.starTimer = 8.0;
          racer.score += 500;
          this._addPopup(racer.x + 12, racer.y - 8, '★ STAR!', '#fde047');
          if (racer.isLocal) Audio.play('star');
        }
        this._spawnParticles(racer.x + 12, racer.y + 12, '#fde047', 10, 180);
        if (Net.transport !== 'solo' && (racer.isLocal || Net.isHost)) {
          Net.sendPacket({ kind: 'GAME_EVENT', event: 'POWERUP_PICKUP', powerupId: p.id });
        }
      }
    }

    _checkEnemyCollisions(racer, prevBottom) {
      for (const e of this.world.enemies) {
        if (!e.alive) continue;
        if (!this._aabb(racer.x + 2, racer.y + 2, racer.w - 4, racer.h - 2, e.x + 2, e.y + 2, e.w - 4, e.h - 2)) {
          continue;
        }

        if (racer.starTimer > 0) {
          e.alive = false;
          e.squishTimer = 0.25;
          racer.score += 200;
          racer.coins++;
          this.stats.enemiesStomped++;
          this._addPopup(e.x + 12, e.y - 6, '+200 ★', '#fde047');
          this._spawnParticles(e.x + 13, e.y + 13, '#fde047', 8, 170);
          if (racer.isLocal) Audio.play('kick');
          this._emitEnemyEvent(e, racer.id);
          continue;
        }

        // Kick stationary shell
        if (e.kind === 'koopa' && e.shell && !e.shellMoving) {
          const dir = racer.x + racer.w * 0.5 < e.x + e.w * 0.5 ? 1 : -1;
          e.shellMoving = true;
          e.vx = dir * 320;
          e.kickGrace = 0.22;
          racer.score += 100;
          if (racer.isLocal) Audio.play('kick');
          this._emitEnemyEvent(e, racer.id);
          continue;
        }

        // Stomp from above
        const isStomp = racer.vy >= -40 && prevBottom <= e.y + e.h * 0.65;
        if (isStomp) {
          this.stats.enemiesStomped++;
          racer.vy = racer.isLocal && this.keys.jump ? -490 : -350;
          racer.score += 100;

          if (e.kind === 'koopa' && !e.shell) {
            e.shell = true;
            e.shellMoving = false;
            e.vx = 0;
            e.h = 22;
            e.y += 8;
          } else if (e.kind === 'koopa' && e.shell && e.shellMoving) {
            e.shellMoving = false;
            e.vx = 0;
          } else {
            e.alive = false;
            e.squishTimer = 0.45;
            racer.coins++;
          }

          this._addPopup(e.x + 12, e.y - 8, '+100', '#bbf7d0');
          this._spawnParticles(e.x + 13, e.y + 12, '#fca5a5', 7, 140);
          if (racer.isLocal) Audio.play('stomp');
          this._emitEnemyEvent(e, racer.id);
          continue;
        }

        if (e.kickGrace > 0) continue;

        // Side collision damages racer
        this._damageRacer(racer, false);
      }
    }

    _emitEnemyEvent(enemy, actorId) {
      if (Net.transport === 'solo') return;
      Net.sendPacket({
        kind: 'GAME_EVENT',
        event: 'ENEMY_HIT',
        enemyId: enemy.id,
        alive: enemy.alive,
        shell: enemy.shell,
        shellMoving: enemy.shellMoving,
        vx: enemy.vx,
        actorId,
      });
    }

    _damageRacer(racer, fellInPit) {
      if (!fellInPit && racer.hurtTimer > 0) return;

      if (!fellInPit && racer.power === 'super') {
        racer.power = 'small';
        racer.h = 28;
        racer.y += 10;
        racer.hurtTimer = 1.6;
        racer.vy = -260;
        if (racer.isLocal) Audio.play('hit');
        this._spawnParticles(racer.x + 12, racer.y + 14, '#f87171', 8, 150);
        return;
      }

      if (racer.isLocal) Audio.play('hit');
      this._spawnParticles(racer.x + 12, racer.y + 14, '#ef4444', 10, 170);

      racer.power = 'small';
      racer.h = 28;

      if (this.settings.mode === 'survival') {
        racer.lives = Math.max(0, racer.lives - 1);
        if (racer.lives <= 0) {
          racer.eliminated = true;
          this._addPopup(racer.x + 12, Math.min(racer.y, 380), 'OUT!', '#ef4444');
          return;
        }
      } else {
        racer.coins = Math.max(0, racer.coins - 3);
      }

      racer.respawnTimer = 0.55;
    }

    _stepPlayerHeadBounces() {
      const list = Array.from(this.racers.values());
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (a.finished || a.eliminated || a.respawnTimer > 0) continue;
        for (let j = 0; j < list.length; j++) {
          if (i === j) continue;
          const b = list[j];
          if (b.finished || b.eliminated || b.respawnTimer > 0) continue;
          if (a.vy > 40 && this._aabb(a.x + 2, a.y + a.h - 8, a.w - 4, 10, b.x + 2, b.y, b.w - 4, 10)) {
            a.y = b.y - a.h - 1;
            a.vy = -340;
            if (a.isLocal) Audio.play('jump');
          }
        }
      }
    }

    _checkFlagpole(racer) {
      if (racer.finished || racer.x + racer.w < this.world.flagpoleX - 6) return;

      racer.finished = true;
      racer.finishTimeMs = Math.round(this.matchElapsed * 1000);
      racer.x = this.world.flagpoleX - racer.w * 0.5;
      racer.flagSliding = true;

      const heightBonus = racer.y < 7 * TILE ? 500 : racer.y < 10 * TILE ? 300 : 150;
      racer.score += heightBonus;

      if (this.settings.mode === 'coin_rush') {
        racer.coins += 15;
        this._addPopup(racer.x, racer.y - 12, '+15 COINS!', '#fde047');
      } else {
        this._addPopup(racer.x, racer.y - 12, `FINISH +${heightBonus}`, '#fde047');
      }

      this._spawnParticles(this.world.flagpoleX, this.world.flagpoleTopY + 30, '#facc15', 18, 240);
      this._spawnParticles(this.world.flagpoleX, this.world.flagpoleTopY + 30, '#38bdf8', 14, 220);

      if (racer.isLocal) {
        Audio.play('flagpole');
      }

      if (Net.transport !== 'solo' && (racer.isLocal || Net.isHost)) {
        Net.sendPacket({
          kind: 'GAME_EVENT',
          event: 'FLAGPOLE',
          actorId: racer.id,
          finishTimeMs: racer.finishTimeMs,
          score: racer.score,
          coins: racer.coins,
        });
      }
    }

    _checkMatchEndConditions(dt) {
      const racers = Array.from(this.racers.values());
      const humans = racers.filter((r) => !r.isBot && !r.disconnected);

      if (this.settings.mode === 'flag_race') {
        const finishedHumans = humans.filter((r) => r.finished);
        const anyFinished = racers.some((r) => r.finished);

        if (humans.length <= 1 && finishedHumans.length === humans.length && humans.length > 0) {
          if (this.finishCountdown === null) this.finishCountdown = 1.25;
        } else if (humans.length > 1 && finishedHumans.length === humans.length) {
          if (this.finishCountdown === null || this.finishCountdown > 1.25) {
            this.finishCountdown = 1.25;
          }
        } else if (anyFinished && this.finishCountdown === null) {
          this.finishCountdown = humans.length <= 1 ? 4.0 : 8.0;
        }

        if (this.finishCountdown !== null) {
          this.finishCountdown -= dt;
          if (this.finishCountdown <= 0) {
            this._finishMatch('FLAGPOLE FINISH!');
            return;
          }
        }
      }

      if (this.settings.mode === 'survival') {
        const localOrHumansAlive = humans.some((r) => !r.eliminated);
        if (humans.length > 0 && !localOrHumansAlive) {
          this._finishMatch('ELIMINATED!');
          return;
        }
        if (humans.length > 0 && humans.every((r) => r.finished || r.eliminated)) {
          if (this.finishCountdown === null) this.finishCountdown = 1.2;
          this.finishCountdown -= dt;
          if (this.finishCountdown <= 0) {
            this._finishMatch('SURVIVAL CLEAR!');
            return;
          }
        }
      }

      if (this.settings.mode === 'coin_rush') {
        if (racers.length > 0 && racers.every((r) => r.finished)) {
          if (this.finishCountdown === null) this.finishCountdown = 1.2;
          this.finishCountdown -= dt;
          if (this.finishCountdown <= 0) {
            this._finishMatch('COIN RUSH COMPLETE!');
            return;
          }
        }
      }

      if (this.timeLeft <= 0) {
        this._finishMatch("TIME'S UP!");
      }
    }

    _finishMatch(title) {
      if (this.phase === 'results') return;
      const rankings = this._computeRankings();
      if (Net.transport !== 'solo') {
        Net.sendPacket({ kind: 'GAME_EVENT', event: 'MATCH_END', title, rankings });
      }
      this._showResults(title, rankings);
    }

    _computeRankings() {
      const list = Array.from(this.racers.values()).map((r) => ({
        id: r.id,
        name: r.name,
        slot: r.slot,
        isBot: r.isBot,
        coins: r.coins,
        score: r.score,
        finished: r.finished,
        finishTimeMs: r.finishTimeMs,
        progress: Math.min(1, Math.max(0, r.x / this.world.flagpoleX)),
        eliminated: r.eliminated,
      }));

      if (this.settings.mode === 'coin_rush') {
        list.sort((a, b) => b.coins - a.coins || b.score - a.score || (a.finishTimeMs || 9999999) - (b.finishTimeMs || 9999999));
      } else {
        list.sort((a, b) => {
          if (a.finished && b.finished) return a.finishTimeMs - b.finishTimeMs;
          if (a.finished !== b.finished) return a.finished ? -1 : 1;
          if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
          return b.progress - a.progress || b.coins - a.coins;
        });
      }
      return list;
    }

    _showResults(title, rankings) {
      this.phase = 'results';
      Audio.stopMusic();
      Audio.setHurry(false);
      this._updateTouchVisibility();

      // Save best local time if local player finished
      const localEntry = rankings.find((r) => r.id === Net.clientId);
      let newBest = false;
      if (localEntry && localEntry.finished && localEntry.finishTimeMs > 0) {
        const key = String(this.settings.world);
        const prevBest = this.prefs.bestTimes[key];
        if (!prevBest || localEntry.finishTimeMs < prevBest) {
          this.prefs.bestTimes[key] = localEntry.finishTimeMs;
          savePrefs(this.prefs);
          newBest = true;
        }
        Net.submitLeaderboard({
          name: `Player ${(localEntry.slot || 0) + 1}`,
          mode: this.settings.mode,
          world: this.settings.world,
          timeMs: localEntry.finishTimeMs,
          coins: localEntry.coins,
          score: localEntry.score,
        });
      }

      this.dom.resultsTitle.textContent = title;
      const wMeta = WORLDS.find((w) => w.id === Number(this.settings.world));
      this.dom.resultsSubtitle.textContent = `${wMeta ? wMeta.shortName : 'World'} • ${
        newBest ? 'NEW BEST TIME! 🎉' : this.settings.mode.replace('_', ' ').toUpperCase()
      }`;

      // Top 3 Podium (uses Free4Talk profile iframe for human participants)
      const medals = ['🥇', '🥈', '🥉'];
      this.dom.podiumGrid.innerHTML = '';
      for (let i = 0; i < 3; i++) {
        const r = rankings[i];
        const slotEl = document.createElement('div');
        slotEl.className = `podium-slot rank-${i + 1}`;
        if (!r) {
          slotEl.innerHTML = `<div class="podium-medal">${medals[i]}</div><div class="podium-name">--</div><div class="podium-meta">---</div>`;
        } else {
          const pal = PLAYER_PALETTES[r.slot % PLAYER_PALETTES.length];
          const timeText = r.finished ? formatTimeMs(r.finishTimeMs) : `${Math.round(r.progress * 100)}%`;

          const medalDiv = document.createElement('div');
          medalDiv.className = 'podium-medal';
          medalDiv.textContent = medals[i];

          const nameDiv = document.createElement('div');
          nameDiv.className = 'podium-name';
          const fallback = r.isBot ? `🤖 ${r.name}` : r.id === Net.clientId ? `You (P${r.slot + 1})` : `Player ${r.slot + 1}`;
          nameDiv.appendChild(this._buildProfileNode(r.id, fallback, r.isBot, pal.badge, '92px'));

          const metaDiv = document.createElement('div');
          metaDiv.className = 'podium-meta';
          metaDiv.textContent = `${r.coins} 🪙 • ${timeText}`;

          slotEl.appendChild(medalDiv);
          slotEl.appendChild(nameDiv);
          slotEl.appendChild(metaDiv);
        }
        this.dom.podiumGrid.appendChild(slotEl);
      }

      this.dom.standingsList.innerHTML = '';
      rankings.slice(3).forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = 'standing-row';
        const left = document.createElement('span');
        left.className = 'standing-player';
        const rankNum = document.createElement('span');
        rankNum.textContent = `#${idx + 4}`;
        left.appendChild(rankNum);
        const fallback = r.isBot ? `🤖 ${r.name}` : r.id === Net.clientId ? `You (P${r.slot + 1})` : `Player ${r.slot + 1}`;
        left.appendChild(this._buildProfileNode(r.id, fallback, r.isBot, '#f8fafc', '110px'));

        const right = document.createElement('span');
        const timeText = r.finished ? formatTimeMs(r.finishTimeMs) : `${Math.round(r.progress * 100)}%`;
        right.textContent = `${r.coins} 🪙 • ${timeText}`;

        row.appendChild(left);
        row.appendChild(right);
        this.dom.standingsList.appendChild(row);
      });

      this.dom.resultsOverlay.classList.remove('hidden');
      this._syncLobbySettingsUi();
    }

    // ==================== SMART AI BOTS ====================
    _computeBotInput(bot, dt) {
      if (bot.botJumpCooldown > 0) bot.botJumpCooldown -= dt;
      const out = { left: false, right: true, sprint: true, jump: false, justJump: false };

      if (bot.finished || bot.eliminated || bot.respawnTimer > 0) {
        out.right = false;
        out.sprint = false;
        return out;
      }

      // Check ahead for walls, pipes, gaps, or approaching enemies
      const aheadX = bot.x + bot.w + 18;
      const aheadCol = Math.max(0, Math.min(this.world.cols - 1, Math.floor(aheadX / TILE)));
      const bodyRow = Math.max(0, Math.min(this.world.rows - 1, Math.floor((bot.y + bot.h - 6) / TILE)));
      const groundRow = Math.max(0, Math.min(this.world.rows - 1, Math.floor((bot.y + bot.h + 8) / TILE)));

      const wallAhead = isSolidTile(this.world.grid[bodyRow][aheadCol]) || isSolidTile(this.world.grid[Math.max(0, bodyRow - 1)][aheadCol]);
      const pitAhead = bot.onGround && !isSolidTile(this.world.grid[groundRow][aheadCol]);

      let enemyNear = false;
      for (const e of this.world.enemies) {
        if (!e.alive) continue;
        const dx = e.x - bot.x;
        if (dx > 0 && dx < 76 && Math.abs(e.y - bot.y) < 42) {
          enemyNear = true;
          break;
        }
      }

      const needsJump = (wallAhead || pitAhead || enemyNear) && bot.onGround && bot.botJumpCooldown <= 0;
      if (needsJump) {
        out.jump = true;
        out.justJump = true;
        bot.botJumpCooldown = 0.25;
      } else if (!bot.onGround && bot.vy < 0) {
        out.jump = true;
      }

      return out;
    }

    // ==================== NETWORKING SYNC ====================
    _interpolateRacer(r, dt) {
      if (r.targetX !== null && r.targetY !== null) {
        r.targetX += (r.vx || 0) * dt * 0.45;
        r.targetY += (r.vy || 0) * dt * 0.35;
        r.x += (r.targetX - r.x) * Math.min(1, dt * 14);
        r.y += (r.targetY - r.y) * Math.min(1, dt * 14);
      }
      if (r.onGround && Math.abs(r.vx) > 20) {
        r.animTime += dt * (Math.abs(r.vx) / 36);
      }
    }

    _broadcastLocalState() {
      if (Net.transport === 'solo') return;
      const r = this.racers.get(Net.clientId);
      if (!r) return;

      const now = performance.now();
      const isMoving = Math.abs(r.vx) > 5 || Math.abs(r.vy) > 5 || !r.onGround;
      const interval = isMoving ? 75 : 350;
      if (now - this._lastNetSend < interval) return;
      this._lastNetSend = now;

      Net.sendPacket({
        kind: 'PLAYER_STATE',
        slot: r.slot,
        x: Math.round(r.x),
        y: Math.round(r.y),
        vx: Math.round(r.vx),
        vy: Math.round(r.vy),
        facing: r.facing,
        power: r.power,
        star: r.starTimer > 0,
        hurt: r.hurtTimer > 0,
        lives: r.lives,
        coins: r.coins,
        score: r.score,
        onGround: r.onGround,
        finished: r.finished,
        finishTimeMs: r.finishTimeMs,
        eliminated: r.eliminated,
      });
    }

    _broadcastHostSnapshots() {
      if (Net.transport === 'solo' || !Net.isHost) return;
      const now = performance.now();
      if (now - this._lastSnapshotSend < 150) return; // ~6.6 Hz reliable world state sync
      this._lastSnapshotSend = now;

      const bots = [];
      for (const r of this.racers.values()) {
        if (r.isBot) {
          bots.push({
            id: r.id,
            x: Math.round(r.x),
            y: Math.round(r.y),
            vx: Math.round(r.vx),
            facing: r.facing,
            onGround: r.onGround,
            coins: r.coins,
            score: r.score,
            finished: r.finished,
            finishTimeMs: r.finishTimeMs,
          });
        }
      }

      const enemies = this.world.enemies.map((e) => ({
        id: e.id,
        x: Math.round(e.x),
        y: Math.round(e.y),
        vx: Math.round(e.vx),
        alive: e.alive,
        shell: e.shell,
        shellMoving: e.shellMoving,
      }));

      Net.sendPacket({
        kind: 'WORLD_STATE',
        elapsed: this.matchElapsed,
        timeLeft: this.timeLeft,
        bots,
        enemies,
      });
    }

    _buildMatchSyncPayload(lateJoin = true) {
      const racers = [];
      const bots = [];
      for (const r of this.racers.values()) {
        if (r.isBot) {
          bots.push({
            id: r.id,
            x: Math.round(r.x),
            y: Math.round(r.y),
            vx: Math.round(r.vx),
            facing: r.facing,
            onGround: r.onGround,
            coins: r.coins,
            score: r.score,
            finished: r.finished,
            finishTimeMs: r.finishTimeMs,
          });
        } else {
          racers.push({
            id: r.id,
            name: r.name,
            slot: r.slot,
            x: Math.round(r.x),
            y: Math.round(r.y),
            vx: Math.round(r.vx),
            vy: Math.round(r.vy),
            facing: r.facing,
            power: r.power,
            lives: r.lives,
            coins: r.coins,
            score: r.score,
            finished: r.finished,
            finishTimeMs: r.finishTimeMs,
            eliminated: r.eliminated,
          });
        }
      }
      return {
        kind: 'START_MATCH',
        matchId: this.matchId,
        lateJoin,
        settings: { ...this.settings },
        elapsed: this.matchElapsed,
        timeLeft: this.timeLeft,
        collectedCoins: this.world.coins.filter((c) => c.collected).map((c) => c.id),
        tileEdits: Array.from(this._worldTileEdits.values()),
        enemies: this.world.enemies.map((e) => ({
          id: e.id,
          x: Math.round(e.x),
          y: Math.round(e.y),
          vx: Math.round(e.vx),
          alive: e.alive,
          shell: e.shell,
          shellMoving: e.shellMoving,
        })),
        bots,
        racers,
      };
    }

    _handleNetPacket(msg, from) {
      if (!msg || typeof msg !== 'object') return;
      const kind = msg.kind;

      if (kind === 'SETTINGS' && !Net.isHost && msg.settings) {
        Object.assign(this.settings, msg.settings);
        this._syncLobbySettingsUi();
        return;
      }

      if (kind === 'SYNC_REQUEST') {
        if (Net.isHost && this.phase === 'playing' && from) {
          Net.sendPacket(this._buildMatchSyncPayload(true), from);
        }
        return;
      }

      if (kind === 'START_MATCH' && msg.settings) {
        if (msg.matchId && msg.matchId === this.matchId && this.phase === 'playing') {
          return;
        }
        this._beginMatch(msg.settings, msg);
        return;
      }

      if (kind === 'RETURN_LOBBY') {
        this.returnToLobby(false);
        return;
      }

      if (this.phase !== 'playing') {
        if (this.phase === 'lobby' && !Net.isHost && (kind === 'WORLD_STATE' || kind === 'PLAYER_STATE')) {
          const now = performance.now();
          if (now - this._lastSyncReqAt > 1500) {
            this._lastSyncReqAt = now;
            Net.sendPacket({ kind: 'SYNC_REQUEST' });
          }
        }
        return;
      }

      if (kind === 'PLAYER_STATE') {
        const senderId = from || msg.from;
        let r = this.racers.get(senderId);
        if (!r) {
          const pInfo = Net.players.get(senderId);
          const slot = typeof msg.slot === 'number' ? msg.slot : pInfo ? pInfo.slot : 1;
          r = this._createRacer({
            id: senderId,
            name: `Player ${slot + 1}`,
            slot,
            isBot: false,
            isLocal: false,
          });
          this.racers.set(senderId, r);
        }
        if (typeof msg.slot === 'number') r.slot = msg.slot;
        r.targetX = msg.x;
        r.targetY = msg.y;
        if (Math.hypot(r.x - msg.x, r.y - msg.y) > 160) {
          r.x = msg.x;
          r.y = msg.y;
        }
        r.vx = msg.vx;
        r.vy = msg.vy;
        r.facing = msg.facing || 1;
        r.power = msg.power || 'small';
        r.h = r.power === 'super' ? 38 : 28;
        r.starTimer = msg.star ? 1 : 0;
        r.hurtTimer = msg.hurt ? 0.5 : 0;
        r.lives = msg.lives ?? r.lives;
        r.coins = msg.coins ?? r.coins;
        r.score = msg.score ?? r.score;
        r.onGround = Boolean(msg.onGround);
        r.finished = Boolean(msg.finished);
        r.finishTimeMs = msg.finishTimeMs ?? r.finishTimeMs;
        r.eliminated = Boolean(msg.eliminated);
        return;
      }

      if (kind === 'WORLD_STATE' && !Net.isHost) {
        if (typeof msg.timeLeft === 'number') {
          this.timeLeft = msg.timeLeft;
          this.matchElapsed = msg.elapsed ?? this.matchElapsed;
        }
        if (Array.isArray(msg.bots)) {
          for (const b of msg.bots) {
            const bot = this.racers.get(b.id);
            if (bot) {
              bot.targetX = b.x;
              bot.targetY = b.y;
              bot.vx = b.vx;
              bot.facing = b.facing;
              bot.onGround = b.onGround;
              bot.coins = b.coins;
              bot.score = b.score;
              bot.finished = b.finished;
              bot.finishTimeMs = b.finishTimeMs;
            }
          }
        }
        if (Array.isArray(msg.enemies)) {
          for (const se of msg.enemies) {
            const e = this.world.enemies.find((it) => it.id === se.id);
            if (e) {
              e.x = se.x;
              e.y = se.y;
              e.vx = se.vx;
              e.alive = se.alive;
              e.shell = se.shell;
              e.shellMoving = se.shellMoving;
            }
          }
        }
        return;
      }

      if (kind === 'GAME_EVENT') {
        if (msg.event === 'COIN') {
          const c = this.world.coins.find((it) => it.id === msg.coinId);
          if (c && !c.collected) c.collected = true;
        } else if (msg.event === 'BLOCK_BONK') {
          if (this.world.grid[msg.row]) {
            const oldTile = this.world.grid[msg.row][msg.col];
            if (oldTile === T.Q_MUSHROOM || oldTile === T.Q_STAR) {
              this.world.powerups.push({
                id: `pu_${msg.row}_${msg.col}`,
                kind: oldTile === T.Q_MUSHROOM ? 'mushroom' : 'star',
                x: msg.col * TILE + 4,
                y: msg.row * TILE - 26,
                w: 24,
                h: 24,
                vx: oldTile === T.Q_MUSHROOM ? 95 : 115,
                vy: oldTile === T.Q_MUSHROOM ? -120 : -240,
              });
            }
            if (msg.newTile !== null && msg.newTile !== undefined) {
              this.world.grid[msg.row][msg.col] = msg.newTile;
              this._worldTileEdits.set(`${msg.row},${msg.col}`, {
                row: msg.row,
                col: msg.col,
                tile: msg.newTile,
              });
            }
          }
          this.world.boncedTiles.set(`${msg.row},${msg.col}`, 0.16);
        } else if (msg.event === 'POWERUP_PICKUP') {
          const idx = this.world.powerups.findIndex((p) => p.id === msg.powerupId);
          if (idx !== -1) this.world.powerups.splice(idx, 1);
        } else if (msg.event === 'ENEMY_HIT') {
          const e = this.world.enemies.find((it) => it.id === msg.enemyId);
          if (e) {
            e.alive = msg.alive;
            e.shell = msg.shell;
            e.shellMoving = msg.shellMoving;
            e.vx = msg.vx;
          }
        } else if (msg.event === 'FLAGPOLE') {
          const r = this.racers.get(msg.actorId);
          if (r && !r.finished) {
            r.finished = true;
            r.finishTimeMs = msg.finishTimeMs;
            r.score = msg.score;
            r.coins = msg.coins;
          }
        } else if (msg.event === 'MATCH_END') {
          this._showResults(msg.title || 'FINISH!', msg.rankings || this._computeRankings());
        }
      }
    }

    // ==================== PARTICLES & POPUPS ====================
    _spawnParticles(x, y, color, count, speed) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
        const spd = speed * (0.5 + Math.random() * 0.6);
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 60,
          size: 3 + Math.random() * 3,
          color,
          life: 0.45 + Math.random() * 0.25,
          maxLife: 0.7,
        });
      }
    }

    _addPopup(x, y, text, color) {
      this.popups.push({ x, y, text, color, life: 0.8 });
    }

    _stepParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += 520 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.life -= dt;
        pop.y -= 36 * dt;
        if (pop.life <= 0) this.popups.splice(i, 1);
      }
    }

    // ==================== HUD UPDATE ====================
    _updateHud() {
      const local = this.racers.get(Net.clientId);
      if (local) {
        this.dom.hudCoins.textContent = String(local.coins);
        this.dom.hudScore.textContent = String(local.score);

        this.dom.hudStatePill.classList.remove('is-super', 'is-star');
        if (this.settings.mode === 'survival') {
          this.dom.hudStateText.textContent = `♥ ${local.lives}`;
        } else if (local.starTimer > 0) {
          this.dom.hudStateText.textContent = `★ ${Math.ceil(local.starTimer)}s`;
          this.dom.hudStatePill.classList.add('is-star');
        } else if (local.power === 'super') {
          this.dom.hudStateText.textContent = 'SUPER';
          this.dom.hudStatePill.classList.add('is-super');
        } else {
          this.dom.hudStateText.textContent = 'MINI';
        }
      }

      this.dom.hudTimer.textContent = formatClockSec(this.timeLeft);
      this.dom.hudTimer.classList.toggle('hurry', this.timeLeft <= 20);

      // Update race progress bar pips (reuse DOM nodes to avoid per-frame allocations)
      if (!this._pipNodes) this._pipNodes = new Map();
      for (const [id, node] of this._pipNodes.entries()) {
        if (!this.racers.has(id)) {
          node.remove();
          this._pipNodes.delete(id);
        }
      }
      for (const r of this.racers.values()) {
        let pip = this._pipNodes.get(r.id);
        if (!pip) {
          pip = document.createElement('span');
          pip.className = 'progress-pip';
          pip.style.background = PLAYER_PALETTES[r.slot % PLAYER_PALETTES.length].badge;
          if (r.isLocal) {
            pip.style.width = '11px';
            pip.style.height = '11px';
            pip.style.zIndex = '2';
          }
          this.dom.progressPips.appendChild(pip);
          this._pipNodes.set(r.id, pip);
        }
        const pct = Math.max(0, Math.min(100, (r.x / this.world.flagpoleX) * 100));
        pip.style.left = `${pct.toFixed(1)}%`;
      }
    }

    // ==================== RENDERER ====================
    _resizeCanvas() {
      const w = global.innerWidth;
      const h = global.innerHeight;
      // Cap backing store DPR to avoid 4x fillrate bloat on 3x Android phones & HiDPI laptops
      const rawDpr = global.devicePixelRatio || 1;
      const dpr = w * h > 1100000 ? 1 : Math.min(1.5, rawDpr);
      this.canvas.width = Math.max(1, Math.floor(w * dpr));
      this.canvas.height = Math.max(1, Math.floor(h * dpr));
    }

    _getLogicalViewport() {
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const scale = ch / WORLD_HEIGHT;
      return {
        scale,
        width: cw / scale,
        height: WORLD_HEIGHT,
      };
    }

    _render() {
      const ctx = this.ctx;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const vp = this._getLogicalViewport();
      const camX = this.phase === 'lobby' ? this.demoScrollX : this.cameraX;
      const theme = WORLD_THEMES[this.world.theme] || WORLD_THEMES.grass;

      ctx.save();
      ctx.scale(vp.scale, vp.scale);
      ctx.imageSmoothingEnabled = false;

      // 1. Sky gradient (cached per theme)
      if (this._cachedSky.theme !== this.world.theme) {
        const g = ctx.createLinearGradient(0, 0, 0, WORLD_HEIGHT);
        g.addColorStop(0, theme.skyTop);
        g.addColorStop(1, theme.skyBottom);
        this._cachedSky = { theme: this.world.theme, grad: g };
      }
      ctx.fillStyle = this._cachedSky.grad;
      ctx.fillRect(0, 0, vp.width + 2, WORLD_HEIGHT);

      // 2. Parallax Clouds & Hills
      this._drawParallax(ctx, camX, vp.width, theme);

      ctx.save();
      ctx.translate(-camX, 0);

      // 3. Flagpole & Castle
      this._drawFlagpoleAndCastle(ctx);

      // 4. Visible Tiles
      const startCol = Math.max(0, Math.floor(camX / TILE) - 1);
      const endCol = Math.min(this.world.cols - 1, Math.ceil((camX + vp.width) / TILE) + 1);
      this._drawTiles(ctx, startCol, endCol, theme);

      // 5. Moving Platforms
      for (const mp of this.world.movingPlatforms) {
        if (mp.x + mp.w < camX - 20 || mp.x > camX + vp.width + 20) continue;
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(mp.x, mp.y, mp.w, mp.h);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(mp.x, mp.y, mp.w, 4);
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 2;
        ctx.strokeRect(mp.x, mp.y, mp.w, mp.h);
      }

      if (this.phase !== 'lobby') {
        // 6. Coins
        this._drawCoins(ctx, camX, vp.width);

        // 7. Powerups
        this._drawPowerups(ctx);

        // 8. Enemies
        this._drawEnemies(ctx, camX, vp.width);

        // 9. Racers (draw remote/bots first, local player on top!)
        const sortedRacers = Array.from(this.racers.values()).sort((a, b) => (a.isLocal ? 1 : 0) - (b.isLocal ? 1 : 0));
        for (const r of sortedRacers) {
          this._drawRacer(ctx, r);
        }

        // 10. Particles & Floating Popups
        this._drawParticles(ctx);
      }

      ctx.restore();
      ctx.restore();
    }

    _drawParallax(ctx, camX, viewW, theme) {
      // Clouds (0.2x scroll)
      const cloudSpan = 260;
      const startIdx = Math.floor((camX * 0.2) / cloudSpan) - 1;
      const endIdx = Math.ceil((camX * 0.2 + viewW) / cloudSpan) + 1;
      ctx.fillStyle = this.world.theme === 'underground' ? 'rgba(99, 102, 241, 0.22)' : 'rgba(255, 255, 255, 0.88)';
      for (let i = startIdx; i <= endIdx; i++) {
        const cx = i * cloudSpan - camX * 0.2 + 40;
        const cy = 54 + ((i * 53) % 70);
        ctx.beginPath();
        ctx.arc(cx, cy, 18, 0, Math.PI * 2);
        ctx.arc(cx + 20, cy - 8, 22, 0, Math.PI * 2);
        ctx.arc(cx + 42, cy, 17, 0, Math.PI * 2);
        ctx.fill();
      }

      // Far hills (0.35x scroll)
      const hillSpan = 340;
      const hStart = Math.floor((camX * 0.35) / hillSpan) - 1;
      const hEnd = Math.ceil((camX * 0.35 + viewW) / hillSpan) + 1;
      ctx.fillStyle = theme.hillFar;
      for (let i = hStart; i <= hEnd; i++) {
        const hx = i * hillSpan - camX * 0.35;
        ctx.beginPath();
        ctx.arc(hx + 120, WORLD_HEIGHT - 32, 115, Math.PI, 0);
        ctx.fill();
      }

      // Near hills (0.55x scroll)
      const nhSpan = 280;
      const nhStart = Math.floor((camX * 0.55) / nhSpan) - 1;
      const nhEnd = Math.ceil((camX * 0.55 + viewW) / nhSpan) + 1;
      ctx.fillStyle = theme.hillNear;
      for (let i = nhStart; i <= nhEnd; i++) {
        const hx = i * nhSpan - camX * 0.55;
        ctx.beginPath();
        ctx.arc(hx + 90, WORLD_HEIGHT - 44, 72, Math.PI, 0);
        ctx.fill();
      }
    }

    _drawTiles(ctx, startCol, endCol, theme) {
      const pulse = Math.floor(performance.now() / 220) % 2;

      for (let r = 0; r < this.world.rows; r++) {
        for (let c = startCol; c <= endCol; c++) {
          const t = this.world.grid[r][c];
          if (t === T.EMPTY) continue;

          let offsetY = 0;
          const bTimer = this.world.boncedTiles.get(`${r},${c}`);
          if (bTimer) {
            offsetY = -Math.sin((bTimer / 0.16) * Math.PI) * 8;
          }

          const x = c * TILE;
          const y = r * TILE + offsetY;

          if (t === T.GROUND) {
            ctx.fillStyle = theme.groundFill;
            ctx.fillRect(x, y, TILE, TILE);
            if (r === 13) {
              ctx.fillStyle = theme.groundTop;
              ctx.fillRect(x, y, TILE, 8);
            }
            ctx.fillStyle = theme.groundDark;
            ctx.fillRect(x + 4, y + 14, 6, 4);
            ctx.fillRect(x + 19, y + 22, 7, 4);
          } else if (t === T.BRICK) {
            ctx.fillStyle = theme.brick;
            ctx.fillRect(x, y, TILE, TILE);
            ctx.fillStyle = theme.brickMortar;
            ctx.fillRect(x, y + 15, TILE, 2);
            ctx.fillRect(x + 15, y, 2, 16);
            ctx.fillRect(x + 7, y + 16, 2, 16);
            ctx.fillRect(x + 23, y + 16, 2, 16);
          } else if (t === T.Q_COIN || t === T.Q_MUSHROOM || t === T.Q_STAR) {
            ctx.fillStyle = pulse ? '#f59e0b' : '#eab308';
            ctx.fillRect(x, y, TILE, TILE);
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#fffbeb';
            ctx.font = 'bold 20px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', x + 16, y + 17);
          } else if (t === T.USED) {
            ctx.fillStyle = '#78716c';
            ctx.fillRect(x, y, TILE, TILE);
            ctx.strokeStyle = '#44403c';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
          } else if (t === T.STONE) {
            ctx.fillStyle = theme.stone;
            ctx.fillRect(x, y, TILE, TILE);
            ctx.strokeStyle = 'rgba(0,0,0,0.35)';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
          } else if (t === T.CLOUD_PLAT) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(x, y, TILE, 18);
            ctx.fillStyle = '#7dd3fc';
            ctx.fillRect(x, y + 14, TILE, 8);
          } else if (t === T.PIPE_TL || t === T.PIPE_TR || t === T.PIPE_BL || t === T.PIPE_BR) {
            const isLeft = t === T.PIPE_TL || t === T.PIPE_BL;
            const isTop = t === T.PIPE_TL || t === T.PIPE_TR;
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(x, y, TILE, TILE);
            if (isLeft) {
              ctx.fillStyle = '#4ade80';
              ctx.fillRect(x + 4, y, 7, TILE);
            } else {
              ctx.fillStyle = '#15803d';
              ctx.fillRect(x + 18, y, 10, TILE);
            }
            if (isTop) {
              ctx.fillStyle = '#22c55e';
              ctx.fillRect(x - (isLeft ? 3 : 0), y, TILE + 3, 12);
              ctx.strokeStyle = '#14532d';
              ctx.lineWidth = 2;
              ctx.strokeRect(x - (isLeft ? 3 : 0), y + 1, TILE + 3, 11);
            }
          }
        }
      }
    }

    _drawFlagpoleAndCastle(ctx) {
      const fx = this.world.flagpoleX;
      const topY = this.world.flagpoleTopY;
      const botY = this.world.flagpoleBottomY;

      // Pole + base + golden finial
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(fx - 3, topY, 6, botY - topY);
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(fx, topY, 7, 0, Math.PI * 2);
      ctx.fill();

      // Pennant flag
      const fy = this.flagpoleY || topY + 18;
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(fx - 2, fy);
      ctx.lineTo(fx - 34, fy + 12);
      ctx.lineTo(fx - 2, fy + 24);
      ctx.closePath();
      ctx.fill();

      // Castle
      const cx = this.world.castleX;
      const cy = 13 * TILE - 110;
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(cx, cy + 30, 96, 80);
      ctx.fillRect(cx + 20, cy, 56, 36);
      // Battlements
      ctx.fillStyle = '#64748b';
      for (let i = 0; i < 4; i++) ctx.fillRect(cx + i * 26, cy + 20, 14, 12);
      for (let i = 0; i < 3; i++) ctx.fillRect(cx + 20 + i * 20, cy - 10, 12, 12);
      // Doorway
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx + 48, cy + 84, 16, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(cx + 32, cy + 84, 32, 26);
    }

    _drawCoins(ctx, camX, viewW) {
      const spin = Math.abs(Math.cos(performance.now() * 0.006));
      const w = Math.max(4, 14 * spin);

      for (const c of this.world.coins) {
        if (c.collected) continue;
        if (c.x < camX - 24 || c.x > camX + viewW + 24) continue;
        const cx = c.x + 8;
        const cy = c.y + 10;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * 0.5, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ca8a04';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    _drawPowerups(ctx) {
      for (const p of this.world.powerups) {
        if (p.kind === 'mushroom') {
          ctx.fillStyle = '#fef3c7';
          ctx.fillRect(p.x + 6, p.y + 12, 12, 12);
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(p.x + 12, p.y + 12, 12, Math.PI, 0);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(p.x + 7, p.y + 8, 3, 0, Math.PI * 2);
          ctx.arc(p.x + 17, p.y + 8, 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Starman
          ctx.fillStyle = '#facc15';
          ctx.beginPath();
          ctx.arc(p.x + 12, p.y + 12, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(p.x + 8, p.y + 8, 2, 5);
          ctx.fillRect(p.x + 14, p.y + 8, 2, 5);
        }
      }
    }

    _drawEnemies(ctx, camX, viewW) {
      for (const e of this.world.enemies) {
        if (e.x + e.w < camX - 30 || e.x > camX + viewW + 30) continue;
        if (!e.alive) {
          if (e.squishTimer > 0) {
            ctx.fillStyle = '#78350f';
            ctx.fillRect(e.x, e.y + e.h - 7, e.w, 7);
          }
          continue;
        }

        if (e.kind === 'goomba') {
          // Goomba mushroom enemy
          ctx.fillStyle = '#92400e';
          ctx.beginPath();
          ctx.arc(e.x + 13, e.y + 12, 12, Math.PI, 0);
          ctx.fill();
          ctx.fillRect(e.x + 2, e.y + 11, 22, 8);
          ctx.fillStyle = '#fde68a';
          ctx.fillRect(e.x + 6, e.y + 18, 14, 6);
          // Angry eyes
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(e.x + 7, e.y + 8, 3, 5);
          ctx.fillRect(e.x + 16, e.y + 8, 3, 5);
          // Feet
          const step = Math.floor(performance.now() / 160) % 2;
          ctx.fillStyle = '#451a03';
          ctx.fillRect(e.x + 3 + step * 2, e.y + 22, 7, 4);
          ctx.fillRect(e.x + 16 - step * 2, e.y + 22, 7, 4);
        } else {
          // Koopa / Shell
          if (e.shell) {
            ctx.fillStyle = '#16a34a';
            ctx.beginPath();
            ctx.arc(e.x + 13, e.y + 15, 12, Math.PI, 0);
            ctx.fill();
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(e.x + 2, e.y + 15, 22, 6);
          } else {
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(e.x + 4, e.y + 10, 18, 14);
            ctx.fillStyle = '#fde047';
            const headX = e.vx >= 0 ? e.x + 15 : e.x + 1;
            ctx.fillRect(headX, e.y + 2, 10, 11);
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(headX + (e.vx >= 0 ? 6 : 2), e.y + 4, 2, 3);
            ctx.fillStyle = '#f97316';
            ctx.fillRect(e.x + 5, e.y + 24, 6, 6);
            ctx.fillRect(e.x + 15, e.y + 24, 6, 6);
          }
        }
      }
    }

    _drawRacer(ctx, r) {
      if (r.eliminated || r.respawnTimer > 0) return;
      if (r.hurtTimer > 0 && Math.floor(performance.now() / 70) % 2 === 0) return;

      const pal = PLAYER_PALETTES[r.slot % PLAYER_PALETTES.length];
      const rainbow = r.starTimer > 0;
      const capColor = rainbow ? `hsl(${(performance.now() * 0.6) % 360}, 90%, 60%)` : pal.cap;
      const shirtColor = rainbow ? `hsl(${(performance.now() * 0.6 + 90) % 360}, 90%, 55%)` : pal.shirt;

      const x = r.x;
      const y = r.y;
      const w = r.w;
      const h = r.h;
      const runFrame = r.onGround && Math.abs(r.vx) > 20 ? Math.floor(r.animTime) % 3 : 0;
      const legOffset = runFrame === 1 ? 3 : runFrame === 2 ? -3 : 0;

      // Overalls / Body
      ctx.fillStyle = shirtColor;
      ctx.fillRect(x + 4, y + h * 0.42, w - 8, h * 0.34);
      ctx.fillStyle = pal.overalls;
      ctx.fillRect(x + 5, y + h * 0.54, w - 10, h * 0.32);

      // Boots
      ctx.fillStyle = '#451a03';
      ctx.fillRect(x + 4 + legOffset, y + h - 5, 7, 5);
      ctx.fillRect(x + w - 11 - legOffset, y + h - 5, 7, 5);

      // Head + Cap
      ctx.fillStyle = '#fed7aa';
      ctx.fillRect(x + 4, y + 6, w - 8, 12);
      ctx.fillStyle = capColor;
      ctx.fillRect(x + 3, y, w - 6, 8);
      // Cap visor pointing facing direction
      ctx.fillRect(r.facing >= 0 ? x + 10 : x - 2, y + 5, 16, 4);

      // Eye
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(r.facing >= 0 ? x + 15 : x + 7, y + 9, 2.5, 4);

      // Crisp anonymous badge above head (cache measured width per label)
      ctx.font = 'bold 10px system-ui, sans-serif';
      const label = r.isBot ? `🤖 ${r.name}` : r.isLocal ? 'YOU' : `P${r.slot + 1}`;
      if (r._cachedLabel !== label) {
        r._cachedLabel = label;
        r._cachedLabelW = ctx.measureText(label).width;
      }
      const tw = r._cachedLabelW;
      const px = x + w * 0.5;
      const py = y - 10;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
      ctx.beginPath();
      ctx.roundRect(px - tw * 0.5 - 5, py - 9, tw + 10, 14, 5);
      ctx.fill();
      ctx.fillStyle = r.isLocal ? '#fde047' : '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px, py - 2);
    }

    _drawParticles(ctx) {
      for (const p of this.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (const pop of this.popups) {
        ctx.globalAlpha = Math.max(0, Math.min(1, pop.life * 1.4));
        ctx.fillStyle = '#0f172a';
        ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;
    }

    _aabb(ax, ay, aw, ah, bx, by, bw, bh) {
      return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
    }

    showToast(msg) {
      this.dom.toast.textContent = msg;
      this.dom.toast.classList.remove('hidden');
      if (this._toastTimer) global.clearTimeout(this._toastTimer);
      this._toastTimer = global.setTimeout(() => {
        this.dom.toast.classList.add('hidden');
      }, 2600);
    }

    // ==================== MAIN LOOP & DIAGNOSTICS ====================
    _startLoop() {
      const tick = (ts) => {
        if (!this._lastFrameTs) this._lastFrameTs = ts;
        const realDt = Math.max(0, (ts - this._lastFrameTs) / 1000);
        const rawDt = Math.min(0.05, realDt);
        this._lastFrameTs = ts;

        this._fpsFrames++;
        this._fpsTimer += realDt;
        if (this._fpsTimer >= 0.5) {
          this.currentFps = Math.round(this._fpsFrames / this._fpsTimer);
          this._fpsFrames = 0;
          this._fpsTimer = 0;
        }

        this._accDt += rawDt;
        let steps = 0;
        while (this._accDt >= FIXED_DT && steps < 4) {
          this._stepSimulation(FIXED_DT);
          this._accDt -= FIXED_DT;
          steps++;
        }

        this._render();
        this._rafId = global.requestAnimationFrame(tick);
      };
      this._rafId = global.requestAnimationFrame(tick);
    }

    getDiagnostics() {
      const local = this.racers.get(Net.clientId);
      return {
        phase: this.phase,
        fps: this.currentFps,
        mode: this.settings.mode,
        worldId: this.world.id,
        transport: Net.transport,
        roomCode: Net.roomCode,
        isHost: Net.isHost,
        clientId: Net.clientId,
        playerCount: this.racers.size,
        stats: { ...this.stats },
        localPlayer: local
          ? {
              x: Math.round(local.x),
              y: Math.round(local.y),
              vx: Math.round(local.vx),
              vy: Math.round(local.vy),
              power: local.power,
              coins: local.coins,
              score: local.score,
              lives: local.lives,
              finished: local.finished,
              finishTimeMs: local.finishTimeMs,
            }
          : null,
        enemiesAlive: this.world.enemies.filter((e) => e.alive).length,
        enemiesTotal: this.world.enemies.length,
        audio: Audio.getState(),
        bridge: {
          inIframe: Bridge.inIframe,
          displayMode: Bridge.displayMode,
          isMinimized: Bridge.isMinimized,
          isOwner: Bridge.isOwner,
        },
      };
    }
  }

  global.addEventListener('DOMContentLoaded', () => {
    const game = new SuperDashGame();
    global.__GAME__ = game;
  });
})(window);
