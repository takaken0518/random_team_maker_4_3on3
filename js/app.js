/**
 * app.js - メインコントローラー（UI描画・参加者管理・ドラフト進行）
 */

import { store, createDefaultStations } from './state.js';
import {
  sessionSync,
  parseSessionInput,
  buildSessionUrls,
  getRecentSessions,
  removeRecentSession,
} from './session-sync.js';
import {
  getFirebaseConfig,
  isLocalOrPrivateHost,
  parseFirebaseConfigInput,
  saveLocalFirebaseConfig,
  clearLocalFirebaseConfig,
} from './firebase-config.js';
import {
  createPlayer, readCsvFile, validateTeamConfig, recommendedTeamCount, SAMPLE_PLAYERS,
} from './participants.js';
import {
  initializeDraft, getCurrentStep, selectNextWinner, commitWinner, undoStep, quickAssignTeams, renameTeam, swapTeamSlots, TEAM_COLORS,
} from './draft-engine.js';
import {
  generateAndSaveTournament, updateMatchResult, resetTournamentResults, swapTournamentSlots,
  getStationOccupancy, getUnassignedReadyMatches, canAutoAssignStations, autoAssignAllStations, autoAssignStationToMatch,
  assignNextMatchToStation, setMatchStation, clearAllMatchStations, saveStationsConfig, toggleAutoAssignStations,
  setStationKind, selectPrimaryStreamStation,
} from './tournament-engine.js';
import {
  renderTournamentBracket, renderStationChips, encodeTournamentSnapshot,
  captureBracketAnimationSnapshot, applyBracketProgressionAnimations, renderBracketConnectors,
  openResultModal, isResultModalOpen, syncResultModalIfOpen, triggerResultImageDownload,
} from './bracket-renderer.js';
import { buildViewerUrl } from './share-codec.js';
import { renderQrSvg, renderQrDataUrl } from './qr-code.js';
import { animation } from './animation.js';
import { sound } from './audio.js';

const $ = (id) => document.getElementById(id);

const dom = {
  confettiCanvas: $('confetti-canvas'),
  progressCurrent: $('progress-current'),
  progressTotal: $('progress-total'),
  progressBarFill: $('progress-bar-fill'),
  statUnits: $('stat-units'),
  stageCard: $('stage-card'),
  stageTeam: $('stage-team'),
  stageSlot: $('stage-slot'),
  stageStatus: $('stage-status'),
  stageRemaining: $('stage-remaining'),
  stagePlayerName: $('stage-player-name'),
  stageFighterName: $('stage-fighter-name'),
  teamsGrid: $('teams-grid'),
  controlBar: $('control-bar'),
  btnDrawNext: $('btn-draw-next'),
  btnQuickDraft: $('btn-quick-draft'),
  btnUndo: $('btn-undo'),
  btnOpenParticipants: $('btn-open-participants'),
  btnToggleFighter: $('btn-toggle-fighter'),
  fighterModeLabel: $('fighter-mode-label'),
  btnToggleBg: $('btn-toggle-bg'),
  bgModeLabel: $('bg-mode-label'),
  btnReset: $('btn-reset'),
  btnShareViewer: $('btn-share-viewer'),
  formationOverlay: $('formation-overlay'),
  // 共有モーダル
  modalShareViewer: $('modal-share-viewer'),
  btnCloseShareViewer: $('btn-close-share-viewer'),
  btnCancelShareViewer: $('btn-cancel-share-viewer'),
  shareModeBanner: $('share-mode-banner'),
  shareModeBadge: $('share-mode-badge'),
  shareModeDesc: $('share-mode-desc'),
  shareRealtimeCta: $('share-realtime-cta'),
  shareRealtimeCtaText: $('share-realtime-cta-text'),
  btnStartRealtimeFromShare: $('btn-start-realtime-from-share'),
  btnOpenSessionFromShare: $('btn-open-session-from-share'),
  shareHostTargetGroup: $('share-host-target-group'),
  shareInitialTabGroup: $('share-initial-tab-group'),
  inputShareUrl: $('input-share-url'),
  shareUrlNote: $('share-url-note'),
  shareQrPreview: $('share-qr-preview'),
  shareQrCaption: $('share-qr-caption'),
  btnZoomShareQr: $('btn-zoom-share-qr'),
  btnDownloadShareQr: $('btn-download-share-qr'),
  linkPreviewViewer: $('link-preview-viewer'),
  btnCopyShareUrl: $('btn-copy-share-url'),
  // QR拡大モーダル
  modalQrZoom: $('modal-qr-zoom'),
  btnCloseQrZoom: $('btn-close-qr-zoom'),
  btnFooterCloseQrZoom: $('btn-footer-close-qr-zoom'),
  qrZoomFrame: $('qr-zoom-frame'),
  qrZoomSubtitle: $('qr-zoom-subtitle'),
  qrZoomUrl: $('qr-zoom-url'),
  btnDownloadZoomQr: $('btn-download-zoom-qr'),
  btnCopyZoomQrUrl: $('btn-copy-zoom-qr-url'),
  // ビュー切替 & トーナメント
  tabViewDraft: $('tab-view-draft'),
  tabViewTournament: $('tab-view-tournament'),
  draftViewContainer: $('draft-view-container'),
  tournamentViewContainer: $('tournament-view-container'),
  stageTournamentCta: $('stage-tournament-cta'),
  btnStageCreateTournament: $('btn-stage-create-tournament'),
  btnStageCreateTournamentAlpha: $('btn-stage-create-tournament-alpha'),
  btnOpenTournament: $('btn-open-tournament'),
  btnShuffleTournament: $('btn-shuffle-tournament'),
  btnAlphaTournament: $('btn-alpha-tournament'),
  btnResetTournamentScores: $('btn-reset-tournament-scores'),
  linkObsBracket: $('link-obs-bracket'),
  btnBackToDraft: $('btn-back-to-draft'),
  tournamentMetaBadge: $('tournament-meta-badge'),
  tournamentBracketMount: $('tournament-bracket-mount'),
  // 対戦台管理バー
  stationPanel: $('station-panel'),
  stationSummaryBadge: $('station-summary-badge'),
  stationWaitingBadge: $('station-waiting-badge'),
  stationFreeplayBadge: $('station-freeplay-badge'),
  selectStreamStation: $('select-stream-station'),
  btnToggleAutoStation: $('btn-toggle-auto-station'),
  autoStationLabel: $('auto-station-label'),
  btnAutoAssignStations: $('btn-auto-assign-stations'),
  btnClearAllStations: $('btn-clear-all-stations'),
  btnOpenStations: $('btn-open-stations'),
  stationChips: $('station-chips'),
  // 対戦台設定モーダル
  modalStations: $('modal-stations'),
  btnCloseStations: $('btn-close-stations'),
  btnCancelStations: $('btn-cancel-stations'),
  btnSaveStations: $('btn-save-stations'),
  inputStationCount: $('input-station-count'),
  btnStationCountMinus: $('btn-station-count-minus'),
  btnStationCountPlus: $('btn-station-count-plus'),
  btnGenerateStations: $('btn-generate-stations'),
  btnAddStreamStation: $('btn-add-stream-station'),
  btnAddFreeplayStation: $('btn-add-freeplay-station'),
  stationAddForm: $('station-add-form'),
  inputStationName: $('input-station-name'),
  inputStationKind: $('input-station-kind'),
  inputStationAuto: $('input-station-auto'),
  stationEditCount: $('station-edit-count'),
  stationEditList: $('station-edit-list'),
  checkboxAutoAssignStations: $('checkbox-auto-assign-stations'),
  // 参加者モーダル
  modalParticipants: $('modal-participants'),
  playerForm: $('player-form'),
  inputName: $('input-player-name'),
  inputFighter: $('input-player-fighter'),
  btnAddPlayer: $('btn-add-player'),
  btnCancelEdit: $('btn-cancel-edit'),
  inputCsv: $('input-csv-file'),
  btnLoadSample: $('btn-load-sample'),
  btnClearPlayers: $('btn-clear-players'),
  playerList: $('player-list'),
  playerCount: $('player-count'),
  inputTeamCount: $('input-team-count'),
  btnTeamMinus: $('btn-team-minus'),
  btnTeamPlus: $('btn-team-plus'),
  btnTeamAuto: $('btn-team-auto'),
  teamValidation: $('team-validation'),
  teamPreview: $('team-preview'),
  checkboxShowFighter: $('checkbox-show-fighter'),
  checkboxSound: $('checkbox-sound'),
  applyWarning: $('apply-warning'),
  btnSaveStartDraft: $('btn-save-start-draft'),
  btnCancelParticipants: $('btn-cancel-participants'),
  btnCloseParticipants: $('btn-close-participants'),
  // リセット
  modalReset: $('modal-reset'),
  btnConfirmReset: $('btn-confirm-reset'),
  btnCancelReset: $('btn-cancel-reset'),
  btnCloseReset: $('btn-close-reset'),
  // セッション共有
  btnSessionPill: $('btn-session-pill'),
  sessionPillLabel: $('session-pill-label'),
  sessionPillRole: $('session-pill-role'),
  readonlyBanner: $('readonly-banner'),
  readonlyBannerText: $('readonly-banner-text'),
  btnBannerCopyUrl: $('btn-banner-copy-url'),
  btnBannerUnlock: $('btn-banner-unlock'),
  btnOpenSession: $('btn-open-session'),
  modalSession: $('modal-session'),
  btnCloseSession: $('btn-close-session'),
  btnFooterCloseSession: $('btn-footer-close-session'),
  sessionViewLocal: $('session-view-local'),
  formCreateSession: $('form-create-session'),
  inputSessionTitle: $('input-session-title'),
  inputSessionEditKey: $('input-session-edit-key'),
  btnCreateSession: $('btn-create-session'),
  formJoinSession: $('form-join-session'),
  inputJoinSession: $('input-join-session'),
  btnJoinSession: $('btn-join-session'),
  recentSessionsList: $('recent-sessions-list'),
  sessionViewActive: $('session-view-active'),
  sessionActiveRoleBadge: $('session-active-role-badge'),
  sessionActiveId: $('session-active-id'),
  sessionActiveSyncMeta: $('session-active-sync-meta'),
  sessionActiveError: $('session-active-error'),
  sessionTitleBox: $('session-title-box'),
  inputActiveSessionTitle: $('input-active-session-title'),
  btnSaveSessionTitle: $('btn-save-session-title'),
  inputViewUrl: $('input-view-url'),
  btnCopyViewUrl: $('btn-copy-view-url'),
  btnSessionShowQr: $('btn-session-show-qr'),
  btnCopyObsBracket: $('btn-copy-obs-bracket'),
  btnCopyObsTeam: $('btn-copy-obs-team'),
  sessionOrganizerBox: $('session-organizer-box'),
  inputEditUrl: $('input-edit-url'),
  btnToggleEditKeyVis: $('btn-toggle-edit-key-vis'),
  btnCopyEditUrl: $('btn-copy-edit-url'),
  inputEditKeyDisplay: $('input-edit-key-display'),
  btnCopyEditKey: $('btn-copy-edit-key'),
  btnForceSync: $('btn-force-sync'),
  sessionViewerUnlockBox: $('session-viewer-unlock-box'),
  inputUnlockEditKey: $('input-unlock-edit-key'),
  btnUnlockEditMode: $('btn-unlock-edit-mode'),
  btnLeaveSession: $('btn-leave-session'),
  firebaseConfigDetails: $('firebase-config-details'),
  firebaseConfigStatusText: $('firebase-config-status-text'),
  textareaFirebaseConfig: $('textarea-firebase-config'),
  btnSaveFirebaseConfig: $('btn-save-firebase-config'),
  btnClearFirebaseConfig: $('btn-clear-firebase-config'),
  toast: $('toast'),
};

// 演出中の対象ステップ（確定後も演出が終わるまでステージに表示し続ける）
let activeStep = null;
// 直前に確定したスロット（一覧での登場アニメーション用）
let lastConfirmed = null;
// モーダル編集中の参加者リスト（適用するまで本体には反映しない）
let editingPlayers = [];
let editingId = null;
let teamCountTouched = false;
// ダイアログを開く前のフォーカス要素（E2-05: 閉じた後に元の操作位置へ戻す）
let lastFocusedBeforeModal = null;
// 現在のメイン表示モード ('draft' | 'tournament')
let activeView = 'draft';
// リモートから最後に受け取った表示タブ（他操作で閲覧者のローカル切替を奪わないため）
let lastRemoteActiveView = null;
// 編集キー表示トグル
let editKeyVisible = false;
// トーナメント進行差分検知用スナップショット
let lastBracketSnapshot = null;

function isReadOnly() {
  return !sessionSync.canEdit();
}

async function copyTextToClipboard(text, successMsg) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    prompt('以下をコピーしてください:', text);
  }
}

// モーダル編集中の対戦台リスト
let editingStations = [];
// 対戦台ジャンプハイライトタイマー
let stationHighlightTimer = null;
// ローカルサーバー (/api/live-state) 利用可否キャッシュ
let localLiveApiAvailable = false;
let localLivePushTimer = null;

function pushStateToLocalServer(state) {
  if (!localLiveApiAvailable || isReadOnly() || typeof fetch !== 'function') return;
  clearTimeout(localLivePushTimer);
  localLivePushTimer = setTimeout(() => {
    try {
      fetch('/api/live-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teams: state.teams || [],
          tournament: state.tournament || null,
          stations: state.settings?.stations || [],
          showFighter: state.settings?.showFighter !== false,
          activeView,
        }),
      }).catch(() => {});
    } catch {
      // 無視
    }
  }, 150);
}

async function detectLocalLiveServer() {
  if (typeof fetch !== 'function') return false;
  try {
    const res = await fetch('/api/live-state', { cache: 'no-store' });
    if (!res.ok) return false;
    const json = await res.json();
    localLiveApiAvailable = Boolean(json && json.available);
    if (localLiveApiAvailable && !isReadOnly()) {
      pushStateToLocalServer(store.getState());
    }
    return localLiveApiAvailable;
  } catch {
    localLiveApiAvailable = false;
    return false;
  }
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let toastTimer = null;
function showToast(message, duration = 2600) {
  dom.toast.textContent = message;
  dom.toast.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('is-show'), duration);
}

function getActiveModal() {
  if (dom.modalQrZoom && dom.modalQrZoom.classList.contains('is-active')) return dom.modalQrZoom;
  if (dom.modalParticipants.classList.contains('is-active')) return dom.modalParticipants;
  if (dom.modalStations && dom.modalStations.classList.contains('is-active')) return dom.modalStations;
  if (dom.modalShareViewer && dom.modalShareViewer.classList.contains('is-active')) return dom.modalShareViewer;
  if (dom.modalSession && dom.modalSession.classList.contains('is-active')) return dom.modalSession;
  if (dom.modalReset.classList.contains('is-active')) return dom.modalReset;
  return null;
}

