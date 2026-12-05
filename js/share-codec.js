/**
 * share-codec.js - 参加者向け閲覧専用URL用のコンパクト状態エンコード/デコード
 *
 * フォーマット:
 *   - 圧縮版:   z1.<Base64URL(deflate-raw(UTF-8 JSON))>
 *   - 非圧縮版: u1.<Base64URL(UTF-8 JSON)> (CompressionStream 非対応環境向けフォールバック)
 *
 * トーナメントは 1回戦シード配置 (r1) と進行済み試合結果 (r) のみを保持し、
 * デコード時に createDoubleEliminationTournament + recalculateTournament で完全復元する。
 */

import {
  createDoubleEliminationTournament,
  recalculateTournament,
} from './tournament-engine.js';
import { resolvePublicBaseUrl } from './firebase-config.js';

const COLOR_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT_TEAM_COLOR = '#00e5ff';

function sanitizeColor(color) {
  if (typeof color === 'string' && COLOR_HEX_RE.test(color.trim())) {
    return color.trim();
  }
  return DEFAULT_TEAM_COLOR;
}

function uint8ArrayToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let part = '';
    for (let j = 0; j < chunk.length; j++) {
      part += String.fromCharCode(chunk[j]);
    }
    binary += part;
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readStreamToUint8Array(stream) {
  const reader = stream.getReader();
  const chunks = [];
  let totalLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      totalLength += value.length;
    }
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

async function compressDeflateRaw(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return readStreamToUint8Array(cs.readable);
}

async function decompressDeflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return readStreamToUint8Array(ds.readable);
}

function hasCompressionStream() {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

/**
 * アプリケーション状態から共有用コンパクトトークンを生成
 * @param {Object} state
 * @returns {Promise<string>}
 */
export async function encodeShareSnapshot(state) {
  if (!state || !Array.isArray(state.teams) || state.teams.length === 0) {
    return '';
  }

  const teamsCompact = state.teams.map((team) => [
    String(team.name ?? ''),
    String(team.letter ?? ''),
    sanitizeColor(team.color),
    (Array.isArray(team.slots) ? team.slots : []).map((s) => [
      String(s.label ?? ''),
      s.player ? String(s.player.name ?? '') : '',
      s.player ? String(s.player.fighter ?? '') : '',
    ]),
  ]);

  let bracketCompact = null;
  if (state.tournament && state.tournament.matches && state.teams.length >= 2) {
    const t = state.tournament;
    const r1Ids = t.winnersRounds?.[0]?.matchIds || [];
    const r1 = [];
    for (const id of r1Ids) {
      const m = t.matches[id];
      const srcA = m?.sourceA;
      const srcB = m?.sourceB;
      r1.push(srcA?.type === 'TEAM' ? srcA.teamIndex : -1);
      r1.push(srcB?.type === 'TEAM' ? srcB.teamIndex : -1);
    }

    const r = {};
    const ms = {};
    for (const [id, m] of Object.entries(t.matches)) {
      if (!m || m.isAutoResolved) continue;
      const w = m.manualWinnerSlot === 'A' || m.manualWinnerSlot === 'B' ? m.manualWinnerSlot : null;
      const sa = Number.isFinite(m.scoreA) ? Math.max(0, Math.min(99, Math.floor(m.scoreA))) : 0;
      const sb = Number.isFinite(m.scoreB) ? Math.max(0, Math.min(99, Math.floor(m.scoreB))) : 0;
      if (w !== null || sa !== 0 || sb !== 0) {
        r[id] = [w, sa, sb];
      }
      if ((m.status === 'ready' || m.status === 'pending') && m.stationId) {
        ms[id] = String(m.stationId);
      }
    }

    bracketCompact = { r1, r };
    if (Object.keys(ms).length > 0) {
      bracketCompact.ms = ms;
    }
  }

  const kindToCode = (kind) => (kind === 'stream' ? 's' : kind === 'free' ? 'f' : 'm');
  const stationsCompact = Array.isArray(state.settings?.stations)
    ? state.settings.stations
      .filter((s) => s && typeof s.name === 'string' && s.name.trim())
      .map((s) => {
        const code = kindToCode(s.kind);
        return code === 'm'
          ? [String(s.id ?? ''), s.name.trim()]
          : [String(s.id ?? ''), s.name.trim(), code];
      })
    : [];

  const payload = {
    v: 1,
    ts: Date.now(),
    sf: state.settings?.showFighter === false ? 0 : 1,
    t: teamsCompact,
  };
  if (stationsCompact.length > 0) {
    payload.st = stationsCompact;
  }
  if (bracketCompact) {
    payload.b = bracketCompact;
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));

  if (hasCompressionStream()) {
    try {
      const compressed = await compressDeflateRaw(jsonBytes);
      return `z1.${uint8ArrayToBase64Url(compressed)}`;
    } catch (err) {
      console.warn('Deflate compression failed, falling back to uncompressed token:', err);
    }
  }

  return `u1.${uint8ArrayToBase64Url(jsonBytes)}`;
}

