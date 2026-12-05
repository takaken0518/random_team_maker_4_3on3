/**
 * mqtt-relay.js - 設定・アカウント不要の MQTT 3.1.1 over WebSocket (WSS) リレークライアント
 *
 * 特徴:
 * - 外部ライブラリ・サーバー設定不要（標準 WebSocket のみで動作）
 * - 別Wi-Fi・スマホ4G/5G回線・GitHub Pages 間でもリアルタイム同期＆Retainedメッセージで後発参加者に即時配信
 * - 複数の公開WSSブローカーへ冗長送信・並列購読し、片方が不調でも自動継続
 */

export const DEFAULT_RELAY_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081',
];

const MQTT_CONNECT_TIMEOUT_MS = 6500;
const MQTT_KEEPALIVE_SEC = 30;
const MQTT_PING_INTERVAL_MS = 20000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 8000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeRemainingLength(length) {
  const bytes = [];
  let len = length;
  do {
    let encoded = len % 128;
    len = Math.floor(len / 128);
    if (len > 0) encoded |= 0x80;
    bytes.push(encoded);
  } while (len > 0);
  return bytes;
}

function encodeUtf8StringField(str) {
  const utf8 = textEncoder.encode(String(str ?? ''));
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function concatUint8Arrays(...arrays) {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function buildMqttPacket(headerByte, body) {
  const remLen = encodeRemainingLength(body.length);
  const out = new Uint8Array(1 + remLen.length + body.length);
  out[0] = headerByte;
  out.set(remLen, 1);
  out.set(body, 1 + remLen.length);
  return out;
}

function buildConnectPacket(clientId) {
  const protoName = encodeUtf8StringField('MQTT');
  const vhTail = new Uint8Array([
    4, // MQTT 3.1.1
    0x02, // Clean Session
    (MQTT_KEEPALIVE_SEC >> 8) & 0xff,
    MQTT_KEEPALIVE_SEC & 0xff,
  ]);
  const clientField = encodeUtf8StringField(clientId);
  return buildMqttPacket(0x10, concatUint8Arrays(protoName, vhTail, clientField));
}

function buildPublishPacket(topic, payloadString, retain = true) {
  const topicField = encodeUtf8StringField(topic);
  const payloadBytes = textEncoder.encode(String(payloadString ?? ''));
  const header = 0x30 | (retain ? 0x01 : 0x00); // QoS 0
  return buildMqttPacket(header, concatUint8Arrays(topicField, payloadBytes));
}

function buildSubscribePacket(packetId, topic) {
  const idBytes = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicField = encodeUtf8StringField(topic);
  const qosByte = new Uint8Array([0x00]); // QoS 0
  return buildMqttPacket(0x82, concatUint8Arrays(idBytes, topicField, qosByte));
}

function buildPingReqPacket() {
  return new Uint8Array([0xc0, 0x00]);
}

function buildDisconnectPacket() {
  return new Uint8Array([0xe0, 0x00]);
}

function randomClientId() {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36).slice(-5);
  return `fof3on3_${ts}_${rand}`;
}

class MqttBrokerConnection {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.state = 'closed'; // 'closed' | 'connecting' | 'ready'
    this.rxBuffer = new Uint8Array(0);
    this.pingTimer = null;
    this.connectTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.packetIdSeq = 1;

    this.connectWaiters = []; // { resolve, reject }
    this.subscriptions = new Map(); // topic -> Set<{ onMessage, onSubAck }>
    this.pendingSubAcks = new Map(); // packetId -> topic
    this.pendingPublishes = new Map(); // topic -> { payload, retain, waiters }
  }

  hasActiveDemand() {
    return this.subscriptions.size > 0 || this.pendingPublishes.size > 0 || this.connectWaiters.length > 0;
  }

  nextPacketId() {
    this.packetIdSeq = (this.packetIdSeq % 65535) + 1;
    return this.packetIdSeq;
  }

  ensureConnected() {
    if (this.state === 'ready' && this.ws && this.ws.readyState === 1) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      this.connectWaiters.push({ resolve, reject });
      if (this.state === 'closed') {
        this.openSocket();
      }
    });
  }

  openSocket() {
    if (typeof WebSocket === 'undefined') {
      this.failConnectWaiters(new Error('WEBSOCKET_UNSUPPORTED'));
      return;
    }

    this.clearTimers();
    this.state = 'connecting';
    this.rxBuffer = new Uint8Array(0);

    let ws;
    try {
      ws = new WebSocket(this.url, 'mqtt');
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
    } catch (err) {
      this.state = 'closed';
      this.failConnectWaiters(err instanceof Error ? err : new Error(String(err)));
      this.scheduleReconnect();
      return;
    }

    this.connectTimer = setTimeout(() => {
      if (this.ws === ws && this.state === 'connecting') {
        try { ws.close(); } catch {}
        this.handleSocketClosed(new Error('MQTT_CONNECT_TIMEOUT'));
      }
    }, MQTT_CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws) return;
      try {
        ws.send(buildConnectPacket(randomClientId()));
      } catch (err) {
        this.handleSocketClosed(err);
      }
    };

    ws.onmessage = async (event) => {
      if (this.ws !== ws) return;
      let chunk;
      if (event.data instanceof ArrayBuffer) {
        chunk = new Uint8Array(event.data);
      } else if (ArrayBuffer.isView(event.data)) {
        chunk = new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength);
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        chunk = new Uint8Array(await event.data.arrayBuffer());
      } else {
        return;
      }

      this.rxBuffer = this.rxBuffer.length > 0 ? concatUint8Arrays(this.rxBuffer, chunk) : chunk;
      this.drainPackets();
    };

    ws.onerror = () => {
      // onclose が後続で呼ばれるが、一部ランタイムに備えて状態管理は onclose に集約
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.handleSocketClosed(new Error('MQTT_WS_CLOSED'));
    };
  }

  drainPackets() {
    while (this.rxBuffer.length >= 2) {
      const fixedHeader = this.rxBuffer[0];
      const packetType = (fixedHeader >> 4) & 0x0f;
      const flags = fixedHeader & 0x0f;

      let multiplier = 1;
      let remainingLength = 0;
      let idx = 1;
      let byte = 0;
      let incomplete = false;

      do {
        if (idx >= this.rxBuffer.length) {
          incomplete = true;
          break;
        }
        byte = this.rxBuffer[idx++];
        remainingLength += (byte & 127) * multiplier;
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128 * 128) {
          this.close(false);
          return;
        }
      } while ((byte & 128) !== 0);

      if (incomplete || this.rxBuffer.length < idx + remainingLength) {
        break;
      }

      const body = this.rxBuffer.subarray(idx, idx + remainingLength);
      this.rxBuffer = this.rxBuffer.subarray(idx + remainingLength);
      this.handlePacket(packetType, flags, body);
    }
  }

  handlePacket(packetType, flags, body) {
    // 2: CONNACK
    if (packetType === 2) {
      const returnCode = body.length >= 2 ? body[1] : 255;
      if (returnCode !== 0) {
        this.handleSocketClosed(new Error(`MQTT_CONNACK_${returnCode}`));
        return;
      }
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.state = 'ready';
      this.reconnectAttempt = 0;
      this.startPingLoop();
      this.resolveConnectWaiters();
      this.resubscribeAll();
      this.flushPendingPublishes();
      return;
    }

    // 3: PUBLISH
    if (packetType === 3) {
      if (body.length < 2) return;
      const qos = (flags >> 1) & 0x03;
      const retain = (flags & 0x01) === 0x01;
      const topicLen = (body[0] << 8) | body[1];
      let pos = 2 + topicLen;
      if (pos > body.length) return;
      const topic = textDecoder.decode(body.subarray(2, pos));
      if (qos > 0) pos += 2; // Packet Identifier
      if (pos > body.length) return;
      const payloadText = textDecoder.decode(body.subarray(pos));

      const listeners = this.subscriptions.get(topic);
      if (listeners) {
        for (const entry of listeners) {
          try {
            entry.onMessage(payloadText, { brokerUrl: this.url, retain });
          } catch (err) {
            console.error('MQTT onMessage listener error:', err);
          }
        }
      }
      return;
    }

    // 9: SUBACK
    if (packetType === 9) {
      if (body.length < 2) return;
      const packetId = (body[0] << 8) | body[1];
      const topic = this.pendingSubAcks.get(packetId);
      this.pendingSubAcks.delete(packetId);
      if (topic) {
        const listeners = this.subscriptions.get(topic);
        if (listeners) {
          for (const entry of listeners) {
            if (entry.onSubAck) {
              try {
                entry.onSubAck(this.url);
              } catch {}
            }
          }
        }
      }
      return;
    }

    // 13: PINGRESP -> no-op
  }

  startPingLoop() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.state === 'ready' && this.ws && this.ws.readyState === 1) {
        try {
          this.ws.send(buildPingReqPacket());
        } catch {
          this.handleSocketClosed(new Error('MQTT_PING_FAILED'));
        }
      }
    }, MQTT_PING_INTERVAL_MS);
  }

  sendSubscribe(topic) {
    if (this.state !== 'ready' || !this.ws || this.ws.readyState !== 1) return;
    const pid = this.nextPacketId();
    this.pendingSubAcks.set(pid, topic);
    try {
      this.ws.send(buildSubscribePacket(pid, topic));
    } catch {
      this.pendingSubAcks.delete(pid);
    }
  }

  resubscribeAll() {
    for (const topic of this.subscriptions.keys()) {
      this.sendSubscribe(topic);
    }
  }

  flushPendingPublishes() {
    if (this.state !== 'ready' || !this.ws || this.ws.readyState !== 1) return;
    for (const [topic, item] of this.pendingPublishes.entries()) {
      try {
        this.ws.send(buildPublishPacket(topic, item.payload, item.retain));
        this.pendingPublishes.delete(topic);
        for (const w of item.waiters) w.resolve(this.url);
      } catch (err) {
        this.pendingPublishes.delete(topic);
        for (const w of item.waiters) w.reject(err);
      }
    }
  }

  resolveConnectWaiters() {
    const waiters = this.connectWaiters.splice(0);
    for (const w of waiters) w.resolve();
  }

  failConnectWaiters(err) {
    const waiters = this.connectWaiters.splice(0);
    for (const w of waiters) w.reject(err);
  }

  handleSocketClosed(err) {
    this.clearTimers();
    this.ws = null;
    this.state = 'closed';
    this.pendingSubAcks.clear();
    this.failConnectWaiters(err || new Error('MQTT_DISCONNECTED'));

    if (this.hasActiveDemand()) {
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer || !this.hasActiveDemand()) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * (2 ** this.reconnectAttempt));
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 5);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.hasActiveDemand() && this.state === 'closed') {
        this.openSocket();
      }
    }, delay);
  }

  clearTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  publish(topic, payloadString, retain = true) {
    if (this.state === 'ready' && this.ws && this.ws.readyState === 1) {
      try {
        this.ws.send(buildPublishPacket(topic, payloadString, retain));
        return Promise.resolve(this.url);
      } catch (err) {
        // 切断直前の送信失敗なら再接続待ちキューに載せる
        this.handleSocketClosed(err);
      }
    }

    return new Promise((resolve, reject) => {
      const existing = this.pendingPublishes.get(topic);
      if (existing) {
        // 同一トピックへの待機中書き込みは最新ペイロードで上書きし、古い待機者も完了させる
        existing.payload = payloadString;
        existing.retain = retain;
        existing.waiters.push({ resolve, reject });
      } else {
        this.pendingPublishes.set(topic, {
          payload: payloadString,
          retain,
          waiters: [{ resolve, reject }],
        });
      }

      if (this.state === 'closed') {
        this.openSocket();
      }
    });
  }

  subscribe(topic, onMessage, onSubAck) {
    let set = this.subscriptions.get(topic);
    const isNewTopic = !set;
    if (!set) {
      set = new Set();
      this.subscriptions.set(topic, set);
    }
    const entry = { onMessage, onSubAck };
    set.add(entry);

    if (this.state === 'ready' && this.ws && this.ws.readyState === 1) {
      if (isNewTopic) {
        this.sendSubscribe(topic);
      } else if (onSubAck) {
        // 既に同一トピックを購読中なら即通知
        onSubAck(this.url);
      }
    } else if (this.state === 'closed') {
      this.openSocket();
    }

    return () => {
      const current = this.subscriptions.get(topic);
      if (!current) return;
      current.delete(entry);
      if (current.size === 0) {
        this.subscriptions.delete(topic);
      }
      if (!this.hasActiveDemand()) {
        this.close(false);
      }
    };
  }

  close(rejectPending = true) {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.state = 'closed';
    this.rxBuffer = new Uint8Array(0);
    this.pendingSubAcks.clear();

    if (ws) {
      try {
        if (ws.readyState === 1) {
          ws.send(buildDisconnectPacket());
        }
        ws.close();
      } catch {}
    }

    if (rejectPending) {
      this.failConnectWaiters(new Error('MQTT_CONNECTION_CLOSED'));
      for (const item of this.pendingPublishes.values()) {
        for (const w of item.waiters) w.reject(new Error('MQTT_CONNECTION_CLOSED'));
      }
      this.pendingPublishes.clear();
    }
  }
}