function isModalOpen() {
  return getActiveModal() !== null;
}

/**
 * モーダル内のフォーカストラップ（E2-02）
 */
function trapModalFocus(e) {
  if (e.key !== 'Tab') return;
  const modal = getActiveModal();
  if (!modal) return;
  const focusables = Array.from(
    modal.querySelectorAll('button:not(:disabled):not(.is-hidden), input:not(:disabled):not([hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')
  ).filter(el => el.offsetParent !== null);
  if (focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/* ==========================================================================
   描画
   ========================================================================== */

function setStageSystemLabel(label, subLabel = '') {
  dom.stagePlayerName.textContent = label;
  dom.stagePlayerName.classList.add('is-system-label');
  dom.stageFighterName.textContent = subLabel;
  dom.stageFighterName.classList.toggle('is-system-sublabel', Boolean(subLabel));
}

function renderUI(state) {
  const total = state.draftQueue.length;
  const done = state.currentStepIndex;
  const step = activeStep || getCurrentStep();

  dom.progressCurrent.textContent = done;
  dom.progressTotal.textContent = total;
  dom.progressBarFill.style.width = total ? `${(done / total) * 100}%` : '0%';
  dom.statUnits.textContent = state.teams.length;
  dom.stageRemaining.textContent = state.undrawnPlayerIds.length;

  const readonly = isReadOnly();
  dom.btnDrawNext.disabled = readonly || state.isSpinning || done >= total || total === 0;
  if (dom.btnQuickDraft) {
    dom.btnQuickDraft.disabled = readonly || state.isSpinning || state.players.length === 0 || state.teams.length === 0;
    const isComplete = total > 0 && done >= total;
    dom.btnQuickDraft.innerHTML = isComplete
      ? '<span>⚡ 一括再振り分け</span>'
      : '<span>⚡ クイック振り分け</span>';
  }
  dom.btnUndo.disabled = readonly || state.isSpinning || state.history.length === 0;

  // ステージ
  if (total === 0) {
    setStageTarget(null);
    dom.stageStatus.textContent = sessionSync.isOnlineSession() && sessionSync.status === 'connecting' ? 'SYNCING' : 'NO DATA';
    setStageSystemLabel(
      sessionSync.isOnlineSession() && sessionSync.status === 'connecting' ? 'LOADING...' : 'NO DATA',
      sessionSync.isOnlineSession() && sessionSync.status === 'connecting' ? 'セッションデータを読み込み中' : '参加者を登録してください'
    );
    if (dom.stageTournamentCta) dom.stageTournamentCta.classList.add('is-hidden');
  } else if (!step) {
    setStageTarget(null);
    dom.stageStatus.textContent = 'COMPLETE';
    if (!state.isSpinning) {
      setStageSystemLabel('ALL UNITS READY', '全チーム確定');
    }
    if (dom.stageTournamentCta) {
      const hideCta = state.isSpinning || state.teams.length < 2 || (readonly && !state.tournament);
      dom.stageTournamentCta.classList.toggle('is-hidden', hideCta);
      if (dom.btnStageCreateTournament) {
        dom.btnStageCreateTournament.textContent = state.tournament
          ? '🏆 ダブルイリミネーション・トーナメント表を開く'
          : '🎲 トーナメントをランダム作成';
      }
      if (dom.btnStageCreateTournamentAlpha) {
        dom.btnStageCreateTournamentAlpha.classList.toggle('is-hidden', Boolean(state.tournament) || readonly);
      }
    }
  } else {
    setStageTarget(step, state.teams[step.teamIndex]);
    dom.stageStatus.textContent = state.isSpinning ? 'SCANNING' : 'STANDBY';
    if (!state.isSpinning && done === 0) {
      setStageSystemLabel('READY', readonly ? '運営の抽選開始を待機中' : 'Space で抽選開始');
    }
    if (dom.stageTournamentCta) dom.stageTournamentCta.classList.add('is-hidden');
  }

  if (dom.btnOpenTournament) {
    dom.btnOpenTournament.disabled = state.isSpinning || state.teams.length < 2 || (readonly && !state.tournament);
    dom.btnOpenTournament.innerHTML = state.tournament
      ? '<span>🏆 トーナメント表</span>'
      : '<span>🏆 トーナメント作成</span>';
  }
  const canEditTournament = !readonly && !state.isSpinning && state.teams.length >= 2;
  if (dom.btnShuffleTournament) {
    dom.btnShuffleTournament.disabled = !canEditTournament;
    dom.btnShuffleTournament.textContent = state.tournament
      ? '🎲 ランダム再振り分け'
      : '🎲 ランダムで作成';
  }
  if (dom.btnAlphaTournament) {
    dom.btnAlphaTournament.disabled = !canEditTournament;
    dom.btnAlphaTournament.textContent = state.tournament
      ? '🔤 アルファベット順 (A→Z)'
      : '🔤 アルファベット順で作成';
  }
  if (dom.btnResetTournamentScores) {
    dom.btnResetTournamentScores.disabled = readonly || state.isSpinning || !state.tournament;
  }
  if (dom.btnShareViewer) {
    dom.btnShareViewer.disabled = state.teams.length === 0;
  }

  const showFighter = state.settings.showFighter !== false;
  document.body.className = `bg-${state.settings.bgMode}${showFighter ? '' : ' hide-fighter'}${readonly ? ' is-readonly' : ''}`;
  const bgNames = { dark: 'ダーク', transparent: 'OBS透過', stage: 'ステージ' };
  dom.bgModeLabel.textContent = bgNames[state.settings.bgMode] || state.settings.bgMode;
  if (dom.fighterModeLabel) {
    dom.fighterModeLabel.textContent = showFighter ? '表示' : '非表示';
  }
  if (dom.btnToggleFighter) {
    dom.btnToggleFighter.setAttribute('aria-pressed', String(showFighter));
  }

  renderTeamsGrid(state, step);
  renderTournamentSection(state);
}

function switchView(view, { persist = true } = {}) {
  activeView = view === 'tournament' ? 'tournament' : 'draft';
  const isTournament = activeView === 'tournament';

  if (dom.draftViewContainer) dom.draftViewContainer.classList.toggle('is-hidden', isTournament);
  if (dom.tournamentViewContainer) dom.tournamentViewContainer.classList.toggle('is-hidden', !isTournament);

  if (dom.tabViewDraft) {
    dom.tabViewDraft.classList.toggle('is-active', !isTournament);
    dom.tabViewDraft.setAttribute('aria-selected', String(!isTournament));
  }
  if (dom.tabViewTournament) {
    dom.tabViewTournament.classList.toggle('is-active', isTournament);
    dom.tabViewTournament.setAttribute('aria-selected', String(isTournament));
  }

  if (persist && !isReadOnly()) {
    store.setActiveView(activeView);
  }

  if (isTournament && dom.tournamentBracketMount) {
    const state = store.getState();
    requestAnimationFrame(() => {
      renderBracketConnectors(dom.tournamentBracketMount, state.tournament, state.teams, null);
    });
  }
}

function renderStationPanel(state) {
  if (!dom.stationPanel) return;
  const t = state.tournament;
  const stations = state.settings?.stations || [];
  const autoEnabled = Boolean(state.settings?.autoAssignStations);
  const readonly = isReadOnly();
  const { freeStations, autoFreeStations, freePlayStations, streamStations, progressionStations } = getStationOccupancy(t, stations);
  const waitingMatches = getUnassignedReadyMatches(t);
  const assignedCount = t && t.matches
    ? Object.values(t.matches).filter(m => m && m.stationId).length
    : 0;

  if (dom.stationSummaryBadge) {
    dom.stationSummaryBadge.textContent = progressionStations.length > 0
      ? `空き ${freeStations.length} / ${progressionStations.length}台`
      : '進行台なし';
    dom.stationSummaryBadge.classList.toggle('is-full', progressionStations.length > 0 && freeStations.length === 0);
  }
  if (dom.stationWaitingBadge) {
    dom.stationWaitingBadge.textContent = `割当待ち ${waitingMatches.length}試合`;
    dom.stationWaitingBadge.classList.toggle('is-hidden', !t || waitingMatches.length === 0);
  }
  if (dom.stationFreeplayBadge) {
    dom.stationFreeplayBadge.textContent = `🎮 フリー台 ${freePlayStations.length}台`;
    dom.stationFreeplayBadge.classList.toggle('is-hidden', freePlayStations.length === 0);
  }
  if (dom.selectStreamStation) {
    const multiStreamOption = streamStations.length > 1
      ? `<option value="__multi__" selected>複数設定中 (${streamStations.length}台)</option>`
      : '';
    const opts = [
      `<option value=""${streamStations.length === 0 ? ' selected' : ''}>なし</option>`,
      multiStreamOption,
      ...progressionStations.map(st => {
        const selected = streamStations.length === 1 && streamStations[0].id === st.id ? ' selected' : '';
        return `<option value="${escapeHtml(st.id)}"${selected}>${escapeHtml(st.name)}</option>`;
      }),
    ].join('');
    dom.selectStreamStation.innerHTML = opts;
    dom.selectStreamStation.disabled = readonly || progressionStations.length === 0;
  }
  if (dom.btnToggleAutoStation) {
    dom.btnToggleAutoStation.setAttribute('aria-pressed', String(autoEnabled));
    dom.btnToggleAutoStation.classList.toggle('is-active', autoEnabled);
  }
  if (dom.autoStationLabel) {
    dom.autoStationLabel.textContent = autoEnabled ? 'ON' : 'OFF';
  }
  if (dom.btnAutoAssignStations) {
    dom.btnAutoAssignStations.disabled = !canAutoAssignStations(t, stations);
  }
  if (dom.btnClearAllStations) {
    dom.btnClearAllStations.disabled = !t || assignedCount === 0;
  }
  if (dom.stationChips) {
    dom.stationChips.innerHTML = renderStationChips(t, state.teams, stations, { readonly });
  }
}

function renderTournamentSection(state) {
  if (!dom.tournamentBracketMount) return;
  const t = state.tournament;
  const stations = state.settings?.stations || [];
  if (dom.tournamentMetaBadge) {
    if (t) {
      const byeCount = t.bracketSize - t.teamCount;
      dom.tournamentMetaBadge.textContent = byeCount > 0
        ? `${t.teamCount} TEAMS (${t.bracketSize}-BRACKET / ${byeCount} BYE)`
        : `${t.teamCount} TEAMS (${t.bracketSize}-BRACKET)`;
    } else {
      dom.tournamentMetaBadge.textContent = `${state.teams.length} TEAMS`;
    }
  }
  if (dom.linkObsBracket) {
    if (sessionSync.sessionId) {
      dom.linkObsBracket.href = `bracket.html?session=${encodeURIComponent(sessionSync.sessionId)}`;
    } else {
      const snap = encodeTournamentSnapshot(state);
      dom.linkObsBracket.href = snap ? `bracket.html?data=${encodeURIComponent(snap)}` : 'bracket.html';
    }
  }
  renderStationPanel(state);
  const prevSnap = lastBracketSnapshot;
  dom.tournamentBracketMount.innerHTML = renderTournamentBracket(t, state.teams, {
    interactive: !isReadOnly(),
    stations,
    showCreateActions: !isReadOnly() && state.teams.length >= 2,
  });
  if (t && prevSnap && prevSnap.createdAt === t.createdAt) {
    applyBracketProgressionAnimations(dom.tournamentBracketMount, prevSnap, t);
  }
  renderBracketConnectors(dom.tournamentBracketMount, t, state.teams, prevSnap);
  lastBracketSnapshot = captureBracketAnimationSnapshot(t);
  syncResultModalIfOpen(t, state.teams, {
    title: sessionSync.getInfo().title || '',
    showFighter: state.settings?.showFighter !== false,
    onNotify: showToast,
  });
}

function createTournamentWithMode(mode = 'random') {
  const state = store.getState();
  if (state.isSpinning) return;
  if (isReadOnly()) {
    showToast('閲覧専用モードではトーナメントを作成・再振り分けできません');
    return;
  }
  if (state.teams.length < 2) {
    showToast('トーナメントを作成するには2チーム以上必要です');
    return;
  }

  const normalizedMode = mode === 'alphabetical' ? 'alphabetical' : 'random';
  sound.init();
  sound.playFormation();
  lastBracketSnapshot = null;
  generateAndSaveTournament({
    shuffle: normalizedMode === 'random',
    order: normalizedMode,
  });

  if (normalizedMode === 'alphabetical') {
    showToast(`${state.teams.length}チームをアルファベット順 (A→Z) でトーナメント表に配置しました！`);
  } else {
    showToast(`${state.teams.length}チームをランダムに振り分けてトーナメント表を生成しました！`);
  }

  switchView('tournament');
  if (dom.tournamentBracketMount) {
    const latestState = store.getState();
    lastBracketSnapshot = captureBracketAnimationSnapshot(latestState.tournament);
    animation.playTournamentCreation(dom.tournamentBracketMount, latestState.teams, { mode: normalizedMode });
  }
}

function handleOpenOrCreateTournament({ forceShuffle = false, mode = 'random' } = {}) {
  const state = store.getState();
  if (state.isSpinning) return;
  if (isReadOnly()) {
    if (state.tournament && !forceShuffle) {
      switchView('tournament');
    } else {
      showToast('閲覧専用モードではトーナメントを作成・再シャッフルできません');
    }
    return;
  }
  if (state.teams.length < 2) {
    showToast('トーナメントを作成するには2チーム以上必要です');
    return;
  }

  if (!state.tournament || forceShuffle) {
    createTournamentWithMode(mode);
    return;
  }
  switchView('tournament');
}

function setStageTarget(step, team) {
  if (!step || !team) {
    dom.stageTeam.textContent = '----';
    dom.stageSlot.textContent = '';
    dom.stageSlot.style.display = 'none';
    dom.stageCard.style.removeProperty('--team-color');
    return;
  }
  dom.stageTeam.textContent = team.name;
  dom.stageSlot.textContent = step.slotLabel;
  dom.stageSlot.style.display = '';
  dom.stageCard.style.setProperty('--team-color', team.color);
}

function buildTeamObsUrl(team) {
  if (sessionSync.sessionId) {
    return `team.html?team=${encodeURIComponent(team.letter)}&session=${encodeURIComponent(sessionSync.sessionId)}`;
  }
  const minimal = {
    name: team.name,
    letter: team.letter,
    color: team.color,
    slots: team.slots.map(s => ({
      label: s.label,
      player: s.player ? { name: s.player.name, fighter: s.player.fighter || '' } : null,
    })),
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(minimal))));
  return `team.html?team=${encodeURIComponent(team.letter)}&data=${encodeURIComponent(encoded)}`;
}

