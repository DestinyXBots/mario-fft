/**
 * bridge.js — Official Free4Talk External Apps Integration Protocol Bridge
 * Spec: https://github.com/daoquangphuong/app-store/blob/main/Integration-Protocol.md
 *
 * Implements:
 * - { cmd: 'READY' } handshake with Free4Talk parent (https://www.free4talk.com)
 * - ME ({ id, role }), PARTICIPANT_LIST ([{ id, role }]), DISPLAY_MODE ('NORMAL'|'MINIMIZED'), READY
 * - MESSAGE ({ cmd: 'MESSAGE', protocol: 'TCP'|'UDP', to: 'id1|id2', data })
 * - Graceful failover if OWNER departs PARTICIPANT_LIST
 * - Official profile iframe helper (external-app-client.html?type=name|avatar)
 */
(function (global) {
  'use strict';

  function isFree4TalkOrigin(origin) {
    if (!origin) return false;
    return (
      origin === 'https://www.free4talk.com' ||
      origin === 'https://free4talk.com' ||
      origin === 'http://localhost:6969' ||
      /^https:\/\/[a-z0-9-]+\.free4talk\.com$/i.test(origin)
    );
  }

  class Free4TalkBridge {
    constructor() {
      this.inIframe = this._detectIframe();
      this.parentOrigin = this._detectParentOrigin();
      this.isOfficialFree4Talk = isFree4TalkOrigin(this.parentOrigin);

      this.parentConnected = false;
      this.parentRelayEnabled = false;
      this.receivedMe = false;
      this.receivedParticipants = false;
      this.displayMode = 'NORMAL';
      this.isMinimized = false;
      this.isOwner = !this.inIframe;
      this.localRole = this.inIframe ? 'GUEST' : 'OWNER';
      this.ownerId = null;
      this.localId = null;
      this.peers = [];

      this._onMessageHandlers = new Set();
      this._onOwnerHandlers = new Set();
      this._onDisplayHandlers = new Set();
      this._onPeersHandlers = new Set();
      this._onConnectHandlers = new Set();

      this._boundHandleMessage = this._handleWindowMessage.bind(this);
      global.addEventListener('message', this._boundHandleMessage);
    }

    _detectIframe() {
      try {
        return global.parent && global.parent !== global;
      } catch (_) {
        return true;
      }
    }

    _detectParentOrigin() {
      if (!this.inIframe) return global.location.origin;
      try {
        const ref = document.referrer || '';
        if (ref) {
          const origin = new URL(ref).origin;
          if (isFree4TalkOrigin(origin) || origin === global.location.origin) {
            return origin;
          }
        }
      } catch (_) {}
      return '*';
    }

    init() {
      if (this.inIframe) {
        this.sendToParent({ cmd: 'READY' });
      }
    }

    sendToParent(payload) {
      if (!this.inIframe) return false;
      try {
        global.parent.postMessage(payload, this.parentOrigin || '*');
        return true;
      } catch (_) {
        try {
          global.parent.postMessage(payload, '*');
          return true;
        } catch (__) {
          return false;
        }
      }
    }

    sendRelay(packet, recipients, protocol = 'TCP') {
      const list = Array.isArray(recipients)
        ? recipients.filter((id) => id && id !== this.localId)
        : [];
      if (list.length === 0) return false;
      return this.sendToParent({
        cmd: 'MESSAGE',
        protocol: protocol === 'UDP' ? 'UDP' : 'TCP',
        to: list.join('|'),
        data: packet,
      });
    }

    createProfileIframe(type, id, styles = {}) {
      const base = this.isOfficialFree4Talk ? this.parentOrigin : 'https://www.free4talk.com';
      const params = new URLSearchParams({ type, id, ...styles });
      const iframe = document.createElement('iframe');
      iframe.src = `${base}/external-app-client.html?${params.toString()}`;
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      iframe.style.border = 'none';
      iframe.style.background = 'transparent';
      iframe.style.pointerEvents = 'none';
      return iframe;
    }

    onRelayMessage(fn) {
      this._onMessageHandlers.add(fn);
      return () => this._onMessageHandlers.delete(fn);
    }

    onOwnerChange(fn) {
      this._onOwnerHandlers.add(fn);
      return () => this._onOwnerHandlers.delete(fn);
    }

    onDisplayModeChange(fn) {
      this._onDisplayHandlers.add(fn);
      return () => this._onDisplayHandlers.delete(fn);
    }

    onPeersChange(fn) {
      this._onPeersHandlers.add(fn);
      return () => this._onPeersHandlers.delete(fn);
    }

    onParentConnect(fn) {
      this._onConnectHandlers.add(fn);
      return () => this._onConnectHandlers.delete(fn);
    }

    _emitOwner() {
      const info = { isOwner: this.isOwner, ownerId: this.ownerId };
      for (const fn of this._onOwnerHandlers) {
        try { fn(info); } catch (_) {}
      }
    }

    _emitDisplay() {
      const info = { mode: this.displayMode, minimized: this.isMinimized };
      for (const fn of this._onDisplayHandlers) {
        try { fn(info); } catch (_) {}
      }
    }

    _emitPeers() {
      for (const fn of this._onPeersHandlers) {
        try { fn(this.peers); } catch (_) {}
      }
    }

    _markConnected() {
      if (!this.parentConnected) {
        this.parentConnected = true;
        for (const fn of this._onConnectHandlers) {
          try { fn(); } catch (_) {}
        }
      }
    }

    _recomputeOwnership() {
      const merged = this.peers.map((p) => ({ ...p }));
      if (this.localId) {
        const idx = merged.findIndex((p) => p.id === this.localId);
        if (idx >= 0) {
          merged[idx].role = this.localRole || merged[idx].role;
        } else {
          merged.push({
            id: this.localId,
            clientId: this.localId,
            role: this.localRole || 'GUEST',
          });
        }
      }

      const explicitOwners = merged.filter((p) => p.role === 'OWNER');
      if (explicitOwners.length === 1) {
        this.ownerId = explicitOwners[0].id;
        this.isOwner = this.localId ? explicitOwners[0].id === this.localId : this.isOwner;
        return;
      }

      if (merged.length > 0) {
        const pool = explicitOwners.length > 1 ? explicitOwners : merged;
        const sorted = pool.slice().sort((a, b) => a.id.localeCompare(b.id));
        this.ownerId = sorted[0].id;
        if (this.localId) {
          this.isOwner = sorted[0].id === this.localId;
        }
        return;
      }

      if (this.localId) {
        this.isOwner = this.localRole === 'OWNER';
        this.ownerId = this.isOwner ? this.localId : this.ownerId;
      }
    }

    _isAllowedOrigin(origin) {
      if (!origin) return true;
      if (origin === global.location.origin) return true;
      if (isFree4TalkOrigin(origin)) return true;
      return this.parentOrigin !== '*' && origin === this.parentOrigin;
    }

    _handleWindowMessage(event) {
      if (this.inIframe && event.source !== global.parent) return;
      if (!this._isAllowedOrigin(event.origin)) return;

      // Dynamically lock parentOrigin from verified incoming Free4Talk event (even if referrer was stripped)
      if (isFree4TalkOrigin(event.origin)) {
        this.parentOrigin = event.origin;
        this.isOfficialFree4Talk = true;
      }

      const raw = event.data;
      if (!raw || typeof raw !== 'object') return;

      const cmd = String(raw.cmd || raw.type || '').toUpperCase();
      if (!cmd) return;

      if (cmd === 'ME' && raw.data && typeof raw.data === 'object') {
        this.localId = String(raw.data.id || '');
        this.localRole = String(raw.data.role || 'GUEST').toUpperCase();
        this.receivedMe = true;
        this._recomputeOwnership();
        this._emitOwner();
        if (this.receivedParticipants) {
          this.parentRelayEnabled = true;
          this._markConnected();
          this._emitPeers();
        }
        return;
      }

      if (cmd === 'PARTICIPANT_LIST' && Array.isArray(raw.data)) {
        const list = raw.data
          .map((p) => ({
            id: String(p.id || p.clientId || ''),
            clientId: String(p.id || p.clientId || ''),
            role: String(p.role || 'GUEST').toUpperCase(),
          }))
          .filter((p) => p.id);

        this.peers = list;
        this.receivedParticipants = true;

        // If PARTICIPANT_LIST explicitly designates an OWNER on self/peer, sync localRole too
        if (this.localId && list.some((p) => p.role === 'OWNER')) {
          const selfEntry = list.find((p) => p.id === this.localId);
          if (selfEntry) {
            this.localRole = selfEntry.role;
          } else {
            this.localRole = 'GUEST';
          }
        }
        this._recomputeOwnership();

        if (this.receivedMe) {
          this.parentRelayEnabled = true;
          this._markConnected();
        }
        this._emitOwner();
        this._emitPeers();
        return;
      }

      if (cmd === 'DISPLAY_MODE') {
        const modeVal = raw.data !== undefined ? raw.data : (raw.mode || raw.displayMode || 'NORMAL');
        const upper = String(modeVal).toUpperCase();
        this.displayMode = upper;
        this.isMinimized = upper === 'MINIMIZED' || upper === 'HIDDEN' || upper === 'COLLAPSED';
        this._emitDisplay();
        return;
      }

      if (cmd === 'READY') {
        this.parentRelayEnabled = true;
        this._markConnected();
        this._emitOwner();
        this._emitPeers();
        this._emitDisplay();
        return;
      }

      if (cmd === 'MESSAGE') {
        this.parentRelayEnabled = true;
        this._markConnected();
        const sender = raw.from ? String(raw.from) : null;
        const packet = raw.data !== undefined ? raw.data : raw.payload;
        for (const fn of this._onMessageHandlers) {
          try { fn(packet, sender); } catch (_) {}
        }
      }
    }
  }

  global.F4TBridge = new Free4TalkBridge();
})(window);