const brokerPool = new Map();

function getBrokerClient(url) {
  let client = brokerPool.get(url);
  if (!client) {
    client = new MqttBrokerConnection(url);
    brokerPool.set(url, client);
  }
  return client;
}

/**
 * 冗長ブローカーへ Retained メッセージを送信する（最低1ブローカーへの送信完了で解決）
 */
export async function publishRelayTopic(topic, payloadString, {
  retain = true,
  timeoutMs = 6500,
  brokers = DEFAULT_RELAY_BROKERS,
} = {}) {
  const urls = Array.isArray(brokers) && brokers.length > 0 ? brokers : DEFAULT_RELAY_BROKERS;

  return new Promise((resolve, reject) => {
    let settled = false;
    let failureCount = 0;
    let lastErr = null;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(lastErr || new Error('リレーサーバーへの送信がタイムアウトしました。通信環境をご確認ください。'));
      }
    }, timeoutMs);

    for (const url of urls) {
      const client = getBrokerClient(url);
      client.publish(topic, payloadString, retain)
        .then((brokerUrl) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ brokerUrl });
          }
        })
        .catch((err) => {
          lastErr = err;
          failureCount++;
          if (!settled && failureCount >= urls.length) {
            settled = true;
            clearTimeout(timer);
            reject(lastErr || new Error('すべてのリレーサーバーへの接続に失敗しました。'));
          }
        });
    }
  });
}

