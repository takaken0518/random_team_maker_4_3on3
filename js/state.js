/**
 * state.js - アプリケーション状態管理 & LocalStorage永続化 & Undoスタック
 */

const STORAGE_KEY = 'smash_3on3_draft_v1';
const SESSION_CACHE_PREFIX = 'smash_3on3_session_cache_';
const STATE_VERSION = '2.0.0';
const CHANNEL_NAME = 'smash_3on3_draft_sync';

/**
 * 対戦台の種別 ('match' | 'stream' | 'free') を正規化
 */
export function normalizeStationKind(rawKind, item = {}) {
  if (rawKind === 'match' || rawKind === 'stream' || rawKind === 'free') {
    return rawKind;
  }
  const name = String(item?.name ?? '').trim();
  if (item?.autoAssign === false && name.includes('配信')) {
    return 'stream';
  }
  return 'match';
}

/**
 * デフォルトの対戦台リストを生成
 */
export function createDefaultStations(count = 4) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return Array.from({ length: n }, (_, i) => ({
    id: `st-${i + 1}`,
    name: `${i + 1}番台`,
    kind: 'match',
    autoAssign: true,
  }));
}

export function normalizeStationsList(raw) {
  if (!Array.isArray(raw)) {
    return createDefaultStations(4);
  }
  const usedIds = new Set();
  const result = [];
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const name = String(item.name ?? '').trim();
    if (!name) return;
    let id = String(item.id ?? '').trim() || `st-${idx + 1}`;
    while (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);
    const kind = normalizeStationKind(item.kind, item);
    result.push({
      id,
      name,
      kind,
      autoAssign: kind === 'free' ? false : kind === 'stream' ? true : item.autoAssign !== false,
    });
  });
  return result;
}

/**
 * 初期状態を生成
 */
export function createInitialState() {
  return {
    version: STATE_VERSION,
    players: [],
    teams: [],
    draftOrderMode: 'round', // 'round': A1->B1->... / 'team': A1,2,3->B1,2,3
    draftQueue: [],          // [{ teamIndex, slotIndex, stepIndex }]
    currentStepIndex: 0,
    undrawnPlayerIds: [],
    isSpinning: false,
    activeView: 'draft',     // 'draft' | 'tournament'
    history: [],             // Undoスタック
    tournament: null,        // ダブルイリミネーション・トーナメント状態
    settings: {
      seEnabled: true,
      showFighter: true,     // 使用ファイター表示のON/OFF
      bgMode: 'dark',        // 'dark' | 'transparent' | 'stage'
      spinDurationSec: 3.5,
      teamCount: 0,          // 0 = 未設定（参加者数÷3を使う）
      stations: createDefaultStations(4),
      autoAssignStations: false,
    }
  };
}

/**
 * 外部やキャッシュから受け取った状態を安全に正規化（欠損配列やnullを補完）
 * @param {any} raw
 */
export function normalizeState(raw) {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;

  // 旧バージョンからの移行
  if (raw.version && raw.version !== STATE_VERSION) {
    base.players = Array.isArray(raw.players)
      ? raw.players.map(p => ({ id: p.id, name: p.name, fighter: p.fighter || '' }))
      : [];
    base.settings = { ...base.settings, ...(raw.settings || {}) };
    base.settings.stations = normalizeStationsList(raw.settings?.stations);
    base.settings.autoAssignStations = Boolean(raw.settings?.autoAssignStations);
    delete base.settings.autoAdvance;
    base.draftOrderMode = raw.draftOrderMode === 'team' ? 'team' : 'round';
    return base;
  }

  let tournament = null;
  if (raw.tournament && typeof raw.tournament === 'object') {
    const t = raw.tournament;
    tournament = {
      ...t,
      winnersRounds: Array.isArray(t.winnersRounds) ? t.winnersRounds : [],
      losersRounds: Array.isArray(t.losersRounds) ? t.losersRounds : [],
      finalsRounds: Array.isArray(t.finalsRounds) ? t.finalsRounds : [],
      matches: (t.matches && typeof t.matches === 'object') ? t.matches : {},
      seedTeamIndices: Array.isArray(t.seedTeamIndices) ? t.seedTeamIndices : [],
      championTeamIndex: t.championTeamIndex ?? null,
      needsReset: Boolean(t.needsReset),
    };
  }

  const players = Array.isArray(raw.players) ? raw.players : [];
  const teams = Array.isArray(raw.teams) ? raw.teams : [];
  const draftQueue = Array.isArray(raw.draftQueue) ? raw.draftQueue : [];
  const undrawnPlayerIds = Array.isArray(raw.undrawnPlayerIds) ? raw.undrawnPlayerIds : [];
  const history = Array.isArray(raw.history) ? raw.history : [];
  const stepIdx = Number.isFinite(raw.currentStepIndex) ? Math.max(0, Math.floor(raw.currentStepIndex)) : 0;

  return {
    version: STATE_VERSION,
    players,
    teams,
    draftOrderMode: raw.draftOrderMode === 'team' ? 'team' : 'round',
    draftQueue,
    currentStepIndex: stepIdx,
    undrawnPlayerIds,
    isSpinning: false,
    activeView: raw.activeView === 'tournament' ? 'tournament' : 'draft',
    history,
    tournament,
    settings: {
      ...base.settings,
      ...(raw.settings || {}),
      stations: normalizeStationsList(raw.settings?.stations),
      autoAssignStations: Boolean(raw.settings?.autoAssignStations),
    },
  };
}

