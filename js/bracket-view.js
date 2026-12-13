/**
 * bracket-view.js - OBSブラウザソース用のダブルイリミネーション・トーナメント単体ページ
 *
 * クエリパラメータ:
 *   ?filter=all    : 'all'（全体） | 'winners'（Winners & GFのみ） | 'losers'（Losersのみ）
 *   ?bg=transparent: 'transparent'（OBS透過・既定） | 'dark' | 'stage'
 *   ?hud=0         : '0' を指定すると下部のヘルパーバーを初期状態で非表示（OBS取り込み用）
 *   ?data=...      : 別環境（OBSの独立CEF等）でも同じトーナメント状態を再現するBase64スナップショット
 */

import { store } from './state.js';
import { sessionSync } from './session-sync.js';
import { createPlayer, SAMPLE_PLAYERS, recommendedTeamCount } from './participants.js';
import { initializeDraft } from './draft-engine.js';
import {
  generateAndSaveTournament, updateMatchResult, swapTournamentSlots,
  canAutoAssignStations, autoAssignAllStations, autoAssignStationToMatch, setMatchStation,
  getStationOccupancy, getUnassignedReadyMatches,
} from './tournament-engine.js';
import {
  renderTournamentBracket, encodeTournamentSnapshot, decodeTournamentSnapshot,
  captureBracketAnimationSnapshot, applyBracketProgressionAnimations, renderBracketConnectors,
  openResultModal, isResultModalOpen, syncResultModalIfOpen, triggerResultImageDownload,
} from './bracket-renderer.js';
import { animation } from './animation.js';

const $ = (id) => document.getElementById(id);

const dom = {
  mount: $('obs-bracket-mount'),
  helperBar: $('obs-helper-bar'),
  filterTabs: $('obs-filter-tabs'),
  btnAutoStations: $('btn-obs-auto-stations'),
  btnShuffle: $('btn-obs-shuffle'),
  btnAlpha: $('btn-obs-alpha'),
  btnInteractive: $('btn-obs-interactive'),
  interactiveLabel: $('obs-interactive-label'),
  btnBg: $('btn-obs-bg'),
  bgLabel: $('obs-bg-label'),
  btnCopyUrl: $('btn-obs-copy-url'),
  btnHideBar: $('btn-obs-hide-bar'),
  toast: $('toast'),
};

let toastTimer = null;
function showToast(message, duration = 2600) {
  if (!dom.toast) return;
  dom.toast.textContent = message;
  dom.toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-show'), duration);
}

const params = new URLSearchParams(window.location.search);
let filterMode = ['all', 'winners', 'losers'].includes(params.get('filter')) ? params.get('filter') : 'all';
let bgMode = ['transparent', 'dark', 'stage'].includes(params.get('bg')) ? params.get('bg') : 'transparent';
let isInteractive = params.get('hud') !== '0';
const hideHudParam = params.get('hud') === '0' || Boolean(window.obsstudio);

const embeddedSnapshot = decodeTournamentSnapshot(params.get('data'));
let lastBracketSnapshot = null;

function resolveTournamentData(state) {
  if (state.tournament && state.teams && state.teams.length >= 2) {
    return {
      tournament: state.tournament,
      teams: state.teams,
      stations: state.settings?.stations || [],
    };
  }
  if (embeddedSnapshot && embeddedSnapshot.tournament && embeddedSnapshot.teams) {
    return {
      tournament: embeddedSnapshot.tournament,
      teams: embeddedSnapshot.teams,
      stations: embeddedSnapshot.stations || state.settings?.stations || [],
    };
  }
  return {
    tournament: state.tournament,
    teams: state.teams || [],
    stations: state.settings?.stations || [],
  };
}

function syncUrlParams() {
  const url = new URL(window.location.href);
  url.searchParams.set('filter', filterMode);
  url.searchParams.set('bg', bgMode);
  if (sessionSync.sessionId) {
    url.searchParams.set('session', sessionSync.sessionId);
    url.searchParams.delete('edit');
    url.searchParams.delete('data');
  } else {
    const snap = encodeTournamentSnapshot(store.getState());
    if (snap) {
      url.searchParams.set('data', snap);
    }
  }
  window.history.replaceState(null, '', url.toString());
}

function buildObsUrl() {
  const url = new URL(window.location.href);
  url.searchParams.set('filter', filterMode);
  url.searchParams.set('bg', bgMode);
  url.searchParams.set('hud', '0');
  if (sessionSync.sessionId) {
    url.searchParams.set('session', sessionSync.sessionId);
    url.searchParams.delete('edit');
    url.searchParams.delete('data');
  } else {
    const snap = encodeTournamentSnapshot(store.getState());
    if (snap) {
      url.searchParams.set('data', snap);
    }
  }
  return url.toString();
}

