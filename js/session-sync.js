/**
 * session-sync.js - セッション共有・リアルタイム同期（標準リレー / オプションFirebase対応）
 *
 * - 設定・アカウント不要の標準クラウド中継（MQTT over WSS）により、別Wi-Fiやスマホ4G/5G越しでも即座に共有可能
 * - Firebase 設定がある場合は Firebase Realtime Database バックエンドも利用可能
 * - 同一URL (?session=<id>) で複数人がチーム振り分け・トーナメント進行・表示タブをライブ閲覧可能
 * - 閲覧用URL (?session=<id>) と運営用URL (?session=<id>&edit=<key>) を分離
 * - URLバーの &edit=<key> は読み込み直後に localStorage へ退避して URL から自動消去（配信映り込み防止）
 */

import {
  getFirebaseConfig,
  isFirebaseConfigured,
  encodeDbParam,
  isLocalOrPrivateHost,
  resolvePublicBaseUrl,
} from './firebase-config.js';
import {
  publishRelayTopic,
  subscribeRelayTopic,
} from './mqtt-relay.js';
import { normalizeState } from './state.js';

export const SESSION_KEYS_STORAGE = 'smash_3on3_session_keys_v1';
export const RECENT_SESSIONS_STORAGE = 'smash_3on3_recent_sessions_v1';

const FIREBASE_SDK_VERSION = '11.6.0';
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{4,48}$/;
const SESSION_ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const EDIT_KEY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const RELAY_TOPIC_PREFIX = 'fof-smash-3on3/v1/sessions';
const MAX_HISTORY_CLOUD = 30;
const MAX_RECENT_SESSIONS = 15;
const PUSH_DEBOUNCE_MS = 250;

function getRelayTopic(sessionId) {
  return `${RELAY_TOPIC_PREFIX}/${sessionId}/public`;
}

/**
 * 純JS SHA-256 フォールバック（非HTTPSのLAN IP等で crypto.subtle が使えない環境向け）
 */
function sha256FallbackHex(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  const words = [];
  for (let i = 0; i < bytes.length; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | (bytes[i] << (24 - (i % 4) * 8));
  }
  const bitLen = bytes.length * 8;
  words[bitLen >> 5] = (words[bitLen >> 5] || 0) | (0x80 << (24 - (bitLen % 32)));
  words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  const W = new Array(64);

  for (let i = 0; i < words.length; i += 16) {
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      if (t < 16) {
        W[t] = words[i + t] || 0;
      } else {
        const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
        const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;

      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }

  return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(str) {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : null;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(String(str ?? '')));
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // フォールバックへ
    }
  }
  return sha256FallbackHex(str);
}

async function computeEditKeyHash(sessionId, editKey) {
  return sha256Hex(`fof-3on3:${sessionId}:${editKey}`);
}

let sdkPromise = null;

