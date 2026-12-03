import mqtt from 'mqtt';
import { replayHistory } from '../game/state.js';

const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' }
];

const TOPIC_NAMESPACE = 'eliah-opa-schach-sb26-v2';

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
  return cleaned || 'eliah-opa-7492';
}

export class RealtimeSync {
  constructor({ roomCode, role, callbacks = {} }) {
    this.roomCode = sanitizeRoomCode(roomCode);
    this.role = role || 'eliah';
    this.clientId = randomId(this.role);
    this.callbacks = callbacks;

    this.baseTopic = `${TOPIC_NAMESPACE}/${this.roomCode}`;
    this.ntfyTopic = `eos2_sb26_${this.roomCode.replace(/[^a-z0-9_]/g, '_')}`;

    this.clients = new Map();
    this.connectedBrokers = new Set();
    this.ntfySocket = null;
    this.ntfyConnected = false;
    this.useNtfyMirror = false;

    this.latestState = null;
    this.fallbackTimer = null;
    this.destroyed = false;
  }

  start(initialState) {
    this.latestState = initialState;

    for (const broker of MQTT_BROKERS) {
      this._connectMqttBroker(broker);
    }

    this._connectNtfy();

    this.fallbackTimer = setTimeout(() => {
      if (!this.destroyed && this.connectedBrokers.size === 0) {
        this.useNtfyMirror = true;
      }
    }, 4500);
  }

  setRole(newRole) {
    this.role = newRole;
  }

  _connectMqttBroker(broker) {
    let client;
    try {
      client = mqtt.connect(broker.url, {
        clientId: `${this.clientId}_${broker.id}_${Math.floor(Math.random() * 999)}`,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 4000,
        keepalive: 30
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
          `${this.baseTopic}/event`
        ],
        { qos: 1 },
        () => {
          if (!this.latestState || this.latestState.rev === 0) {
            this._publishMqttEvent({ type: 'sync_req' });
          }
        }
      );
    });

    client.on('message', (topic, payloadBuffer) => {
      if (this.destroyed) return;
      const raw = payloadBuffer.toString();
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
    });

    client.on('offline', () => {
      this.connectedBrokers.delete(broker.id);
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
      };

      ws.onmessage = (event) => {
        if (this.destroyed) return;
        try {
          const wrapper = JSON.parse(event.data);
          if (wrapper.event !== 'message' || !wrapper.message) return;
          const payload = JSON.parse(wrapper.message);
          if (!payload || payload.sender === this.clientId) return;

          this.useNtfyMirror = true;

          if (payload.kind === 'state') {
            this._handleIncomingState(payload.data);
          } else if (payload.kind === 'event') {
            this._handleIncomingEvent(payload.data);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        this.ntfyConnected = false;
        if (!this.destroyed) {
          setTimeout(() => this._connectNtfy(), 6000);
        }
      };

      ws.onerror = () => {};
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
    if (!msg || typeof msg.rev !== 'number' || !Array.isArray(msg.history)) return;
    if (msg.sender === this.clientId) return;

    const currentRev = this.latestState?.rev ?? -1;
    const currentTs = this.latestState?.ts ?? 0;

    const isNewer =
      msg.rev > currentRev || (msg.rev === currentRev && (msg.ts || 0) > currentTs);
    if (!isNewer) return;

    // Validate that incoming history contains only legal moves
    const replayed = replayHistory(msg.history);
    if (!replayed.valid) return;

    this.latestState = msg;
    this.callbacks.onRemoteState?.(msg, replayed);
  }

  _handleIncomingEvent(msg) {
    if (!msg || msg.sender === this.clientId) return;
    if (msg.type === 'sync_req') {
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

  destroy() {
    this.destroyed = true;
    clearTimeout(this.fallbackTimer);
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