function renderTeamsGrid(state, step) {
  const readonly = isReadOnly();
  const html = state.teams.map((team, t) => {
    const isTarget = step && step.teamIndex === t;
    const filled = team.slots.filter(s => s.player).length;
    const isComplete = filled === team.slots.length;
    const statusText = isComplete ? 'FORMED' : isTarget ? `TARGET · ${filled}/${team.slots.length}` : `${filled}/${team.slots.length}`;
    const obsHref = sessionSync.sessionId
      ? `team.html?team=${encodeURIComponent(team.letter)}&session=${encodeURIComponent(sessionSync.sessionId)}`
      : `team.html?team=${encodeURIComponent(team.letter)}`;

    const slots = team.slots.map((slot, s) => {
      const isActive = isTarget && step.slotIndex === s && !slot.player;
      const justIn = lastConfirmed && lastConfirmed.teamIndex === t && lastConfirmed.slotIndex === s;
      const canDrag = Boolean(slot.player) && !state.isSpinning && !readonly;
      const cls = [
        'slot-item',
        slot.player ? 'is-filled' : '',
        canDrag ? 'is-draggable-slot' : '',
        isActive ? 'is-active-drawing' : '',
        justIn ? 'is-just-confirmed' : '',
      ].filter(Boolean).join(' ');
      const body = slot.player
        ? `<span class="slot-player-name" title="${escapeHtml(slot.player.name)}${canDrag ? '（ドラッグで他の枠と入れ替え可）' : ''}">${canDrag ? '<span class="slot-drag-handle" aria-hidden="true">⠿</span>' : ''}${escapeHtml(slot.player.name)}</span>
           ${slot.player.fighter ? `<span class="slot-fighter-name" title="${escapeHtml(slot.player.fighter)}">${escapeHtml(slot.player.fighter)}</span>` : '<span></span>'}`
        : `<span class="slot-waiting-text">${isActive ? '▶ NEXT DRAW' : 'VACANT'}</span>`;
      return `<li class="${cls}" data-team-index="${t}" data-slot-index="${s}" ${canDrag ? 'draggable="true"' : ''}><span class="slot-label">${slot.label}</span>${body}</li>`;
    }).join('');

    const renameBtnHtml = readonly
      ? ''
      : `<button type="button" class="team-rename-btn" data-rename-team="${t}" title="チーム名を変更" aria-label="${escapeHtml(team.name)}のチーム名を変更">✎</button>`;

    return `
      <article class="team-card panel ${isTarget ? 'is-current-target' : ''} ${isComplete ? 'is-complete' : ''}"
        style="--team-color:${team.color}"
        data-team-index="${t}"
        ${isComplete ? `tabindex="0" role="button" aria-label="${escapeHtml(team.name)}の拡大カードを表示"` : ''}>
        <div class="team-header">
          <div class="team-emblem-mini">${escapeHtml(team.letter)}</div>
          <div class="team-title-wrap">
            <div class="team-title" title="${escapeHtml(team.name)}">${escapeHtml(team.name)}</div>
            ${renameBtnHtml}
          </div>
          <div class="team-status-tag">${statusText}</div>
          ${isComplete ? '<span class="team-zoom-hint" aria-hidden="true">⤢ 拡大</span>' : ''}
          <a href="${obsHref}" target="_blank" rel="noopener" class="team-obs-link" title="${escapeHtml(team.name)}のOBS用単体カードページを開く" aria-label="${escapeHtml(team.name)}のOBS用単体カードページを開く">OBS</a>
        </div>
        <ul class="slot-list">${slots}</ul>
      </article>`;
  }).join('');
  dom.teamsGrid.innerHTML = html;
}

/* ==========================================================================
   ドラフト進行
   ========================================================================== */

function toggleControlBar() {
  const hidden = dom.controlBar.classList.toggle('is-hidden');
  const b = document.getElementById('btn-toggle-controls');
  if (b) {
    b.classList.toggle('is-collapsed', hidden);
    b.setAttribute('aria-expanded', String(!hidden));
    b.querySelector('.controls-toggle-icon').textContent = hidden ? '▲' : '▼';
    b.querySelector('.controls-toggle-text').textContent = hidden ? '操作メニューを開く' : '操作メニューを折りたたむ';
  }
}

(function trackControlBarHeight() {
  const bar = document.getElementById('control-bar');
  if (!bar) return;
  const update = () => document.documentElement.style.setProperty('--control-bar-h', bar.offsetHeight + 'px');
  update();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(update).observe(bar);
  window.addEventListener('resize', update);
})();

let lastSkipAt = 0;
async function handleDrawNext() {
  if (isReadOnly()) return;
  // 部隊結成演出が表示中の場合、演出を閉じる
  if (animation.skipFormation()) {
    lastSkipAt = performance.now();
    return;
  }
  // スキップ直後の二重発火（keydown + click）で次の抽選が即始まるのを防ぐ
  if (performance.now() - lastSkipAt < 600) { lastSkipAt = performance.now(); return; }

  const state = store.getState();
  if (state.isSpinning) {
    animation.skipRoulette();
    lastSkipAt = performance.now();
    return;
  }

  const result = selectNextWinner();
  if (!result || !result.winner) {
    showToast('すべてのチームが確定しています');
    return;
  }

  activeStep = result.step;
  lastConfirmed = null;
  dom.stagePlayerName.classList.remove('is-system-label');
  dom.stageFighterName.classList.remove('is-system-sublabel');
  store.setState({ isSpinning: true });

  const candidates = state.players.filter(p => state.undrawnPlayerIds.includes(p.id));
  await animation.startRoulette({
    candidatePlayers: candidates,
    winner: result.winner,
    durationSec: state.settings.spinDurationSec,
    nameEl: dom.stagePlayerName,
    fighterEl: dom.stageFighterName,
    stageEl: dom.stageCard,
  });

  lastConfirmed = { teamIndex: result.step.teamIndex, slotIndex: result.step.slotIndex };
  const commit = commitWinner(result.winner);

  if (commit && commit.teamCompleted) {
    await new Promise(r => setTimeout(r, 450));
    const teamIdx = commit.step.teamIndex;
    const team = store.getState().teams[teamIdx];
    await animation.showFormation(team, dom.formationOverlay, {
      obsUrl: buildTeamObsUrl(team),
      onRename: (newName) => {
        const updated = renameTeam(teamIdx, newName);
        if (updated) showToast(`チーム名を「${updated}」に変更しました`);
        return updated;
      },
    });
  }

  activeStep = null;
  dom.stageCard.classList.remove('is-locked');
  store.setState({ isSpinning: false });

  if (commit && commit.draftCompleted) {
    animation.startFinale();
    showToast('全チームのメンバーが確定しました！', 4000);
  }
}

function handleUndo() {
  if (isReadOnly()) return;
  if (store.getState().isSpinning) return;
  animation.stopFinale();
  lastConfirmed = null;
  if (undoStep()) {
    dom.stageCard.classList.remove('is-locked', 'impact');
    setStageSystemLabel('UNDO', '直前の抽選を取り消しました');
    showToast('直前の抽選を取り消しました');
  }
}

async function handleQuickDraft() {
  if (isReadOnly()) return;
  if (animation.skipFormation()) return;

  const state = store.getState();
  if (state.isSpinning) return;
  if (!state.players.length || !state.teams.length) {
    showToast('参加者とチームを設定してください');
    return;
  }

  const total = state.draftQueue.length;
  const done = state.currentStepIndex;
  const isComplete = total > 0 && done >= total;
  if (isComplete) {
    const msg = state.tournament
      ? '全チーム確定済みです。メンバーをランダムに再振り分けしますか？（※作成済みのトーナメント表はリセットされます）'
      : '全チーム確定済みです。メンバーをランダムに再振り分けしますか？';
    if (!confirm(msg)) return;
  }

  sound.init();
  animation.stopFinale();
  lastConfirmed = null;

  const res = quickAssignTeams({ reshuffleAll: isComplete });
  if (!res) return;

  dom.stageCard.classList.remove('is-locked', 'impact');
  store.setState({ isSpinning: true });

  const latest = store.getState();
  if (dom.teamsGrid) {
    await animation.playQuickTeamDraft(dom.teamsGrid, latest.players, res.assignedSlots);
  }

  store.setState({ isSpinning: false });
  animation.startFinale();
  showToast(`⚡ ${res.totalAssigned}名をランダムに振り分けました！（Zキーで戻せます）`, 3600);
}

function handleToggleBg() {
  const modes = ['dark', 'transparent', 'stage'];
  const state = store.getState();
  const next = modes[(modes.indexOf(state.settings.bgMode) + 1) % modes.length];
  store.setState({ settings: { ...state.settings, bgMode: next } });
}

function handleToggleFighter() {
  const state = store.getState();
  const next = state.settings.showFighter === false;
  store.setState({ settings: { ...state.settings, showFighter: next } });
}

/* ==========================================================================
   参加者・チーム設定モーダル
   ========================================================================== */

function openParticipantsModal() {
  if (isReadOnly()) return;
  lastFocusedBeforeModal = document.activeElement;
  const state = store.getState();
  editingPlayers = state.players.map(p => ({ ...p }));
  editingId = null;
  teamCountTouched = state.teams.length > 0;

  dom.inputTeamCount.value = state.teams.length || state.settings.teamCount || recommendedTeamCount(editingPlayers.length);

  const orderRadio = document.querySelector(`input[name="draft-order"][value="${state.draftOrderMode}"]`);
  if (orderRadio) orderRadio.checked = true;
  const speedRadio = document.querySelector(`input[name="spin-speed"][value="${state.settings.spinDurationSec}"]`);
  if (speedRadio) speedRadio.checked = true;
  if (dom.checkboxShowFighter) dom.checkboxShowFighter.checked = state.settings.showFighter !== false;
  dom.checkboxSound.checked = state.settings.seEnabled;

  dom.applyWarning.textContent = state.currentStepIndex > 0
    ? `※ 適用すると、現在の抽選結果（${state.currentStepIndex}名分）は消えます。`
    : '';

  resetPlayerForm();
  renderPlayerList();
  dom.modalParticipants.classList.add('is-active');
  dom.modalParticipants.setAttribute('aria-hidden', 'false');
  setTimeout(() => dom.inputName.focus(), 50);
}

function closeParticipantsModal() {
  dom.modalParticipants.classList.remove('is-active');
  dom.modalParticipants.setAttribute('aria-hidden', 'true');
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
}

function resetPlayerForm() {
  editingId = null;
  dom.inputName.value = '';
  dom.inputFighter.value = '';
  dom.btnAddPlayer.textContent = '追加';
  dom.btnCancelEdit.classList.add('is-hidden');
}

function renderPlayerList() {
  dom.playerCount.textContent = editingPlayers.length;
  if (editingPlayers.length === 0) {
    dom.playerList.innerHTML = '<li class="player-list-empty">参加者がいません。上の入力欄から追加するか、CSVを読み込んでください。</li>';
  } else {
    dom.playerList.innerHTML = editingPlayers.map(p => `
      <li class="player-row ${p.id === editingId ? 'is-editing' : ''}" data-id="${p.id}">
        <span class="pr-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
        <span class="pr-fighter" title="${escapeHtml(p.fighter)}">${escapeHtml(p.fighter) || '—'}</span>
        <span class="pr-actions">
          <button type="button" class="btn btn-secondary btn-icon" data-action="edit" aria-label="${escapeHtml(p.name)}を編集">編集</button>
          <button type="button" class="btn btn-danger btn-icon" data-action="delete" aria-label="${escapeHtml(p.name)}を削除">削除</button>
        </span>
      </li>`).join('');
  }
  if (!teamCountTouched) {
    dom.inputTeamCount.value = recommendedTeamCount(editingPlayers.length);
  }
  updateTeamValidation();
}

function getTeamCountInput() {
  return parseInt(dom.inputTeamCount.value, 10) || 0;
}

function updateTeamValidation() {
  const teamCount = getTeamCountInput();
  const result = validateTeamConfig(editingPlayers.length, teamCount);
  dom.teamValidation.textContent = result.message;
  dom.teamValidation.className = `validation-notice ${result.isValid ? 'is-valid' : 'is-invalid'}`;
  dom.teamPreview.innerHTML = result.sizes.map((size, i) => {
    const color = TEAM_COLORS[i % TEAM_COLORS.length];
    const letter = i < 26 ? String.fromCharCode(65 + i) : `${i + 1}`;
    return `<span class="team-chip" style="--chip-color:${color}">${letter}: ${size}人</span>`;
  }).join('');
  dom.btnSaveStartDraft.disabled = !result.isValid;
}

function hasDuplicateName(name, exceptId = null) {
  return editingPlayers.some(p => p.name === name && p.id !== exceptId);
}

function handlePlayerSubmit(e) {
  e.preventDefault();
  const name = dom.inputName.value.trim();
  const fighter = dom.inputFighter.value.trim();
  if (!name) {
    dom.inputName.focus();
    return;
  }
  if (hasDuplicateName(name, editingId)) {
    showToast(`「${name}」はすでに登録されています`);
    dom.inputName.select();
    return;
  }

  const wasEditing = Boolean(editingId);
  if (editingId) {
    const target = editingPlayers.find(p => p.id === editingId);
    if (target) {
      target.name = name;
      target.fighter = fighter;
    }
  } else {
    editingPlayers.push(createPlayer(name, fighter));
  }
  resetPlayerForm();
  renderPlayerList();
  if (!wasEditing) {
    dom.playerList.scrollTop = dom.playerList.scrollHeight;
  }
  dom.inputName.focus();
}

function handlePlayerListClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.closest('.player-row')?.dataset.id;
  const player = editingPlayers.find(p => p.id === id);
  if (!player) return;

  if (btn.dataset.action === 'delete') {
    editingPlayers = editingPlayers.filter(p => p.id !== id);
    if (editingId === id) resetPlayerForm();
    renderPlayerList();
  } else if (btn.dataset.action === 'edit') {
    editingId = id;
    dom.inputName.value = player.name;
    dom.inputFighter.value = player.fighter;
    dom.btnAddPlayer.textContent = '更新';
    dom.btnCancelEdit.classList.remove('is-hidden');
    renderPlayerList();
    dom.inputName.focus();
    dom.inputName.select();
  }
}