function render() {
  const state = store.getState();
  const { tournament, teams, stations } = resolveTournamentData(state);
  const readonly = !sessionSync.canEdit();
  if (readonly) isInteractive = false;

  document.body.className = `obs-bracket-page bg-${bgMode}${readonly ? ' is-readonly' : ''}`;

  if (dom.btnShuffle) dom.btnShuffle.classList.toggle('is-hidden', readonly);
  if (dom.btnAlpha) dom.btnAlpha.classList.toggle('is-hidden', readonly);
  if (dom.btnInteractive) dom.btnInteractive.classList.toggle('is-hidden', readonly);
  if (dom.btnAutoStations) dom.btnAutoStations.classList.toggle('is-hidden', readonly);

  const bgNames = { transparent: 'OBS透過', dark: 'ダーク', stage: 'ステージ' };
  if (dom.bgLabel) dom.bgLabel.textContent = bgNames[bgMode] || bgMode;
  if (dom.interactiveLabel) dom.interactiveLabel.textContent = isInteractive ? '有効' : '閲覧のみ';
  if (dom.btnAutoStations) {
    dom.btnAutoStations.disabled = !canAutoAssignStations(tournament, stations);
  }

  if (dom.filterTabs) {
    dom.filterTabs.querySelectorAll('.obs-team-tab').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.filter === filterMode);
    });
  }

  const prevSnap = lastBracketSnapshot;
  dom.mount.innerHTML = renderTournamentBracket(tournament, teams, {
    interactive: isInteractive,
    filter: filterMode,
    stations,
  });
  if (tournament && prevSnap && prevSnap.createdAt === tournament.createdAt) {
    applyBracketProgressionAnimations(dom.mount, prevSnap, tournament);
  } else if (tournament && prevSnap && prevSnap.createdAt !== tournament.createdAt) {
    animation.playTournamentCreation(dom.mount, teams, {
      mode: tournament.seedMode === 'alphabetical' ? 'alphabetical' : 'random',
    });
  }
  renderBracketConnectors(dom.mount, tournament, teams, prevSnap);
  if (tournament && prevSnap && tournament.championTeamIndex !== null && tournament.championTeamIndex !== prevSnap.championTeamIndex) {
    const champTeam = teams[tournament.championTeamIndex];
    if (champTeam) animation.playChampionCelebration(champTeam);
  }
  lastBracketSnapshot = captureBracketAnimationSnapshot(tournament);
  syncResultModalIfOpen(tournament, teams, {
    title: sessionSync.getInfo().title || '',
    showFighter: state.settings?.showFighter !== false,
    onNotify: showToast,
  });
}

