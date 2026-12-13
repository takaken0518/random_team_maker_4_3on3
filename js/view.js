/**
 * view.js - 参加者向け閲覧専用ページコントローラー
 *
 * 特徴:
 * - 完全読み取り専用（localStorageへの書き込み・状態変更は一切行わない）
 * - URLハッシュ (#tab=...&d=...) の共有スナップショットを復元して表示
 * - トークン未指定時は同一ブラウザ内の localStorage / BroadcastChannel を読み取り専用プレビュー
 * - プレイヤー名 / チーム名 / ファイター名検索・ハイライト・該当箇所ジャンプ
 * - 読み取り専用のチームカード拡大表示
 */

import { decodeShareSnapshot, parseViewerHashOrSearch } from './share-codec.js';
import {
  renderTournamentBracket, renderBracketConnectors,
  openResultModal, isResultModalOpen, syncResultModalIfOpen, triggerResultImageDownload,
} from './bracket-renderer.js';
import { getStationOccupancy, isMatchPlayable } from './tournament-engine.js';
import { watchPublicSession } from './session-sync.js';

const STORAGE_KEY = 'smash_3on3_draft_v1';
const CHANNEL_NAME = 'smash_3on3_draft_sync';

const $ = (id) => document.getElementById(id);

const dom = {
  modeBadge: $('viewer-mode-badge'),
  tabTeams: $('tab-viewer-teams'),
  tabTournament: $('tab-viewer-tournament'),
  statTeams: $('viewer-stat-teams'),
  statPlayers: $('viewer-stat-players'),
  updatedAt: $('viewer-updated-at'),
  searchInput: $('viewer-search-input'),
  btnClearSearch: $('btn-viewer-clear-search'),
  btnToggleFighter: $('btn-viewer-toggle-fighter'),
  fighterLabel: $('viewer-fighter-label'),
  searchResults: $('viewer-search-results'),
  venueStations: $('viewer-venue-stations'),
  teamsSection: $('viewer-teams-section'),
  teamsGrid: $('viewer-teams-grid'),
  tournamentSection: $('viewer-tournament-section'),
  tournamentBadge: $('viewer-tournament-badge'),
  bracketFilters: $('viewer-bracket-filters'),
  bracketMount: $('viewer-bracket-mount'),
  formationOverlay: $('viewer-formation-overlay'),
  toast: $('toast'),
};

const viewerState = {
  mode: 'empty', // 'shared' | 'preview' | 'live-cloud' | 'live-sse' | 'error' | 'empty'
  teams: [],
  tournament: null,
  stations: [],
  showFighter: true,
  updatedAt: null,
  sessionTitle: '',
  errorMessage: '',
  activeView: 'teams', // 'teams' | 'tournament'
  filterMode: 'all', // 'all' | 'winners' | 'losers'
  query: '',
  lastFocusedBeforeOverlay: null,
};

let liveChannel = null;
let liveListenersAttached = false;
let cloudUnsubscribe = null;
let sseSource = null;
let lastSyncedActiveView = null;
let toastTimer = null;

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  }[c]));
}

function normalizeQuery(str) {
  return String(str ?? '').normalize('NFKC').trim().toLowerCase();
}

function showToast(message, duration = 2400) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-show'), duration);
}