async function handleCsvSelected() {
  const file = dom.inputCsv.files[0];
  dom.inputCsv.value = '';
  if (!file) return;
  try {
    const { players, skipped } = await readCsvFile(file);
    let added = 0;
    let duplicates = 0;
    for (const p of players) {
      if (hasDuplicateName(p.name)) { duplicates++; continue; }
      editingPlayers.push(createPlayer(p.name, p.fighter));
      added++;
    }
    renderPlayerList();
    const notes = [];
    if (duplicates) notes.push(`重複 ${duplicates}名`);
    if (skipped) notes.push(`名前なし ${skipped}行`);
    showToast(`CSVから ${added}名を追加しました${notes.length ? `（スキップ: ${notes.join('・')}）` : ''}`, 3500);
  } catch (err) {
    console.error(err);
    showToast('CSVの読み込みに失敗しました');
  }
}

function setTeamCount(value) {
  const max = Math.max(1, editingPlayers.length);
  const v = Math.min(Math.max(1, value), max);
  dom.inputTeamCount.value = v;
  teamCountTouched = true;
  updateTeamValidation();
}

function handleApply() {
  if (isReadOnly()) return;
  const teamCount = getTeamCountInput();
  const result = validateTeamConfig(editingPlayers.length, teamCount);
  if (!result.isValid) {
    showToast(result.message);
    return;
  }

  const order = document.querySelector('input[name="draft-order"]:checked')?.value || 'round';
  const speed = parseFloat(document.querySelector('input[name="spin-speed"]:checked')?.value || '3.5');

  animation.stopFinale();
  lastConfirmed = null;
  const state = store.getState();
  store.setState({
    settings: {
      ...state.settings,
      spinDurationSec: speed,
      showFighter: dom.checkboxShowFighter ? dom.checkboxShowFighter.checked : true,
      seEnabled: dom.checkboxSound.checked,
    },
  });

  if (initializeDraft(editingPlayers, teamCount, order)) {
    dom.stageCard.classList.remove('is-locked', 'impact');
    closeParticipantsModal();
    renderUI(store.getState());
    showToast(`${editingPlayers.length}名・${teamCount}チームでドラフトを準備しました`);
  }
}

/* ==========================================================================
   対戦台設定モーダル & 対戦台操作
   ========================================================================== */

function openStationsModal() {
  if (isReadOnly()) return;
  if (!dom.modalStations) return;
  lastFocusedBeforeModal = document.activeElement;
  const state = store.getState();
  const currentStations = state.settings?.stations || [];
  editingStations = currentStations.map(st => ({ ...st }));
  if (dom.inputStationCount) {
    dom.inputStationCount.value = Math.max(1, Math.min(32, editingStations.length || 4));
  }
  if (dom.inputStationName) dom.inputStationName.value = '';
  if (dom.inputStationKind) dom.inputStationKind.value = 'match';
  if (dom.inputStationAuto) {
    dom.inputStationAuto.checked = true;
    dom.inputStationAuto.disabled = false;
  }
  if (dom.checkboxAutoAssignStations) {
    dom.checkboxAutoAssignStations.checked = Boolean(state.settings?.autoAssignStations);
  }
  renderStationsEditList();
  dom.modalStations.classList.add('is-active');
  dom.modalStations.setAttribute('aria-hidden', 'false');
  setTimeout(() => dom.inputStationName?.focus(), 50);
}

function closeStationsModal() {
  if (!dom.modalStations) return;
  dom.modalStations.classList.remove('is-active');
  dom.modalStations.setAttribute('aria-hidden', 'true');
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
}

function renderStationsEditList() {
  if (!dom.stationEditList) return;
  if (dom.stationEditCount) dom.stationEditCount.textContent = editingStations.length;
  if (editingStations.length === 0) {
    dom.stationEditList.innerHTML = '<li class="player-list-empty">対戦台がありません。上のフォームまたは台数指定から追加してください。</li>';
    return;
  }
  dom.stationEditList.innerHTML = editingStations.map((st, idx) => {
    const kind = st.kind === 'stream' ? 'stream' : st.kind === 'free' ? 'free' : 'match';
    const isFree = kind === 'free';
    const isStream = kind === 'stream';
    const autoChecked = isStream || (!isFree && st.autoAssign !== false);
    const autoDisabled = isFree || isStream;
    const autoTitle = isStream
      ? '配信台は必ず自動割当の対象（最優先）になります'
      : isFree
        ? 'フリー台は自動割当の対象外です'
        : '空き台自動割当の対象に含める';
    return `
    <li class="station-edit-row" data-station-index="${idx}">
      <span class="station-edit-num">${idx + 1}</span>
      <input type="text" class="form-input station-edit-name" value="${escapeHtml(st.name)}" maxlength="24" aria-label="対戦台 ${idx + 1} の名前">
      <select class="form-input station-edit-kind" aria-label="対戦台 ${idx + 1} の種別">
        <option value="match"${kind === 'match' ? ' selected' : ''}>⚔ 進行台</option>
        <option value="stream"${kind === 'stream' ? ' selected' : ''}>📺 配信台</option>
        <option value="free"${kind === 'free' ? ' selected' : ''}>🎮 フリー台</option>
      </select>
      <label class="radio-label station-edit-auto-label" title="${autoTitle}">
        <input type="checkbox" class="station-edit-auto" ${autoChecked ? 'checked' : ''} ${autoDisabled ? 'disabled' : ''}>
        <span>自動</span>
      </label>
      <button type="button" class="btn btn-danger btn-icon station-edit-delete" data-delete-station="${idx}" aria-label="${escapeHtml(st.name)}を削除">削除</button>
    </li>`;
  }).join('');
}

function createUniqueStationId(basePrefix = 'st') {
  const existing = new Set(editingStations.map(st => st.id));
  let seq = editingStations.length + 1;
  while (existing.has(`${basePrefix}-${seq}`)) seq++;
  return `${basePrefix}-${seq}`;
}

function handleGenerateStationsByCount() {
  const raw = parseInt(dom.inputStationCount?.value, 10) || 4;
  const count = Math.max(1, Math.min(32, raw));
  if (dom.inputStationCount) dom.inputStationCount.value = count;
  editingStations = createDefaultStations(count);
  renderStationsEditList();
  showToast(`1番台〜${count}番台を生成しました（「設定を保存」で確定）`);
}

function handleAddStreamStation() {
  const hasBaseName = editingStations.some(st => st.name === '配信台');
  let name = '配信台';
  if (hasBaseName) {
    let idx = 2;
    while (editingStations.some(st => st.name === `配信台${idx}`)) idx++;
    name = `配信台${idx}`;
  }
  editingStations.push({
    id: createUniqueStationId('stream'),
    name,
    kind: 'stream',
    autoAssign: true,
  });
  renderStationsEditList();
  if (dom.stationEditList) {
    dom.stationEditList.scrollTop = dom.stationEditList.scrollHeight;
  }
}

function handleAddFreeplayStation() {
  const hasBaseName = editingStations.some(st => st.name === 'フリー台');
  let name = 'フリー台';
  if (hasBaseName) {
    let idx = 2;
    while (editingStations.some(st => st.name === `フリー台${idx}`)) idx++;
    name = `フリー台${idx}`;
  }
  editingStations.push({
    id: createUniqueStationId('free'),
    name,
    kind: 'free',
    autoAssign: false,
  });
  renderStationsEditList();
  if (dom.stationEditList) {
    dom.stationEditList.scrollTop = dom.stationEditList.scrollHeight;
  }
}

function handleStationAddSubmit(e) {
  e.preventDefault();
  const name = dom.inputStationName?.value.trim() || '';
  if (!name) {
    dom.inputStationName?.focus();
    return;
  }
  if (editingStations.some(st => st.name === name)) {
    showToast(`「${name}」はすでに登録されています`);
    dom.inputStationName?.select();
    return;
  }
  const kind = dom.inputStationKind?.value || 'match';
  const autoAssign = kind === 'free'
    ? false
    : kind === 'stream'
      ? true
      : (dom.inputStationAuto ? dom.inputStationAuto.checked : true);
  editingStations.push({
    id: createUniqueStationId(kind === 'stream' ? 'stream' : kind === 'free' ? 'free' : 'st'),
    name,
    kind,
    autoAssign,
  });
  if (dom.inputStationName) dom.inputStationName.value = '';
  renderStationsEditList();
  if (dom.stationEditList) {
    dom.stationEditList.scrollTop = dom.stationEditList.scrollHeight;
  }
  dom.inputStationName?.focus();
}

function handleSaveStations() {
  if (isReadOnly()) return;
  // 未反映のインライン入力があれば確定
  const nameInputs = dom.stationEditList?.querySelectorAll('.station-edit-row') || [];
  nameInputs.forEach((row) => {
    const idx = parseInt(row.dataset.stationIndex, 10);
    const nameInput = row.querySelector('.station-edit-name');
    const kindSelect = row.querySelector('.station-edit-kind');
    const autoInput = row.querySelector('.station-edit-auto');
    if (editingStations[idx]) {
      const trimmed = nameInput?.value.trim();
      if (trimmed) editingStations[idx].name = trimmed;
      if (kindSelect) editingStations[idx].kind = kindSelect.value;
      if (autoInput) {
        editingStations[idx].autoAssign = editingStations[idx].kind === 'free'
          ? false
          : editingStations[idx].kind === 'stream'
            ? true
            : autoInput.checked;
      }
    }
  });

  const autoMode = dom.checkboxAutoAssignStations ? dom.checkboxAutoAssignStations.checked : false;
  const res = saveStationsConfig(editingStations, { autoAssignStations: autoMode });
  closeStationsModal();
  const extra = res.assigned.length > 0 ? `・${res.assigned.length}試合に自動割当しました` : '';
  showToast(`対戦台設定を保存しました（${res.stations.length}台${extra}）`);
}