async function init() {
  const urlSessionId = params.get('session')?.trim() || '';
  const current = store.getState();
  if (!urlSessionId && current.players.length === 0 && !embeddedSnapshot) {
    const players = SAMPLE_PLAYERS.map(([n, f]) => createPlayer(n, f));
    initializeDraft(players, recommendedTeamCount(players.length), 'round');
  }
  if (!urlSessionId && !store.getState().tournament && !embeddedSnapshot && store.getState().teams.length >= 2) {
    generateAndSaveTournament({ shuffle: true });
  }

  if (hideHudParam) {
    dom.helperBar.classList.add('is-hidden');
  }

  store.subscribe((state, meta) => {
    if (meta?.source === 'local') {
      sessionSync.schedulePush(state);
    }
    syncUrlParams();
    render();
  });
  sessionSync.subscribeStatus(() => render());
  render();

  window.addEventListener('resize', () => {
    const { tournament, teams } = resolveTournamentData(store.getState());
    renderBracketConnectors(dom.mount, tournament, teams, null);
  });

  dom.filterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.obs-team-tab');
    if (!btn) return;
    filterMode = btn.dataset.filter;
    syncUrlParams();
    render();
  });

  if (dom.btnAutoStations) {
    dom.btnAutoStations.addEventListener('click', () => {
      if (!sessionSync.canEdit()) return;
      const state = store.getState();
      const { assigned } = autoAssignAllStations();
      if (assigned.length > 0) {
        syncUrlParams();
        render();
        showToast(`⚡ ${assigned.length}試合に空き台を割り当てました`);
      } else {
        const { autoFreeStations } = getStationOccupancy(state.tournament, state.settings?.stations || []);
        const waiting = getUnassignedReadyMatches(state.tournament);
        if (autoFreeStations.length === 0) {
          showToast('自動割当できる空き台がありません');
        } else if (waiting.length === 0) {
          showToast('割り当て待ちの試合がありません');
        }
      }
    });
  }

  const recreateBracket = (mode) => {
    if (!sessionSync.canEdit()) return;
    const state = store.getState();
    if (!state.teams || state.teams.length < 2) return;
    const hasProgress = state.tournament && Object.values(state.tournament.matches || {}).some(
      m => !m.isAutoResolved && m.status === 'completed'
    );
    const actionLabel = mode === 'alphabetical' ? 'アルファベット順 (A→Z) に並べ替える' : '再シャッフルする';
    if (hasProgress && !confirm(`進行中の試合結果があります。${actionLabel}とリセットされますがよろしいですか？`)) {
      return;
    }
    const isAlphabetical = mode === 'alphabetical';
    lastBracketSnapshot = null;
    generateAndSaveTournament({
      shuffle: !isAlphabetical,
      order: isAlphabetical ? 'alphabetical' : 'random',
    });
    syncUrlParams();
    render();
    const { teams } = resolveTournamentData(store.getState());
    animation.playTournamentCreation(dom.mount, teams, { mode: isAlphabetical ? 'alphabetical' : 'random' });
    showToast(isAlphabetical
      ? 'トーナメントをアルファベット順 (A→Z) で再作成しました'
      : 'トーナメントをランダム再振り分けしました');
  };

  dom.btnShuffle.addEventListener('click', () => recreateBracket('random'));
  if (dom.btnAlpha) {
    dom.btnAlpha.addEventListener('click', () => recreateBracket('alphabetical'));
  }

  dom.btnInteractive.addEventListener('click', () => {
    if (!sessionSync.canEdit()) return;
    isInteractive = !isInteractive;
    render();
  });

  dom.btnBg.addEventListener('click', () => {
    const modes = ['transparent', 'dark', 'stage'];
    bgMode = modes[(modes.indexOf(bgMode) + 1) % modes.length];
    syncUrlParams();
    render();
  });

  dom.btnCopyUrl.addEventListener('click', async () => {
    const obsUrl = buildObsUrl();
    try {
      await navigator.clipboard.writeText(obsUrl);
      showToast('OBSブラウザソース用URLをコピーしました！');
    } catch {
      prompt('OBSブラウザソースに貼り付けるURL:', obsUrl);
    }
  });

  dom.btnHideBar.addEventListener('click', () => {
    dom.helperBar.classList.add('is-hidden');
    showToast('ヘルパーバーを隠しました（Hキーで再表示）', 2200);
  });

  // トーナメント表内の勝敗・スコア・対戦台操作
  dom.mount.addEventListener('change', (e) => {
    if (!isInteractive || !sessionSync.canEdit()) return;
    const selectEl = e.target.closest('.b-station-select[data-station-match]');
    if (!selectEl) return;
    const matchId = selectEl.dataset.stationMatch;
    const stationId = selectEl.value || null;
    const res = setMatchStation(matchId, stationId);
    if (!res) return;
    syncUrlParams();
    if (!res.station) {
      showToast(`${res.match.code} の対戦台を解除しました`);
    } else if (res.movedFromMatch) {
      showToast(`${res.match.code} に「${res.station.name}」を設定しました（${res.movedFromMatch.code} から移動）`);
    } else {
      const verb = res.match.status === 'pending' ? 'を事前予約' : 'を設定';
      showToast(`${res.match.code} に「${res.station.name}」${verb}しました`);
    }
  });

  dom.mount.addEventListener('click', (e) => {
    const downloadBtn = e.target.closest('[data-download-result-image]');
    if (downloadBtn) {
      e.stopPropagation();
      const currentState = store.getState();
      const { tournament, teams } = resolveTournamentData(currentState);
      triggerResultImageDownload(tournament, teams, {
        title: sessionSync.getInfo().title || '',
        showFighter: currentState.settings?.showFighter !== false,
        onNotify: showToast,
        buttonEl: downloadBtn,
      });
      return;
    }
    const resultTrigger = e.target.closest('[data-open-result-modal], .b-champion-banner');
    if (resultTrigger) {
      const selectedText = window.getSelection?.()?.toString();
      if (!selectedText || e.target.closest('[data-open-result-modal]')) {
        e.stopPropagation();
        const currentState = store.getState();
        const { tournament, teams } = resolveTournamentData(currentState);
        openResultModal(tournament, teams, {
          title: sessionSync.getInfo().title || '',
          showFighter: currentState.settings?.showFighter !== false,
          onNotify: showToast,
        });
        return;
      }
    }
    if (!isInteractive || !sessionSync.canEdit()) return;

    const autoBtn = e.target.closest('.b-station-auto-btn[data-auto-station-match]');
    if (autoBtn) {
      e.stopPropagation();
      const res = autoAssignStationToMatch(autoBtn.dataset.autoStationMatch);
      if (res.ok) {
        syncUrlParams();
        showToast(`⚡ ${res.match.code} に空き台「${res.station.name}」を設定しました`);
      } else if (res.reason === 'no_free_station') {
        showToast('自動割当できる空き台がありません');
      }
      return;
    }

    if (e.target.closest('.b-match-station-ctrl')) {
      return;
    }

    const scoreBtn = e.target.closest('.b-score-btn');
    if (scoreBtn) {
      e.stopPropagation();
      const matchId = scoreBtn.dataset.matchId;
      const slot = scoreBtn.dataset.slot;
      const delta = parseInt(scoreBtn.dataset.scoreDelta, 10) || 0;
      const m = store.getState().tournament?.matches?.[matchId];
      if (!m) return;
      if (slot === 'A') {
        updateMatchResult(matchId, { scoreA: (m.scoreA || 0) + delta });
      } else {
        updateMatchResult(matchId, { scoreB: (m.scoreB || 0) + delta });
      }
      return;
    }

    const clearBtn = e.target.closest('.b-match-clear');
    if (clearBtn) {
      e.stopPropagation();
      updateMatchResult(clearBtn.dataset.clearMatch, { winnerSlot: null });
      showToast('試合の勝敗を取り消しました');
      return;
    }

    const winSlotEl = e.target.closest('.b-slot.is-clickable[data-win-slot]');
    if (winSlotEl) {
      updateMatchResult(winSlotEl.dataset.matchId, { winnerSlot: winSlotEl.dataset.winSlot });
    }
  });

  // OBSプレビュー画面上でのドラッグ＆ドロップ入れ替え
  let draggedBracketSlot = null;
  dom.mount.addEventListener('dragstart', (e) => {
    if (!isInteractive || !sessionSync.canEdit()) { e.preventDefault(); return; }
    const slotEl = e.target.closest('.b-slot[draggable="true"][data-swap-match]');
    if (!slotEl) { e.preventDefault(); return; }
    draggedBracketSlot = {
      matchId: slotEl.dataset.swapMatch,
      slot: slotEl.dataset.swapSlot,
    };
    slotEl.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(draggedBracketSlot));
    }
  });
  dom.mount.addEventListener('dragend', () => {
    draggedBracketSlot = null;
    dom.mount.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
      el.classList.remove('is-dragging', 'is-drag-over');
    });
  });
  dom.mount.addEventListener('dragover', (e) => {
    if (!draggedBracketSlot || !isInteractive) return;
    const targetEl = e.target.closest('.b-slot.is-drop-target[data-swap-match]');
    if (!targetEl) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    dom.mount.querySelectorAll('.is-drag-over').forEach(el => {
      if (el !== targetEl) el.classList.remove('is-drag-over');
    });
    targetEl.classList.add('is-drag-over');
  });
  dom.mount.addEventListener('dragleave', (e) => {
    const targetEl = e.target.closest('.b-slot.is-drop-target');
    if (targetEl && !targetEl.contains(e.relatedTarget)) {
      targetEl.classList.remove('is-drag-over');
    }
  });
  dom.mount.addEventListener('drop', (e) => {
    if (!draggedBracketSlot || !isInteractive || !sessionSync.canEdit()) return;
    const targetEl = e.target.closest('.b-slot.is-drop-target[data-swap-match]');
    dom.mount.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
      el.classList.remove('is-dragging', 'is-drag-over');
    });
    if (!targetEl) return;
    e.preventDefault();
    e.stopPropagation();

    const to = {
      matchId: targetEl.dataset.swapMatch,
      slot: targetEl.dataset.swapSlot,
    };
    const from = draggedBracketSlot;
    draggedBracketSlot = null;

    if (from.matchId === to.matchId && from.slot === to.slot) return;
    if (swapTournamentSlots(from, to)) {
      syncUrlParams();
      render();
      showToast('トーナメントのチーム配置を入れ替えました');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (isResultModalOpen()) return;
    if (e.key === 'h' || e.key === 'H') {
      dom.helperBar.classList.toggle('is-hidden');
    }
  });

  if (urlSessionId) {
    await sessionSync.init({ store });
  }
}

document.addEventListener('DOMContentLoaded', init);
