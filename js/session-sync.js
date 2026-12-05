/**
 * session-sync.js - Firebase Realtime Database を使ったセッション共有・リアルタイム同期
 *
 * - 同一URL (?session=<id>) で複数人がチーム振り分け・トーナメント進行・表示タブをライブ閲覧可能
 * - 閲覧用URL (?session=<id>) と運営用URL (?session=<id>&edit=<key>) を分離
 * - URLバーの &edit=<key> は読み込み直後に localStorage へ退避して URL から自動消去（配信映り込み防止）
 */

import { getFirebaseConfig, isFirebaseConfigured } from './firebase-config.js';
import { normalizeState } from './state.js';

export const SESSION_KEYS_STORAGE = 'smash_3on3_session_keys_v1';
export const RECENT_SESSIONS_STORAGE = 'smash_3on3_recent_sessions_v1';

const FIREBASE_SDK_VERSION = '11.6.0';
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{4,48}$/;
const SESSION_ID_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const EDIT_KEY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
const MAX_HISTORY_CLOUD = 30;
const MAX_RECENT_SESSIONS = 15;
const PUSH_DEBOUNCE_MS = 250;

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
 * ランダムなセッションID（10文字）を生成
 */
export function generateSessionId() {
  return randomString(10, SESSION_ID_CHARS);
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
 * @param {string} baseHref
 * @param {string} sessionId
 * @param {string|null} editKey
 */
export function buildSessionUrls(baseHref, sessionId, editKey = null) {
  const base = new URL(baseHref);
  // bracket.html / team.html から呼ばれた場合でも閲覧/編集URLはメイン画面を指すように調整
  const mainUrl = new URL(base.toString());
  if (/\/(bracket|team)\.html$/i.test(mainUrl.pathname)) {
    mainUrl.pathname = mainUrl.pathname.replace(/\/(bracket|team)\.html$/i, '/index.html');
  }
  mainUrl.search = '';
  mainUrl.hash = '';
  mainUrl.searchParams.set('session', sessionId);
  const viewUrl = mainUrl.toString();

  let editUrl = null;
  if (editKey) {
    const edit = new URL(mainUrl.toString());
    edit.searchParams.set('edit', editKey);
    editUrl = edit.toString();
  }

  const obsBracket = new URL('bracket.html', mainUrl);
  obsBracket.search = '';
  obsBracket.searchParams.set('session', sessionId);
  obsBracket.searchParams.set('hud', '0');

  const obsTeam = new URL('team.html', mainUrl);
  obsTeam.search = '';
  obsTeam.searchParams.set('session', sessionId);
  obsTeam.searchParams.set('team', 'A');
  obsTeam.searchParams.set('hud', '0');

  return {
    viewUrl,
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
    this.status = 'local'; // 'local' | 'connecting' | 'synced' | 'saving' | 'error' | 'unconfigured'
    this.mode = 'local';   // 'local' | 'organizer' | 'viewer'
    this.sessionId = null;
    this.title = '';
    this.editKey = null;
    this.lastSyncedAt = null;
    this.errorMessage = null;

    this.statusListeners = new Set();
    this.db = null;
    this.dbMod = null;
    this.unsubscribeDb = null;
    this.pushTimer = null;
    this.pendingState = null;
    this.lastWriteId = null;
    this.ownWriteIds = new Set();
    this.lastSentJson = null;
    this.lastSentTitle = null;
    this.isFirstSnapshot = true;

    this.storeRef = null;
    this.onRemoteStateCb = null;
    this.onPermissionDeniedCb = null;
    this.unloadHooked = false;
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
    this.mode = this.editKey ? 'organizer' : 'viewer';
    this.errorMessage = null;

    if (!isFirebaseConfigured()) {
      this.status = 'unconfigured';
      this.errorMessage = 'Firebase が未設定のため、共有セッションに接続できません。';
      this.notifyStatus();
      return { active: true, unconfigured: true };
    }

    await this.attachListener(sessionParam);
    return { active: true };
  }

  async attachListener(sessionId) {
    this.detachListener();
    this.status = 'connecting';
    this.errorMessage = null;
    this.isFirstSnapshot = true;
    this.notifyStatus();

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
          this.lastWriteId = val.writeId || null;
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
      this.status = err?.message === 'FIREBASE_UNCONFIGURED' ? 'unconfigured' : 'error';
      this.errorMessage = err?.message === 'FIREBASE_UNCONFIGURED'
        ? 'Firebase が未設定です。'
        : `Firebase 接続に失敗しました: ${err?.message || err}`;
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
    if (!isFirebaseConfigured()) {
      return { ok: false, message: 'Firebase が未設定です。先に接続設定を行ってください。' };
    }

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

    this.status = 'saving';
    this.notifyStatus();

    try {
      const { db, dbMod } = await this.ensureFirebaseDb();
      const sessionRef = dbMod.ref(db, `sessions/${sessionId}`);

      this.ownWriteIds.add(writeId);
      await dbMod.update(sessionRef, {
        public: {
          schemaVersion: 1,
          writeId,
          title: cleanTitle,
          activeView: sanitized.activeView,
          updatedAt: Date.now(),
          stateJson,
        },
        'secret/key': editKey,
      });

      this.sessionId = sessionId;
      this.editKey = editKey;
      this.mode = 'organizer';
      this.title = cleanTitle;
      this.lastWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = cleanTitle;
      this.lastSyncedAt = Date.now();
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
    if (!isFirebaseConfigured()) return;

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

    this.status = 'saving';
    this.notifyStatus();

    try {
      const { db, dbMod } = await this.ensureFirebaseDb();
      const sessionRef = dbMod.ref(db, `sessions/${this.sessionId}`);

      this.ownWriteIds.add(writeId);
      await dbMod.update(sessionRef, {
        public: {
          schemaVersion: 1,
          writeId,
          title: this.title,
          activeView: sanitized.activeView,
          updatedAt: Date.now(),
          stateJson,
        },
        'secret/proof': `${this.editKey}:${writeId}`,
      });

      this.lastWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = this.title;
      this.lastSyncedAt = Date.now();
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

    try {
      const { db, dbMod } = await this.ensureFirebaseDb();
      const sessionRef = dbMod.ref(db, `sessions/${this.sessionId}`);

      this.ownWriteIds.add(writeId);
      await dbMod.update(sessionRef, {
        public: {
          schemaVersion: 1,
          writeId,
          title: this.title,
          activeView: sanitized.activeView,
          updatedAt: Date.now(),
          stateJson,
        },
        'secret/proof': `${trimmed}:${writeId}`,
      });

      this.editKey = trimmed;
      this.mode = 'organizer';
      this.lastWriteId = writeId;
      this.lastSentJson = stateJson;
      this.lastSentTitle = this.title;
      this.lastSyncedAt = Date.now();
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
    this.mode = 'local';
    this.status = 'local';
    this.lastWriteId = null;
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