async function loadFirebaseSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-database.js`),
    ]).then(([appMod, dbMod]) => ({ appMod, dbMod }));
  }
  return sdkPromise;
}

function randomString(length, alphabet) {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  const bytes = new Uint8Array(length);
  if (cryptoObj && cryptoObj.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/**
 * セッションIDの妥当性検証
 * @param {string} id
 */
export function isValidSessionId(id) {
  return typeof id === 'string' && SESSION_ID_REGEX.test(id);
}

/**
 * ランダムなセッションID（12文字）を生成
 */
export function generateSessionId() {
  return randomString(12, SESSION_ID_CHARS);
}

/**
 * ランダムな編集キー（16文字）を生成
 */
export function generateEditKey() {
  return randomString(16, EDIT_KEY_CHARS);
}

/**
 * 入力文字列（フルURLまたは生のセッションID）から { sessionId, editKey } を抽出
 * @param {string} input
 */
export function parseSessionInput(input) {
  if (typeof input !== 'string') return { sessionId: null, editKey: null };
  const trimmed = input.trim();
  if (!trimmed) return { sessionId: null, editKey: null };

  if (isValidSessionId(trimmed)) {
    return { sessionId: trimmed, editKey: null };
  }

  try {
    const url = new URL(trimmed, 'https://placeholder.local');
    const s = url.searchParams.get('session');
    const e = url.searchParams.get('edit');
    if (s && isValidSessionId(s.trim())) {
      return {
        sessionId: s.trim(),
        editKey: e && e.trim().length >= 8 ? e.trim() : null,
      };
    }
  } catch {
    // 無視
  }

  return { sessionId: null, editKey: null };
}

/**
 * クラウド保存用に状態を正規化・軽量化（RTDBの空配列・null欠落対策は stateJson 文字列化で対応）
 * @param {any} state
 */
export function sanitizeStateForCloud(state) {
  const clean = normalizeState(JSON.parse(JSON.stringify(state || {})));
  clean.isSpinning = false;
  if (Array.isArray(clean.history) && clean.history.length > MAX_HISTORY_CLOUD) {
    clean.history = clean.history.slice(-MAX_HISTORY_CLOUD);
  }
  return clean;
}

/**
 * 閲覧用・運営用・OBS用の各種URLを組み立てる
 * ローカル環境 (localhost 等) から共有する場合は既定で公開URL（別Wi-Fi・スマホ4G/5G対応）を使用する
 * @param {string} baseHref
 * @param {string} sessionId
 * @param {string|null} editKey
 * @param {{ usePublicBase?: boolean }} [options]
 */
export function buildSessionUrls(baseHref, sessionId, editKey = null, { usePublicBase = true } = {}) {
  const isLocalHost = isLocalOrPrivateHost(baseHref);
  const resolvedBaseHref = usePublicBase ? resolvePublicBaseUrl(baseHref) : baseHref;
  const base = new URL(resolvedBaseHref);
  // bracket.html / team.html / view.html から呼ばれた場合でも基準URLをルートindexに揃える
  const mainUrl = new URL(base.toString());
  if (/\/(bracket|team|view)\.html$/i.test(mainUrl.pathname)) {
    mainUrl.pathname = mainUrl.pathname.replace(/\/(bracket|team|view)\.html$/i, '/index.html');
  }
  mainUrl.search = '';
  mainUrl.hash = '';

  const fb = getFirebaseConfig();
  const dbParam = (fb.source === 'localStorage' || fb.source === 'url') && fb.config?.databaseURL
    ? encodeDbParam(fb.config.databaseURL)
    : '';

  const indexView = new URL(mainUrl.toString());
  indexView.searchParams.set('session', sessionId);
  if (dbParam) indexView.searchParams.set('db', dbParam);
  const indexViewUrl = indexView.toString();

  const participantView = new URL('view.html', mainUrl);
  participantView.search = '';
  participantView.searchParams.set('session', sessionId);
  if (dbParam) participantView.searchParams.set('db', dbParam);
  const viewUrl = participantView.toString();

  const localBase = new URL(baseHref);
  const localParticipant = new URL('view.html', localBase);
  localParticipant.search = '';
  localParticipant.searchParams.set('session', sessionId);
  if (dbParam) localParticipant.searchParams.set('db', dbParam);
  const localParticipantViewUrl = localParticipant.toString();

  let editUrl = null;
  if (editKey) {
    const edit = new URL(mainUrl.toString());
    edit.searchParams.set('session', sessionId);
    edit.searchParams.set('edit', editKey);
    if (dbParam) edit.searchParams.set('db', dbParam);
    editUrl = edit.toString();
  }

  const obsBracket = new URL('bracket.html', mainUrl);
  obsBracket.search = '';
  obsBracket.searchParams.set('session', sessionId);
  obsBracket.searchParams.set('hud', '0');
  if (dbParam) obsBracket.searchParams.set('db', dbParam);

  const obsTeam = new URL('team.html', mainUrl);
  obsTeam.search = '';
  obsTeam.searchParams.set('session', sessionId);
  obsTeam.searchParams.set('team', 'A');
  obsTeam.searchParams.set('hud', '0');
  if (dbParam) obsTeam.searchParams.set('db', dbParam);

  return {
    viewUrl,
    participantViewUrl: viewUrl,
    localParticipantViewUrl,
    isLocalHost,
    indexViewUrl,
    editUrl,
    obsBracketUrl: obsBracket.toString(),
    obsTeamUrl: obsTeam.toString(),
  };
}

function readJsonStorage(key, fallback) {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 無視
  }
}

export function getSavedSessionEditKey(sessionId) {
  if (!sessionId) return null;
  const map = readJsonStorage(SESSION_KEYS_STORAGE, {});
  return map[sessionId]?.editKey || null;
}

export function saveSessionEditKey(sessionId, editKey, title = '') {
  if (!sessionId || !editKey) return;
  const map = readJsonStorage(SESSION_KEYS_STORAGE, {});
  map[sessionId] = {
    editKey,
    title: title || map[sessionId]?.title || '',
    updatedAt: Date.now(),
  };
  writeJsonStorage(SESSION_KEYS_STORAGE, map);
}

export function removeSessionEditKey(sessionId) {
  if (!sessionId) return;
  const map = readJsonStorage(SESSION_KEYS_STORAGE, {});
  if (map[sessionId]) {
    delete map[sessionId];
    writeJsonStorage(SESSION_KEYS_STORAGE, map);
  }
}

export function getRecentSessions() {
  const list = readJsonStorage(RECENT_SESSIONS_STORAGE, []);
  return Array.isArray(list) ? list : [];
}

function recordRecentSession({ sessionId, title, hasEditKey }) {
  if (!sessionId) return;
  const list = getRecentSessions().filter(item => item && item.sessionId !== sessionId);
  list.unshift({
    sessionId,
    title: title || sessionId,
    hasEditKey: Boolean(hasEditKey),
    updatedAt: Date.now(),
  });
  writeJsonStorage(RECENT_SESSIONS_STORAGE, list.slice(0, MAX_RECENT_SESSIONS));
}

export function removeRecentSession(sessionId) {
  const list = getRecentSessions().filter(item => item && item.sessionId !== sessionId);
  writeJsonStorage(RECENT_SESSIONS_STORAGE, list);
}

class SessionSyncManager {
  constructor() {
    this.status = 'local'; // 'local' | 'connecting' | 'synced' | 'saving' | 'error'
    this.mode = 'local';   // 'local' | 'organizer' | 'viewer'
    this.sessionId = null;
    this.title = '';
    this.editKey = null;
    this.expectedEditKeyHash = null;
    this.lockedKeyHash = null;
    this.lastSyncedAt = null;
    this.errorMessage = null;

    this.statusListeners = new Set();
    this.db = null;
    this.dbMod = null;
    this.unsubscribeDb = null;
    this.pushTimer = null;
    this.pendingState = null;
    this.lastWriteId = null;
    this.lastAppliedWriteId = null;
    this.ownWriteIds = new Set();
    this.lastSentJson = null;
    this.lastSentTitle = null;
    this.isFirstSnapshot = true;

    this.storeRef = null;
    this.onRemoteStateCb = null;
    this.onPermissionDeniedCb = null;
    this.unloadHooked = false;
  }

  getBackend() {
    return isFirebaseConfigured() ? 'firebase' : 'relay';
  }

  canEdit() {
    return this.mode !== 'viewer';
  }

  isOnlineSession() {
    return Boolean(this.sessionId);
  }

  getInfo() {
    return {
      status: this.status,
      mode: this.mode,
      sessionId: this.sessionId,
      title: this.title,
      editKey: this.editKey,
      lastSyncedAt: this.lastSyncedAt,
      errorMessage: this.errorMessage,
      configured: isFirebaseConfigured(),
      backend: this.getBackend(),
    };
  }

  subscribeStatus(fn) {
    this.statusListeners.add(fn);
    fn(this.getInfo());
    return () => this.statusListeners.delete(fn);
  }

  notifyStatus() {
    const info = this.getInfo();
    for (const fn of this.statusListeners) {
      fn(info);
    }
  }

  ensureUnloadHook() {
    if (this.unloadHooked || typeof window === 'undefined') return;
    this.unloadHooked = true;
    const flush = () => {
      if (this.pushTimer && this.pendingState) {
        clearTimeout(this.pushTimer);
        this.pushTimer = null;
        void this.pushNow(this.pendingState);
      }
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  async ensureFirebaseDb() {
    const { config } = getFirebaseConfig();
    if (!config) {
      throw new Error('FIREBASE_UNCONFIGURED');
    }
    const { appMod, dbMod } = await loadFirebaseSdk();
    const appName = `smash-3on3-${config.databaseURL}`;
    const existing = appMod.getApps().find(a => a.name === appName);
    const app = existing || appMod.initializeApp(config, appName);
    this.db = dbMod.getDatabase(app, config.databaseURL);
    this.dbMod = dbMod;
    return { db: this.db, dbMod };
  }

  /**
   * ページ初期化時に URL パラメータを確認し、セッションが指定されていれば接続する
   */
  async init({ store, onRemoteState, onPermissionDenied } = {}) {
    this.storeRef = store || this.storeRef;
    this.onRemoteStateCb = onRemoteState || this.onRemoteStateCb;
    this.onPermissionDeniedCb = onPermissionDenied || this.onPermissionDeniedCb;
    this.ensureUnloadHook();

    if (typeof window === 'undefined') return { active: false };

    const url = new URL(window.location.href);
    const sessionParam = url.searchParams.get('session')?.trim() || '';
    const editParam = url.searchParams.get('edit')?.trim() || '';

    if (!sessionParam) {
      this.mode = 'local';
      this.status = 'local';
      this.sessionId = null;
      this.editKey = null;
      this.notifyStatus();
      return { active: false };
    }

    if (!isValidSessionId(sessionParam)) {
      this.sessionId = sessionParam;
      this.mode = 'viewer';
      this.status = 'error';
      this.errorMessage = '無効なセッションID形式です。URLをご確認ください。';
      this.notifyStatus();
      return { active: true, error: this.errorMessage };
    }

    // ローカル保存を上書きしないよう、先にセッションキャッシュコンテキストへ切り替え
    if (this.storeRef) {
      this.storeRef.setSessionContext(sessionParam);
    }

    // URL の &edit=... は即座に localStorage へ退避し、ブラウザのURLバーから消去（配信映り込み対策）
    if (editParam) {
      if (editParam.length >= 8) {
        saveSessionEditKey(sessionParam, editParam);
      }
      url.searchParams.delete('edit');
      window.history.replaceState(null, '', url.toString());
    }

    this.sessionId = sessionParam;
    const savedKey = getSavedSessionEditKey(sessionParam);
    this.editKey = savedKey || null;
    this.lockedKeyHash = null;
    this.expectedEditKeyHash = this.editKey ? await computeEditKeyHash(sessionParam, this.editKey) : null;
    this.mode = this.editKey ? 'organizer' : 'viewer';
    this.errorMessage = null;

    await this.attachListener(sessionParam);
    return { active: true };
  }

  applyIncomingPublicPayload(sessionId, val, { checkKeyHash = false } = {}) {
    if (!val || typeof val !== 'object') return;

    if (checkKeyHash) {
      const incomingHash = typeof val.keyHash === 'string' && val.keyHash ? val.keyHash : null;
      if (!this.lockedKeyHash && incomingHash) {
        this.lockedKeyHash = incomingHash;
      }
      if (this.lockedKeyHash && incomingHash && incomingHash !== this.lockedKeyHash) {
        return;
      }
      if (
        this.mode === 'organizer'
        && this.lockedKeyHash
        && this.expectedEditKeyHash
        && this.expectedEditKeyHash !== this.lockedKeyHash
      ) {
        removeSessionEditKey(sessionId);
        this.editKey = null;
        this.expectedEditKeyHash = null;
        this.mode = 'viewer';
        this.errorMessage = '編集キーが一致しないため閲覧専用モードに切り替えました。';
        this.notifyStatus();
        if (this.onPermissionDeniedCb) this.onPermissionDeniedCb();
      }
    }

    // 冗長ブローカー等からの同一・過去メッセージ重複適用を防止
    if (val.writeId && val.writeId === this.lastAppliedWriteId) {
      if (this.status !== 'synced') {
        this.status = 'synced';
        this.notifyStatus();
      }
      return;
    }
    if (
      this.lastAppliedWriteId !== null
      && typeof val.updatedAt === 'number'
      && typeof this.lastSyncedAt === 'number'
      && val.updatedAt < this.lastSyncedAt
    ) {
      return;
    }

    this.lastWriteId = val.writeId || null;
    if (val.writeId) this.lastAppliedWriteId = val.writeId;
    this.title = typeof val.title === 'string' ? val.title : '';
    this.lastSyncedAt = val.updatedAt || Date.now();
    this.errorMessage = null;

    recordRecentSession({
      sessionId,
      title: this.title || sessionId,
      hasEditKey: this.mode === 'organizer',
    });

    const isInitial = this.isFirstSnapshot;
    this.isFirstSnapshot = false;

    // 自分が送信した直後のエコーバックなら再描画ループをスキップ
    if (!isInitial && val.writeId && this.ownWriteIds.has(val.writeId)) {
      this.ownWriteIds.delete(val.writeId);
      this.status = 'synced';
      this.notifyStatus();
      return;
    }

    let parsedState = null;
    try {
      if (typeof val.stateJson === 'string') {
        parsedState = normalizeState(JSON.parse(val.stateJson));
      } else if (val.state && typeof val.state === 'object') {
        parsedState = normalizeState(val.state);
      }
    } catch (e) {
      console.error('Session JSON parse error:', e);
      this.status = 'error';
      this.errorMessage = 'セッションデータの読み込みに失敗しました。';
      this.notifyStatus();
      return;
    }

    if (parsedState) {
      this.lastSentJson = JSON.stringify(sanitizeStateForCloud(parsedState));
      this.lastSentTitle = this.title;
      if (this.storeRef) {
        this.storeRef.applyRemoteState(parsedState);
      }
      if (this.onRemoteStateCb) {
        this.onRemoteStateCb(parsedState, {
          isInitial,
          title: this.title,
          activeView: parsedState.activeView,
        });
      }
    }

    this.status = 'synced';
    this.notifyStatus();
  }

  async attachListener(sessionId) {
    this.detachListener();
    this.status = 'connecting';
    this.errorMessage = null;
    this.isFirstSnapshot = true;
    this.notifyStatus();

    if (this.getBackend() === 'relay') {
      const topic = getRelayTopic(sessionId);
      this.unsubscribeDb = subscribeRelayTopic(topic, {
        onConnect: () => {
          if (this.status === 'connecting' && this.lastAppliedWriteId) {
            this.status = 'synced';
            this.errorMessage = null;
            this.notifyStatus();
          }
        },
        onMessage: (payloadText) => {
          if (!payloadText) return;
          try {
            const val = JSON.parse(payloadText);
            this.applyIncomingPublicPayload(sessionId, val, { checkKeyHash: true });
          } catch (e) {
            console.error('Relay JSON parse error:', e);
          }
        },
        onNotFound: () => {
          if (!this.isFirstSnapshot || this.lastAppliedWriteId) return;
          this.status = 'error';
          this.errorMessage = '指定されたセッションが見つかりません。URLをご確認ください。';
          this.notifyStatus();
        },
        onError: (msg) => {
          this.status = 'error';
          this.errorMessage = msg || 'リレーサーバーとの接続に失敗しました。';
          this.notifyStatus();
        },
      });
      return;
    }

    try {
      const { db, dbMod } = await this.ensureFirebaseDb();
      const publicRef = dbMod.ref(db, `sessions/${sessionId}/public`);

      this.unsubscribeDb = dbMod.onValue(
        publicRef,
        (snapshot) => {
          if (!snapshot.exists()) {
            this.status = 'error';
            this.errorMessage = '指定されたセッションが見つかりません。URLをご確認ください。';
            this.notifyStatus();
            return;
          }
          const val = snapshot.val() || {};
          this.applyIncomingPublicPayload(sessionId, val, { checkKeyHash: false });
        },
        (err) => {
          console.error('Firebase onValue error:', err);
          this.status = 'error';
          this.errorMessage = `同期接続エラー: ${err?.message || 'データベースにアクセスできません'}`;
          this.notifyStatus();
        }
      );
    } catch (err) {
      console.error('Firebase init error:', err);
      this.status = 'error';
      this.errorMessage = `Firebase 接続に失敗しました: ${err?.message || err}`;
      this.notifyStatus();
    }
  }

  detachListener() {
    if (this.unsubscribeDb) {
      try {
        this.unsubscribeDb();
      } catch {
        // 無視
      }
      this.unsubscribeDb = null;
    }
  }

  /**
   * 現在の状態から新しい共有セッションを作成する
   */
  async createSession({ title = '', customEditKey = '', initialState, store }) {
    const trimmedKey = String(customEditKey ?? '').trim();
    if (trimmedKey && trimmedKey.length < 8) {
      return { ok: false, message: '編集キーは8文字以上で入力してください（空欄で自動生成）。' };
    }

    const editKey = trimmedKey || generateEditKey();
    const sessionId = generateSessionId();
    const cleanTitle = String(title ?? '').trim() || `大会セッション ${new Date().toLocaleDateString('ja-JP')}`;
    const writeId = generateEditKey();
    const targetStore = store || this.storeRef;
    const sanitized = sanitizeStateForCloud(initialState || targetStore?.getState());
    const stateJson = JSON.stringify(sanitized);
    const now = Date.now();
    const backend = this.getBackend();

    this.status = 'saving';
    this.notifyStatus();

    try {
      this.ownWriteIds.add(writeId);
      const publicPayload = {
        schemaVersion: 1,
        writeId,
        title: cleanTitle,
        activeView: sanitized.activeView,
        updatedAt: now,
        stateJson,
      };

      if (backend === 'relay') {
        const keyHash = await computeEditKeyHash(sessionId, editKey);
        publicPayload.keyHash = keyHash;
        await publishRelayTopic(getRelayTopic(sessionId), JSON.stringify(publicPayload), { retain: true });
        this.lockedKeyHash = keyHash;
        this.expectedEditKeyHash = keyHash;
      } else {
        const { db, dbMod } = await this.ensureFirebaseDb();
        const sessionRef = dbMod.ref(db, `sessions/${sessionId}`);
        await dbMod.update(sessionRef, {
          public: publicPayload,
          'secret/key': editKey,
        });
        this.lockedKeyHash = null;
        this.expectedEditKeyHash = null;
      }

      this.sessionId = sessionId;
      this.editKey = editKey;
      this.mode = 'organizer';
      this.title = cleanTitle;
      this.lastWriteId = writeId;
      this.lastAppliedWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = cleanTitle;
      this.lastSyncedAt = now;
      this.errorMessage = null;

      saveSessionEditKey(sessionId, editKey, cleanTitle);
      recordRecentSession({ sessionId, title: cleanTitle, hasEditKey: true });

      if (targetStore) {
        this.storeRef = targetStore;
        targetStore.setSessionContext(sessionId);
        targetStore.applyRemoteState(sanitized);
      }

      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('session', sessionId);
        url.searchParams.delete('edit');
        window.history.replaceState(null, '', url.toString());
      }

      await this.attachListener(sessionId);
      if (backend === 'relay') {
        this.status = 'synced';
        this.notifyStatus();
      }

      const urls = typeof window !== 'undefined'
        ? buildSessionUrls(window.location.href, sessionId, editKey)
        : null;

      return { ok: true, sessionId, editKey, title: cleanTitle, urls };
    } catch (err) {
      this.ownWriteIds.delete(writeId);
      console.error('createSession error:', err);
      this.status = 'error';
      this.errorMessage = `セッション作成に失敗しました: ${err?.message || err}`;
      this.notifyStatus();
      return { ok: false, message: this.errorMessage };
    }
  }

  /**
   * 状態変更をデバウンスしてクラウドに保存
   */
  schedulePush(state, { immediate = false } = {}) {
    if (this.mode !== 'organizer' || !this.sessionId || !this.editKey) return;

    this.pendingState = state;
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }

    if (immediate) {
      void this.pushNow(state);
      return;
    }

    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if (this.pendingState) {
        void this.pushNow(this.pendingState);
      }
    }, PUSH_DEBOUNCE_MS);
  }

  async pushNow(state) {
    if (this.mode !== 'organizer' || !this.sessionId || !this.editKey) return false;
    const sanitized = sanitizeStateForCloud(state);
    const stateJson = JSON.stringify(sanitized);

    if (stateJson === this.lastSentJson && this.title === this.lastSentTitle && this.status === 'synced') {
      return true;
    }

    let writeId = generateEditKey();
    if (writeId === this.lastWriteId) {
      writeId = `${writeId}x`;
    }

    const now = Date.now();
    const backend = this.getBackend();

    this.status = 'saving';
    this.notifyStatus();

    try {
      this.ownWriteIds.add(writeId);
      const publicPayload = {
        schemaVersion: 1,
        writeId,
        title: this.title,
        activeView: sanitized.activeView,
        updatedAt: now,
        stateJson,
      };

      if (backend === 'relay') {
        const keyHash = this.expectedEditKeyHash || await computeEditKeyHash(this.sessionId, this.editKey);
        if (this.lockedKeyHash && keyHash !== this.lockedKeyHash) {
          throw new Error('PERMISSION_DENIED');
        }
        this.expectedEditKeyHash = keyHash;
        if (!this.lockedKeyHash) this.lockedKeyHash = keyHash;
        publicPayload.keyHash = keyHash;
        await publishRelayTopic(getRelayTopic(this.sessionId), JSON.stringify(publicPayload), { retain: true });
      } else {
        const { db, dbMod } = await this.ensureFirebaseDb();
        const sessionRef = dbMod.ref(db, `sessions/${this.sessionId}`);
        await dbMod.update(sessionRef, {
          public: publicPayload,
          'secret/proof': `${this.editKey}:${writeId}`,
        });
      }

      this.lastWriteId = writeId;
      this.lastAppliedWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = this.title;
      this.lastSyncedAt = now;
      this.errorMessage = null;
      this.status = 'synced';
      this.notifyStatus();
      return true;
    } catch (err) {
      this.ownWriteIds.delete(writeId);
      console.error('pushNow error:', err);
      const msg = String(err?.code || err?.message || '');
      if (/PERMISSION_DENIED/i.test(msg)) {
        removeSessionEditKey(this.sessionId);
        this.editKey = null;
        this.expectedEditKeyHash = null;
        this.mode = 'viewer';
        this.status = 'synced';
        this.errorMessage = '編集キーが無効になったため閲覧専用モードに切り替えました。';
        this.notifyStatus();
        if (this.onPermissionDeniedCb) this.onPermissionDeniedCb();
        return false;
      }
      this.status = 'error';
      this.errorMessage = `同期エラー: ${err?.message || err}`;
      this.notifyStatus();
      return false;
    }
  }

  /**
   * 閲覧専用モードから編集キーを入力して運営モードを解除する
   */
  async unlockEditMode(candidateKey, currentState) {
    const trimmed = String(candidateKey ?? '').trim();
    if (trimmed.length < 8) {
      return { ok: false, message: '編集キーは8文字以上で入力してください。' };
    }
    if (!this.sessionId) {
      return { ok: false, message: 'オンラインセッション中ではありません。' };
    }

    let writeId = generateEditKey();
    if (writeId === this.lastWriteId) writeId = `${writeId}u`;

    const sanitized = sanitizeStateForCloud(currentState || this.storeRef?.getState());
    const stateJson = JSON.stringify(sanitized);
    const now = Date.now();
    const backend = this.getBackend();

    try {
      this.ownWriteIds.add(writeId);
      const publicPayload = {
        schemaVersion: 1,
        writeId,
        title: this.title,
        activeView: sanitized.activeView,
        updatedAt: now,
        stateJson,
      };

      if (backend === 'relay') {
        const candidateHash = await computeEditKeyHash(this.sessionId, trimmed);
        if (this.lockedKeyHash && candidateHash !== this.lockedKeyHash) {
          this.ownWriteIds.delete(writeId);
          return { ok: false, message: '編集キーが一致しません。' };
        }
        publicPayload.keyHash = candidateHash;
        await publishRelayTopic(getRelayTopic(this.sessionId), JSON.stringify(publicPayload), { retain: true });
        this.lockedKeyHash = candidateHash;
        this.expectedEditKeyHash = candidateHash;
      } else {
        const { db, dbMod } = await this.ensureFirebaseDb();
        const sessionRef = dbMod.ref(db, `sessions/${this.sessionId}`);
        await dbMod.update(sessionRef, {
          public: publicPayload,
          'secret/proof': `${trimmed}:${writeId}`,
        });
      }

      this.editKey = trimmed;
      this.mode = 'organizer';
      this.lastWriteId = writeId;
      this.lastAppliedWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = this.title;
      this.lastSyncedAt = now;
      this.status = 'synced';
      this.errorMessage = null;

      saveSessionEditKey(this.sessionId, trimmed, this.title);
      recordRecentSession({ sessionId: this.sessionId, title: this.title || this.sessionId, hasEditKey: true });
      this.notifyStatus();
      return { ok: true };
    } catch (err) {
      this.ownWriteIds.delete(writeId);
      const msg = String(err?.code || err?.message || '');
      if (/PERMISSION_DENIED/i.test(msg)) {
        return { ok: false, message: '編集キーが一致しません。' };
      }
      return { ok: false, message: `認証に失敗しました: ${err?.message || err}` };
    }
  }

  /**
   * セッション名を更新（運営モード時のみ）
   */
  async updateTitle(newTitle, currentState) {
    if (this.mode !== 'organizer' || !this.sessionId) return false;
    this.title = String(newTitle ?? '').trim() || this.sessionId;
    saveSessionEditKey(this.sessionId, this.editKey, this.title);
    recordRecentSession({ sessionId: this.sessionId, title: this.title, hasEditKey: true });
    return this.pushNow(currentState || this.storeRef?.getState());
  }

  /**
   * オンラインセッションから抜けてローカル保存モードに戻る
   */
  leaveSession({ store } = {}) {
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    this.pendingState = null;
    this.detachListener();

    this.sessionId = null;
    this.title = '';
    this.editKey = null;
    this.expectedEditKeyHash = null;
    this.lockedKeyHash = null;
    this.mode = 'local';
    this.status = 'local';
    this.lastWriteId = null;
    this.lastAppliedWriteId = null;
    this.lastSentJson = null;
    this.lastSentTitle = null;
    this.lastSyncedAt = null;
    this.errorMessage = null;
    this.ownWriteIds.clear();

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('session');
      url.searchParams.delete('edit');
      window.history.replaceState(null, '', url.toString());
    }

    const targetStore = store || this.storeRef;
    if (targetStore) {
      targetStore.setSessionContext(null);
    }

    this.notifyStatus();
  }
}

export const sessionSync = new SessionSyncManager();

/**
 * 参加者閲覧ページ (view.html) 向けに、公開セッションを Store 非依存でリアルタイム購読する
 * @returns {Promise<() => void>} 購読解除関数
 */
export async function watchPublicSession(sessionId, { onState, onError, onConnecting } = {}) {
  if (!isValidSessionId(sessionId)) {
    if (onError) onError('無効なセッションID形式です。');
    return () => {};
  }
  const { config } = getFirebaseConfig();

  if (onConnecting) onConnecting();

  // Firebase 未設定時は設定不要のクラウド中継 (MQTT over WSS) でリアルタイム購読
  if (!config) {
    let isInitial = true;
    let lastWriteId = null;
    let lastUpdatedAt = null;
    let lockedKeyHash = null;
    const topic = getRelayTopic(sessionId);

    const unsub = subscribeRelayTopic(topic, {
      onMessage: (payloadText) => {
        if (!payloadText) return;
        let val;
        try {
          val = JSON.parse(payloadText);
        } catch {
          if (onError) onError('セッションデータの解析に失敗しました。');
          return;
        }
        if (!val || typeof val !== 'object') return;

        const incomingHash = typeof val.keyHash === 'string' && val.keyHash ? val.keyHash : null;
        if (!lockedKeyHash && incomingHash) {
          lockedKeyHash = incomingHash;
        }
        if (lockedKeyHash && incomingHash && incomingHash !== lockedKeyHash) {
          return;
        }

        if (val.writeId && val.writeId === lastWriteId) return;
        if (
          lastWriteId !== null
          && typeof val.updatedAt === 'number'
          && typeof lastUpdatedAt === 'number'
          && val.updatedAt < lastUpdatedAt
        ) {
          return;
        }

        let parsedState = null;
        try {
          if (typeof val.stateJson === 'string') {
            parsedState = normalizeState(JSON.parse(val.stateJson));
          } else if (val.state && typeof val.state === 'object') {
            parsedState = normalizeState(val.state);
          }
        } catch {
          if (onError) onError('セッションデータの解析に失敗しました。');
          return;
        }

        if (parsedState && onState) {
          lastWriteId = val.writeId || null;
          lastUpdatedAt = val.updatedAt || Date.now();
          onState(parsedState, {
            isInitial,
            title: typeof val.title === 'string' ? val.title : '',
            updatedAt: lastUpdatedAt,
          });
          isInitial = false;
        }
      },
      onNotFound: () => {
        if (isInitial && onError) {
          onError('指定されたセッションが見つかりません。');
        }
      },
      onError: (msg) => {
        if (onError) onError(msg || 'リアルタイム接続エラーが発生しました。');
      },
    });

    return () => {
      try { unsub(); } catch {}
    };
  }
  try {
    const { appMod, dbMod } = await loadFirebaseSdk();
    const appName = `smash-3on3-view-${config.databaseURL}`;
    const existing = appMod.getApps().find(a => a.name === appName);
    const app = existing || appMod.initializeApp(config, appName);
    const db = dbMod.getDatabase(app, config.databaseURL);
    const publicRef = dbMod.ref(db, `sessions/${sessionId}/public`);

    let isInitial = true;
    const unsub = dbMod.onValue(
      publicRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          if (onError) onError('指定されたセッションが見つかりません。');
          return;
        }
        const val = snapshot.val() || {};
        let parsedState = null;
        try {
          if (typeof val.stateJson === 'string') {
            parsedState = normalizeState(JSON.parse(val.stateJson));
          } else if (val.state && typeof val.state === 'object') {
            parsedState = normalizeState(val.state);
          }
        } catch {
          if (onError) onError('セッションデータの解析に失敗しました。');
          return;
        }
        if (parsedState && onState) {
          onState(parsedState, {
            isInitial,
            title: typeof val.title === 'string' ? val.title : '',
            updatedAt: val.updatedAt || Date.now(),
          });
        }
        isInitial = false;
      },
      (err) => {
        if (onError) onError(`リアルタイム接続エラー: ${err?.message || 'データベースにアクセスできません'}`);
      }
    );
    return () => {
      try { unsub(); } catch {}
    };
  } catch (err) {
    if (onError) onError(`Firebase 接続に失敗しました: ${err?.message || err}`);
    return () => {};
  }
}