/**
 * 共有用トークンをデコードし、閲覧用の状態オブジェクトを復元
 * @param {string} token
 * @returns {Promise<{ teams: Array, tournament: Object|null, stations: Array, showFighter: boolean, updatedAt: number|null } | null>}
 */
export async function decodeShareSnapshot(token) {
  if (!token || typeof token !== 'string') return null;

  const trimmed = token.trim();
  let jsonStr = '';

  try {
    if (trimmed.startsWith('z1.')) {
      if (typeof DecompressionStream === 'undefined') return null;
      const compressed = base64UrlToUint8Array(trimmed.slice(3));
      const decompressed = await decompressDeflateRaw(compressed);
      jsonStr = new TextDecoder().decode(decompressed);
    } else if (trimmed.startsWith('u1.')) {
      const bytes = base64UrlToUint8Array(trimmed.slice(3));
      jsonStr = new TextDecoder().decode(bytes);
    } else {
      return null;
    }
  } catch (err) {
    console.warn('Failed to decode share token:', err);
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(jsonStr);
  } catch (err) {
    console.warn('Failed to parse share snapshot JSON:', err);
    return null;
  }

  if (!payload || payload.v !== 1 || !Array.isArray(payload.t)) {
    return null;
  }

  const teams = payload.t.map((tArr, idx) => {
    const arr = Array.isArray(tArr) ? tArr : [];
    const defaultLetter = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
    const letter = String(arr[1] ?? defaultLetter) || defaultLetter;
    const name = String(arr[0] ?? `TEAM ${letter}`) || `TEAM ${letter}`;
    const color = sanitizeColor(arr[2]);
    const rawSlots = Array.isArray(arr[3]) ? arr[3] : [];
    const slots = rawSlots.map((sArr, sIdx) => {
      const sa = Array.isArray(sArr) ? sArr : [];
      const defaultLabels = ['1st', '2nd', '3rd'];
      const label = String(sa[0] ?? (defaultLabels[sIdx] || `${sIdx + 1}th`));
      const playerName = typeof sa[1] === 'string' ? sa[1] : '';
      const fighter = typeof sa[2] === 'string' ? sa[2] : '';
      return {
        label,
        player: playerName
          ? { id: `p_${idx}_${sIdx}`, name: playerName, fighter }
          : null,
      };
    });

    return {
      id: `team_${idx}`,
      name,
      letter,
      color,
      slots,
    };
  });

  const codeToKind = (code, name) => {
    if (code === 's') return 'stream';
    if (code === 'f') return 'free';
    if (code === 'm') return 'match';
    return String(name || '').includes('配信') ? 'stream' : 'match';
  };
  const stations = Array.isArray(payload.st)
    ? payload.st
      .filter((item) => Array.isArray(item) && typeof item[1] === 'string' && item[1].trim())
      .map((item, idx) => {
        const name = item[1].trim();
        const kind = codeToKind(item[2], name);
        return {
          id: String(item[0] ?? '').trim() || `st-${idx + 1}`,
          name,
          kind,
          autoAssign: kind === 'match',
        };
      })
    : [];

  let tournament = null;
  if (payload.b && typeof payload.b === 'object' && teams.length >= 2) {
    tournament = createDoubleEliminationTournament(teams, { shuffle: false });
    if (tournament) {
      const r1Ids = tournament.winnersRounds?.[0]?.matchIds || [];
      const r1 = Array.isArray(payload.b.r1) ? payload.b.r1 : [];
      const nextSeeds = [];

      r1Ids.forEach((id, idx) => {
        const m = tournament.matches[id];
        if (!m) return;
        const aIdx = r1[idx * 2];
        const bIdx = r1[idx * 2 + 1];
        m.sourceA = (typeof aIdx === 'number' && Number.isInteger(aIdx) && aIdx >= 0 && aIdx < teams.length)
          ? { type: 'TEAM', teamIndex: aIdx, seed: null }
          : { type: 'BYE', teamIndex: null, seed: null };
        m.sourceB = (typeof bIdx === 'number' && Number.isInteger(bIdx) && bIdx >= 0 && bIdx < teams.length)
          ? { type: 'TEAM', teamIndex: bIdx, seed: null }
          : { type: 'BYE', teamIndex: null, seed: null };

        if (m.sourceA.type === 'TEAM') nextSeeds.push(m.sourceA.teamIndex);
        if (m.sourceB.type === 'TEAM') nextSeeds.push(m.sourceB.teamIndex);
      });

      if (nextSeeds.length === tournament.teamCount) {
        tournament.seedTeamIndices = nextSeeds;
      }

      // 1. まず R1 シードと BYE 自動進出を解決する
      recalculateTournament(tournament);

      // 2. トポロジカル順序で 1 試合ずつ結果・スコアを反映しながら再計算する
      const results = payload.b.r && typeof payload.b.r === 'object' ? payload.b.r : {};
      const orderedIds = [];
      for (const r of tournament.winnersRounds) orderedIds.push(...r.matchIds);
      for (const r of tournament.losersRounds) orderedIds.push(...r.matchIds);
      orderedIds.push('GF-M1', 'GF-M2');

      for (const id of orderedIds) {
        const entry = results[id];
        const m = tournament.matches[id];
        if (!Array.isArray(entry) || !m || m.isAutoResolved) continue;
        const [winSlot, scoreA, scoreB] = entry;
        if (typeof scoreA === 'number' && !Number.isNaN(scoreA)) {
          m.scoreA = Math.max(0, Math.min(99, Math.floor(scoreA)));
        }
        if (typeof scoreB === 'number' && !Number.isNaN(scoreB)) {
          m.scoreB = Math.max(0, Math.min(99, Math.floor(scoreB)));
        }
        if (winSlot === 'A' || winSlot === 'B') {
          m.manualWinnerSlot = winSlot;
        }
        recalculateTournament(tournament);
      }

      // 3. 対戦台の割り当て（進行中・事前予約）を復元（フリー台は除外）
      const matchStations = payload.b.ms && typeof payload.b.ms === 'object' ? payload.b.ms : {};
      const validStationIds = new Set(stations.filter(s => s.kind !== 'free').map((s) => s.id));
      for (const [id, stationId] of Object.entries(matchStations)) {
        const m = tournament.matches[id];
        if (!m || (m.status !== 'ready' && m.status !== 'pending')) continue;
        if (typeof stationId === 'string' && validStationIds.has(stationId)) {
          m.stationId = stationId;
        }
      }

      if (typeof payload.ts === 'number' && Number.isFinite(payload.ts)) {
        tournament.createdAt = payload.ts;
      }
    }
  }

  return {
    teams,
    tournament,
    stations,
    showFighter: payload.sf !== 0,
    updatedAt: typeof payload.ts === 'number' && Number.isFinite(payload.ts) ? payload.ts : null,
  };
}