function formatUpdatedAt(ts) {
  if (!ts || !Number.isFinite(ts)) return '';
  try {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `UPDATED ${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

function readLocalPreviewSnapshot() {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.teams) || parsed.teams.length === 0) return null;
    return {
      teams: parsed.teams,
      tournament: parsed.tournament || null,
      stations: Array.isArray(parsed.settings?.stations) ? parsed.settings.stations : [],
      showFighter: parsed.settings?.showFighter !== false,
      updatedAt: parsed.tournament?.createdAt || null,
    };
  } catch {
    return null;
  }
}

/**
 * チームが検索クエリに一致するかを判定
 */
function evaluateTeamSearch(team, teamIndex, normQuery) {
  if (!normQuery) {
    return { matched: false, matchedSlotIndices: new Set() };
  }
  const matchedSlotIndices = new Set();
  const teamNameMatch = normalizeQuery(team.name).includes(normQuery)
    || normalizeQuery(team.letter).includes(normQuery);

  (team.slots || []).forEach((slot, sIdx) => {
    if (!slot?.player) return;
    const nameMatch = normalizeQuery(slot.player.name).includes(normQuery);
    const fighterMatch = normalizeQuery(slot.player.fighter).includes(normQuery);
    if (nameMatch || fighterMatch) {
      matchedSlotIndices.add(sIdx);
    }
  });

  return {
    matched: teamNameMatch || matchedSlotIndices.size > 0,
    matchedSlotIndices,
    teamIndex,
  };
}

/**
 * トーナメント内での対象チームの現在状況とジャンプ先マッチを判定
 */
function getTeamTournamentStatus(teamIndex, tournament, teams) {
  if (!tournament || !tournament.matches) {
    return { label: 'トーナメント未作成', badgeClass: 'is-neutral', matchId: null, bracket: null };
  }

  if (tournament.championTeamIndex === teamIndex) {
    const gfId = tournament.needsReset ? 'GF-M2' : 'GF-M1';
    return { label: '🏆 優勝 (GRAND CHAMPION)', badgeClass: 'is-champion', matchId: gfId, bracket: 'winners' };
  }

  const allMatches = Object.values(tournament.matches);
  const teamMatches = allMatches.filter((m) => (
    m && m.status !== 'inactive'
    && isMatchPlayable(m, tournament.matches)
    && ((m.teamA?.state === 'TEAM' && m.teamA.teamIndex === teamIndex)
      || (m.teamB?.state === 'TEAM' && m.teamB.teamIndex === teamIndex))
  ));

  // 1. 対戦待ち (READY) の試合を最優先
  const readyMatch = teamMatches.find((m) => m.status === 'ready');
  if (readyMatch) {
    const oppIdx = readyMatch.teamA?.teamIndex === teamIndex
      ? readyMatch.teamB?.teamIndex
      : readyMatch.teamA?.teamIndex;
    const oppName = (oppIdx !== null && oppIdx !== undefined && teams[oppIdx]) ? teams[oppIdx].name : '対戦相手';
    return {
      label: `⚔ 次の試合: ${readyMatch.code} (vs ${oppName})`,
      badgeClass: 'is-ready',
      matchId: readyMatch.id,
      bracket: readyMatch.bracket === 'losers' ? 'losers' : 'winners',
    };
  }

  // 2. 進行済み試合を確認
  const completedMatches = teamMatches
    .filter((m) => m.status === 'completed' && !m.isAutoResolved)
    .sort((a, b) => (a.number || 0) - (b.number || 0));
  const pendingMatch = teamMatches
    .filter((m) => m.status === 'pending')
    .sort((a, b) => (a.number || 0) - (b.number || 0))[0] || null;

  const latestMatch = completedMatches[completedMatches.length - 1] || null;
  if (!latestMatch && !pendingMatch) {
    return { label: '配置待機中', badgeClass: 'is-neutral', matchId: null, bracket: null };
  }

  // 敗退判定: Grand Finals で敗北、または Losers Bracket で敗北
  const lostInLosers = completedMatches.some(
    (m) => m.bracket === 'losers' && m.loserTeamIndex === teamIndex
  );
  const lostInGf1NoReset = tournament.matches['GF-M1']?.status === 'completed'
    && tournament.matches['GF-M1']?.loserTeamIndex === teamIndex
    && !tournament.needsReset;
  const lostInGf2 = tournament.matches['GF-M2']?.status === 'completed'
    && tournament.matches['GF-M2']?.loserTeamIndex === teamIndex;

  if (lostInLosers || lostInGf1NoReset || lostInGf2) {
    const refMatch = latestMatch || pendingMatch;
    return {
      label: `敗退 (${refMatch.code})`,
      badgeClass: 'is-eliminated',
      matchId: refMatch.id,
      bracket: refMatch.bracket === 'losers' ? 'losers' : 'winners',
    };
  }

  if (pendingMatch) {
    return {
      label: pendingMatch.bracket === 'losers'
        ? `Losers 対戦相手待ち (${pendingMatch.code})`
        : `対戦相手待ち (${pendingMatch.code})`,
      badgeClass: 'is-waiting',
      matchId: pendingMatch.id,
      bracket: pendingMatch.bracket === 'losers' ? 'losers' : 'winners',
    };
  }

  // 勝ち上がり後、対戦相手の決定を待っている状態
  const waitingInLosers = completedMatches.some(
    (m) => m.bracket === 'winners' && m.loserTeamIndex === teamIndex
  );
  return {
    label: waitingInLosers ? 'Losers 対戦相手待ち' : `勝ち上がり待機 (${latestMatch.code})`,
    badgeClass: 'is-waiting',
    matchId: latestMatch.id,
    bracket: latestMatch.bracket === 'losers' ? 'losers' : 'winners',
  };
}

function renderEmptyOrErrorNotice(kind) {
  if (kind === 'error') {
    const detail = viewerState.errorMessage
      ? escapeHtml(viewerState.errorMessage)
      : '共有URLのデータが破損しているか、一部が欠けています。運営者から最新の参加用URLをもう一度受け取ってください。';
    return `
      <div class="b-empty-state panel viewer-notice">
        <div class="b-empty-title">CONNECTION / DATA ERROR</div>
        <p class="b-empty-desc">${detail}</p>
      </div>`;
  }
  return `
    <div class="b-empty-state panel viewer-notice">
      <div class="b-empty-title">NO SHARED DATA</div>
      <p class="b-empty-desc">表示するチーム・トーナメントデータがまだありません。運営者から配布された「参加者用共有URL」を開いてください。</p>
    </div>`;
}

function renderVenueStations() {
  if (!dom.venueStations) return;
  const stations = Array.isArray(viewerState.stations) ? viewerState.stations : [];
  if (stations.length === 0) {
    dom.venueStations.classList.add('is-hidden');
    dom.venueStations.innerHTML = '';
    return;
  }

  const { stationStatuses, freePlayStations, streamStations } = getStationOccupancy(
    viewerState.tournament,
    stations
  );

  if (freePlayStations.length === 0 && streamStations.length === 0) {
    dom.venueStations.classList.add('is-hidden');
    dom.venueStations.innerHTML = '';
    return;
  }

  const streamChips = stationStatuses
    .filter(s => s.isStream)
    .map(({ station, activeMatch }) => {
      if (activeMatch) {
        const tA = activeMatch.teamA?.state === 'TEAM' ? viewerState.teams[activeMatch.teamA.teamIndex] : null;
        const tB = activeMatch.teamB?.state === 'TEAM' ? viewerState.teams[activeMatch.teamB.teamIndex] : null;
        const vs = `${tA?.name || 'TBD'} vs ${tB?.name || 'TBD'}`;
        const bracket = activeMatch.bracket === 'losers' ? 'losers' : 'winners';
        return `
          <button type="button" class="viewer-venue-chip is-stream is-clickable" data-jump-match="${escapeHtml(activeMatch.id)}" data-jump-bracket="${bracket}" title="クリックでトーナメント表の該当試合へ移動">
            <span class="vv-dot" aria-hidden="true"></span>
            <span class="vv-name">📺 ${escapeHtml(station.name)}</span>
            <span class="vv-detail">${escapeHtml(activeMatch.code)}: ${escapeHtml(vs)}</span>
          </button>`;
      }
      return `
        <span class="viewer-venue-chip is-stream is-idle">
          <span class="vv-dot" aria-hidden="true"></span>
          <span class="vv-name">📺 ${escapeHtml(station.name)}</span>
          <span class="vv-detail">次戦待機中</span>
        </span>`;
    }).join('');

  const freeChips = freePlayStations.map(st => `
    <span class="viewer-venue-chip is-freeplay">
      <span class="vv-dot" aria-hidden="true"></span>
      <span class="vv-name">🎮 ${escapeHtml(st.name)}</span>
      <span class="vv-detail">フリー開放</span>
    </span>`).join('');

  dom.venueStations.classList.remove('is-hidden');
  dom.venueStations.innerHTML = `
    ${streamChips ? `
      <div class="viewer-venue-group">
        <span class="viewer-venue-label">配信使用台</span>
        <div class="viewer-venue-list">${streamChips}</div>
      </div>` : ''}
    ${freeChips ? `
      <div class="viewer-venue-group">
        <span class="viewer-venue-label">フリー台（フリー対戦OK）</span>
        <div class="viewer-venue-list">${freeChips}</div>
      </div>` : ''}
  `;
}

function renderTeamsGrid() {
  if (!dom.teamsGrid) return;

  if (viewerState.mode === 'error' || viewerState.mode === 'empty' || viewerState.teams.length === 0) {
    dom.teamsGrid.innerHTML = renderEmptyOrErrorNotice(viewerState.mode);
    return;
  }

  const normQuery = normalizeQuery(viewerState.query);
  const hasQuery = normQuery.length > 0;

  const html = viewerState.teams.map((team, tIdx) => {
    const searchInfo = evaluateTeamSearch(team, tIdx, normQuery);
    const filledCount = (team.slots || []).filter((s) => s?.player?.name).length;
    const totalSlots = (team.slots || []).length;
    const isComplete = totalSlots > 0 && filledCount === totalSlots;
    const isViewable = filledCount > 0;
    const statusText = isComplete ? 'FORMED' : `${filledCount}/${totalSlots}`;

    const slotsHtml = (team.slots || []).map((slot, sIdx) => {
      const hasPlayer = Boolean(slot?.player?.name);
      const isSlotMatch = searchInfo.matchedSlotIndices.has(sIdx);
      const cls = [
        'slot-item',
        hasPlayer ? 'is-filled' : '',
        isSlotMatch ? 'is-slot-match' : '',
      ].filter(Boolean).join(' ');

      const body = hasPlayer
        ? `<span class="slot-player-name" title="${escapeHtml(slot.player.name)}">${escapeHtml(slot.player.name)}</span>
           ${slot.player.fighter ? `<span class="slot-fighter-name" title="${escapeHtml(slot.player.fighter)}">${escapeHtml(slot.player.fighter)}</span>` : '<span></span>'}`
        : '<span class="slot-waiting-text">VACANT</span>';

      return `<li class="${cls}"><span class="slot-label">${escapeHtml(slot.label)}</span>${body}</li>`;
    }).join('');

    const cardCls = [
      'team-card',
      'panel',
      isComplete ? 'is-complete' : '',
      isViewable ? 'is-viewable' : '',
      hasQuery && searchInfo.matched ? 'is-search-match' : '',
      hasQuery && !searchInfo.matched ? 'is-search-dimmed' : '',
    ].filter(Boolean).join(' ');

    return `
      <article class="${cardCls}"
        style="--team-color:${escapeHtml(team.color)}"
        data-team-index="${tIdx}"
        ${isViewable ? `tabindex="0" role="button" aria-label="${escapeHtml(team.name)}のチーム詳細を拡大表示"` : ''}>
        <div class="team-header">
          <div class="team-emblem-mini">${escapeHtml(team.letter)}</div>
          <div class="team-title-wrap">
            <div class="team-title" title="${escapeHtml(team.name)}">${escapeHtml(team.name)}</div>
          </div>
          <div class="team-status-tag">${statusText}</div>
          ${isViewable ? '<span class="team-zoom-hint" aria-hidden="true">⤢ 拡大</span>' : ''}
        </div>
        <ul class="slot-list">${slotsHtml}</ul>
      </article>`;
  }).join('');

  dom.teamsGrid.innerHTML = html;
}

function renderTournamentView() {
  if (!dom.bracketMount) return;

  if (viewerState.mode === 'error') {
    dom.bracketMount.innerHTML = renderEmptyOrErrorNotice('error');
    return;
  }

  const { tournament, teams, stations, filterMode } = viewerState;

  if (dom.tournamentBadge) {
    if (tournament) {
      const byeCount = tournament.bracketSize - tournament.teamCount;
      dom.tournamentBadge.textContent = byeCount > 0
        ? `${tournament.teamCount} TEAMS (${tournament.bracketSize}-BRACKET / ${byeCount} BYE)`
        : `${tournament.teamCount} TEAMS (${tournament.bracketSize}-BRACKET)`;
    } else {
      dom.tournamentBadge.textContent = `${teams.length} TEAMS`;
    }
  }

  if (dom.bracketFilters) {
    dom.bracketFilters.querySelectorAll('.obs-team-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.filter === filterMode);
    });
  }

  dom.bracketMount.innerHTML = renderTournamentBracket(tournament, teams, {
    interactive: false,
    filter: filterMode,
    stations,
    emptyTitle: 'NO BRACKET YET',
    emptyDescription: 'このデータにはトーナメント表がまだ作成されていません。「チーム一覧」タブから編成をご確認ください。',
    winnersHint: '閲覧専用モード — チーム名検索で自分の対戦カードを確認できます',
  });

  applyTournamentSearchHighlight();

  if (viewerState.activeView === 'tournament' && tournament) {
    requestAnimationFrame(() => {
      renderBracketConnectors(dom.bracketMount, tournament, teams, null);
    });
  }
  syncResultModalIfOpen(tournament, teams, {
    title: viewerState.sessionTitle || '',
    showFighter: viewerState.showFighter,
    onNotify: showToast,
  });
}

function applyTournamentSearchHighlight() {
  if (!dom.bracketMount) return;
  const normQuery = normalizeQuery(viewerState.query);
  const matchedIndices = new Set();

  if (normQuery) {
    viewerState.teams.forEach((team, idx) => {
      if (evaluateTeamSearch(team, idx, normQuery).matched) {
        matchedIndices.add(idx);
      }
    });
  }

  const hasMatches = matchedIndices.size > 0;
  const matches = dom.bracketMount.querySelectorAll('.b-match');
  matches.forEach((matchEl) => {
    matchEl.classList.remove('is-match-highlight', 'is-match-dimmed');
    const slots = matchEl.querySelectorAll('.b-slot.is-team[data-team-index]');
    let matchHasTarget = false;
    slots.forEach((slotEl) => {
      const idx = parseInt(slotEl.dataset.teamIndex, 10);
      const hit = hasMatches && matchedIndices.has(idx);
      slotEl.classList.toggle('is-search-match', hit);
      if (hit) matchHasTarget = true;
    });

    if (normQuery) {
      if (matchHasTarget) {
        matchEl.classList.add('is-match-highlight');
      } else if (!matchEl.classList.contains('is-empty-bye')) {
        matchEl.classList.add('is-match-dimmed');
      }
    }
  });
}

function renderSearchResultsBar() {
  if (!dom.searchResults) return;
  const normQuery = normalizeQuery(viewerState.query);
  if (dom.btnClearSearch) {
    dom.btnClearSearch.classList.toggle('is-hidden', normQuery.length === 0);
  }

  if (!normQuery || viewerState.teams.length === 0) {
    dom.searchResults.classList.add('is-hidden');
    dom.searchResults.innerHTML = '';
    return;
  }

  const hits = [];
  viewerState.teams.forEach((team, tIdx) => {
    const info = evaluateTeamSearch(team, tIdx, normQuery);
    if (info.matched) {
      const status = getTeamTournamentStatus(tIdx, viewerState.tournament, viewerState.teams);
      hits.push({ team, teamIndex: tIdx, status });
    }
  });

  dom.searchResults.classList.remove('is-hidden');
  if (hits.length === 0) {
    dom.searchResults.innerHTML = `<span class="viewer-search-empty">「${escapeHtml(viewerState.query.trim())}」に一致するチーム・プレイヤーは見つかりませんでした</span>`;
    return;
  }

  const chipsHtml = hits.map(({ team, teamIndex, status }) => {
    const canJumpBracket = Boolean(status.matchId);
    return `
      <button type="button" class="viewer-jump-chip"
        data-jump-team="${teamIndex}"
        ${canJumpBracket ? `data-jump-match="${escapeHtml(status.matchId)}" data-jump-bracket="${escapeHtml(status.bracket || 'winners')}"` : ''}
        style="--team-color:${escapeHtml(team.color)}">
        <span class="viewer-chip-emblem">${escapeHtml(team.letter)}</span>
        <span class="viewer-chip-name">${escapeHtml(team.name)}</span>
        <span class="viewer-chip-status ${status.badgeClass}">${escapeHtml(status.label)}</span>
      </button>`;
  }).join('');

  dom.searchResults.innerHTML = `
    <span class="viewer-search-count">${hits.length}件ヒット（クリックで移動）:</span>
    <div class="viewer-jump-list">${chipsHtml}</div>`;
}

function triggerJumpPulse(el) {
  if (!el) return;
  el.classList.remove('is-jump-pulse');
  void el.offsetWidth;
  el.classList.add('is-jump-pulse');
  setTimeout(() => el.classList.remove('is-jump-pulse'), 1400);
}

function handleJumpToTeamOrMatch(chip) {
  const teamIndex = parseInt(chip.dataset.jumpTeam, 10);
  const matchId = chip.dataset.jumpMatch || '';
  const targetBracket = chip.dataset.jumpBracket || 'winners';

  if (matchId && (viewerState.activeView === 'tournament' || Number.isNaN(teamIndex))) {
    if (viewerState.activeView !== 'tournament') {
      switchView('tournament');
    }
    if (viewerState.filterMode !== 'all' && viewerState.filterMode !== targetBracket) {
      viewerState.filterMode = 'all';
      renderTournamentView();
    }
    requestAnimationFrame(() => {
      const matchEl = dom.bracketMount?.querySelector(`.b-match[data-match-id="${matchId}"]`);
      if (matchEl) {
        matchEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        triggerJumpPulse(matchEl);
      }
    });
    return;
  }

  if (viewerState.activeView !== 'teams') {
    switchView('teams');
  }
  requestAnimationFrame(() => {
    const cardEl = dom.teamsGrid?.querySelector(`.team-card[data-team-index="${teamIndex}"]`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      triggerJumpPulse(cardEl);
    }
  });
}

function switchView(nextView) {
  const view = nextView === 'tournament' ? 'tournament' : 'teams';
  viewerState.activeView = view;
  const isTournament = view === 'tournament';

  if (dom.teamsSection) dom.teamsSection.classList.toggle('is-hidden', isTournament);
  if (dom.tournamentSection) dom.tournamentSection.classList.toggle('is-hidden', !isTournament);

  if (dom.tabTeams) {
    dom.tabTeams.classList.toggle('is-active', !isTournament);
    dom.tabTeams.setAttribute('aria-selected', String(!isTournament));
  }
  if (dom.tabTournament) {
    dom.tabTournament.classList.toggle('is-active', isTournament);
    dom.tabTournament.setAttribute('aria-selected', String(isTournament));
  }

  if (isTournament && dom.bracketMount && viewerState.tournament) {
    requestAnimationFrame(() => {
      renderBracketConnectors(dom.bracketMount, viewerState.tournament, viewerState.teams, null);
    });
  }
}

function renderAll() {
  document.body.className = `bg-dark viewer-page${viewerState.showFighter ? '' : ' hide-fighter'}`;

  if (dom.fighterLabel) {
    dom.fighterLabel.textContent = viewerState.showFighter ? '表示' : '非表示';
  }
  if (dom.btnToggleFighter) {
    dom.btnToggleFighter.setAttribute('aria-pressed', String(viewerState.showFighter));
  }

  if (dom.modeBadge) {
    dom.modeBadge.classList.remove('is-preview', 'is-live');
    if (viewerState.mode === 'live-cloud' || viewerState.mode === 'live-sse') {
      dom.modeBadge.textContent = viewerState.sessionTitle
        ? `LIVE SYNC // ${viewerState.sessionTitle}`
        : 'LIVE SYNC // リアルタイム同期中';
      dom.modeBadge.classList.add('is-live');
    } else if (viewerState.mode === 'preview') {
      dom.modeBadge.textContent = 'LIVE PREVIEW // 閲覧専用';
      dom.modeBadge.classList.add('is-preview');
    } else {
      dom.modeBadge.textContent = 'VIEW ONLY // 閲覧専用';
    }
  }

  const totalPlayers = viewerState.teams.reduce(
    (sum, team) => sum + (team.slots || []).filter((s) => s?.player?.name).length,
    0
  );
  if (dom.statTeams) dom.statTeams.textContent = String(viewerState.teams.length);
  if (dom.statPlayers) dom.statPlayers.textContent = String(totalPlayers);
  if (dom.updatedAt) {
    dom.updatedAt.textContent = formatUpdatedAt(viewerState.updatedAt);
  }

  renderVenueStations();
  renderTeamsGrid();
  renderTournamentView();
  renderSearchResultsBar();
}

