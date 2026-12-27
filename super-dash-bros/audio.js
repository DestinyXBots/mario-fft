/**
 * audio.js — Pure WebAudio API Retro Chiptune SFX & Music Synthesizer
 * Zero external audio files. Auto-unlocks on user gesture and auto-mutes
 * cleanly when Free4Talk minimizes the iframe or the browser tab hides.
 */
(function (global) {
  'use strict';

  const WORLD_TRACKS = {
    1: {
      tempo: 132,
      melody: [
        659.25, 0, 659.25, 0, 0, 659.25, 0, 523.25,
        659.25, 0, 783.99, 0, 392.00, 0, 0, 0,
        523.25, 0, 0, 392.00, 0, 0, 329.63, 0,
        440.00, 0, 493.88, 0, 466.16, 440.00, 0, 0,
      ],
      bass: [
        130.81, 0, 196.00, 0, 130.81, 0, 196.00, 0,
        146.83, 0, 196.00, 0, 98.00, 0, 146.83, 0,
        130.81, 0, 196.00, 0, 130.81, 0, 164.81, 0,
        110.00, 0, 123.47, 0, 110.00, 0, 98.00, 0,
      ],
    },
    2: {
      tempo: 124,
      melody: [
        440.00, 523.25, 659.25, 0, 440.00, 523.25, 659.25, 0,
        392.00, 493.88, 587.33, 0, 349.23, 440.00, 523.25, 0,
        440.00, 0, 523.25, 587.33, 659.25, 0, 523.25, 0,
        493.88, 440.00, 392.00, 329.63, 440.00, 0, 0, 0,
      ],
      bass: [
        110.00, 0, 164.81, 0, 110.00, 0, 164.81, 0,
        98.00, 0, 146.83, 0, 87.31, 0, 130.81, 0,
        110.00, 0, 164.81, 0, 130.81, 0, 196.00, 0,
        123.47, 0, 98.00, 0, 110.00, 0, 82.41, 0,
      ],
    },
    3: {
      tempo: 138,
      melody: [
        698.46, 0, 880.00, 0, 1046.50, 0, 880.00, 0,
        783.99, 0, 659.25, 0, 523.25, 0, 0, 0,
        587.33, 0, 698.46, 0, 880.00, 0, 783.99, 698.46,
        659.25, 0, 587.33, 523.25, 698.46, 0, 0, 0,
      ],
      bass: [
        174.61, 0, 261.63, 0, 174.61, 0, 261.63, 0,
        196.00, 0, 261.63, 0, 130.81, 0, 196.00, 0,
        146.83, 0, 220.00, 0, 174.61, 0, 261.63, 0,
        130.81, 0, 196.00, 0, 174.61, 0, 130.81, 0,
      ],
    },
  };

  class RetroAudio {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.musicGain = null;
      this.noiseBuffer = null;

      this.volume = 0.55;
      this.musicEnabled = true;
      this.sfxEnabled = true;
      this.userMuted = false;
      this.autoMuted = false;
      this.hurryMode = false;

      this.currentWorld = 1;
      this.musicPlaying = false;
      this._musicTimer = null;
      this._stepIndex = 0;
      this._nextNoteTime = 0;
      this._listeners = new Set();
    }

    onChange(fn) {
      this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    }

    _emit() {
      const state = this.getState();
      for (const fn of this._listeners) {
        try {
          fn(state);
        } catch (_) {}
      }
    }

    getState() {
      return {
        volume: this.volume,
        musicEnabled: this.musicEnabled,
        sfxEnabled: this.sfxEnabled,
        userMuted: this.userMuted,
        autoMuted: this.autoMuted,
        effectivelyMuted: this.userMuted || this.autoMuted,
      };
    }

    _ensureContext() {
      if (this.ctx) return this.ctx;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.sfxGain = this.ctx.createGain();
        this.musicGain = this.ctx.createGain();

        this.sfxGain.connect(this.masterGain);
        this.musicGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this._buildNoiseBuffer();
        this._applyGains();
      } catch (_) {
        this.ctx = null;
      }
      return this.ctx;
    }

    _buildNoiseBuffer() {
      if (!this.ctx) return;
      const length = Math.floor(this.ctx.sampleRate * 0.25);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }

    unlock() {
      const ctx = this._ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      this._applyGains();
    }

    _applyGains() {
      if (!this.ctx || !this.masterGain) return;
      const now = this.ctx.currentTime;
      const muted = this.userMuted || this.autoMuted;
      const targetMaster = muted ? 0 : Math.max(0, Math.min(1, this.volume));
      this.masterGain.gain.setTargetAtTime(targetMaster, now, 0.015);
      this.sfxGain.gain.setTargetAtTime(this.sfxEnabled ? 0.9 : 0, now, 0.015);
      this.musicGain.gain.setTargetAtTime(this.musicEnabled ? 0.22 : 0, now, 0.02);
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, Number(val) || 0));
      this._applyGains();
      this._emit();
    }

    setMusicEnabled(enabled) {
      this.musicEnabled = Boolean(enabled);
      this._applyGains();
      if (!this.musicEnabled) {
        this.stopMusic();
      }
      this._emit();
    }

    setSfxEnabled(enabled) {
      this.sfxEnabled = Boolean(enabled);
      this._applyGains();
      this._emit();
    }

    setUserMuted(muted) {
      this.userMuted = Boolean(muted);
      this._applyGains();
      this._emit();
    }

    toggleMute() {
      this.setUserMuted(!this.userMuted);
      return this.userMuted;
    }

    setAutoMuted(muted) {
      const next = Boolean(muted);
      if (this.autoMuted === next) return;
      this.autoMuted = next;
      this._applyGains();
      if (this.ctx) {
        if (next && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        } else if (!next && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      }
      this._emit();
    }

    setHurry(hurry) {
      this.hurryMode = Boolean(hurry);
    }

    _canPlaySfx() {
      if (this.userMuted || this.autoMuted || !this.sfxEnabled || this.volume <= 0.001) {
        return false;
      }
      const ctx = this._ensureContext();
      return Boolean(ctx && ctx.state === 'running');
    }

    _playTone(type, startFreq, endFreq, duration, gainLevel = 0.25, delay = 0, targetBus = null) {
      const ctx = this.ctx;
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, startFreq), now);
      if (endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainLevel, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(targetBus || this.sfxGain);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    _playNoise(duration, gainLevel = 0.22, delay = 0) {
      if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(850, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainLevel, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      src.start(now);
      src.stop(now + duration + 0.01);
    }

    play(name) {
      this.unlock();
      if (!this._canPlaySfx()) return;

      switch (name) {
        case 'jump':
          this._playTone('square', 210, 540, 0.12, 0.20);
          break;
        case 'bigJump':
          this._playTone('square', 165, 460, 0.14, 0.22);
          this._playTone('triangle', 120, 320, 0.13, 0.16);
          break;
        case 'coin':
          this._playTone('square', 987.77, 987.77, 0.06, 0.22, 0);
          this._playTone('square', 1318.51, 1318.51, 0.18, 0.22, 0.065);
          break;
        case 'bump':
          this._playTone('triangle', 155, 68, 0.09, 0.28);
          break;
        case 'break':
          this._playNoise(0.14, 0.26, 0);
          this._playTone('square', 240, 80, 0.11, 0.18, 0);
          break;
        case 'stomp':
          this._playTone('sawtooth', 390, 95, 0.10, 0.24);
          break;
        case 'kick':
          this._playTone('triangle', 260, 580, 0.08, 0.26);
          break;
        case 'powerup': {
          const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51, 1567.98];
          notes.forEach((f, i) => this._playTone('square', f, f, 0.075, 0.19, i * 0.055));
          break;
        }
        case 'star': {
          const notes = [783.99, 987.77, 1174.66, 1567.98];
          notes.forEach((f, i) => this._playTone('triangle', f, f * 1.04, 0.08, 0.24, i * 0.05));
          break;
        }
        case 'hit':
          this._playTone('sawtooth', 340, 105, 0.22, 0.26, 0);
          this._playTone('square', 260, 82, 0.22, 0.18, 0.04);
          break;
        case 'hurry':
          this._playTone('square', 880, 880, 0.08, 0.22, 0);
          this._playTone('square', 1174.66, 1174.66, 0.11, 0.24, 0.09);
          this._playTone('square', 1318.51, 1318.51, 0.14, 0.24, 0.21);
          break;
        case 'flagpole': {
          this._playTone('triangle', 880, 440, 0.18, 0.24, 0);
          const fanfare = [
            [392.00, 0.20, 0.09],
            [523.25, 0.30, 0.09],
            [659.25, 0.40, 0.09],
            [783.99, 0.50, 0.11],
            [659.25, 0.63, 0.09],
            [783.99, 0.74, 0.32],
          ];
          for (const [f, t, d] of fanfare) {
            this._playTone('square', f, f, d, 0.21, t);
            this._playTone('triangle', f * 0.5, f * 0.5, d, 0.18, t);
          }
          break;
        }
        case 'click':
          this._playTone('triangle', 680, 820, 0.035, 0.14);
          break;
        default:
          break;
      }
    }

    startMusic(worldId = 1) {
      this.currentWorld = WORLD_TRACKS[worldId] ? worldId : 1;
      if (!this.musicEnabled) return;
      this.unlock();
      if (this.musicPlaying) return;
      const ctx = this._ensureContext();
      if (!ctx) return;

      this.musicPlaying = true;
      this._stepIndex = 0;
      this._nextNoteTime = ctx.currentTime + 0.06;

      this._musicTimer = global.setInterval(() => {
        this._scheduleMusic();
      }, 60);
    }

    stopMusic() {
      this.musicPlaying = false;
      if (this._musicTimer) {
        global.clearInterval(this._musicTimer);
        this._musicTimer = null;
      }
    }

    _scheduleMusic() {
      if (!this.musicPlaying || !this.musicEnabled || this.userMuted || this.autoMuted) {
        if (this.ctx) {
          this._nextNoteTime = Math.max(this._nextNoteTime, this.ctx.currentTime + 0.05);
        }
        return;
      }
      if (!this.ctx || this.ctx.state !== 'running') return;

      const track = WORLD_TRACKS[this.currentWorld] || WORLD_TRACKS[1];
      const tempo = track.tempo * (this.hurryMode ? 1.2 : 1.0);
      const stepDur = 60 / tempo / 2; // eighth-note steps

      while (this._nextNoteTime < this.ctx.currentTime + 0.18) {
        const idx = this._stepIndex % track.melody.length;
        const mFreq = track.melody[idx];
        const bFreq = track.bass[idx];

        if (mFreq > 0) {
          this._playMusicNote('square', mFreq, stepDur * 0.78, 0.16, this._nextNoteTime);
        }
        if (bFreq > 0) {
          this._playMusicNote('triangle', bFreq, stepDur * 0.85, 0.22, this._nextNoteTime);
        }
        this._nextNoteTime += stepDur;
        this._stepIndex++;
      }
    }

    _playMusicNote(type, freq, duration, gainLevel, when) {
      if (!this.ctx || !this.musicGain) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, when);

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(gainLevel, when + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);

      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(when);
      osc.stop(when + duration + 0.015);
    }
  }

  global.RetroAudio = new RetroAudio();
})(window);