/**
 * 参加者向け閲覧専用ページ (view.html) の共有URLを生成
 * ローカル環境から外部共有する場合は既定で公開URLを使用する
 * @param {Object} state
 * @param {{ baseUrl?: string, tab?: 'teams'|'tournament', usePublicBase?: boolean }} [options]
 * @returns {Promise<string>}
 */
export async function buildViewerUrl(state, { baseUrl, tab = 'teams', usePublicBase = true } = {}) {
  const currentBase = baseUrl || (typeof window !== 'undefined' ? window.location.href : 'http://localhost:3000/');
  const resolvedBase = usePublicBase ? resolvePublicBaseUrl(currentBase) : currentBase;
  const url = new URL('view.html', resolvedBase);
  url.search = '';
  url.hash = '';

  const token = await encodeShareSnapshot(state);
  const hashParams = new URLSearchParams();
  const safeTab = tab === 'tournament' ? 'tournament' : 'teams';
  hashParams.set('tab', safeTab);
  if (token) {
    hashParams.set('d', token);
  }
  url.hash = hashParams.toString();
  return url.toString();
}

/**
 * location のハッシュ（優先）またはクエリ文字列から dataToken と tab を取得
 * @param {{ hash?: string, search?: string }} [loc]
 * @returns {{ dataToken: string, tab: 'teams'|'tournament'|null }}
 */
export function parseViewerHashOrSearch(loc) {
  const target = loc || (typeof window !== 'undefined' ? window.location : { hash: '', search: '' });
  const hashStr = (target.hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(hashStr);
  const searchParams = new URLSearchParams(target.search || '');

  const dataToken = hashParams.get('d') || searchParams.get('d') || '';
  const sessionId = searchParams.get('session') || hashParams.get('session') || '';
  const isLive = searchParams.get('live') === '1' || hashParams.get('live') === '1';
  const rawTab = hashParams.get('tab') || searchParams.get('tab') || '';
  const tab = rawTab === 'tournament' ? 'tournament' : rawTab === 'teams' ? 'teams' : null;

  return { dataToken, sessionId: sessionId.trim(), isLive, tab };
}