/* ==========================================================================
   読み取り専用チームカード拡大表示
   ========================================================================== */

function closeTeamDetailModal() {
  const overlay = dom.formationOverlay;
  if (!overlay || !overlay.classList.contains('is-active')) return;
  overlay.classList.add('is-leaving');
  setTimeout(() => {
    overlay.classList.remove('is-active', 'is-leaving');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = '';
    if (viewerState.lastFocusedBeforeOverlay && typeof viewerState.lastFocusedBeforeOverlay.focus === 'function') {
      viewerState.lastFocusedBeforeOverlay.focus();
    }
    viewerState.lastFocusedBeforeOverlay = null;
  }, 260);
}

function openTeamDetailModal(team, teamIndex) {
  const overlay = dom.formationOverlay;
  if (!overlay || !team) return;

  viewerState.lastFocusedBeforeOverlay = document.activeElement;

  const membersHtml = (team.slots || []).map((s, i) => `
    <li class="formation-member obs-static-member" style="--i:${i}">
      <span class="fm-index">${String(i + 1).padStart(2, '0')}</span>
      ${s?.player?.name
        ? `<span class="fm-name">${escapeHtml(s.player.name)}</span>
           <span class="fm-fighter">${escapeHtml(s.player.fighter ?? '')}</span>`
        : '<span class="fm-name is-vacant">VACANT</span>'}
    </li>`).join('');

  const tStatus = viewerState.tournament
    ? getTeamTournamentStatus(teamIndex, viewerState.tournament, viewerState.teams)
    : null;
  const statusHtml = tStatus
    ? `<div class="formation-tournament-status ${tStatus.badgeClass}">${escapeHtml(tStatus.label)}</div>`
    : '';

  overlay.style.setProperty('--team-color', team.color);
  overlay.innerHTML = `
    <div class="formation-card viewer-formation-card">
      <div class="formation-bar formation-bar-top"></div>
      <div class="formation-content">
        <div class="formation-emblem-wrap">
          <svg class="formation-emblem" viewBox="0 0 120 120" aria-hidden="true">
            <polygon class="emblem-outer" points="60,4 108,32 108,88 60,116 12,88 12,32" />
            <polygon class="emblem-inner" points="60,18 96,39 96,81 60,102 24,81 24,39" />
            <line class="emblem-line" x1="12" y1="60" x2="30" y2="60" />
            <line class="emblem-line" x1="90" y1="60" x2="108" y2="60" />
            <text class="emblem-letter" x="60" y="62">${escapeHtml(team.letter)}</text>
          </svg>
        </div>
        <div class="formation-info">
          <div class="formation-label-row">
            <div class="formation-label">UNIT ROSTER</div>
          </div>
          <div class="formation-team-name" id="viewer-formation-team-name">${escapeHtml(team.name)}</div>
          ${statusHtml}
          <ul class="formation-members">${membersHtml}</ul>
        </div>
      </div>
      <div class="formation-bar formation-bar-bottom"></div>
      <div class="formation-controls">
        <button type="button" class="btn btn-primary btn-formation-next" id="btn-viewer-close-overlay">
          <span>閉じる</span>
          <span class="shortcut-hint">Esc / クリック</span>
        </button>
      </div>
    </div>`;

  overlay.classList.add('is-active');
  overlay.setAttribute('aria-hidden', 'false');

  const closeBtn = overlay.querySelector('#btn-viewer-close-overlay');
  if (closeBtn) {
    setTimeout(() => closeBtn.focus(), 40);
  }
}

