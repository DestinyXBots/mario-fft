/**
 * net.js — Unified Multiplayer Transport (Free4Talk postMessage Relay + WebSocket Rooms)
 * Uses official Free4Talk TCP/UDP `cmd: 'MESSAGE'` routing inside Free4Talk iframes
 * without collecting personal usernames.
 */
(function (global) {
  'use strict';

  const MAX_PLAYERS = 8;

  class NetworkManager {
    constructor(bridge) {
      this.bridge = bridge;
      this.ws = null;
      this.transport = 'solo'; // 'solo' | 'ws' | 'postmessage'
      this.connected = false;
      this.roomCode = '';
      this.clientId = 'local_' + Math.random().toString(36).slice(2, 8);
      this.slot = 0;
      this.playerName = 'Player 1';
      this.ownerId = this.clientId;
      this.isHost = true;

      this.players = new Map(); // clientId -> { clientId, name, slot, role }
      this.listeners = new Map();
      this._sessionProvider = () => ({ phase: 'lobby', matchId: null });
      this._pingTimer = null;
      this._helloTimer = null;
      this._intentionalClose = false;

      this._bindBridge();
    }

    setSessionProvider(fn) {
      if (typeof fn === 'function') this._sessionProvider = fn;
    }

    isStaticHost() {
      const proto = global.location.protocol;
      const host = global.location.hostname || '';
      return proto === 'file:' || host.endsWith('.github.io');
    }

    hasWsBackend() {
      const params = new URLSearchParams(global.location.search);
      if (params.get('ws') || global.SDB_WS_URL) return true;
      return !this.isStaticHost();
    }

    on(event, fn) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(fn);
      return () => this.listeners.get(event)?.delete(fn);
    }

    _emit(event, detail) {
      const set = this.listeners.get(event);
      if (!set) return;
      for (const fn of set) {
        try {
          fn(detail);
        } catch (_) {}
      }
    }

    _bindBridge() {
      if (!this.bridge) return;

      this.bridge.onParentConnect(() => {
        if (this.bridge.localId) {
          this.clientId = this.bridge.localId;
        }
        if (this.transport !== 'ws' && (this.bridge.parentRelayEnabled || this.bridge.inIframe)) {
          this._activatePostMessageTransport();
        }
      });

      this.bridge.onOwnerChange(({ isOwner, ownerId }) => {
        if (this.transport !== 'ws') {
          const prevHost = this.isHost;
          const prevOwnerId = this.ownerId;
          if (this.bridge.localId) {
            this.clientId = this.bridge.localId;
          }
          this.isHost = isOwner;
          this.ownerId = ownerId || (isOwner ? this.clientId : this.ownerId);
          this._emitStatus();
          if (this.transport === 'postmessage' && prevOwnerId !== this.ownerId) {
            this._emitPlayers();
          }
          if (prevHost !== this.isHost) {
            this._emit('hostChange', { isHost: this.isHost, ownerId: this.ownerId });
          }
        }
      });

      this.bridge.onPeersChange((peers) => {
        if (this.transport !== 'postmessage') return;
        this._syncPostMessagePeers(peers);
      });

      this.bridge.onRelayMessage((packet, sender) => {
        if (this.transport !== 'postmessage' && this.transport !== 'ws') {
          this._activatePostMessageTransport();
        }
        if (this.transport !== 'postmessage') return;
        if (!packet || typeof packet !== 'object') return;
        const from = sender || packet.from;
        if (from && from === this.clientId) return;

        if (packet.kind === 'HELLO' && from) {
          const existing = this.players.get(from);
          const slot = existing ? existing.slot : this._findFreeSlot();
          const changed = !existing || existing.slot !== slot;
          this.players.set(from, {
            clientId: from,
            name: `Player ${slot + 1}`,
            slot,
            role: existing ? existing.role : 'GUEST',
          });
          if (changed) {
            this._emitPlayers();
          }
          this._emit('peerHello', {
            clientId: from,
            phase: packet.phase || 'lobby',
            matchId: packet.matchId || null,
          });
          return;
        }

        this._emit('packet', { msg: packet, from });
      });
    }

    _findFreeSlot() {
      const used = new Set();
      for (const p of this.players.values()) used.add(p.slot);
      for (let i = 0; i < MAX_PLAYERS; i++) {
        if (!used.has(i)) return i;
      }
      return this.players.size % MAX_PLAYERS;
    }

    _activatePostMessageTransport() {
      if (this.transport === 'postmessage') return;
      this.transport = 'postmessage';
      this.connected = true;
      this.roomCode = 'F4T';
      this.isHost = this.bridge.isOwner;
      this.ownerId = this.bridge.ownerId || (this.isHost ? this.clientId : 'owner');
      if (this.bridge.localId) {
        this.clientId = this.bridge.localId;
      }

      this.players.clear();
      this.players.set(this.clientId, {
        clientId: this.clientId,
        name: `Player ${this.slot + 1}`,
        slot: this.slot,
        role: this.bridge.localRole || (this.isHost ? 'OWNER' : 'GUEST'),
      });

      if (Array.isArray(this.bridge.peers) && this.bridge.peers.length > 0) {
        this._syncPostMessagePeers(this.bridge.peers);
      }

      this._sendPmHello();
      if (this._helloTimer) global.clearInterval(this._helloTimer);
      this._helloTimer = global.setInterval(() => {
        if (this.transport === 'postmessage') this._sendPmHello();
      }, 2500);

      this._emitStatus();
      this._emitPlayers();
    }

    _syncPostMessagePeers(peers) {
      const prevIds = new Set(this.players.keys());
      const merged = peers.map((p) => {
        const id = String(p.id || p.clientId || '');
        const rawRole = String(p.role || 'GUEST').toUpperCase();
        return {
          id,
          role: this.ownerId && id === this.ownerId ? 'OWNER' : rawRole,
          slot: typeof p.slot === 'number' ? p.slot : null,
        };
      }).filter((p) => p.id);

      // Ensure local participant is always part of deterministic slot sorting
      if (this.clientId && !merged.some((p) => p.id === this.clientId)) {
        merged.push({
          id: this.clientId,
          role: this.isHost || (this.ownerId && this.clientId === this.ownerId) ? 'OWNER' : 'GUEST',
          slot: null,
        });
      }

      const ordered = merged.sort((a, b) => {
        if (a.role === 'OWNER' && b.role !== 'OWNER') return -1;
        if (b.role === 'OWNER' && a.role !== 'OWNER') return 1;
        return a.id.localeCompare(b.id);
      });

      this.players.clear();
      const nextIds = new Set();
      ordered.forEach((p, idx) => {
        nextIds.add(p.id);
        const slot = p.slot !== null ? p.slot : idx % MAX_PLAYERS;
        this.players.set(p.id, {
          clientId: p.id,
          name: `Player ${slot + 1}`,
          slot,
          role: p.role,
        });
        if (p.id === this.clientId) {
          this.slot = slot;
          this.playerName = `Player ${slot + 1}`;
        }
      });

      // Immediately greet newly added peers so late joiners sync fast
      let hasNewPeer = false;
      for (const id of nextIds) {
        if (!prevIds.has(id) && id !== this.clientId) {
          hasNewPeer = true;
          break;
        }
      }

      this._emitPlayers();
      this._emitStatus();
      if (hasNewPeer) {
        this._sendPmHello();
      }
    }

    _getOtherParticipantIds() {
      const ids = [];
      for (const id of this.players.keys()) {
        if (id && id !== this.clientId) ids.push(id);
      }
      return ids;
    }

    _sendPmHello() {
      const others = this._getOtherParticipantIds();
      if (others.length === 0) return;
      const session = this._sessionProvider();
      this.bridge.sendRelay(
        {
          kind: 'HELLO',
          slot: this.slot,
          phase: session.phase,
          matchId: session.matchId,
        },
        others,
        'TCP'
      );
    }

    initSolo() {
      this.disconnectWs();
      if (this.transport === 'postmessage') return;
      this.transport = 'solo';
      this.connected = true;
      this.roomCode = '';
      this.slot = 0;
      this.playerName = 'Player 1';
      this.isHost = true;
      this.ownerId = this.clientId;
      this.players.clear();
      this.players.set(this.clientId, {
        clientId: this.clientId,
        name: this.playerName,
        slot: 0,
        role: 'OWNER',
      });
      this._emitStatus();
      this._emitPlayers();
    }

    _getWsUrl() {
      const params = new URLSearchParams(global.location.search);
      const override = params.get('ws') || global.SDB_WS_URL;
      if (override) return override;
      const proto = global.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${global.location.host}/ws`;
    }

    joinOrCreateRoom(roomCode = '') {
      if (!this.hasWsBackend()) {
        return Promise.reject(new Error('Online rooms require Free4Talk or server.py backend'));
      }
      this.disconnectWs();
      if (this._helloTimer) {
        global.clearInterval(this._helloTimer);
        this._helloTimer = null;
      }

      this._intentionalClose = false;

      return new Promise((resolve, reject) => {
        let settled = false;
        let ws;
        try {
          ws = new WebSocket(this._getWsUrl());
        } catch (err) {
          reject(err);
          return;
        }
        this.ws = ws;

        const timeout = global.setTimeout(() => {
          if (!settled) {
            settled = true;
            try { ws.close(); } catch (_) {}
            reject(new Error('Connection timed out'));
          }
        }, 6000);

        ws.addEventListener('open', () => {
          ws.send(
            JSON.stringify({
              type: 'JOIN',
              room: roomCode ? String(roomCode).toUpperCase().trim() : '',
              name: 'Player',
              clientId: this.clientId,
            })
          );
        });

        ws.addEventListener('message', (ev) => {
          let data;
          try {
            data = JSON.parse(ev.data);
          } catch (_) {
            return;
          }
          if (!data || typeof data !== 'object') return;
          const mtype = String(data.type || '').toUpperCase();

          if (mtype === 'JOINED') {
            global.clearTimeout(timeout);
            this.transport = 'ws';
            this.connected = true;
            this.roomCode = data.room;
            this.clientId = data.clientId;
            this.slot = data.slot;
            this.playerName = `Player ${this.slot + 1}`;
            this.ownerId = data.ownerId;
            this.isHost = Boolean(data.isOwner);

            this.players.clear();
            for (const p of data.players || []) {
              this.players.set(p.clientId, {
                ...p,
                name: `Player ${(p.slot || 0) + 1}`,
              });
            }

            if (this._pingTimer) global.clearInterval(this._pingTimer);
            this._pingTimer = global.setInterval(() => {
              if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({ type: 'PING', t: Date.now() }));
              }
            }, 15000);

            this._emitStatus();
            this._emitPlayers();
            if (data.settings) {
              this._emit('settings', data.settings);
            }

            if (!settled) {
              settled = true;
              resolve({
                room: this.roomCode,
                clientId: this.clientId,
                slot: this.slot,
                isHost: this.isHost,
              });
            }
            return;
          }

          if (mtype === 'ERROR') {
            global.clearTimeout(timeout);
            this._emit('error', data);
            if (!settled) {
              settled = true;
              reject(new Error(data.message || 'Room error'));
            }
            return;
          }

          if (mtype === 'PEER_JOINED' || mtype === 'PEER_LEFT' || mtype === 'ROOM_PLAYERS') {
            const prevHost = this.isHost;
            this.players.clear();
            for (const p of data.players || []) {
              this.players.set(p.clientId, {
                ...p,
                name: `Player ${(p.slot || 0) + 1}`,
              });
            }
            if (data.ownerId) {
              this.ownerId = data.ownerId;
              this.isHost = this.ownerId === this.clientId;
            }
            this._emitPlayers();
            this._emitStatus();
            if (prevHost !== this.isHost) {
              this._emit('hostChange', { isHost: this.isHost, ownerId: this.ownerId });
            }
            return;
          }

          if (mtype === 'OWNER') {
            const prevHost = this.isHost;
            this.ownerId = data.ownerId || this.ownerId;
            this.isHost =
              typeof data.isOwner === 'boolean'
                ? data.isOwner
                : this.ownerId === this.clientId;
            this._emitStatus();
            if (prevHost !== this.isHost) {
              this._emit('hostChange', { isHost: this.isHost, ownerId: this.ownerId });
            }
            return;
          }

          if (mtype === 'SETTINGS_UPDATED' && data.settings) {
            this._emit('settings', data.settings);
            return;
          }

          if (mtype === 'RELAY' && data.payload) {
            this._emit('packet', { msg: data.payload, from: data.from });
            return;
          }

          if (mtype === 'PONG') return;
        });

        ws.addEventListener('close', () => {
          global.clearTimeout(timeout);
          if (this._pingTimer) {
            global.clearInterval(this._pingTimer);
            this._pingTimer = null;
          }
          if (!settled) {
            settled = true;
            reject(new Error('WebSocket closed'));
          }
          if (!this._intentionalClose && this.transport === 'ws') {
            this.connected = false;
            this._emitStatus();
          }
        });

        ws.addEventListener('error', () => {});
      });
    }

    disconnectWs() {
      this._intentionalClose = true;
      if (this._pingTimer) {
        global.clearInterval(this._pingTimer);
        this._pingTimer = null;
      }
      if (this.ws) {
        try {
          if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: 'LEAVE' }));
          }
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }
      if (this.transport === 'ws') {
        this.transport = 'solo';
        this.roomCode = '';
        this.isHost = true;
        this.ownerId = this.clientId;
        this.slot = 0;
        this.playerName = 'Player 1';
        this.players.clear();
        this.players.set(this.clientId, {
          clientId: this.clientId,
          name: this.playerName,
          slot: 0,
          role: 'OWNER',
        });
        this._emitStatus();
        this._emitPlayers();
      }
    }

    sendPacket(packet, targetId = null) {
      if (this.transport === 'solo') return;
      const out = { ...packet, from: this.clientId };
      if (this.transport === 'postmessage') {
        const recipients = targetId ? [targetId] : this._getOtherParticipantIds();
        if (recipients.length === 0) return;
        const protocol = packet.kind === 'PLAYER_STATE' ? 'UDP' : 'TCP';
        this.bridge.sendRelay(out, recipients, protocol);
      } else if (this.transport === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: 'RELAY',
            target: targetId || undefined,
            payload: out,
          })
        );
      }
    }

    sendSettings(settings) {
      if (!this.isHost) return;
      if (this.transport === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'UPDATE_SETTINGS', settings }));
      } else if (this.transport === 'postmessage') {
        this.sendPacket({ kind: 'SETTINGS', settings });
      }
    }

    getInviteUrl() {
      const url = new URL(global.location.href);
      url.searchParams.delete('harness');
      if (this.roomCode) {
        url.searchParams.set('room', this.roomCode);
      }
      return url.toString();
    }

    getPlayerList() {
      return Array.from(this.players.values()).sort((a, b) => a.slot - b.slot);
    }

    _emitPlayers() {
      this._emit('players', {
        players: this.getPlayerList(),
        ownerId: this.ownerId,
      });
    }

    _emitStatus() {
      this._emit('status', {
        transport: this.transport,
        connected: this.connected,
        roomCode: this.roomCode,
        clientId: this.clientId,
        slot: this.slot,
        ownerId: this.ownerId,
        isHost: this.isHost,
      });
    }

    async fetchLeaderboard(mode, world) {
      if (this.isStaticHost()) return [];
      try {
        const res = await fetch(
          `/api/leaderboard?mode=${encodeURIComponent(mode)}&world=${encodeURIComponent(world)}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.entries) ? data.entries : [];
      } catch (_) {
        return [];
      }
    }

    async submitLeaderboard(entry) {
      if (this.isStaticHost()) return [];
      try {
        const res = await fetch('/api/leaderboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry),
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.entries) ? data.entries : [];
      } catch (_) {
        return [];
      }
    }
  }

  global.NetManager = new NetworkManager(global.F4TBridge);
})(window);
