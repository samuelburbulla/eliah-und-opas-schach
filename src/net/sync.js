import mqtt from 'mqtt';
import { isValidPiecesPayload } from '../game/state.js';

const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' }
];

const TOPIC_NAMESPACE = 'elias-opa-schach-sb26-v1';

function randomId(prefix = 'c') {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function sanitizeRoomCode(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 32);
  return cleaned || 'unser-tisch-7492';
}

export class RealtimeSync {
  constructor({ roomCode, role, callbacks = {} }) {
    this.roomCode = sanitizeRoomCode(roomCode);
    this.role = role || 'elias';
    this.clientId = randomId(this.role);
    this.callbacks = callbacks;

    this.baseTopic = `${TOPIC_NAMESPACE}/${this.roomCode}`;
    this.ntfyTopic = `eos_sb26_${this.roomCode.replace(/[^a-z0-9_]/g, '_')}`;

    this.clients = new Map(); // brokerId -> mqtt client
    this.connectedBrokers = new Set();
    this.ntfySocket = null;
    this.ntfyConnected = false;
    this.useNtfyMirror = false;

    this.peers = new Map(); // clientId -> { role, lastSeen }
    this.seenEventIds = new Set();
    this.latestState = null;

    this.heartbeatTimer = null;
    this.pruneTimer = null;
    this.fallbackTimer = null;
    this.destroyed = false;
  }

  start(initialState) {
    this.latestState = initialState;

    // Connect simultaneously to EMQX & HiveMQ over WSS for rock-solid redundancy
    for (const broker of MQTT_BROKERS) {
      this._connectMqttBroker(broker);
    }

    // Also keep a passive HTTPS/WSS port-443 listener on ntfy.sh in case a firewall blocks 8084/8884
    this._connectNtfy();

    // If neither MQTT broker connects within 4.5s, enable port-443 ntfy publishing automatically
    this.fallbackTimer = setTimeout(() => {
      if (!this.destroyed && this.connectedBrokers.size === 0) {
        this.useNtfyMirror = true;
        this._publishPresenceNtfy();
        this._emitStatus();
      }
    }, 4500);

    // Periodic presence heartbeat
    this.heartbeatTimer = setInterval(() => {
      if (this.destroyed) return;
      this._publishPresenceMqtt();
      if (this.useNtfyMirror) {
        this._publishPresenceNtfy();
      }
    }, 20000);

    // Prune stale peer presence entries
    this.pruneTimer = setInterval(() => {
      if (this.destroyed) return;
      const cutoff = Date.now() - 55000;
      let changed = false;
      for (const [id, info] of this.peers.entries()) {
        if (info.lastSeen < cutoff) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) this._emitPeers();
    }, 10000);

    this._onBeforeUnload = () => {
      this._clearPresence();
    };
    window.addEventListener('beforeunload', this._onBeforeUnload);
    window.addEventListener('pagehide', this._onBeforeUnload);

    this._emitStatus();
  }

  setRole(newRole) {
    if (this.role === newRole) return;
    this.role = newRole;
    this._publishPresenceMqtt();
    if (this.useNtfyMirror) this._publishPresenceNtfy();
  }

