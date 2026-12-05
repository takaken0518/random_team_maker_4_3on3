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

export const PUBLIC_APP_BASE_URL = 'https://takaken0518.github.io/random_team_maker_4_3on3/';
export const LOCAL_FIREBASE_CONFIG_KEY = 'smash_3on3_firebase_config_v1';

const DATABASE_URL_PATTERN = /^https:\/\/[a-zA-Z0-9.-]+\.(firebasedatabase\.app|firebaseio\.com)\/?$/i;

/**
 * localhost / プライベートLAN IP / file:// など、別Wi-Fiや4G/5G回線から直接到達できないホストかを判定
 * @param {string} [urlOrHost]
 * @returns {boolean}
 */
export function isLocalOrPrivateHost(urlOrHost) {
  const raw = urlOrHost || (typeof window !== 'undefined' ? window.location.href : '');
  if (!raw) return false;
  try {
    const parsed = /^https?:|^file:/i.test(raw)
      ? new URL(raw)
      : new URL(`http://${raw}`);
    if (parsed.protocol === 'file:') return true;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost'
      || host === '127.0.0.1'
      || host === '[::1]'
      || host === '::1'
      || host === '0.0.0.0'
      || host.endsWith('.local')
    ) {
      return true;
    }
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const match172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (match172) {
      const octet = parseInt(match172[1], 10);
      if (octet >= 16 && octet <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 外部共有用（別Wi-Fi・スマホ4G/5G）向けのベースURLを返す。
 * ローカル環境から開いている場合は GitHub Pages の公開URLへ自動的に切り替える。
 * @param {string} [currentHref]
 * @returns {string}
 */
export function resolvePublicBaseUrl(currentHref) {
  const target = currentHref || (typeof window !== 'undefined' ? window.location.href : PUBLIC_APP_BASE_URL);
  if (isLocalOrPrivateHost(target)) {
    return PUBLIC_APP_BASE_URL;
  }
  return target;
}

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
 * databaseURL を URL パラメータ (?db=...) 向けに Base64URL エンコード/デコード
 */
export function encodeDbParam(databaseURL) {
  if (typeof databaseURL !== 'string' || !databaseURL.trim()) return '';
  try {
    const bytes = new TextEncoder().encode(databaseURL.trim().replace(/\/+$/, ''));
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch {
    return '';
  }
}

export function decodeDbParam(param) {
  if (typeof param !== 'string' || !param.trim()) return null;
  try {
    const norm = param.trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const url = new TextDecoder().decode(bytes);
    return normalizeFirebaseConfig({ databaseURL: url });
  } catch {
    return null;
  }
}

/**
 * 有効な Firebase 設定と取得元を返す
 * @returns {{ config: Record<string, string>|null, source: 'file'|'url'|'localStorage'|'none' }}
 */
export function getFirebaseConfig() {
  const fromFile = normalizeFirebaseConfig(FIREBASE_CONFIG);
  if (fromFile) {
    return { config: fromFile, source: 'file' };
  }

  if (typeof window !== 'undefined' && window.location) {
    try {
      const searchDb = new URLSearchParams(window.location.search).get('db');
      const fromUrl = decodeDbParam(searchDb);
      if (fromUrl) {
        return { config: fromUrl, source: 'url' };
      }
    } catch {
      // 無視
    }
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