class StateStore {
  constructor() {
    this.sessionId = null;
    this.state = this.load() || createInitialState();
    this.listeners = new Set();
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    // 別タブ / OBS用チームカード画面とのリアルタイム同期
    if (this.channel) {
      this.channel.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'STATE_SYNC' && e.data.state) {
          const msgSessionId = e.data.sessionId || null;
          if (msgSessionId !== this.sessionId) return;
          this.state = normalizeState(e.data.state);
          this.notify({ source: 'broadcast' });
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === this.getStorageKey() && e.newValue) {
          const loaded = this.load();
          if (loaded) {
            this.state = loaded;
            this.notify({ source: 'storage' });
          }
        }
      });
    }
  }

  /**
   * 現在のコンテキスト（ローカル or セッションキャッシュ）に対応するストレージキー
   */
  getStorageKey() {
    return this.sessionId ? `${SESSION_CACHE_PREFIX}${this.sessionId}` : STORAGE_KEY;
  }

  /**
   * セッションコンテキストを切り替え（null で通常ローカル保存に戻る）
   * @param {string|null} sessionId
   */
  setSessionContext(sessionId) {
    const nextId = sessionId || null;
    if (this.sessionId === nextId) return;
    this.sessionId = nextId;
    this.state = this.load() || createInitialState();
    this.notify({ source: 'context' });
  }

  /**
   * 現在の状態のディープコピーを取得
   */
  getState() {
    return JSON.parse(JSON.stringify(this.state));
  }

  /**
   * 状態を更新してリスナーに通知・自動保存
   */
  setState(updater) {
    if (typeof updater === 'function') {
      const next = updater(this.state);
      if (next) this.state = next;
    } else {
      this.state = { ...this.state, ...updater };
    }
    this.save();
    this.notify({ source: 'local' });
  }

  /**
   * アクティブタブ（'draft' | 'tournament'）を更新・保存
   */
  setActiveView(view) {
    const nextView = view === 'tournament' ? 'tournament' : 'draft';
    if (this.state.activeView === nextView) return;
    this.setState({ activeView: nextView });
  }

  /**
   * リモート（Firebase等）から受信した状態を適用（クラウドへの再送ループを起こさない）
   */
  applyRemoteState(nextState) {
    this.state = normalizeState(nextState);
    this.save();
    this.notify({ source: 'remote' });
  }

  /**
   * 変更通知のリスナー登録
   */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify(meta = { source: 'local' }) {
    for (const listener of this.listeners) {
      listener(this.state, meta);
    }
  }

  /**
   * Undo用スナップショットをスタックに保存
   */
  pushHistory() {
    const snapshot = {
      currentStepIndex: this.state.currentStepIndex,
      teams: JSON.parse(JSON.stringify(this.state.teams)),
      undrawnPlayerIds: [...this.state.undrawnPlayerIds]
    };
    this.state.history.push(snapshot);
  }

  /**
   * Undoを実行
   */
  popHistory() {
    if (this.state.history.length === 0) return false;
    const prev = this.state.history.pop();
    this.state.currentStepIndex = prev.currentStepIndex;
    this.state.teams = prev.teams;
    this.state.undrawnPlayerIds = prev.undrawnPlayerIds;
    this.save();
    this.notify({ source: 'local' });
    return true;
  }

  /**
   * LocalStorageに保存
   */
  save() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.getStorageKey(), JSON.stringify(this.state));
      if (this.channel) {
        this.channel.postMessage({ type: 'STATE_SYNC', sessionId: this.sessionId, state: this.state });
      }
    } catch (e) {
      console.warn('LocalStorage save error:', e);
    }
  }

  /**
   * LocalStorageから読み込み
   */
  load() {
    if (typeof localStorage === 'undefined') return null;
    try {
      const data = localStorage.getItem(this.getStorageKey());
      if (!data) return null;
      const parsed = JSON.parse(data);
      return normalizeState(parsed);
    } catch (e) {
      console.warn('LocalStorage load error:', e);
      return null;
    }
  }

  /**
   * 状態を初期化
   */
  resetAll(keepPlayers = true) {
    const players = keepPlayers ? [...this.state.players] : [];
    const settings = { ...this.state.settings };
    this.state = createInitialState();
    this.state.players = players;
    this.state.settings = settings;
    this.save();
    this.notify({ source: 'local' });
  }
}

export const store = new StateStore();