  _connectMqttBroker(broker) {
    const presenceTopic = `${this.baseTopic}/presence/${this.clientId}`;
    let client;
    try {
      client = mqtt.connect(broker.url, {
        clientId: `${this.clientId}_${broker.id}_${Math.floor(Math.random() * 999)}`,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 4000,
        keepalive: 30,
        will: {
          topic: presenceTopic,
          payload: '',
          qos: 0,
          retain: true
        }
      });
    } catch {
      return;
    }

    this.clients.set(broker.id, client);

    client.on('connect', () => {
      if (this.destroyed) return;
      this.connectedBrokers.add(broker.id);

      client.subscribe(
        [
          `${this.baseTopic}/state`,
          `${this.baseTopic}/drag`,
          `${this.baseTopic}/event`,
          `${this.baseTopic}/presence/+`
        ],
        { qos: 1 },
        () => {
          this._publishPresenceMqtt();
          // Ask any live peer for state if we still have rev 0
          if (!this.latestState || this.latestState.rev === 0) {
            this._publishMqttEvent({ type: 'sync_req' });
          }
        }
      );

      this._emitStatus();
    });

    client.on('message', (topic, payloadBuffer) => {
      if (this.destroyed) return;
      const raw = payloadBuffer.toString();

      if (topic.startsWith(`${this.baseTopic}/presence/`)) {
        const peerId = topic.slice(`${this.baseTopic}/presence/`.length);
        if (peerId === this.clientId) return;
        if (!raw) {
          if (this.peers.delete(peerId)) this._emitPeers();
          return;
        }
        try {
          const data = JSON.parse(raw);
          if (data && data.online && data.role) {
            // Ignore very old retained presence ghosts (> 90 seconds old)
            if (typeof data.ts === 'number' && Date.now() - data.ts > 90000) {
              return;
            }
            const isNew = !this.peers.has(peerId);
            this.peers.set(peerId, { role: data.role, lastSeen: Date.now() });
            this._emitPeers(isNew ? data.role : null);
          }
        } catch {
          // ignore malformed presence
        }
        return;
      }

      if (!raw) return;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (topic === `${this.baseTopic}/state`) {
        this._handleIncomingState(msg);
      } else if (topic === `${this.baseTopic}/drag`) {
        if (msg.sender !== this.clientId) {
          this.callbacks.onRemoteDrag?.(msg);
        }
      } else if (topic === `${this.baseTopic}/event`) {
        this._handleIncomingEvent(msg);
      }
    });

    client.on('close', () => {
      this.connectedBrokers.delete(broker.id);
      this._emitStatus();
    });

    client.on('offline', () => {
      this.connectedBrokers.delete(broker.id);
      this._emitStatus();
    });

    client.on('error', () => {
      // handled silently via reconnect & fallback
    });
  }

  _connectNtfy() {
    if (this.destroyed) return;
    try {
      const ws = new WebSocket(`wss://ntfy.sh/${this.ntfyTopic}/ws?since=latest`);
      this.ntfySocket = ws;

      ws.onopen = () => {
        if (this.destroyed) {
          ws.close();
          return;
        }
        this.ntfyConnected = true;
        this._emitStatus();
      };

      ws.onmessage = (event) => {
        if (this.destroyed) return;
        try {
          const wrapper = JSON.parse(event.data);
          if (wrapper.event !== 'message' || !wrapper.message) return;
          const payload = JSON.parse(wrapper.message);
          if (!payload || payload.sender === this.clientId) return;

          // A peer is speaking over ntfy (port 443 fallback) -> mirror replies over ntfy too!
          this.useNtfyMirror = true;

          if (payload.kind === 'state') {
            this._handleIncomingState(payload.data);
          } else if (payload.kind === 'event') {
            this._handleIncomingEvent(payload.data);
          } else if (payload.kind === 'presence') {
            const isNew = !this.peers.has(payload.sender);
            this.peers.set(payload.sender, { role: payload.role, lastSeen: Date.now() });
            this._emitPeers(isNew ? payload.role : null);
          }
        } catch {
          // ignore non-JSON messages
        }
      };

      ws.onclose = () => {
        this.ntfyConnected = false;
        this._emitStatus();
        if (!this.destroyed) {
          setTimeout(() => this._connectNtfy(), 6000);
        }
      };

      ws.onerror = () => {
        // silent reconnect via onclose
      };
    } catch {
      // ignore
    }
  }

