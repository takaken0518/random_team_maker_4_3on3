/**
 * firebase-config.js - Firebase Realtime Database 接続設定
 *
 * GitHub Pages で公開して全員で同じ設定を使う場合は、下の FIREBASE_CONFIG に
 * Firebase Console の「ウェブアプリ」設定オブジェクトを貼り付けてください。
 * 貼り付けない場合でも、ブラウザ上のセッションモーダルから一時設定を保存してテストできます。
 */

export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

export const LOCAL_FIREBASE_CONFIG_KEY = 'smash_3on3_firebase_config_v1';

const DATABASE_URL_PATTERN = /^https:\/\/[a-zA-Z0-9.-]+\.(firebasedatabase\.app|firebaseio\.com)\/?$/i;

/**
 * Firebase 設定オブジェクトが最低限有効（有効な databaseURL を持つ）か検証
 * @param {any} cfg
 * @returns {boolean}
 */
export function isValidFirebaseConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  if (typeof cfg.databaseURL !== 'string') return false;
  return DATABASE_URL_PATTERN.test(cfg.databaseURL.trim());
}

/**
 * 設定オブジェクトの文字列フィールドを正規化
 * @param {Record<string, any>} raw
 */
function normalizeFirebaseConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const keys = [
    'apiKey',
    'authDomain',
    'databaseURL',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
    'measurementId',
  ];
  const normalized = {};
  for (const k of keys) {
    if (typeof raw[k] === 'string' && raw[k].trim()) {
      normalized[k] = raw[k].trim();
    }
  }
  if (normalized.databaseURL) {
    normalized.databaseURL = normalized.databaseURL.replace(/\/+$/, '');
  }
  return isValidFirebaseConfig(normalized) ? normalized : null;
}

/**
 * Firebase Console の JS スニペット / JSON / 単体 databaseURL 文字列をパースして config オブジェクトを返す
 * @param {string} rawText
 * @returns {Record<string, string>|null}
 */
export function parseFirebaseConfigInput(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. 単体の https://...firebasedatabase.app / firebaseio.com URL
  if (DATABASE_URL_PATTERN.test(trimmed)) {
    return normalizeFirebaseConfig({ databaseURL: trimmed });
  }

  // 2. JSON 文字列としてパース試行
  try {
    const parsed = JSON.parse(trimmed);
    const normalized = normalizeFirebaseConfig(parsed);
    if (normalized) return normalized;
  } catch {
    // JS スニペットのパースへフォールバック
  }

  // 3. Firebase Console の JS コードスニペット（const firebaseConfig = { apiKey: "...", ... };）
  const braceStart = trimmed.indexOf('{');
  const braceEnd = trimmed.lastIndexOf('}');
  const body = braceStart !== -1 && braceEnd > braceStart
    ? trimmed.slice(braceStart + 1, braceEnd)
    : trimmed;

  const extracted = {};
  const pairRegex = /(['"]?)([a-zA-Z0-9_]+)\1\s*:\s*(['"])((?:\\.|(?!\3).)*)\3/g;
  let match;
  while ((match = pairRegex.exec(body)) !== null) {
    const key = match[2];
    const value = match[4].replace(/\\(['"\\])/g, '$1');
    extracted[key] = value;
  }

  return normalizeFirebaseConfig(extracted);
}

/**
 * 有効な Firebase 設定と取得元を返す
 * @returns {{ config: Record<string, string>|null, source: 'file'|'localStorage'|'none' }}
 */
export function getFirebaseConfig() {
  const fromFile = normalizeFirebaseConfig(FIREBASE_CONFIG);
  if (fromFile) {
    return { config: fromFile, source: 'file' };
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(LOCAL_FIREBASE_CONFIG_KEY);
      if (saved) {
        const parsed = normalizeFirebaseConfig(JSON.parse(saved));
        if (parsed) {
          return { config: parsed, source: 'localStorage' };
        }
      }
    } catch {
      // 無視
    }
  }

  return { config: null, source: 'none' };
}

/**
 * Firebase が利用可能に設定されているか
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  return Boolean(getFirebaseConfig().config);
}

/**
 * テスト用にブラウザの localStorage へ Firebase 設定を一時保存
 * @param {Record<string, string>} config
 */
export function saveLocalFirebaseConfig(config) {
  const normalized = normalizeFirebaseConfig(config);
  if (!normalized) return null;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LOCAL_FIREBASE_CONFIG_KEY, JSON.stringify(normalized));
  }
  return normalized;
}

/**
 * ブラウザに保存した一時 Firebase 設定を削除
 */
export function clearLocalFirebaseConfig() {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(LOCAL_FIREBASE_CONFIG_KEY);
  }
}