function jumpToMatchCard(matchId) {
  if (!dom.tournamentBracketMount || !matchId) return;
  const card = dom.tournamentBracketMount.querySelector(`.b-match[data-match-id="${matchId}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  dom.tournamentBracketMount.querySelectorAll('.b-match.is-station-highlight').forEach(el => {
    el.classList.remove('is-station-highlight');
  });
  card.classList.add('is-station-highlight');
  clearTimeout(stationHighlightTimer);
  stationHighlightTimer = setTimeout(() => {
    card.classList.remove('is-station-highlight');
  }, 1400);
}

/* ==========================================================================
   セッション共有UI & モーダル
   ========================================================================== */

function formatSyncTime(ts) {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
}

function renderRecentSessionsList() {
  if (!dom.recentSessionsList) return;
  const list = getRecentSessions();
  if (list.length === 0) {
    dom.recentSessionsList.innerHTML = '<li class="recent-session-empty">保存された履歴はまだありません。</li>';
    return;
  }
  dom.recentSessionsList.innerHTML = list.map((item) => `
    <li class="recent-session-item" data-session-id="${escapeHtml(item.sessionId)}">
      <div class="recent-session-info">
        <div class="recent-session-title" title="${escapeHtml(item.title || item.sessionId)}">${escapeHtml(item.title || item.sessionId)}</div>
        <div class="recent-session-meta">
          <span>ID: ${escapeHtml(item.sessionId)}</span>
          <span>${item.hasEditKey ? '🔑 運営キーあり' : '👁 閲覧のみ'}</span>
          <span>${formatSyncTime(item.updatedAt)}</span>
        </div>
      </div>
      <div class="recent-session-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-open-recent="${escapeHtml(item.sessionId)}">開く</button>
        <button type="button" class="btn btn-danger btn-icon" data-remove-recent="${escapeHtml(item.sessionId)}" aria-label="履歴から削除">×</button>
      </div>
    </li>`).join('');
}

function renderSessionUI(info) {
  const readonly = info.mode === 'viewer';
  document.body.classList.toggle('is-readonly', readonly);

  // ヘッダーピル
  if (dom.btnSessionPill) {
    dom.btnSessionPill.className = 'session-pill';
    if (!info.sessionId) {
      dom.btnSessionPill.classList.add('is-local');
    } else if (info.status === 'error' || info.status === 'unconfigured') {
      dom.btnSessionPill.classList.add('is-error');
    } else if (info.status === 'saving' || info.status === 'connecting') {
      dom.btnSessionPill.classList.add('is-saving');
    } else if (info.mode === 'organizer') {
      dom.btnSessionPill.classList.add('is-organizer');
    } else {
      dom.btnSessionPill.classList.add('is-viewer');
    }
  }
  if (dom.sessionPillLabel) {
    if (!info.sessionId) {
      dom.sessionPillLabel.textContent = 'ローカル保存';
    } else if (info.status === 'connecting') {
      dom.sessionPillLabel.textContent = '接続中...';
    } else if (info.status === 'saving') {
      dom.sessionPillLabel.textContent = '同期中...';
    } else if (info.status === 'error' || info.status === 'unconfigured') {
      dom.sessionPillLabel.textContent = '接続エラー';
    } else {
      dom.sessionPillLabel.textContent = info.title || `SESSION:${info.sessionId}`;
    }
  }
  if (dom.sessionPillRole) {
    if (!info.sessionId) {
      dom.sessionPillRole.textContent = 'LOCAL';
    } else if (info.mode === 'organizer') {
      dom.sessionPillRole.textContent = 'LIVE 運営';
    } else {
      dom.sessionPillRole.textContent = 'LIVE 閲覧';
    }
  }

  // 閲覧専用バナー
  if (dom.readonlyBanner) {
    dom.readonlyBanner.classList.toggle('is-hidden', !readonly);
  }
  if (dom.readonlyBannerText) {
    if (info.errorMessage) {
      dom.readonlyBannerText.textContent = info.errorMessage;
    } else if (info.title) {
      dom.readonlyBannerText.textContent = `「${info.title}」を閲覧専用でライブ表示中 — 運営の進行が自動反映されます`;
    } else {
      dom.readonlyBannerText.textContent = '閲覧専用モード — 運営の進行がリアルタイムで自動反映されます';
    }
  }

  // 接続バックエンド / Firebase 設定ステータス
  const fb = getFirebaseConfig();
  if (dom.firebaseConfigStatusText) {
    if (fb.source === 'file') {
      dom.firebaseConfigStatusText.textContent = 'Firebase設定済み (firebase-config.js)';
      dom.firebaseConfigStatusText.classList.add('is-configured');
    } else if (fb.source === 'localStorage') {
      dom.firebaseConfigStatusText.textContent = 'Firebase一時設定済み';
      dom.firebaseConfigStatusText.classList.add('is-configured');
    } else {
      dom.firebaseConfigStatusText.textContent = '標準クラウド中継 (設定不要)';
      dom.firebaseConfigStatusText.classList.add('is-configured');
    }
  }
  if (dom.btnClearFirebaseConfig) {
    dom.btnClearFirebaseConfig.classList.toggle('is-hidden', fb.source !== 'localStorage');
  }

  // セッションモーダル内の切り替え
  const isOnline = Boolean(info.sessionId);
  if (dom.sessionViewLocal) dom.sessionViewLocal.classList.toggle('is-hidden', isOnline);
  if (dom.sessionViewActive) dom.sessionViewActive.classList.toggle('is-hidden', !isOnline);

  if (!isOnline) {
    renderRecentSessionsList();
    return;
  }

  if (dom.sessionActiveId) dom.sessionActiveId.textContent = info.sessionId;
  if (dom.sessionActiveRoleBadge) {
    dom.sessionActiveRoleBadge.textContent = info.mode === 'organizer' ? '運営（編集可能）' : '閲覧専用';
    dom.sessionActiveRoleBadge.classList.toggle('is-viewer', info.mode !== 'organizer');
  }
  if (dom.sessionActiveSyncMeta) {
    const map = {
      connecting: '接続中...',
      saving: 'クラウド保存中...',
      synced: `最終同期: ${formatSyncTime(info.lastSyncedAt)}`,
      error: '同期エラー',
      unconfigured: 'Firebase 未設定',
    };
    dom.sessionActiveSyncMeta.textContent = map[info.status] || '';
  }
  if (dom.sessionActiveError) {
    dom.sessionActiveError.textContent = info.errorMessage || '';
    dom.sessionActiveError.classList.toggle('is-hidden', !info.errorMessage);
  }

  if (dom.sessionTitleBox) {
    dom.sessionTitleBox.classList.toggle('is-hidden', info.mode !== 'organizer');
  }
  if (dom.inputActiveSessionTitle && document.activeElement !== dom.inputActiveSessionTitle) {
    dom.inputActiveSessionTitle.value = info.title || '';
  }

  const urls = buildSessionUrls(window.location.href, info.sessionId, info.editKey);
  if (dom.inputViewUrl) dom.inputViewUrl.value = urls.viewUrl;

  if (dom.sessionOrganizerBox) {
    dom.sessionOrganizerBox.classList.toggle('is-hidden', info.mode !== 'organizer');
  }
  if (dom.sessionViewerUnlockBox) {
    dom.sessionViewerUnlockBox.classList.toggle('is-hidden', info.mode === 'organizer');
  }
  if (info.mode === 'organizer') {
    if (dom.inputEditUrl) {
      dom.inputEditUrl.value = urls.editUrl || '';
      dom.inputEditUrl.type = editKeyVisible ? 'text' : 'password';
    }
    if (dom.inputEditKeyDisplay) {
      dom.inputEditKeyDisplay.value = info.editKey || '';
      dom.inputEditKeyDisplay.type = editKeyVisible ? 'text' : 'password';
    }
    if (dom.btnToggleEditKeyVis) {
      dom.btnToggleEditKeyVis.textContent = editKeyVisible ? '🙈 隠す' : '👁 表示';
    }
  }
}

function openSessionModal({ focusUnlock = false } = {}) {
  if (!dom.modalSession) return;
  lastFocusedBeforeModal = document.activeElement;
  editKeyVisible = false;
  renderSessionUI(sessionSync.getInfo());
  dom.modalSession.classList.add('is-active');
  dom.modalSession.setAttribute('aria-hidden', 'false');
  setTimeout(() => {
    if (focusUnlock && dom.inputUnlockEditKey && !dom.sessionViewerUnlockBox?.classList.contains('is-hidden')) {
      dom.inputUnlockEditKey.focus();
    } else {
      const info = sessionSync.getInfo();
      if (info.sessionId) {
        dom.btnCopyViewUrl?.focus();
      } else {
        dom.inputSessionTitle?.focus();
      }
    }
  }, 50);
}

function closeSessionModal() {
  if (!dom.modalSession) return;
  dom.modalSession.classList.remove('is-active');
  dom.modalSession.setAttribute('aria-hidden', 'true');
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
}

/* ==========================================================================
   初期化
   ========================================================================== */

async function initApp() {
  animation.initCanvas(dom.confettiCanvas);

  const urlSessionId = new URLSearchParams(window.location.search).get('session')?.trim() || '';

  const ensureLocalInitialized = () => {
    const current = store.getState();
    if (current.players.length === 0) {
      const players = SAMPLE_PLAYERS.map(([n, f]) => createPlayer(n, f));
      initializeDraft(players, recommendedTeamCount(players.length), 'round');
    } else if (current.teams.length === 0) {
      // 旧バージョンから移行した直後など
      const teamCount = current.settings.teamCount || recommendedTeamCount(current.players.length);
      if (!initializeDraft(current.players, teamCount, current.draftOrderMode)) {
        initializeDraft(current.players, recommendedTeamCount(current.players.length), current.draftOrderMode);
      }
    }
    const restored = store.getState();
    if (restored.activeView === 'tournament' && restored.tournament) {
      switchView('tournament', { persist: false });
    } else {
      switchView('draft', { persist: false });
    }
  };

  if (!urlSessionId) {
    ensureLocalInitialized();
  }

  store.subscribe((state, meta) => {
    renderUI(state);
    if (meta?.source === 'local') {
      sessionSync.schedulePush(state);
      pushStateToLocalServer(state);
    }
  });
  sessionSync.subscribeStatus((info) => {
    renderSessionUI(info);
    renderUI(store.getState());
  });
  renderUI(store.getState());
  void detectLocalLiveServer();

  window.addEventListener('resize', () => {
    if (activeView === 'tournament' && dom.tournamentBracketMount) {
      const st = store.getState();
      renderBracketConnectors(dom.tournamentBracketMount, st.tournament, st.teams, null);
    }
  });

  // 操作バー
  dom.btnDrawNext.addEventListener('click', () => {
    if (isReadOnly()) return;
    sound.init();
    if (activeView === 'tournament') switchView('draft');
    handleDrawNext();
  });
  if (dom.btnQuickDraft) {
    dom.btnQuickDraft.addEventListener('click', () => {
      if (isReadOnly()) return;
      if (activeView === 'tournament') switchView('draft');
      void handleQuickDraft();
    });
  }
  // 抽選中にステージをクリックするとスキップ（時短）
  dom.stageCard.addEventListener('click', (e) => {
    if (e.target.closest('#stage-tournament-cta')) return;
    if (isReadOnly()) return;
    animation.skipRoulette();
  });
  dom.btnUndo.addEventListener('click', handleUndo);
  if (dom.btnToggleFighter) dom.btnToggleFighter.addEventListener('click', handleToggleFighter);
  dom.btnToggleBg.addEventListener('click', handleToggleBg);
  dom.btnOpenParticipants.addEventListener('click', openParticipantsModal);

  // ビュー切替 & トーナメント操作
  if (dom.tabViewDraft) {
    dom.tabViewDraft.addEventListener('click', () => switchView('draft'));
  }
  if (dom.tabViewTournament) {
    dom.tabViewTournament.addEventListener('click', () => switchView('tournament'));
  }
  if (dom.btnOpenTournament) {
    dom.btnOpenTournament.addEventListener('click', () => {
      if (activeView === 'tournament') {
        switchView('draft');
        return;
      }
      const state = store.getState();
      if (state.teams.length < 2 && !state.tournament) {
        showToast('トーナメントを作成するには2チーム以上必要です');
        return;
      }
      switchView('tournament');
    });
  }
  if (dom.btnStageCreateTournament) {
    dom.btnStageCreateTournament.addEventListener('click', (e) => {
      e.stopPropagation();
      handleOpenOrCreateTournament({ forceShuffle: false, mode: 'random' });
    });
  }
  if (dom.btnStageCreateTournamentAlpha) {
    dom.btnStageCreateTournamentAlpha.addEventListener('click', (e) => {
      e.stopPropagation();
      handleOpenOrCreateTournament({ forceShuffle: true, mode: 'alphabetical' });
    });
  }
  const confirmAndRecreateTournament = (mode) => {
    if (isReadOnly()) return;
    const state = store.getState();
    if (!state.teams || state.teams.length < 2) {
      showToast('トーナメントを作成するには2チーム以上必要です');
      return;
    }
    const hasProgress = state.tournament && Object.values(state.tournament.matches || {}).some(
      m => !m.isAutoResolved && m.status === 'completed'
    );
    const label = mode === 'alphabetical' ? 'アルファベット順 (A→Z) に並べ替える' : '再シャッフルする';
    if (hasProgress && !confirm(`進行中の試合結果があります。${label}と試合結果がリセットされますがよろしいですか？`)) {
      return;
    }
    createTournamentWithMode(mode);
  };
  if (dom.btnShuffleTournament) {
    dom.btnShuffleTournament.addEventListener('click', () => confirmAndRecreateTournament('random'));
  }
  if (dom.btnAlphaTournament) {
    dom.btnAlphaTournament.addEventListener('click', () => confirmAndRecreateTournament('alphabetical'));
  }
  if (dom.btnResetTournamentScores) {
    dom.btnResetTournamentScores.addEventListener('click', () => {
      if (isReadOnly()) return;
      const state = store.getState();
      if (!state.tournament) return;
      if (!confirm('現在のトーナメント配置のまま、すべての勝敗とスコアを初期状態に戻しますか？')) return;
      resetTournamentResults();
      showToast('トーナメントの試合結果をリセットしました');
    });
  }
  if (dom.btnBackToDraft) {
    dom.btnBackToDraft.addEventListener('click', () => switchView('draft'));
  }

  // 対戦台管理バー
  if (dom.selectStreamStation) {
    dom.selectStreamStation.addEventListener('change', () => {
      if (isReadOnly()) return;
      const val = dom.selectStreamStation.value;
      if (val === '__multi__') return;
      const res = selectPrimaryStreamStation(val);
      if (!res) return;
      sound.init();
      sound.playDecodeBlip();
      if (res.streamStation) {
        const extra = res.assigned.length > 0
          ? `（${res.assigned.map(a => `${a.matchCode}→${a.stationName}`).join(' / ')} に割当）`
          : '';
        showToast(`📺 「${res.streamStation.name}」を配信台に設定しました${extra}`);
      } else {
        showToast('配信台の指定を解除しました');
      }
    });
  }
  if (dom.btnToggleAutoStation) {
    dom.btnToggleAutoStation.addEventListener('click', () => {
      if (isReadOnly()) return;
      sound.init();
      const res = toggleAutoAssignStations();
      sound.playDecodeBlip();
      if (res.enabled) {
        const extra = res.assigned.length > 0
          ? `（${res.assigned.length}試合へ空き台を割り当てました）`
          : '';
        showToast(`空き台の自動割当を ON にしました${extra}`);
      } else {
        showToast('空き台の自動割当を OFF にしました');
      }
    });
  }
  if (dom.btnAutoAssignStations) {
    dom.btnAutoAssignStations.addEventListener('click', () => {
      if (isReadOnly()) return;
      sound.init();
      const state = store.getState();
      const { assigned } = autoAssignAllStations();
      if (assigned.length > 0) {
        sound.playLockOn();
        const summary = assigned.map(a => `${a.matchCode}→${a.stationName}`).join(' / ');
        showToast(`⚡ ${assigned.length}試合に空き台を割り当てました（${summary}）`, 3200);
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
  if (dom.btnClearAllStations) {
    dom.btnClearAllStations.addEventListener('click', () => {
      if (isReadOnly()) return;
      const cleared = clearAllMatchStations();
      if (cleared > 0) {
        sound.init();
        sound.playDecodeBlip();
        showToast(`${cleared}試合の対戦台割り当てを解除しました`);
      }
    });
  }
  if (dom.btnOpenStations) {
    dom.btnOpenStations.addEventListener('click', openStationsModal);
  }

  // 対戦台チップのクリック操作（種別変更・解除・ジャンプ・空き台割当）
  if (dom.stationChips) {
    dom.stationChips.addEventListener('click', (e) => {
      const kindBtn = e.target.closest('.station-chip-kind-btn[data-set-station-kind][data-station-id]');
      if (kindBtn) {
        e.stopPropagation();
        if (isReadOnly()) return;
        const stationId = kindBtn.dataset.stationId;
        const nextKind = kindBtn.dataset.setStationKind;
        const res = setStationKind(stationId, nextKind);
        if (res) {
          sound.init();
          sound.playDecodeBlip();
          if (nextKind === 'free') {
            const rel = res.releasedMatchCodes.length > 0 ? `（${res.releasedMatchCodes.join(', ')} から解放）` : '';
            showToast(`🎮 「${res.station.name}」をフリー台に設定しました${rel}`);
          } else {
            showToast(`⚔ 「${res.station.name}」をトーナメント進行台に戻しました`);
          }
        }
        return;
      }

      const releaseBtn = e.target.closest('.station-chip-release');
      if (releaseBtn) {
        e.stopPropagation();
        if (isReadOnly()) return;
        const matchId = releaseBtn.dataset.releaseMatch;
        const res = setMatchStation(matchId, null);
        if (res) {
          sound.init();
          sound.playDecodeBlip();
          showToast(`${res.match.code} の対戦台割り当てを解除しました`);
        }
        return;
      }

      const occupiedChip = e.target.closest('.station-chip.is-occupied[data-jump-match]');
      if (occupiedChip) {
        jumpToMatchCard(occupiedChip.dataset.jumpMatch);
        return;
      }

      const freeChip = e.target.closest('.station-chip.is-free[data-station-id]');
      if (freeChip) {
        if (isReadOnly()) return;
        const res = assignNextMatchToStation(freeChip.dataset.stationId);
        if (res.ok) {
          sound.init();
          sound.playLockOn();
          showToast(`⚡ ${res.match.code} に「${res.station.name}」を割り当てました`);
        } else if (res.reason === 'no_waiting_match') {
          showToast('現在割り当て待ちの試合がありません');
        }
      }
    });
    dom.stationChips.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.code !== 'Space') return;
      if (e.target.closest('.station-chip-release') || e.target.closest('.station-chip-kind-btn')) return;
      const occupiedChip = e.target.closest('.station-chip.is-occupied[data-jump-match]');
      if (occupiedChip) {
        e.preventDefault();
        jumpToMatchCard(occupiedChip.dataset.jumpMatch);
        return;
      }
      const freeChip = e.target.closest('.station-chip.is-free[data-station-id]');
      if (freeChip && !isReadOnly()) {
        e.preventDefault();
        freeChip.click();
      }
    });
  }

  // 対戦台設定モーダル
  if (dom.btnCloseStations) dom.btnCloseStations.addEventListener('click', closeStationsModal);
  if (dom.btnCancelStations) dom.btnCancelStations.addEventListener('click', closeStationsModal);
  if (dom.btnStationCountMinus) {
    dom.btnStationCountMinus.addEventListener('click', () => {
      const v = Math.max(1, (parseInt(dom.inputStationCount?.value, 10) || 4) - 1);
      if (dom.inputStationCount) dom.inputStationCount.value = v;
    });
  }
  if (dom.btnStationCountPlus) {
    dom.btnStationCountPlus.addEventListener('click', () => {
      const v = Math.min(32, (parseInt(dom.inputStationCount?.value, 10) || 4) + 1);
      if (dom.inputStationCount) dom.inputStationCount.value = v;
    });
  }
  if (dom.btnGenerateStations) dom.btnGenerateStations.addEventListener('click', handleGenerateStationsByCount);
  if (dom.btnAddStreamStation) dom.btnAddStreamStation.addEventListener('click', handleAddStreamStation);
  if (dom.btnAddFreeplayStation) dom.btnAddFreeplayStation.addEventListener('click', handleAddFreeplayStation);
  if (dom.inputStationKind) {
    dom.inputStationKind.addEventListener('change', () => {
      const kind = dom.inputStationKind.value;
      if (dom.inputStationAuto) {
        if (kind === 'free') {
          dom.inputStationAuto.checked = false;
          dom.inputStationAuto.disabled = true;
        } else if (kind === 'stream') {
          dom.inputStationAuto.checked = true;
          dom.inputStationAuto.disabled = true;
        } else {
          dom.inputStationAuto.disabled = false;
          dom.inputStationAuto.checked = true;
        }
      }
    });
  }
  if (dom.stationAddForm) dom.stationAddForm.addEventListener('submit', handleStationAddSubmit);
  if (dom.stationEditList) {
    dom.stationEditList.addEventListener('input', (e) => {
      const row = e.target.closest('.station-edit-row');
      if (!row) return;
      const idx = parseInt(row.dataset.stationIndex, 10);
      if (!editingStations[idx]) return;
      if (e.target.classList.contains('station-edit-name')) {
        editingStations[idx].name = e.target.value;
      }
    });
    dom.stationEditList.addEventListener('change', (e) => {
      const row = e.target.closest('.station-edit-row');
      if (!row) return;
      const idx = parseInt(row.dataset.stationIndex, 10);
      if (!editingStations[idx]) return;
      if (e.target.classList.contains('station-edit-kind')) {
        const nextKind = e.target.value;
        editingStations[idx].kind = nextKind;
        editingStations[idx].autoAssign = nextKind !== 'free';
        renderStationsEditList();
        return;
      }
      if (e.target.classList.contains('station-edit-auto')) {
        editingStations[idx].autoAssign = e.target.checked;
      }
    });
    dom.stationEditList.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-station]');
      if (!delBtn) return;
      const idx = parseInt(delBtn.dataset.deleteStation, 10);
      if (!Number.isNaN(idx) && editingStations[idx]) {
        editingStations.splice(idx, 1);
        renderStationsEditList();
      }
    });
  }
  if (dom.btnSaveStations) dom.btnSaveStations.addEventListener('click', handleSaveStations);

  // トーナメント表内のクリック操作（勝者選択・スコア増減・勝敗取消・対戦台割当）
  if (dom.tournamentBracketMount) {
    dom.tournamentBracketMount.addEventListener('change', (e) => {
      if (isReadOnly()) return;
      const selectEl = e.target.closest('.b-station-select[data-station-match]');
      if (!selectEl) return;
      const matchId = selectEl.dataset.stationMatch;
      const stationId = selectEl.value || null;
      const res = setMatchStation(matchId, stationId);
      if (!res) return;
      sound.init();
      sound.playDecodeBlip();
      if (!res.station) {
        showToast(`${res.match.code} の対戦台を解除しました`);
      } else if (res.movedFromMatch) {
        showToast(`${res.match.code} に「${res.station.name}」を設定しました（${res.movedFromMatch.code} から移動）`);
      } else {
        const verb = res.match.status === 'pending' ? 'を事前予約' : 'を設定';
        showToast(`${res.match.code} に「${res.station.name}」${verb}しました`);
      }
    });

    dom.tournamentBracketMount.addEventListener('click', (e) => {
      const downloadBtn = e.target.closest('[data-download-result-image]');
      if (downloadBtn) {
        e.stopPropagation();
        const latest = store.getState();
        triggerResultImageDownload(latest.tournament, latest.teams, {
          title: sessionSync.getInfo().title || '',
          showFighter: latest.settings?.showFighter !== false,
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
          const latest = store.getState();
          openResultModal(latest.tournament, latest.teams, {
            title: sessionSync.getInfo().title || '',
            showFighter: latest.settings?.showFighter !== false,
            onNotify: showToast,
          });
          return;
        }
      }
      if (isReadOnly()) return;
      const createBtn = e.target.closest('[data-create-tournament]');
      if (createBtn) {
        e.stopPropagation();
        createTournamentWithMode(createBtn.dataset.createTournament);
        return;
      }
      // マッチカード上の「⚡ 空き台自動設定」ボタン
      const autoBtn = e.target.closest('.b-station-auto-btn[data-auto-station-match]');
      if (autoBtn) {
        e.stopPropagation();
        const matchId = autoBtn.dataset.autoStationMatch;
        const res = autoAssignStationToMatch(matchId);
        if (res.ok) {
          sound.init();
          sound.playLockOn();
          showToast(`⚡ ${res.match.code} に空き台「${res.station.name}」を設定しました`);
        } else if (res.reason === 'no_free_station') {
          showToast('自動割当できる空き台がありません');
        }
        return;
      }

      if (e.target.closest('.b-match-station-ctrl')) {
        return;
      }

      // スコア増減ボタン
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

      // 勝敗取消ボタン
      const clearBtn = e.target.closest('.b-match-clear');
      if (clearBtn) {
        e.stopPropagation();
        const matchId = clearBtn.dataset.clearMatch;
        updateMatchResult(matchId, { winnerSlot: null });
        showToast('試合の勝敗を取り消しました');
        return;
      }

      // チーム行クリックで勝者確定
      const winSlotEl = e.target.closest('.b-slot.is-clickable[data-win-slot]');
      if (winSlotEl) {
        const matchId = winSlotEl.dataset.matchId;
        const winSlot = winSlotEl.dataset.winSlot;
        const prevTournament = store.getState().tournament;
        const prevChamp = prevTournament?.championTeamIndex;
        const prevNeedsReset = prevTournament?.needsReset;
        sound.init();
        sound.playLockOn();
        const updated = updateMatchResult(matchId, { winnerSlot: winSlot });
        if (updated) {
          if (updated.needsReset && !prevNeedsReset) {
            sound.playImpact();
            showToast('⚡ GRAND FINALS RESET 発動！最終決戦 (GF2) が解放されました！', 3800);
          } else if (updated.championTeamIndex !== null && updated.championTeamIndex !== prevChamp) {
            const champTeam = store.getState().teams[updated.championTeamIndex];
            sound.playFanfare();
            animation.playChampionCelebration(champTeam);
            showToast(`🏆 優勝は「${champTeam?.name || 'TEAM'}」に決定しました！`, 4500);
          } else {
            sound.playDecodeBlip();
          }
        }
      }
    });

    dom.tournamentBracketMount.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.code === 'Space') {
        const winSlotEl = e.target.closest('.b-slot.is-clickable[data-win-slot]');
        if (winSlotEl && !e.target.closest('.b-score-btn')) {
          e.preventDefault();
          winSlotEl.click();
        }
      }
    });

    // トーナメント表内でのドラッグ＆ドロップによるチーム配置入れ替え
    let draggedBracketSlot = null;
    dom.tournamentBracketMount.addEventListener('dragstart', (e) => {
      if (isReadOnly()) {
        e.preventDefault();
        return;
      }
      const slotEl = e.target.closest('.b-slot[draggable="true"][data-swap-match]');
      if (!slotEl) {
        e.preventDefault();
        return;
      }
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
    dom.tournamentBracketMount.addEventListener('dragend', () => {
      draggedBracketSlot = null;
      dom.tournamentBracketMount.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
        el.classList.remove('is-dragging', 'is-drag-over');
      });
    });
    dom.tournamentBracketMount.addEventListener('dragover', (e) => {
      if (!draggedBracketSlot) return;
      const targetEl = e.target.closest('.b-slot.is-drop-target[data-swap-match]');
      if (!targetEl) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      dom.tournamentBracketMount.querySelectorAll('.is-drag-over').forEach(el => {
        if (el !== targetEl) el.classList.remove('is-drag-over');
      });
      targetEl.classList.add('is-drag-over');
    });
    dom.tournamentBracketMount.addEventListener('dragleave', (e) => {
      const targetEl = e.target.closest('.b-slot.is-drop-target');
      if (targetEl && !targetEl.contains(e.relatedTarget)) {
        targetEl.classList.remove('is-drag-over');
      }
    });
    dom.tournamentBracketMount.addEventListener('drop', (e) => {
      if (!draggedBracketSlot || isReadOnly()) return;
      const targetEl = e.target.closest('.b-slot.is-drop-target[data-swap-match]');
      dom.tournamentBracketMount.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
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
        sound.init();
        sound.playDecodeBlip();
        showToast('トーナメントのチーム配置を入れ替えました');
      }
    });
  }

  // チームカード上でのインラインチーム名編集
  const startCardTeamRename = (teamIdx, cardEl) => {
    if (isReadOnly()) return;
    const state = store.getState();
    const team = state.teams[teamIdx];
    if (!team || !cardEl) return;
    const titleWrap = cardEl.querySelector('.team-title-wrap');
    if (!titleWrap || titleWrap.querySelector('.team-rename-input')) return;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'team-rename-input';
    input.value = team.name;
    input.maxLength = 32;
    input.setAttribute('aria-label', '新しいチーム名');

    titleWrap.innerHTML = '';
    titleWrap.appendChild(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (save) {
        const nextName = input.value.trim();
        if (nextName && nextName !== team.name) {
          const updated = renameTeam(teamIdx, nextName);
          if (updated) showToast(`チーム名を「${updated}」に変更しました`);
          return;
        } else if (!nextName) {
          const updated = renameTeam(teamIdx, '');
          if (updated && updated !== team.name) showToast(`チーム名を「${updated}」に戻しました`);
          return;
        }
      }
      renderUI(store.getState());
    };

    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
  };

  // 確定済みチームカードのクリック・Enterで拡大表示
  const openCompletedTeamCard = (cardEl) => {
    if (!cardEl) return;
    const state = store.getState();
    if (state.isSpinning) return;
    const idx = parseInt(cardEl.dataset.teamIndex, 10);
    const team = state.teams[idx];
    if (!team || !team.slots.every(s => s.player)) return;
    sound.init();
    animation.showFormation(team, dom.formationOverlay, {
      buttonLabel: '閉じる',
      obsUrl: buildTeamObsUrl(team),
      onRename: isReadOnly() ? null : (newName) => {
        const updated = renameTeam(idx, newName);
        if (updated) {
          showToast(`チーム名を「${updated}」に変更しました`);
          const link = dom.formationOverlay.querySelector('#formation-obs-link');
          const updatedTeam = store.getState().teams[idx];
          if (link && updatedTeam) link.href = buildTeamObsUrl(updatedTeam);
        }
        return updated;
      },
    });
  };
  dom.teamsGrid.addEventListener('click', (e) => {
    if (e.target.closest('.team-obs-link') || e.target.closest('.team-rename-input')) return;
    const renameBtn = e.target.closest('.team-rename-btn');
    if (renameBtn) {
      e.stopPropagation();
      const idx = parseInt(renameBtn.dataset.renameTeam, 10);
      startCardTeamRename(idx, renameBtn.closest('.team-card'));
      return;
    }
    const card = e.target.closest('.team-card.is-complete');
    if (card) openCompletedTeamCard(card);
  });
  dom.teamsGrid.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.code === 'Space') {
      const card = e.target.closest('.team-card.is-complete');
      if (card) {
        e.preventDefault();
        e.stopPropagation();
        openCompletedTeamCard(card);
      }
    }
  });

  // チームカード間のメンバー入れ替え（ドラッグ＆ドロップ）
  let draggedTeamSlot = null;
  dom.teamsGrid.addEventListener('dragstart', (e) => {
    const slotEl = e.target.closest('.slot-item[draggable="true"]');
    if (!slotEl || store.getState().isSpinning || isReadOnly()) {
      e.preventDefault();
      return;
    }
    draggedTeamSlot = {
      teamIndex: parseInt(slotEl.dataset.teamIndex, 10),
      slotIndex: parseInt(slotEl.dataset.slotIndex, 10),
    };
    slotEl.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', JSON.stringify(draggedTeamSlot));
    }
  });
  dom.teamsGrid.addEventListener('dragend', () => {
    draggedTeamSlot = null;
    dom.teamsGrid.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
      el.classList.remove('is-dragging', 'is-drag-over');
    });
  });
  dom.teamsGrid.addEventListener('dragover', (e) => {
    if (!draggedTeamSlot) return;
    const targetSlot = e.target.closest('.slot-item[data-team-index][data-slot-index]');
    if (!targetSlot) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    dom.teamsGrid.querySelectorAll('.is-drag-over').forEach(el => {
      if (el !== targetSlot) el.classList.remove('is-drag-over');
    });
    targetSlot.classList.add('is-drag-over');
  });
  dom.teamsGrid.addEventListener('dragleave', (e) => {
    const targetSlot = e.target.closest('.slot-item');
    if (targetSlot && !targetSlot.contains(e.relatedTarget)) {
      targetSlot.classList.remove('is-drag-over');
    }
  });
  dom.teamsGrid.addEventListener('drop', (e) => {
    if (!draggedTeamSlot || isReadOnly()) return;
    const targetSlot = e.target.closest('.slot-item[data-team-index][data-slot-index]');
    dom.teamsGrid.querySelectorAll('.is-dragging, .is-drag-over').forEach(el => {
      el.classList.remove('is-dragging', 'is-drag-over');
    });
    if (!targetSlot) return;
    e.preventDefault();
    e.stopPropagation();

    const to = {
      teamIndex: parseInt(targetSlot.dataset.teamIndex, 10),
      slotIndex: parseInt(targetSlot.dataset.slotIndex, 10),
    };
    const from = draggedTeamSlot;
    draggedTeamSlot = null;

    if (from.teamIndex === to.teamIndex && from.slotIndex === to.slotIndex) return;
    if (swapTeamSlots(from, to)) {
      sound.init();
      sound.playDecodeBlip();
      showToast('メンバーの配置を入れ替えました（Zキーで戻せます）');
    }
  });

  // 参加者モーダル
  dom.btnCloseParticipants.addEventListener('click', closeParticipantsModal);
  dom.btnCancelParticipants.addEventListener('click', closeParticipantsModal);

  // 参加者用 閲覧URL共有 & QRコードモーダル
  let shareGenerationSeq = 0;
  let currentShareUrl = '';
  let lastFocusedBeforeQrZoom = null;

  const openQrZoomModal = (url, subtitle = 'スマートフォンのカメラで読み取ってください') => {
    if (!dom.modalQrZoom || !url) return;
    lastFocusedBeforeQrZoom = document.activeElement;
    if (dom.qrZoomFrame) {
      try {
        dom.qrZoomFrame.innerHTML = renderQrSvg(url, { margin: 4 });
      } catch {
        dom.qrZoomFrame.innerHTML = '<div class="share-qr-error">QRコードを生成できませんでした</div>';
      }
    }
    if (dom.qrZoomSubtitle) dom.qrZoomSubtitle.textContent = subtitle;
    if (dom.qrZoomUrl) dom.qrZoomUrl.value = url;
    dom.modalQrZoom.classList.add('is-active');
    dom.modalQrZoom.setAttribute('aria-hidden', 'false');
    setTimeout(() => dom.btnFooterCloseQrZoom?.focus(), 50);
  };

  const closeQrZoomModal = () => {
    if (!dom.modalQrZoom) return;
    dom.modalQrZoom.classList.remove('is-active');
    dom.modalQrZoom.setAttribute('aria-hidden', 'true');
    if (lastFocusedBeforeQrZoom && typeof lastFocusedBeforeQrZoom.focus === 'function') {
      lastFocusedBeforeQrZoom.focus();
    }
  };

  const downloadQrImage = (url) => {
    if (!url) return;
    try {
      const dataUrl = renderQrDataUrl(url, { scale: 10, margin: 4 });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'unit_draft_viewer_qr.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast('QRコード画像を保存しました');
    } catch {
      showToast('QRコード画像の生成に失敗しました');
    }
  };

  const updateQrPreview = (url, captionText = 'スマホで読み取り') => {
    currentShareUrl = url || '';
    if (dom.shareQrPreview) {
      if (!url) {
        dom.shareQrPreview.innerHTML = '<div class="share-qr-placeholder">未接続</div>';
      } else {
        try {
          dom.shareQrPreview.innerHTML = renderQrSvg(url, { margin: 3 });
        } catch {
          dom.shareQrPreview.innerHTML = '<div class="share-qr-placeholder">URL長超過</div>';
        }
      }
    }
    if (dom.shareQrCaption) dom.shareQrCaption.textContent = captionText;
    if (dom.btnZoomShareQr) dom.btnZoomShareQr.disabled = !url;
    if (dom.btnDownloadShareQr) dom.btnDownloadShareQr.disabled = !url;
    if (dom.btnCopyShareUrl) dom.btnCopyShareUrl.disabled = !url;
  };

  const setPreviewHref = (previewUrl) => {
    if (!dom.linkPreviewViewer) return;
    dom.linkPreviewViewer.href = previewUrl || 'view.html';
    dom.linkPreviewViewer.classList.toggle('is-disabled', !previewUrl);
  };

  const refreshShareModalUrl = async () => {
    if (!dom.inputShareUrl) return;
    const seq = ++shareGenerationSeq;
    const state = store.getState();
    const shareMode = document.querySelector('input[name="share-mode"]:checked')?.value || 'realtime';
    const selectedTab = document.querySelector('input[name="share-initial-tab"]:checked')?.value || 'teams';
    const isLocalEnv = isLocalOrPrivateHost(window.location.href);
    if (dom.shareHostTargetGroup) {
      dom.shareHostTargetGroup.classList.toggle('is-hidden', !isLocalEnv);
    }
    const hostTarget = document.querySelector('input[name="share-host-target"]:checked')?.value || 'public';
    const usePublicBase = !isLocalEnv || hostTarget !== 'local';
    const info = sessionSync.getInfo();

    if (shareMode === 'realtime') {
      if (dom.shareInitialTabGroup) dom.shareInitialTabGroup.classList.remove('is-hidden');
      if (info.sessionId && info.status !== 'error') {
        const urls = buildSessionUrls(window.location.href, info.sessionId, null, { usePublicBase });
        const u = new URL(urls.participantViewUrl);
        if (selectedTab === 'tournament') u.searchParams.set('tab', 'tournament');
        const finalUrl = u.toString();

        const previewU = new URL(isLocalEnv ? urls.localParticipantViewUrl : urls.participantViewUrl);
        if (selectedTab === 'tournament') previewU.searchParams.set('tab', 'tournament');

        if (seq !== shareGenerationSeq) return;
        dom.inputShareUrl.value = finalUrl;
        if (dom.shareModeBadge) {
          dom.shareModeBadge.textContent = usePublicBase ? 'LIVE SYNC // CLOUD' : 'LIVE SYNC // LOCAL';
          dom.shareModeBadge.className = 'share-mode-badge is-live';
        }
        if (dom.shareModeDesc) {
          dom.shareModeDesc.textContent = usePublicBase
            ? 'インターネット越しにリアルタイム同期中！別Wi-Fiやスマホ4G/5G回線からも閲覧・自動更新されます。'
            : '同一PC・ローカル確認用URLを表示中です（別Wi-Fiのスマホには「公開URL」を選んでください）。';
        }
        if (dom.shareRealtimeCta) dom.shareRealtimeCta.classList.add('is-hidden');
        if (dom.shareUrlNote) {
          dom.shareUrlNote.textContent = `セッション「${info.title || info.sessionId}」に同期中（設定不要）。URLの再配布なしで最新状態が反映されます。`;
        }
        updateQrPreview(finalUrl, usePublicBase ? '別Wi-Fi対応 LIVE QR' : 'ローカルLIVE確認QR');
        setPreviewHref(previewU.toString());
        return;
      }

      if (!usePublicBase && localLiveApiAvailable) {
        const u = new URL('view.html', window.location.href);
        u.search = '';
        u.hash = '';
        u.searchParams.set('live', '1');
        if (selectedTab === 'tournament') u.searchParams.set('tab', 'tournament');
        const finalUrl = u.toString();
        if (seq !== shareGenerationSeq) return;
        pushStateToLocalServer(state);
        dom.inputShareUrl.value = finalUrl;
        if (dom.shareModeBadge) {
          dom.shareModeBadge.textContent = 'LIVE SYNC // LOCAL SERVER';
          dom.shareModeBadge.className = 'share-mode-badge is-live';
        }
        if (dom.shareModeDesc) {
          dom.shareModeDesc.textContent = 'ローカルサーバー経由でリアルタイム反映されます（同じPCまたは同一Wi-Fi内で接続可能）。';
        }
        if (dom.shareRealtimeCta) {
          dom.shareRealtimeCta.classList.remove('is-hidden');
          if (dom.shareRealtimeCtaText) {
            dom.shareRealtimeCtaText.textContent = '別のWi-Fiや参加者のスマホ（4G/5G回線）から閲覧する場合は「⚡ リアルタイム共有を開始」を押してください。';
          }
          if (dom.btnStartRealtimeFromShare) dom.btnStartRealtimeFromShare.classList.remove('is-hidden');
          if (dom.btnOpenSessionFromShare) dom.btnOpenSessionFromShare.classList.remove('is-hidden');
        }
        if (dom.shareUrlNote) {
          dom.shareUrlNote.textContent = '※ ローカル確認用です。他人に配る場合は上の「公開URL」を選び共有開始してください。';
        }
        updateQrPreview(finalUrl, 'ローカルLIVE確認QR');
        setPreviewHref(finalUrl);
        return;
      }

      // クラウドセッション未開始（設定不要・1クリック開始可能）
      if (seq !== shareGenerationSeq) return;
      dom.inputShareUrl.value = '';
      if (dom.shareModeBadge) {
        dom.shareModeBadge.textContent = 'READY // NO SETUP';
        dom.shareModeBadge.className = 'share-mode-badge is-live';
      }
      if (dom.shareModeDesc) {
        dom.shareModeDesc.textContent = '設定・アカウント登録不要！下のボタンを押すだけで別Wi-Fiやスマホ4G/5Gから見られるリアルタイムURL＆QRを発行します。';
      }
      if (dom.shareRealtimeCta) dom.shareRealtimeCta.classList.remove('is-hidden');
      if (dom.shareRealtimeCtaText) {
        dom.shareRealtimeCtaText.textContent = '「⚡ リアルタイム共有を開始してURL・QRを発行」を押すと、インターネット越しのライブ共有がすぐ始まります。';
      }
      if (dom.btnStartRealtimeFromShare) dom.btnStartRealtimeFromShare.classList.remove('is-hidden');
      if (dom.btnOpenSessionFromShare) dom.btnOpenSessionFromShare.classList.remove('is-hidden');
      if (dom.shareUrlNote) {
        dom.shareUrlNote.textContent = 'ボタンを押してリアルタイム共有を開始すると、ここにURLとQRコードが表示されます。';
      }
      updateQrPreview('', '開始待ち');
      setPreviewHref('');
      return;
    }

    // スナップショットURLモード
    if (dom.shareRealtimeCta) dom.shareRealtimeCta.classList.add('is-hidden');
    const url = await buildViewerUrl(state, { tab: selectedTab, usePublicBase });
    const previewUrl = isLocalEnv && usePublicBase
      ? await buildViewerUrl(state, { tab: selectedTab, usePublicBase: false })
      : url;
    if (seq !== shareGenerationSeq) return;
    dom.inputShareUrl.value = url;
    if (dom.shareModeBadge) {
      dom.shareModeBadge.textContent = 'SNAPSHOT';
      dom.shareModeBadge.className = 'share-mode-badge';
    }
    if (dom.shareModeDesc) {
      dom.shareModeDesc.textContent = '通信不要。現在のチーム構成・トナメ結果・フリー台情報をURL自体に埋め込んで共有します。';
    }
    if (dom.shareUrlNote) {
      dom.shareUrlNote.textContent = `URL長: ${url.length.toLocaleString()}文字 ／ 試合結果を更新した後は再コピーするか、リアルタイム共有をご利用ください。`;
    }
    updateQrPreview(url, usePublicBase ? 'スナップショットQR (公開URL)' : 'スナップショットQR (ローカル)');
    setPreviewHref(previewUrl);
  };

  const openShareModal = async (preferredTab = null) => {
    const state = store.getState();
    if (!state.teams || state.teams.length === 0) {
      showToast('共有できるチームデータがまだありません');
      return;
    }
    lastFocusedBeforeModal = document.activeElement;
    const hasTournament = Boolean(state.tournament && state.teams.length >= 2);
    const tournamentRadio = document.querySelector('input[name="share-initial-tab"][value="tournament"]');
    const teamsRadio = document.querySelector('input[name="share-initial-tab"][value="teams"]');
    if (tournamentRadio) {
      tournamentRadio.disabled = !hasTournament;
    }
    const targetTab = preferredTab || activeView;
    if (targetTab === 'tournament' && hasTournament && tournamentRadio) {
      tournamentRadio.checked = true;
    } else if (teamsRadio) {
      teamsRadio.checked = true;
    }

    const realtimeRadio = document.querySelector('input[name="share-mode"][value="realtime"]');
    if (realtimeRadio) {
      realtimeRadio.checked = true;
    }

    if (dom.inputShareUrl) dom.inputShareUrl.value = '生成中...';
    dom.modalShareViewer.classList.add('is-active');
    dom.modalShareViewer.setAttribute('aria-hidden', 'false');
    await refreshShareModalUrl();
    setTimeout(() => {
      const info = sessionSync.getInfo();
      if (info.sessionId) {
        dom.btnCopyShareUrl?.focus();
      } else {
        dom.btnStartRealtimeFromShare?.focus();
      }
    }, 50);
  };

  const closeShareModal = () => {
    if (!dom.modalShareViewer) return;
    dom.modalShareViewer.classList.remove('is-active');
    dom.modalShareViewer.setAttribute('aria-hidden', 'true');
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
      lastFocusedBeforeModal.focus();
    }
  };

  if (dom.btnShareViewer) {
    dom.btnShareViewer.addEventListener('click', () => openShareModal());
  }
  if (dom.btnCloseShareViewer) dom.btnCloseShareViewer.addEventListener('click', closeShareModal);
  if (dom.btnCancelShareViewer) dom.btnCancelShareViewer.addEventListener('click', closeShareModal);
  document.querySelectorAll('input[name="share-mode"]').forEach((radio) => {
    radio.addEventListener('change', () => { void refreshShareModalUrl(); });
  });
  document.querySelectorAll('input[name="share-initial-tab"]').forEach((radio) => {
    radio.addEventListener('change', () => { void refreshShareModalUrl(); });
  });
  document.querySelectorAll('input[name="share-host-target"]').forEach((radio) => {
    radio.addEventListener('change', () => { void refreshShareModalUrl(); });
  });
  if (dom.btnStartRealtimeFromShare) {
    dom.btnStartRealtimeFromShare.addEventListener('click', async () => {
      dom.btnStartRealtimeFromShare.disabled = true;
      try {
        lastRemoteActiveView = null;
        const current = store.getState();
        current.activeView = activeView;
        const res = await sessionSync.createSession({
          title: `大会ライブ (${new Date().toLocaleDateString('ja-JP')})`,
          initialState: current,
          store,
        });
        if (!res.ok) {
          showToast(res.message || 'セッション開始に失敗しました', 3600);
          return;
        }
        lastRemoteActiveView = current.activeView;
        await refreshShareModalUrl();
        showToast('📡 リアルタイム共有を開始しました！（別Wi-Fi・スマホ4G/5G対応）', 3200);
      } finally {
        dom.btnStartRealtimeFromShare.disabled = false;
      }
    });
  }
  if (dom.btnOpenSessionFromShare) {
    dom.btnOpenSessionFromShare.addEventListener('click', () => {
      closeShareModal();
      openSessionModal();
    });
  }
  if (dom.btnZoomShareQr) {
    dom.btnZoomShareQr.addEventListener('click', () => {
      if (!currentShareUrl) return;
      openQrZoomModal(currentShareUrl, dom.shareModeDesc?.textContent || 'スマートフォンのカメラで読み取ってください');
    });
  }
  if (dom.btnDownloadShareQr) {
    dom.btnDownloadShareQr.addEventListener('click', () => downloadQrImage(currentShareUrl));
  }
  if (dom.btnCloseQrZoom) dom.btnCloseQrZoom.addEventListener('click', closeQrZoomModal);
  if (dom.btnFooterCloseQrZoom) dom.btnFooterCloseQrZoom.addEventListener('click', closeQrZoomModal);
  if (dom.btnDownloadZoomQr) {
    dom.btnDownloadZoomQr.addEventListener('click', () => downloadQrImage(dom.qrZoomUrl?.value || currentShareUrl));
  }
  if (dom.btnCopyZoomQrUrl) {
    dom.btnCopyZoomQrUrl.addEventListener('click', () => {
      copyTextToClipboard(dom.qrZoomUrl?.value || currentShareUrl, '参加者用の閲覧URLをコピーしました！');
    });
  }
  if (dom.btnSessionShowQr) {
    dom.btnSessionShowQr.addEventListener('click', () => {
      const url = dom.inputViewUrl?.value || '';
      if (!url) return;
      openQrZoomModal(url, 'リアルタイム同期 閲覧専用QR（スマートフォンのカメラで読み取ってください）');
    });
  }
  if (dom.inputShareUrl) {
    dom.inputShareUrl.addEventListener('click', () => dom.inputShareUrl.select());
  }
  if (dom.btnCopyShareUrl) {
    dom.btnCopyShareUrl.addEventListener('click', async () => {
      const url = dom.inputShareUrl?.value || '';
      if (!url || url === '生成中...') return;
      await copyTextToClipboard(url, '参加者用の閲覧URLをコピーしました！');
    });
  }
  dom.playerForm.addEventListener('submit', handlePlayerSubmit);
  dom.btnCancelEdit.addEventListener('click', () => { resetPlayerForm(); renderPlayerList(); });
  dom.playerList.addEventListener('click', handlePlayerListClick);
  dom.inputCsv.addEventListener('change', handleCsvSelected);
  dom.btnLoadSample.addEventListener('click', () => {
    if (editingPlayers.length > 0 && !confirm('今のリストをサンプル24名に置き換えますか？')) return;
    editingPlayers = SAMPLE_PLAYERS.map(([n, f]) => createPlayer(n, f));
    teamCountTouched = false;
    resetPlayerForm();
    renderPlayerList();
  });
  dom.btnClearPlayers.addEventListener('click', () => {
    if (editingPlayers.length === 0 || !confirm('参加者をすべて削除しますか？')) return;
    editingPlayers = [];
    teamCountTouched = false;
    resetPlayerForm();
    renderPlayerList();
  });
  dom.btnTeamMinus.addEventListener('click', () => setTeamCount(getTeamCountInput() - 1));
  dom.btnTeamPlus.addEventListener('click', () => setTeamCount(getTeamCountInput() + 1));
  dom.btnTeamAuto.addEventListener('click', () => setTeamCount(recommendedTeamCount(editingPlayers.length)));
  dom.inputTeamCount.addEventListener('input', () => { teamCountTouched = true; updateTeamValidation(); });
  dom.btnSaveStartDraft.addEventListener('click', handleApply);

  // リセット
  const openReset = () => {
    if (isReadOnly() || store.getState().isSpinning) return;
    lastFocusedBeforeModal = document.activeElement;
    dom.modalReset.classList.add('is-active');
    dom.modalReset.setAttribute('aria-hidden', 'false');
    setTimeout(() => dom.btnCancelReset.focus(), 50);
  };
  const closeReset = () => {
    dom.modalReset.classList.remove('is-active');
    dom.modalReset.setAttribute('aria-hidden', 'true');
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
      lastFocusedBeforeModal.focus();
    }
  };
  dom.btnReset.addEventListener('click', openReset);
  dom.btnCancelReset.addEventListener('click', closeReset);
  dom.btnCloseReset.addEventListener('click', closeReset);
  dom.btnConfirmReset.addEventListener('click', () => {
    if (isReadOnly()) return;
    animation.stopFinale();
    lastConfirmed = null;
    const state = store.getState();
    initializeDraft(state.players, state.teams.length, state.draftOrderMode);
    dom.stageCard.classList.remove('is-locked', 'impact');
    setStageSystemLabel('READY', 'Space で抽選開始');
    closeReset();
    showToast('抽選結果をリセットしました');
  });

  // セッション共有・保存モーダル
  const handleRemoteState = (parsed, { isInitial }) => {
    if (isInitial || parsed.activeView !== lastRemoteActiveView) {
      switchView(parsed.activeView, { persist: false });
    }
    lastRemoteActiveView = parsed.activeView;
  };
  const handlePermissionDenied = () => {
    showToast('編集キーが無効になったため閲覧専用モードに切り替わりました', 4000);
  };

  const connectSessionById = async (sessionId, editKey = null) => {
    lastRemoteActiveView = null;
    const url = new URL(window.location.href);
    url.searchParams.set('session', sessionId);
    if (editKey) {
      url.searchParams.set('edit', editKey);
    } else {
      url.searchParams.delete('edit');
    }
    window.history.replaceState(null, '', url.toString());
    await sessionSync.init({
      store,
      onRemoteState: handleRemoteState,
      onPermissionDenied: handlePermissionDenied,
    });
  };

  if (dom.btnSessionPill) dom.btnSessionPill.addEventListener('click', () => openSessionModal());
  if (dom.btnOpenSession) dom.btnOpenSession.addEventListener('click', () => openSessionModal());
  if (dom.btnCloseSession) dom.btnCloseSession.addEventListener('click', closeSessionModal);
  if (dom.btnFooterCloseSession) dom.btnFooterCloseSession.addEventListener('click', closeSessionModal);

  if (dom.btnBannerCopyUrl) {
    dom.btnBannerCopyUrl.addEventListener('click', () => {
      const info = sessionSync.getInfo();
      if (!info.sessionId) return;
      const urls = buildSessionUrls(window.location.href, info.sessionId);
      copyTextToClipboard(urls.viewUrl, '閲覧用URLをコピーしました！');
    });
  }
  if (dom.btnBannerUnlock) {
    dom.btnBannerUnlock.addEventListener('click', () => openSessionModal({ focusUnlock: true }));
  }

  if (dom.formCreateSession) {
    dom.formCreateSession.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (dom.btnCreateSession) dom.btnCreateSession.disabled = true;
      try {
        lastRemoteActiveView = null;
        const current = store.getState();
        current.activeView = activeView;
        const res = await sessionSync.createSession({
          title: dom.inputSessionTitle?.value || '',
          customEditKey: dom.inputSessionEditKey?.value || '',
          initialState: current,
          store,
        });
        if (!res.ok) {
          showToast(res.message || 'セッション作成に失敗しました', 3600);
          return;
        }
        lastRemoteActiveView = current.activeView;
        if (dom.inputSessionTitle) dom.inputSessionTitle.value = '';
        if (dom.inputSessionEditKey) dom.inputSessionEditKey.value = '';
        showToast(`共有セッション「${res.title}」を作成しました！`, 3400);
      } finally {
        if (dom.btnCreateSession) dom.btnCreateSession.disabled = false;
      }
    });
  }

  if (dom.formJoinSession) {
    dom.formJoinSession.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { sessionId, editKey } = parseSessionInput(dom.inputJoinSession?.value || '');
      if (!sessionId) {
        showToast('有効な共有URLまたはセッションIDを入力してください');
        dom.inputJoinSession?.focus();
        return;
      }
      if (dom.inputJoinSession) dom.inputJoinSession.value = '';
      await connectSessionById(sessionId, editKey);
      showToast(`セッション ${sessionId} に接続しました`);
    });
  }

  if (dom.recentSessionsList) {
    dom.recentSessionsList.addEventListener('click', async (e) => {
      const openBtn = e.target.closest('[data-open-recent]');
      if (openBtn) {
        const sid = openBtn.dataset.openRecent;
        await connectSessionById(sid);
        showToast(`セッション ${sid} を開きました`);
        return;
      }
      const delBtn = e.target.closest('[data-remove-recent]');
      if (delBtn) {
        removeRecentSession(delBtn.dataset.removeRecent);
        renderRecentSessionsList();
      }
    });
  }

  if (dom.btnSaveSessionTitle) {
    dom.btnSaveSessionTitle.addEventListener('click', async () => {
      const ok = await sessionSync.updateTitle(dom.inputActiveSessionTitle?.value || '', store.getState());
      if (ok) showToast('セッション名を更新しました');
    });
  }

  if (dom.inputViewUrl) dom.inputViewUrl.addEventListener('click', () => dom.inputViewUrl.select());
  if (dom.btnCopyViewUrl) {
    dom.btnCopyViewUrl.addEventListener('click', () => {
      copyTextToClipboard(dom.inputViewUrl?.value || '', '閲覧用URLをコピーしました！');
    });
  }
  if (dom.btnCopyObsBracket) {
    dom.btnCopyObsBracket.addEventListener('click', () => {
      const info = sessionSync.getInfo();
      if (!info.sessionId) return;
      const urls = buildSessionUrls(window.location.href, info.sessionId);
      copyTextToClipboard(urls.obsBracketUrl, 'OBS用トーナメントURLをコピーしました！');
    });
  }
  if (dom.btnCopyObsTeam) {
    dom.btnCopyObsTeam.addEventListener('click', () => {
      const info = sessionSync.getInfo();
      if (!info.sessionId) return;
      const urls = buildSessionUrls(window.location.href, info.sessionId);
      copyTextToClipboard(urls.obsTeamUrl, 'OBS用チームカードURLをコピーしました！');
    });
  }
  if (dom.btnToggleEditKeyVis) {
    dom.btnToggleEditKeyVis.addEventListener('click', () => {
      editKeyVisible = !editKeyVisible;
      renderSessionUI(sessionSync.getInfo());
    });
  }
  if (dom.btnCopyEditUrl) {
    dom.btnCopyEditUrl.addEventListener('click', () => {
      const info = sessionSync.getInfo();
      if (!info.sessionId || !info.editKey) return;
      const urls = buildSessionUrls(window.location.href, info.sessionId, info.editKey);
      copyTextToClipboard(urls.editUrl || '', '運営用URLをコピーしました（配信画面への映り込みにご注意ください）');
    });
  }
  if (dom.btnCopyEditKey) {
    dom.btnCopyEditKey.addEventListener('click', () => {
      const info = sessionSync.getInfo();
      if (!info.editKey) return;
      copyTextToClipboard(info.editKey, '編集キーをコピーしました');
    });
  }
  if (dom.btnForceSync) {
    dom.btnForceSync.addEventListener('click', async () => {
      const ok = await sessionSync.pushNow(store.getState());
      if (ok) showToast('クラウドと同期しました');
    });
  }
  if (dom.btnUnlockEditMode) {
    dom.btnUnlockEditMode.addEventListener('click', async () => {
      const key = dom.inputUnlockEditKey?.value || '';
      dom.btnUnlockEditMode.disabled = true;
      try {
        const res = await sessionSync.unlockEditMode(key, store.getState());
        if (!res.ok) {
          showToast(res.message || '編集キーが正しくありません', 3400);
          dom.inputUnlockEditKey?.select();
          return;
        }
        if (dom.inputUnlockEditKey) dom.inputUnlockEditKey.value = '';
        showToast('運営モード（編集可能）に切り替えました！');
      } finally {
        dom.btnUnlockEditMode.disabled = false;
      }
    });
  }
  if (dom.btnLeaveSession) {
    dom.btnLeaveSession.addEventListener('click', () => {
      sessionSync.leaveSession({ store });
      lastRemoteActiveView = null;
      ensureLocalInitialized();
      showToast('ローカル保存モードに戻りました');
    });
  }
  if (dom.firebaseConfigDetails) {
    dom.firebaseConfigDetails.addEventListener('toggle', () => {
      dom.firebaseConfigDetails.dataset.userToggled = '1';
    });
  }
  if (dom.btnSaveFirebaseConfig) {
    dom.btnSaveFirebaseConfig.addEventListener('click', async () => {
      const parsed = parseFirebaseConfigInput(dom.textareaFirebaseConfig?.value || '');
      if (!parsed) {
        showToast('有効な Firebase 設定（databaseURL を含むオブジェクトまたは URL）を入力してください', 3600);
        return;
      }
      saveLocalFirebaseConfig(parsed);
      if (dom.textareaFirebaseConfig) dom.textareaFirebaseConfig.value = '';
      renderSessionUI(sessionSync.getInfo());
      showToast('Firebase 接続設定をこのブラウザに一時保存しました');
      if (sessionSync.isOnlineSession()) {
        await sessionSync.init({
          store,
          onRemoteState: handleRemoteState,
          onPermissionDenied: handlePermissionDenied,
        });
      }
    });
  }
  if (dom.btnClearFirebaseConfig) {
    dom.btnClearFirebaseConfig.addEventListener('click', () => {
      clearLocalFirebaseConfig();
      renderSessionUI(sessionSync.getInfo());
      showToast('一時保存された Firebase 設定を削除しました');
    });
  }

  // キーボード
  window.addEventListener('keydown', (e) => {
    if (isResultModalOpen()) return;
    if (isModalOpen()) {
      if (e.key === 'Escape') {
        if (dom.modalQrZoom?.classList.contains('is-active')) { closeQrZoomModal(); return; }
        if (dom.modalParticipants.classList.contains('is-active')) closeParticipantsModal();
        if (dom.modalStations?.classList.contains('is-active')) closeStationsModal();
        if (dom.modalShareViewer && dom.modalShareViewer.classList.contains('is-active')) closeShareModal();
        if (dom.modalSession && dom.modalSession.classList.contains('is-active')) closeSessionModal();
        if (dom.modalReset.classList.contains('is-active')) closeReset();
        return;
      }
      trapModalFocus(e);
      return;
    }
    // 入力要素・セレクト操作中はグローバルショートカットを無効化
    if (e.target && typeof e.target.matches === 'function' && e.target.matches('input, textarea, select')) {
      return;
    }
    // キー長押しによる連続発火を無視（演出スキップ後の意図しない次抽選を防止）
    if (e.repeat && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      return;
    }
    // 部隊結成演出中なら Space / Enter / Escape で閉じる
    if (e.code === 'Space' || e.code === 'Enter' || e.key === 'Escape') {
      if (animation.skipFormation()) {
        lastSkipAt = performance.now();
        e.preventDefault();
        return;
      }
    }

    if (e.code === 'Space' || e.code === 'Enter') {
      if (isReadOnly()) return;
      // トーナメント画面表示中はSpaceでの誤抽選を防ぐ
      if (activeView === 'tournament') return;
      // ボタン等にフォーカスがある状態でEnter/Spaceを押した時の二重発火を防止
      if (document.activeElement && document.activeElement !== document.body && document.activeElement !== dom.btnDrawNext) {
        if (e.code === 'Enter') return;
      }
      e.preventDefault();
      sound.init();
      handleDrawNext();
    } else if (e.key === 'z' || e.key === 'Z') {
      if (isReadOnly()) return;
      e.preventDefault();
      handleUndo();
    } else if (e.key === 'h' || e.key === 'H') {
      toggleControlBar();
    }
  });
  document.getElementById('btn-toggle-controls')?.addEventListener('click', toggleControlBar);

  // URL に ?session= が含まれていればクラウドセッションを初期化接続
  if (urlSessionId) {
    await sessionSync.init({
      store,
      onRemoteState: handleRemoteState,
      onPermissionDenied: handlePermissionDenied,
    });
  } else {
    renderSessionUI(sessionSync.getInfo());
  }
}

document.addEventListener('DOMContentLoaded', initApp);