  _sendNtfy(payload) {
    if (this.destroyed) return;
    fetch(`https://ntfy.sh/${this.ntfyTopic}`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }).catch(() => {});
  }

  _handleIncomingState(msg) {
    if (!msg || typeof msg.rev !== 'number' || !isValidPiecesPayload(msg.pieces)) return;
    if (msg.sender === this.clientId) return;

    const currentRev = this.latestState?.rev ?? -1;
    const currentTs = this.latestState?.ts ?? 0;

    const isNewer =
      msg.rev > currentRev || (msg.rev === currentRev && (msg.ts || 0) > currentTs);

    if (!isNewer) return;

    this.latestState = msg;
    this.callbacks.onRemoteState?.(msg);
  }

  _handleIncomingEvent(msg) {
    if (!msg || msg.sender === this.clientId) return;
    if (msg.eventId) {
      if (this.seenEventIds.has(msg.eventId)) return;
      this.seenEventIds.add(msg.eventId);
      if (this.seenEventIds.size > 200) {
        const first = this.seenEventIds.values().next().value;
        this.seenEventIds.delete(first);
      }
    }

    if (msg.type === 'wave') {
      this.callbacks.onWave?.(msg.role);
    } else if (msg.type === 'sync_req') {
      if (this.latestState && this.latestState.rev > 0) {
        this.publishState(this.latestState, { skipLocalUpdate: true });
      }
    }
  }

  publishState(stateObj, { skipLocalUpdate = false } = {}) {
    if (!skipLocalUpdate) {
      this.latestState = {
        ...stateObj,
        sender: this.clientId
      };
    }

    const payload = JSON.stringify({
      ...stateObj,
      sender: this.clientId
    });

    for (const client of this.clients.values()) {
      if (client.connected) {
        client.publish(`${this.baseTopic}/state`, payload, { qos: 1, retain: true });
      }
    }

    if (this.useNtfyMirror || this.connectedBrokers.size === 0) {
      this._sendNtfy({
        kind: 'state',
        sender: this.clientId,
        data: { ...stateObj, sender: this.clientId }
      });
    }
  }

  publishDrag(dragData) {
    // Live drag is ephemeral QoS 0 over MQTT only (never spams ntfy)
    const payload = JSON.stringify({
      ...dragData,
      sender: this.clientId,
      role: this.role
    });
    for (const client of this.clients.values()) {
      if (client.connected) {
        client.publish(`${this.baseTopic}/drag`, payload, { qos: 0, retain: false });
      }
    }
  }

  sendWave() {
    const evt = {
      type: 'wave',
      eventId: randomId('w'),
      sender: this.clientId,
      role: this.role,
      ts: Date.now()
    };
    this._publishMqttEvent(evt);
    if (this.useNtfyMirror || this.connectedBrokers.size === 0) {
      this._sendNtfy({ kind: 'event', sender: this.clientId, data: evt });
    }
  }

  _publishMqttEvent(evt) {
    const payload = JSON.stringify({
      ...evt,
      sender: this.clientId
    });
    for (const client of this.clients.values()) {
      if (client.connected) {
        client.publish(`${this.baseTopic}/event`, payload, { qos: 1, retain: false });
      }
    }
  }

  _publishPresenceMqtt() {
    const presenceTopic = `${this.baseTopic}/presence/${this.clientId}`;
    const payload = JSON.stringify({
      clientId: this.clientId,
      role: this.role,
      online: true,
      ts: Date.now()
    });
    for (const client of this.clients.values()) {
      if (client.connected) {
        client.publish(presenceTopic, payload, { qos: 0, retain: true });
      }
    }
  }

  _publishPresenceNtfy() {
    this._sendNtfy({
      kind: 'presence',
      sender: this.clientId,
      role: this.role,
      ts: Date.now()
    });
  }

  _clearPresence() {
    const presenceTopic = `${this.baseTopic}/presence/${this.clientId}`;
    for (const client of this.clients.values()) {
      if (client.connected) {
        client.publish(presenceTopic, '', { qos: 0, retain: true });
      }
    }
  }

  _emitStatus() {
    const connected = this.connectedBrokers.size > 0 || (this.useNtfyMirror && this.ntfyConnected);
    this.callbacks.onConnectionChange?.({
      connected,
      brokerCount: this.connectedBrokers.size,
      viaNtfy: this.connectedBrokers.size === 0 && this.ntfyConnected
    });
  }

  _emitPeers(newlyJoinedRole = null) {
    const list = Array.from(this.peers.values());
    this.callbacks.onPeersChange?.(list, newlyJoinedRole);
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.heartbeatTimer);
    clearInterval(this.pruneTimer);
    clearTimeout(this.fallbackTimer);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    window.removeEventListener('pagehide', this._onBeforeUnload);

    this._clearPresence();
    for (const client of this.clients.values()) {
      try { client.end(true); } catch {}
    }
    this.clients.clear();

    if (this.ntfySocket) {
      try { this.ntfySocket.close(); } catch {}
      this.ntfySocket = null;
    }
  }
}