/**
 * 冗長ブローカーから指定トピックを並列購読する
 * @returns {() => void} 購読解除関数
 */
export function subscribeRelayTopic(topic, {
  onMessage,
  onConnect,
  onNotFound,
  onError,
  notFoundTimeoutMs = 4500,
  brokers = DEFAULT_RELAY_BROKERS,
} = {}) {
  const urls = Array.isArray(brokers) && brokers.length > 0 ? brokers : DEFAULT_RELAY_BROKERS;
  let closed = false;
  let receivedNonEmpty = false;
  let ackCount = 0;
  let notFoundTimer = null;
  let notFoundFired = false;

  const scheduleNotFoundCheck = () => {
    if (receivedNonEmpty || notFoundFired || notFoundTimer || !onNotFound) return;
    notFoundTimer = setTimeout(() => {
      notFoundTimer = null;
      if (!closed && !receivedNonEmpty && !notFoundFired) {
        notFoundFired = true;
        onNotFound();
      }
    }, notFoundTimeoutMs);
  };

  // 全ブローカーへの接続がタイムアウト以内に1台も成立しなかった場合のフォールバック
  const connectFailTimer = setTimeout(() => {
    if (!closed && ackCount === 0 && !receivedNonEmpty) {
      if (onError) {
        onError('リレーサーバーに接続できませんでした。ネットワーク接続をご確認ください。');
      }
    }
  }, MQTT_CONNECT_TIMEOUT_MS + 1000);

  const unsubs = urls.map((url) => {
    const client = getBrokerClient(url);
    return client.subscribe(
      topic,
      (payloadText, meta) => {
        if (closed) return;
        if (payloadText) {
          receivedNonEmpty = true;
          if (notFoundTimer) {
            clearTimeout(notFoundTimer);
            notFoundTimer = null;
          }
          clearTimeout(connectFailTimer);
        }
        if (onMessage) onMessage(payloadText, meta);
      },
      (brokerUrl) => {
        if (closed) return;
        ackCount++;
        clearTimeout(connectFailTimer);
        if (onConnect) onConnect(brokerUrl);
        scheduleNotFoundCheck();
      }
    );
  });

  return () => {
    closed = true;
    clearTimeout(connectFailTimer);
    if (notFoundTimer) {
      clearTimeout(notFoundTimer);
      notFoundTimer = null;
    }
    for (const unsub of unsubs) {
      try { unsub(); } catch {}
    }
  };
}

/**
 * すべてのリレー接続を明示的に切断する（テスト終了・離脱時用）
 */
export function closeAllRelayConnections() {
  for (const client of brokerPool.values()) {
    client.close(true);
  }
  brokerPool.clear();
}