/* ==========================================================================
   データ読み込み & ライブプレビュー購読
   ========================================================================== */

function attachLivePreviewListeners() {
  if (liveListenersAttached) return;
  liveListenersAttached = true;

  if (typeof BroadcastChannel !== 'undefined') {
    liveChannel = new BroadcastChannel(CHANNEL_NAME);
    liveChannel.addEventListener('message', (e) => {
      if (viewerState.mode === 'shared' || viewerState.mode === 'error') return;
      if (e.data && e.data.type === 'STATE_SYNC' && e.data.state) {
        const s = e.data.state;
        if (Array.isArray(s.teams) && s.teams.length > 0) {
          viewerState.mode = 'preview';
          viewerState.teams = s.teams;
          viewerState.tournament = s.tournament || null;
          viewerState.stations = Array.isArray(s.settings?.stations) ? s.settings.stations : [];
          viewerState.showFighter = s.settings?.showFighter !== false;
          viewerState.updatedAt = Date.now();
          renderAll();
        }
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (viewerState.mode === 'shared' || viewerState.mode === 'error') return;
    if (e.key === STORAGE_KEY) {
      const preview = readLocalPreviewSnapshot();
      if (preview) {
        viewerState.mode = 'preview';
        viewerState.teams = preview.teams;
        viewerState.tournament = preview.tournament;
        viewerState.stations = preview.stations;
        viewerState.showFighter = preview.showFighter;
        viewerState.updatedAt = preview.updatedAt;
      } else {
        viewerState.mode = 'empty';
        viewerState.teams = [];
        viewerState.tournament = null;
        viewerState.stations = [];
      }
      renderAll();
    }
  });
}

function cleanupRealtimeSubscriptions() {
  if (cloudUnsubscribe) {
    try { cloudUnsubscribe(); } catch {}
    cloudUnsubscribe = null;
  }
  if (sseSource) {
    try { sseSource.close(); } catch {}
    sseSource = null;
  }
}

function applyIncomingRealtimeSnapshot(snapshot, { mode = 'live-sse', title = '', isInitial = false, preferredTab = null } = {}) {
  if (!snapshot || typeof snapshot !== 'object') return;
  viewerState.mode = mode;
  viewerState.errorMessage = '';
  viewerState.sessionTitle = title || viewerState.sessionTitle || '';
  viewerState.teams = Array.isArray(snapshot.teams) ? snapshot.teams : [];
  viewerState.tournament = snapshot.tournament || null;
  viewerState.stations = Array.isArray(snapshot.stations)
    ? snapshot.stations
    : (Array.isArray(snapshot.settings?.stations) ? snapshot.settings.stations : []);
  viewerState.showFighter = snapshot.showFighter !== undefined
    ? Boolean(snapshot.showFighter)
    : snapshot.settings?.showFighter !== false;
  viewerState.updatedAt = snapshot.updatedAt || Date.now();

  const remoteView = snapshot.activeView === 'tournament' && viewerState.tournament ? 'tournament' : 'teams';
  if (isInitial) {
    if (preferredTab === 'tournament' && viewerState.tournament) {
      switchView('tournament');
    } else if (preferredTab === 'teams') {
      switchView('teams');
    } else {
      switchView(remoteView);
    }
  } else if (remoteView !== lastSyncedActiveView) {
    switchView(remoteView);
  }
  lastSyncedActiveView = remoteView;
  renderAll();
}

function connectLocalSseLive({ preferredTab = null } = {}) {
  if (typeof EventSource === 'undefined') return false;
  let initialReceived = false;
  try {
    sseSource = new EventSource('/api/live-events');
    sseSource.addEventListener('state', (ev) => {
      try {
        const snap = JSON.parse(ev.data);
        const isFirst = !initialReceived;
        initialReceived = true;
        applyIncomingRealtimeSnapshot(snap, {
          mode: 'live-sse',
          isInitial: isFirst,
          preferredTab: isFirst ? preferredTab : null,
        });
      } catch {
        // 無視
      }
    });
    sseSource.onerror = () => {
      if (!initialReceived && viewerState.teams.length === 0) {
        if (dom.updatedAt) dom.updatedAt.textContent = 'LIVE待機中...';
      }
    };
  } catch {
    return false;
  }

  fetch('/api/live-state', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (data?.snapshot && !initialReceived) {
        initialReceived = true;
        applyIncomingRealtimeSnapshot(data.snapshot, {
          mode: 'live-sse',
          isInitial: true,
          preferredTab,
        });
      }
    })
    .catch(() => {});
  return true;
}

async function loadDataFromLocation({ applyTabFromUrl = true } = {}) {
  const { dataToken, sessionId, isLive, tab } = parseViewerHashOrSearch(window.location);
  cleanupRealtimeSubscriptions();
  lastSyncedActiveView = null;

  // 1. Firebase クラウドセッション (?session=...)
  if (sessionId) {
    viewerState.mode = 'live-cloud';
    viewerState.errorMessage = '';
    if (applyTabFromUrl && tab === 'tournament') {
      switchView('tournament');
    }
    renderAll();

    cloudUnsubscribe = await watchPublicSession(sessionId, {
      onConnecting: () => {
        if (dom.updatedAt) dom.updatedAt.textContent = '同期接続中...';
      },
      onState: (parsedState, { isInitial, title, updatedAt }) => {
        applyIncomingRealtimeSnapshot(
          { ...parsedState, updatedAt },
          {
            mode: 'live-cloud',
            title,
            isInitial,
            preferredTab: applyTabFromUrl ? tab : null,
          }
        );
      },
      onError: (msg) => {
        viewerState.mode = 'error';
        viewerState.errorMessage = msg;
        renderAll();
      },
    });
    return;
  }

  // 2. ローカルサーバー SSE リアルタイム共有 (?live=1)
  if (isLive) {
    viewerState.mode = 'live-sse';
    viewerState.errorMessage = '';
    if (applyTabFromUrl && tab) {
      switchView(tab);
    }
    connectLocalSseLive({ preferredTab: applyTabFromUrl ? tab : null });
    renderAll();
    return;
  }

  // 3. URL 埋め込みスナップショット (#d=...)
  if (dataToken) {
    const decoded = await decodeShareSnapshot(dataToken);
    if (!decoded) {
      viewerState.mode = 'error';
      viewerState.errorMessage = '';
      viewerState.teams = [];
      viewerState.tournament = null;
      viewerState.stations = [];
      viewerState.updatedAt = null;
      renderAll();
      return;
    }

    viewerState.mode = 'shared';
    viewerState.errorMessage = '';
    viewerState.teams = decoded.teams;
    viewerState.tournament = decoded.tournament;
    viewerState.stations = decoded.stations || [];
    viewerState.showFighter = decoded.showFighter;
    viewerState.updatedAt = decoded.updatedAt;

    if (applyTabFromUrl) {
      if (tab === 'tournament' && decoded.tournament) {
        switchView('tournament');
      } else {
        switchView('teams');
      }
    }
    renderAll();
    return;
  }

  // 4. トークンが無い場合: 同一ブラウザプレビュー（またはローカルサーバーAPIがあれば自動接続）
  const preview = readLocalPreviewSnapshot();
  attachLivePreviewListeners();

  if (preview) {
    viewerState.mode = 'preview';
    viewerState.teams = preview.teams;
    viewerState.tournament = preview.tournament;
    viewerState.stations = preview.stations;
    viewerState.showFighter = preview.showFighter;
    viewerState.updatedAt = preview.updatedAt;
    if (applyTabFromUrl) {
      if (tab === 'tournament' && preview.tournament) {
        switchView('tournament');
      } else {
        switchView('teams');
      }
    }
  } else {
    viewerState.mode = 'empty';
    viewerState.teams = [];
    viewerState.tournament = null;
    viewerState.stations = [];
    viewerState.updatedAt = null;
    if (applyTabFromUrl) {
      switchView('teams');
    }
    connectLocalSseLive({ preferredTab: applyTabFromUrl ? tab : null });
  }

  renderAll();
}

function initViewer() {
  loadDataFromLocation({ applyTabFromUrl: true });

  window.addEventListener('hashchange', () => {
    loadDataFromLocation({ applyTabFromUrl: true });
  });

  const handleResize = () => {
    if (viewerState.activeView === 'tournament' && dom.bracketMount && viewerState.tournament) {
      renderBracketConnectors(dom.bracketMount, viewerState.tournament, viewerState.teams, null);
    }
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));

  if (dom.tabTeams) {
    dom.tabTeams.addEventListener('click', () => switchView('teams'));
  }
  if (dom.tabTournament) {
    dom.tabTournament.addEventListener('click', () => switchView('tournament'));
  }

  if (dom.bracketFilters) {
    dom.bracketFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('.obs-team-tab[data-filter]');
      if (!btn) return;
      viewerState.filterMode = btn.dataset.filter;
      renderTournamentView();
    });
  }

  if (dom.searchInput) {
    dom.searchInput.addEventListener('input', () => {
      viewerState.query = dom.searchInput.value;
      renderTeamsGrid();
      applyTournamentSearchHighlight();
      renderSearchResultsBar();
    });
  }

  if (dom.btnClearSearch) {
    dom.btnClearSearch.addEventListener('click', () => {
      viewerState.query = '';
      if (dom.searchInput) {
        dom.searchInput.value = '';
        dom.searchInput.focus();
      }
      renderTeamsGrid();
      applyTournamentSearchHighlight();
      renderSearchResultsBar();
    });
  }

  if (dom.searchResults) {
    dom.searchResults.addEventListener('click', (e) => {
      const chip = e.target.closest('.viewer-jump-chip');
      if (!chip) return;
      handleJumpToTeamOrMatch(chip);
    });
  }

  if (dom.venueStations) {
    dom.venueStations.addEventListener('click', (e) => {
      const chip = e.target.closest('.viewer-venue-chip.is-clickable[data-jump-match]');
      if (!chip) return;
      handleJumpToTeamOrMatch(chip);
    });
  }

  if (dom.btnToggleFighter) {
    dom.btnToggleFighter.addEventListener('click', () => {
      viewerState.showFighter = !viewerState.showFighter;
      renderAll();
      showToast(viewerState.showFighter ? 'ファイター名を表示します' : 'ファイター名を非表示にしました', 1800);
    });
  }

  if (dom.teamsGrid) {
    dom.teamsGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.team-card.is-viewable');
      if (!card) return;
      const idx = parseInt(card.dataset.teamIndex, 10);
      if (Number.isInteger(idx) && viewerState.teams[idx]) {
        openTeamDetailModal(viewerState.teams[idx], idx);
      }
    });
    dom.teamsGrid.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.code === 'Space') {
        const card = e.target.closest('.team-card.is-viewable');
        if (card) {
          e.preventDefault();
          const idx = parseInt(card.dataset.teamIndex, 10);
          if (Number.isInteger(idx) && viewerState.teams[idx]) {
            openTeamDetailModal(viewerState.teams[idx], idx);
          }
        }
      }
    });
  }

  if (dom.formationOverlay) {
    dom.formationOverlay.addEventListener('click', (e) => {
      if (e.target.closest('.viewer-formation-card') && !e.target.closest('#btn-viewer-close-overlay')) {
        return;
      }
      closeTeamDetailModal();
    });
  }

  if (dom.bracketMount) {
    dom.bracketMount.addEventListener('click', (e) => {
      const downloadBtn = e.target.closest('[data-download-result-image]');
      if (downloadBtn) {
        e.stopPropagation();
        triggerResultImageDownload(viewerState.tournament, viewerState.teams, {
          title: viewerState.sessionTitle || '',
          showFighter: viewerState.showFighter,
          onNotify: showToast,
          buttonEl: downloadBtn,
        });
        return;
      }
      const resultTrigger = e.target.closest('[data-open-result-modal], .b-champion-banner');
      if (!resultTrigger) return;
      const selectedText = window.getSelection?.()?.toString();
      if (selectedText && !e.target.closest('[data-open-result-modal]')) return;
      e.stopPropagation();
      openResultModal(viewerState.tournament, viewerState.teams, {
        title: viewerState.sessionTitle || '',
        showFighter: viewerState.showFighter,
        onNotify: showToast,
      });
    });
  }

  window.addEventListener('keydown', (e) => {
    if (isResultModalOpen()) return;
    if (e.key === 'Escape' && dom.formationOverlay?.classList.contains('is-active')) {
      e.preventDefault();
      closeTeamDetailModal();
    }
  });
}

document.addEventListener('DOMContentLoaded', initViewer);
