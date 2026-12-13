/**
 * bracket-renderer.js - ダブルイリミネーション・トーナメント表のHTML描画とインタラクション補助
 */

import { getStationOccupancy, computeStandings, isMatchPlayable, unwrapByeSource } from './tournament-engine.js';
import { downloadResultImage } from './result-image.js';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * チームメンバーの簡易文字列（例: "あcola / ミーヤー / ザクレイ"）
 */
function formatTeamMembers(team) {
  if (!team || !team.slots) return '';
  const names = team.slots.map(s => s.player?.name).filter(Boolean);
  return names.length > 0 ? names.join(' / ') : 'メンバー未確定';
}

/**
 * そのスロットが初期シード配置（W-R1、またはW-R1不戦勝でW-R2に直接登場した枠）か判定
 */
function isInitialSeedSlot(match, slotKey, matches) {
  if (!match) return false;
  if (match.bracket === 'winners' && match.round === 1) return true;
  // W-R2 でも、親の W-R1 が BYE 自動進出だった枠なら初期シード枠とみなす
  const src = slotKey === 'A' ? match.sourceA : match.sourceB;
  if (src && src.type === 'WINNER_OF' && matches) {
    const parent = matches[src.matchId];
    if (parent && parent.bracket === 'winners' && parent.round === 1 && parent.status === 'bye') {
      return true;
    }
  }
  return false;
}

/**
 * そのスロットが初期シード入れ替え（ドラッグ＆ドロップ）可能か判定
 */
function canSwapSeedSlot(match, slotKey, matches) {
  return isInitialSeedSlot(match, slotKey, matches);
}

/**
 * 1つのスロット行（上段 A または 下段 B）を描画
 */
function renderMatchSlot(match, slotKey, teams, interactive, matches) {
  const slot = slotKey === 'A' ? match.teamA : match.teamB;
  const score = slotKey === 'A' ? (match.scoreA ?? 0) : (match.scoreB ?? 0);
  const isReadyOrCompleted = match.status === 'ready' || match.status === 'completed';
  const canInteract = interactive && !match.isAutoResolved && match.status !== 'inactive' && isReadyOrCompleted;
  const isInitialSeed = isInitialSeedSlot(match, slotKey, matches);
  const isSwappable = interactive && canSwapSeedSlot(match, slotKey, matches);
  const swapAttrs = isSwappable
    ? `data-swap-match="${match.id}" data-swap-slot="${slotKey}"`
    : '';

  if (!slot || slot.state === 'TBD') {
    const rawSrc = slotKey === 'A' ? match.sourceA : match.sourceB;
    const effSrc = unwrapByeSource(rawSrc, matches);
    let tbdLabel = slot?.label || '未定';
    if (effSrc && effSrc !== rawSrc && effSrc.matchId && matches?.[effSrc.matchId]) {
      const refM = matches[effSrc.matchId];
      tbdLabel = `${refM.code} ${effSrc.type === 'LOSER_OF' ? '敗者' : '勝者'}`;
    }
    return `
      <div class="b-slot is-tbd">
        <span class="b-slot-badge">TBD</span>
        <span class="b-slot-name">${escapeHtml(tbdLabel)}</span>
      </div>`;
  }

  if (slot.state === 'BYE') {
    return `
      <div class="b-slot is-bye ${isSwappable ? 'is-drop-target' : ''}" ${swapAttrs}>
        <span class="b-slot-badge">BYE</span>
        <span class="b-slot-name">不戦勝枠 (BYE)${isSwappable ? ' — ドロップで移動可' : ''}</span>
      </div>`;
  }

  const team = teams[slot.teamIndex];
  if (!team) {
    return `
      <div class="b-slot is-tbd">
        <span class="b-slot-badge">?</span>
        <span class="b-slot-name">TEAM #${slot.teamIndex + 1}</span>
      </div>`;
  }

  const isWinner = (match.status === 'completed' || match.status === 'bye') && match.winnerTeamIndex === slot.teamIndex;
  const isLoser = match.status === 'completed' && match.loserTeamIndex === slot.teamIndex;
  const membersText = formatTeamMembers(team);

  const cls = [
    'b-slot',
    'is-team',
    isWinner ? 'is-winner' : '',
    isLoser ? 'is-loser' : '',
    canInteract ? 'is-clickable' : '',
    isSwappable ? 'is-draggable-seed is-drop-target' : '',
  ].filter(Boolean).join(' ');

  const scoreControls = canInteract ? `
    <div class="b-score-box" data-stop-win="true">
      <button type="button" class="b-score-btn" data-match-id="${match.id}" data-slot="${slotKey}" data-score-delta="-1" title="スコア -1" aria-label="${escapeHtml(team.name)}のスコアを減らす">−</button>
      <span class="b-score-val">${score}</span>
      <button type="button" class="b-score-btn" data-match-id="${match.id}" data-slot="${slotKey}" data-score-delta="1" title="スコア +1" aria-label="${escapeHtml(team.name)}のスコアを増やす">＋</button>
    </div>` : (match.status === 'completed' || match.status === 'ready' ? `<span class="b-score-static">${score}</span>` : '');

  const winIndicator = isWinner
    ? `<span class="b-win-tag">${match.status === 'bye' ? 'AUTO' : 'WIN'}</span>`
    : (canInteract ? `<span class="b-win-hint">WIN</span>` : '');

  const dragHandle = isSwappable
    ? `<span class="b-drag-handle" title="ドラッグして他の枠とチームを入れ替え" aria-hidden="true">⠿</span>`
    : '';

  return `
    <div class="${cls}"
      style="--team-color:${team.color}"
      data-slot-key="${slotKey}"
      data-team-index="${slot.teamIndex}"
      ${isInitialSeed ? 'data-initial-seed="true"' : ''}
      ${isSwappable ? 'draggable="true"' : ''}
      ${swapAttrs}
      ${canInteract ? `data-match-id="${match.id}" data-win-slot="${slotKey}" role="button" tabindex="0" title="クリックで「${escapeHtml(team.name)}」の勝利として記録 / ドラッグで配置入れ替え"` : (isSwappable ? `title="ドラッグで「${escapeHtml(team.name)}」の配置を入れ替え"` : '')}>
      ${dragHandle}
      <span class="b-slot-emblem">${escapeHtml(team.letter)}</span>
      <div class="b-slot-info">
        <div class="b-slot-title-row">
          <span class="b-slot-name" title="${escapeHtml(team.name)}">${escapeHtml(team.name)}</span>
          ${winIndicator}
        </div>
        <div class="b-slot-members" title="${escapeHtml(membersText)}">${escapeHtml(membersText)}</div>
      </div>
      ${scoreControls}
    </div>`;
}

function buildStationContext(tournament, stations = []) {
  const list = Array.isArray(stations) ? stations : [];
  const stationById = new Map(list.map(st => [st.id, st]));
  const { occupiedMap, autoFreeStations, progressionStations } = getStationOccupancy(tournament, list);
  const occupiedByStation = new Map();
  const readyCountByStation = new Map();

  for (const [stId, arr] of occupiedMap.entries()) {
    if (arr.length > 0) occupiedByStation.set(stId, arr[0]);
    readyCountByStation.set(stId, arr.length);
  }

  return {
    stations: progressionStations,
    allStations: list,
    stationById,
    occupiedByStation,
    readyCountByStation,
    hasAutoFreeStation: autoFreeStations.length > 0,
  };
}

/**
 * マッチカード右上の対戦台コントロール／閲覧バッジを生成
 */
function renderMatchStationControl(match, interactive, stationCtx) {
  if (!stationCtx || (match.status !== 'ready' && match.status !== 'pending')) return '';

  const assignedStation = match.stationId ? (stationCtx.stationById.get(match.stationId) || null) : null;
  const isStreamStation = assignedStation?.kind === 'stream';

  if (!interactive) {
    if (!assignedStation || assignedStation.kind === 'free') return '';
    const isLive = match.status === 'ready';
    const isConflict = isLive && (stationCtx.readyCountByStation.get(assignedStation.id) || 0) > 1;
    const cls = [
      'b-station-badge',
      isLive ? 'is-live' : 'is-reserved',
      isStreamStation ? 'is-stream' : '',
      isConflict ? 'is-conflict' : '',
    ].filter(Boolean).join(' ');
    const prefix = isStreamStation ? '📺 ' : '';
    return `
      <span class="${cls}" title="${isLive ? '進行中の対戦台' : '事前予約された対戦台'}${isStreamStation ? '（配信台）' : ''}">
        <span class="b-station-dot" aria-hidden="true"></span>${prefix}${escapeHtml(assignedStation.name)}
      </span>`;
  }

  if (stationCtx.stations.length === 0) return '';

  const isAssignedReady = Boolean(assignedStation && assignedStation.kind !== 'free') && match.status === 'ready';
  const isReserved = Boolean(assignedStation && assignedStation.kind !== 'free') && match.status === 'pending';
  const isConflict = isAssignedReady && (stationCtx.readyCountByStation.get(assignedStation.id) || 0) > 1;

  const selectCls = [
    'b-station-select',
    isAssignedReady ? 'is-assigned' : '',
    isReserved ? 'is-reserved' : '',
    isStreamStation ? 'is-stream' : '',
    isConflict ? 'is-conflict' : '',
  ].filter(Boolean).join(' ');

  const optionsHtml = [
    `<option value="">台: 未設定</option>`,
    ...stationCtx.stations.map(st => {
      const occupant = stationCtx.occupiedByStation.get(st.id);
      const occupiedByOther = occupant && occupant.id !== match.id ? occupant : null;
      const selected = match.stationId === st.id ? ' selected' : '';
      const prefix = st.kind === 'stream' ? '📺 ' : '';
      const suffix = occupiedByOther ? ` (${escapeHtml(occupiedByOther.code)}使用中)` : '';
      return `<option value="${escapeHtml(st.id)}"${selected}>${prefix}${escapeHtml(st.name)}${suffix}</option>`;
    }),
  ].join('');

  const autoBtn = (match.status === 'ready' && (!assignedStation || assignedStation.kind === 'free'))
    ? `<button type="button" class="b-station-auto-btn" data-auto-station-match="${match.id}" ${!stationCtx.hasAutoFreeStation ? 'disabled' : ''} title="${stationCtx.hasAutoFreeStation ? '空いている台を自動設定' : '自動割当できる空き台がありません'}" aria-label="${escapeHtml(match.code)}に空き台を自動設定">⚡</button>`
    : '';

  return `
    <div class="b-match-station-ctrl" data-stop-win="true">
      <select class="${selectCls}" data-station-match="${match.id}" aria-label="${escapeHtml(match.code)}の対戦台" title="${isReserved ? '事前予約台を変更' : '対戦台を選択'}">
        ${optionsHtml}
      </select>
      ${autoBtn}
    </div>`;
}

/**
 * 1試合のカードを描画
 */
function renderMatchCard(match, teams, interactive, matches, stationCtx) {
  if (!match) return '';

  // 両方 BYE の空枠カードは控えめな表示にする
  if (match.status === 'bye' && match.teamA?.state === 'BYE' && match.teamB?.state === 'BYE') {
    return `
      <article class="b-match is-empty-bye" data-match-id="${match.id}">
        <div class="b-match-meta">
          <span class="b-match-code">${escapeHtml(match.code)}</span>
          <span class="b-match-status">BYE</span>
        </div>
      </article>`;
  }

  const statusLabels = {
    pending: 'WAITING',
    ready: 'READY',
    completed: 'FINISHED',
    bye: 'SEED',
    inactive: 'OPTIONAL',
  };

  // シード（不戦勝）進出のみのカードはコンパクト表示にして縦幅を節約
  const isSeedCompact = match.status === 'bye' && match.isAutoResolved
    && (match.teamA?.state === 'TEAM' || match.teamB?.state === 'TEAM');

  const hasLiveStation = match.status === 'ready' && Boolean(match.stationId && stationCtx?.stationById.has(match.stationId));

  const cls = [
    'b-match',
    `status-${match.status}`,
    `bracket-${match.bracket}`,
    hasLiveStation ? 'has-station' : '',
    isSeedCompact ? 'is-seed-compact' : '',
  ].filter(Boolean).join(' ');

  const canClear = interactive && !match.isAutoResolved && match.status === 'completed';
  const stationCtrlHtml = renderMatchStationControl(match, interactive, stationCtx);

  return `
    <article class="${cls}" data-match-id="${match.id}">
      <div class="b-match-meta">
        <span class="b-match-code">${escapeHtml(match.code)}</span>
        <span class="b-match-status">${statusLabels[match.status] || match.status}</span>
        ${stationCtrlHtml}
        ${canClear ? `<button type="button" class="b-match-clear" data-clear-match="${match.id}" title="勝敗を取り消す">↺ 取消</button>` : ''}
      </div>
      <div class="b-match-slots">
        ${renderMatchSlot(match, 'A', teams, interactive, matches)}
        ${renderMatchSlot(match, 'B', teams, interactive, matches)}
      </div>
    </article>`;
}

/**
 * ラウンド列を描画
 */
function renderRoundColumn(roundObj, matches, teams, interactive, stationCtx, overrideMatchIds = null, overrideTitle = null) {
  const matchIds = overrideMatchIds ?? roundObj.matchIds;
  const title = overrideTitle ?? roundObj.title;
  const cardsHtml = matchIds.map(id => {
    const m = matches[id];
    return `<div class="b-match-cell" data-match-id="${escapeHtml(id)}">${renderMatchCard(m, teams, interactive, matches, stationCtx)}</div>`;
  }).join('');

  return `
    <div class="b-round-col" data-round="${roundObj.round}">
      <div class="b-round-header">${escapeHtml(title)}</div>
      <div class="b-round-matches">
        ${cardsHtml}
      </div>
    </div>`;
}

/**
 * 最終順位（リザルト）一覧を描画
 */
function renderStandings(tournament, teams) {
  const standings = computeStandings(tournament);
  if (!standings || standings.length === 0) return '';
  const rows = standings.map(s => {
    const t = teams[s.teamIndex];
    if (!t) return '';
    const members = formatTeamMembers(t);
    return `
      <li class="b-standing-row is-rank-${s.rank}" style="--team-color:${t.color}">
        <span class="b-standing-rank">${s.rank}位</span>
        <span class="b-standing-emblem">${escapeHtml(t.letter)}</span>
        <span class="b-standing-name">${escapeHtml(t.name)}</span>
        <span class="b-standing-members" title="${escapeHtml(members)}">${escapeHtml(members)}</span>
      </li>`;
  }).join('');
  return `
    <div class="b-standings">
      <div class="b-standings-title">FINAL STANDINGS / 最終順位</div>
      <ol class="b-standings-list">${rows}</ol>
    </div>`;
}

/**
 * 優勝チームバナーを描画
 */
function renderChampionBanner(tournament, teams) {
  if (tournament.championTeamIndex === null || tournament.championTeamIndex === undefined) {
    return '';
  }
  const champ = teams[tournament.championTeamIndex];
  if (!champ) return '';
  const members = formatTeamMembers(champ);

  return `
    <div class="b-champion-banner panel is-zoomable" data-result-banner="true" style="--team-color:${champ.color}">
      <div class="b-champ-header-row">
        <div class="b-champ-crown">🏆 GRAND CHAMPION</div>
        <div class="b-champ-header-actions">
          <button type="button" class="btn btn-secondary btn-sm b-result-download-btn" data-download-result-image="true" aria-label="リザルト画像をPNG保存">
            💾 画像保存
          </button>
          <button type="button" class="btn btn-accent btn-sm b-result-zoom-btn" data-open-result-modal="true" aria-label="リザルト画面を拡大表示">
            ⤢ 拡大表示
          </button>
        </div>
      </div>
      <div class="b-champ-main">
        <span class="b-champ-emblem">${escapeHtml(champ.letter)}</span>
        <div class="b-champ-text">
          <div class="b-champ-name">${escapeHtml(champ.name)}</div>
          <div class="b-champ-members">${escapeHtml(members)}</div>
        </div>
      </div>
      ${renderStandings(tournament, teams)}
    </div>`;
}

/**
 * 対戦台ステータスチップ一覧を描画
 */
export function renderStationChips(tournament, teams = [], stations = [], { readonly = false } = {}) {
  const list = Array.isArray(stations) ? stations : [];
  if (list.length === 0) {
    return '<div class="station-empty-hint">対戦台が登録されていません。「⚙ 対戦台設定」から追加してください。</div>';
  }

  const { stationStatuses } = getStationOccupancy(tournament, list);

  return stationStatuses.map(({ station, activeMatches, activeMatch, reservedMatches, isOccupied, isConflict, isFreePlay, isStream }) => {
    if (isFreePlay) {
      const kindBtn = readonly
        ? ''
        : `<button type="button" class="station-chip-kind-btn" data-set-station-kind="match" data-station-id="${escapeHtml(station.id)}" title="トーナメント進行台に戻す">進行へ</button>`;
      return `
        <div class="station-chip is-freeplay" role="listitem" data-station-id="${escapeHtml(station.id)}" title="${escapeHtml(station.name)}（フリー台：トーナメント進行に使用しないフリー対戦台）">
          <span class="station-chip-dot" aria-hidden="true"></span>
          <span class="station-chip-name">${escapeHtml(station.name)}</span>
          <span class="station-chip-freeplay-tag">🎮 フリー台</span>
          ${kindBtn}
        </div>`;
    }

    const streamTag = isStream ? '<span class="station-chip-stream">📺 配信</span>' : '';

    if (isOccupied && activeMatch) {
      const tA = activeMatch.teamA?.state === 'TEAM' ? teams[activeMatch.teamA.teamIndex] : null;
      const tB = activeMatch.teamB?.state === 'TEAM' ? teams[activeMatch.teamB.teamIndex] : null;
      const vsText = `${tA?.letter || '?'} vs ${tB?.letter || '?'}`;
      const matchTitle = `${tA?.name || 'TBD'} vs ${tB?.name || 'TBD'}`;
      const extraCount = activeMatches.length > 1 ? ` +${activeMatches.length - 1}` : '';
      const releaseBtn = readonly
        ? ''
        : `<button type="button" class="station-chip-release" data-release-match="${activeMatch.id}" title="${escapeHtml(station.name)}の割り当てを解除" aria-label="${escapeHtml(station.name)}の割り当てを解除">×</button>`;

      return `
        <div class="station-chip is-occupied ${isStream ? 'is-stream' : ''} ${isConflict ? 'is-conflict' : ''}" role="listitem" data-jump-match="${activeMatch.id}" tabindex="0" title="${escapeHtml(station.name)}：${escapeHtml(activeMatch.code)}（${escapeHtml(matchTitle)}）— クリックで該当試合へ移動">
          <span class="station-chip-dot" aria-hidden="true"></span>
          <span class="station-chip-name">${escapeHtml(station.name)}</span>
          ${streamTag}
          <span class="station-chip-match">${escapeHtml(activeMatch.code)} <span class="station-chip-vs">${escapeHtml(vsText)}</span>${extraCount}</span>
          ${releaseBtn}
        </div>`;
    }

    const reservedNote = reservedMatches.length > 0
      ? `<span class="station-chip-reserved" title="事前予約: ${escapeHtml(reservedMatches.map(m => m.code).join(', '))}">予約 ${escapeHtml(reservedMatches[0].code)}</span>`
      : '';
    const manualTag = !isStream && station.autoAssign === false
      ? '<span class="station-chip-manual">手動</span>'
      : '';
    const toFreeBtn = readonly
      ? ''
      : `<button type="button" class="station-chip-kind-btn" data-set-station-kind="free" data-station-id="${escapeHtml(station.id)}" title="この台をフリー台（参加者自由対戦用）に切り替え">フリー化</button>`;

    return `
      <div class="station-chip is-free ${isStream ? 'is-stream' : ''} ${station.autoAssign === false ? 'is-manual-only' : ''}" role="listitem" data-station-id="${escapeHtml(station.id)}" ${readonly ? '' : 'tabindex="0"'} title="${escapeHtml(station.name)}（空き）${readonly ? '' : ' — クリックで次の待ち試合を割り当て'}">
        <span class="station-chip-dot" aria-hidden="true"></span>
        <span class="station-chip-name">${escapeHtml(station.name)}</span>
        ${streamTag}
        <span class="station-chip-state">FREE</span>
        ${manualTag}
        ${reservedNote}
        ${toFreeBtn}
      </div>`;
  }).join('');
}

/**
 * トーナメント全体を描画
 * @param {Object} tournament
 * @param {Array} teams
 * @param {{ interactive?: boolean, filter?: 'all'|'winners'|'losers', stations?: Array, showCreateActions?: boolean, emptyTitle?: string, emptyDescription?: string, winnersHint?: string, losersHint?: string }} options
 */
export function renderTournamentBracket(tournament, teams, {
  interactive = true,
  filter = 'all',
  stations = [],
  showCreateActions = false,
  emptyTitle = 'NO BRACKET DATA',
  emptyDescription = '2チーム以上編成されている状態で、ランダム振り分けまたはアルファベット順 (A→Z) を選んでダブルイリミネーションのトーナメント表を作成できます。',
  winnersHint,
  losersHint,
} = {}) {
  if (!tournament || !teams || teams.length < 2) {
    const canCreate = showCreateActions && Array.isArray(teams) && teams.length >= 2;
    const actionsHtml = canCreate
      ? `
        <div class="b-empty-actions">
          <button type="button" class="btn btn-primary" data-create-tournament="random">🎲 ランダム振り分けで作成</button>
          <button type="button" class="btn btn-accent" data-create-tournament="alphabetical">🔤 アルファベット順 (A→Z) で作成</button>
        </div>`
      : '';
    return `
      <div class="b-empty-state panel">
        <div class="b-empty-title">${escapeHtml(emptyTitle)}</div>
        <p class="b-empty-desc">${escapeHtml(emptyDescription)}</p>
        ${actionsHtml}
      </div>`;
  }

  const { matches, winnersRounds, losersRounds, finalsRounds } = tournament;
  const stationCtx = buildStationContext(tournament, stations);

  const visibleWinnersRounds = winnersRounds
    .map(r => ({
      roundObj: r,
      matchIds: r.matchIds.filter(id => isMatchPlayable(matches[id], matches)),
    }))
    .filter(item => item.matchIds.length > 0);
  const winnersCols = visibleWinnersRounds
    .map(({ roundObj, matchIds }) => renderRoundColumn(roundObj, matches, teams, interactive, stationCtx, matchIds))
    .join('');

  // Grand Finals 列（Reset が inactive でも、リセットルールが分かるように表示。不要時はコンパクトに）
  const activeFinalsRounds = finalsRounds.filter(r => {
    if (r.round === 2) {
      const gf2 = matches['GF-M2'];
      return gf2 && (gf2.status !== 'inactive' || tournament.championTeamIndex === null);
    }
    return true;
  });
  const finalsCols = activeFinalsRounds.map(r => renderRoundColumn(r, matches, teams, interactive, stationCtx)).join('');

  const visibleLosersRounds = losersRounds
    .map(r => ({
      roundObj: r,
      matchIds: r.matchIds.filter(id => isMatchPlayable(matches[id], matches)),
    }))
    .filter(item => item.matchIds.length > 0);
  const visibleLosersTotal = visibleLosersRounds.length;
  const losersCols = visibleLosersRounds
    .map(({ roundObj, matchIds }, idx) => {
      const lrNum = idx + 1;
      const title = lrNum === visibleLosersTotal
        ? 'Losers Final'
        : lrNum === visibleLosersTotal - 1 && visibleLosersTotal >= 3
          ? 'Losers Semi-Final'
          : `Losers Round ${lrNum}`;
      return renderRoundColumn(roundObj, matches, teams, interactive, stationCtx, matchIds, title);
    })
    .join('');

  const showWinners = filter === 'all' || filter === 'winners';
  const showLosers = (filter === 'all' || filter === 'losers') && visibleLosersRounds.length > 0;
  const resolvedWinnersHint = winnersHint ?? (interactive
    ? '⠿ ドラッグ＆ドロップで初期配置を入れ替え ／ クリックで勝者進出'
    : 'LIVE TOURNAMENT BRACKET');
  const resolvedLosersHint = losersHint ?? '';

  return `
    ${renderChampionBanner(tournament, teams)}
    <div class="b-sections-wrap">
      ${showWinners ? `
      <section class="b-section b-section-winners panel" aria-label="Winners Bracket & Grand Finals">
        <div class="b-section-header">
          <span class="b-section-tag winners-tag">UPPER BRACKET</span>
          <h2 class="b-section-title">WINNERS BRACKET &amp; GRAND FINALS</h2>
          ${resolvedWinnersHint ? `<span class="b-section-hint">${escapeHtml(resolvedWinnersHint)}</span>` : ''}
        </div>
        <div class="b-tree-scroll">
          <div class="b-tree-grid" data-tree-section="winners">
            <svg class="b-connectors-svg" aria-hidden="true"></svg>
            ${winnersCols}
            ${finalsCols}
          </div>
        </div>
      </section>` : ''}

      ${showLosers ? `
      <section class="b-section b-section-losers panel" aria-label="Losers Bracket">
        <div class="b-section-header">
          <span class="b-section-tag losers-tag">LOWER BRACKET</span>
          <h2 class="b-section-title">LOSERS BRACKET</h2>
          ${resolvedLosersHint ? `<span class="b-section-hint">${escapeHtml(resolvedLosersHint)}</span>` : ''}
        </div>
        <div class="b-tree-scroll">
          <div class="b-tree-grid is-losers-grid" data-tree-section="losers">
            <svg class="b-connectors-svg" aria-hidden="true"></svg>
            ${losersCols}
          </div>
        </div>
      </section>` : ''}
    </div>`;
}

/**
 * URL共有・OBS単体画面向けに軽量化したスナップショットをBase64エンコード
 */
export function encodeTournamentSnapshot(state) {
  if (!state || !state.tournament) return '';
  const payload = {
    teams: (state.teams || []).map(t => ({
      name: t.name,
      letter: t.letter,
      color: t.color,
      slots: (t.slots || []).map(s => ({
        label: s.label,
        player: s.player ? { name: s.player.name, fighter: s.player.fighter || '' } : null,
      })),
    })),
    tournament: state.tournament,
    stations: state.settings?.stations || [],
  };
  try {
    return btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  } catch (e) {
    console.warn('Failed to encode tournament snapshot:', e);
    return '';
  }
}

export function decodeTournamentSnapshot(dataParam) {
  if (!dataParam) return null;
  try {
    const json = decodeURIComponent(escape(atob(dataParam)));
    return JSON.parse(json);
  } catch (e) {
    console.warn('Failed to decode tournament snapshot:', e);
    return null;
  }
}

/**
 * トーナメント進行差分アニメーション用：更新前の各マッチ・スロット状態をキャプチャ
 * @param {Object|null} tournament
 * @returns {Object|null}
 */
export function captureBracketAnimationSnapshot(tournament) {
  if (!tournament || !tournament.matches) return null;
  const matches = {};
  for (const [id, m] of Object.entries(tournament.matches)) {
    matches[id] = {
      status: m.status,
      winnerTeamIndex: m.winnerTeamIndex,
      loserTeamIndex: m.loserTeamIndex,
      teamA: m.teamA?.state === 'TEAM' ? m.teamA.teamIndex : null,
      teamB: m.teamB?.state === 'TEAM' ? m.teamB.teamIndex : null,
      scoreA: m.scoreA ?? 0,
      scoreB: m.scoreB ?? 0,
      stationId: m.stationId || null,
    };
  }
  return {
    createdAt: tournament.createdAt,
    championTeamIndex: tournament.championTeamIndex,
    needsReset: tournament.needsReset,
    matches,
  };
}

/**
 * 更新前スナップショットと更新後のトーナメント状態を比較し、
 * 変化のあったマッチ・スロット要素に進行アニメーション用クラスを付与する
 * @param {HTMLElement} mountEl
 * @param {Object|null} prevSnap
 * @param {Object|null} nextTournament
 */
export function applyBracketProgressionAnimations(mountEl, prevSnap, nextTournament) {
  if (!mountEl || !prevSnap || !nextTournament || !nextTournament.matches) return;
  if (prevSnap.createdAt !== nextTournament.createdAt) return;

  for (const [id, m] of Object.entries(nextTournament.matches)) {
    const prev = prevSnap.matches[id];
    if (!prev) continue;

    const matchEl = mountEl.querySelector(`.b-match[data-match-id="${id}"]`);
    if (!matchEl) continue;

    const slotAEl = matchEl.querySelector('.b-slot[data-slot-key="A"]');
    const slotBEl = matchEl.querySelector('.b-slot[data-slot-key="B"]');

    // 1. 勝敗が新たに確定したマッチ
    if (m.status === 'completed' && (prev.status !== 'completed' || prev.winnerTeamIndex !== m.winnerTeamIndex)) {
      matchEl.classList.add('is-just-completed');
      const winSlotEl = matchEl.querySelector('.b-slot.is-winner');
      const loseSlotEl = matchEl.querySelector('.b-slot.is-loser');
      if (winSlotEl) winSlotEl.classList.add('is-just-won');
      if (loseSlotEl) loseSlotEl.classList.add('is-just-lost');
    }

    // 2. 次ラウンドや Losers Bracket へチームが新規進出したスロット
    const nextTeamA = m.teamA?.state === 'TEAM' ? m.teamA.teamIndex : null;
    const nextTeamB = m.teamB?.state === 'TEAM' ? m.teamB.teamIndex : null;

    if (nextTeamA !== null && nextTeamA !== prev.teamA && slotAEl) {
      slotAEl.classList.add(m.bracket === 'losers' ? 'is-just-dropped-loser' : 'is-just-advanced');
    }
    if (nextTeamB !== null && nextTeamB !== prev.teamB && slotBEl) {
      slotBEl.classList.add(m.bracket === 'losers' ? 'is-just-dropped-loser' : 'is-just-advanced');
    }

    // 3. 両チームが揃って対戦可能 (READY) になったマッチ
    if (m.status === 'ready' && prev.status !== 'ready') {
      matchEl.classList.add('is-just-ready');
    }

    // 4. スコアが増減したスロット
    if ((m.scoreA ?? 0) !== prev.scoreA && slotAEl) {
      const scoreVal = slotAEl.querySelector('.b-score-val, .b-score-static');
      if (scoreVal) scoreVal.classList.add('is-score-pop');
    }
    if ((m.scoreB ?? 0) !== prev.scoreB && slotBEl) {
      const scoreVal = slotBEl.querySelector('.b-score-val, .b-score-static');
      if (scoreVal) scoreVal.classList.add('is-score-pop');
    }

    // 5. 対戦台が新規に割り当てられたマッチ
    const nextStationId = m.stationId || null;
    if (nextStationId && nextStationId !== prev.stationId) {
      const stationEl = matchEl.querySelector('.b-station-select, .b-station-badge');
      if (stationEl) stationEl.classList.add('is-station-just-assigned');
    }
  }

  // 5. Grand Finals Reset (GF-M2) が発動したとき
  if (nextTournament.needsReset && !prevSnap.needsReset) {
    const gf2El = mountEl.querySelector('.b-match[data-match-id="GF-M2"]');
    if (gf2El) gf2El.classList.add('is-just-reset-activated');
  }
}

/**
 * CSS transform（進行アニメーションの scale / translate）に左右されない
 * コンテナ基準のレイアウト座標を取得する
 */
export function getRelativeLayoutBox(el, containerEl) {
  if (!el || !containerEl) return null;
  let left = 0;
  let top = 0;
  let cur = el;
  while (cur && cur !== containerEl) {
    left += cur.offsetLeft || 0;
    top += cur.offsetTop || 0;
    cur = cur.offsetParent;
  }
  if (cur === containerEl) {
    const width = el.offsetWidth || 0;
    const height = el.offsetHeight || 0;
    return { left, top, right: left + width, bottom: top + height, width, height };
  }
  const elRect = el.getBoundingClientRect();
  const cRect = containerEl.getBoundingClientRect();
  return {
    left: elRect.left - cRect.left,
    top: elRect.top - cRect.top,
    right: elRect.right - cRect.left,
    bottom: elRect.bottom - cRect.top,
    width: elRect.width,
    height: elRect.height,
  };
}

/**
 * 実戦マッチのみを描画したツリー各列の縦位置（top と高さ）を親子関係に基づいて自動整列する
 */
function layoutBracketTree(gridEl, tournament) {
  if (!gridEl || !tournament || !tournament.matches) return false;

  const cols = Array.from(gridEl.querySelectorAll('.b-round-col'));
  if (cols.length === 0) return false;

  const GAP = 14;
  const nodeById = new Map();
  const colEntries = [];

  for (let colIdx = 0; colIdx < cols.length; colIdx++) {
    const colEl = cols[colIdx];
    const matchesWrap = colEl.querySelector('.b-round-matches');
    if (!matchesWrap) continue;

    const cells = Array.from(matchesWrap.querySelectorAll('.b-match-cell'));
    const nodes = [];
    for (const cellEl of cells) {
      const matchId = cellEl.dataset.matchId || cellEl.querySelector('.b-match')?.dataset.matchId;
      if (!matchId) continue;
      const height = cellEl.offsetHeight;
      if (!height) return false;
      const node = {
        matchId,
        colIdx,
        cellEl,
        height,
        parents: [],
        children: [],
        subHeight: height,
        bandTop: 0,
        centerY: 0,
        top: 0,
      };
      nodes.push(node);
      nodeById.set(matchId, node);
    }
    colEntries.push({ matchesWrap, nodes });
  }

  if (nodeById.size === 0) return false;

  // 同一グリッド内の親子関係（左側の列にある実質的な供給元マッチ）を収集
  for (const node of nodeById.values()) {
    const m = tournament.matches[node.matchId];
    if (!m) continue;
    const seenParentIds = new Set();
    for (const rawSrc of [m.sourceA, m.sourceB]) {
      const effSrc = unwrapByeSource(rawSrc, tournament.matches);
      if (!effSrc || (effSrc.type !== 'WINNER_OF' && effSrc.type !== 'LOSER_OF')) continue;
      const parentId = effSrc.matchId;
      if (!parentId || seenParentIds.has(parentId)) continue;
      const parentNode = nodeById.get(parentId);
      if (parentNode && parentNode.colIdx < node.colIdx) {
        seenParentIds.add(parentId);
        node.parents.push(parentNode);
        parentNode.children.push(node);
      }
    }
    node.parents.sort((a, b) => {
      if (a.colIdx !== b.colIdx) return a.colIdx - b.colIdx;
      const listA = colEntries[a.colIdx]?.nodes || [];
      return listA.indexOf(a) - listA.indexOf(b);
    });
  }

  // 1. 左から右へボトムアップで各サブツリーの必要高さを計算
  for (const { nodes } of colEntries) {
    for (const node of nodes) {
      if (node.parents.length === 0) {
        node.subHeight = node.height;
      } else if (node.parents.length === 1) {
        node.subHeight = Math.max(node.height, node.parents[0].subHeight);
      } else {
        const sumParents = node.parents.reduce((sum, p) => sum + p.subHeight, 0)
          + GAP * (node.parents.length - 1);
        node.subHeight = Math.max(node.height, sumParents);
      }
    }
  }

  // 2. ルートノード（同グリッド内に子を持たないノード）を上から配置し、右から左へバンドを分配
  const roots = [];
  for (let c = colEntries.length - 1; c >= 0; c--) {
    for (const node of colEntries[c].nodes) {
      if (node.children.length === 0) {
        roots.push(node);
      }
    }
  }
  let cursorY = 0;
  for (const root of roots) {
    root.bandTop = cursorY;
    cursorY += root.subHeight + GAP;
  }

  for (let c = colEntries.length - 1; c >= 0; c--) {
    for (const node of colEntries[c].nodes) {
      if (node.parents.length === 1) {
        const p = node.parents[0];
        p.bandTop = node.bandTop + (node.subHeight - p.subHeight) / 2;
      } else if (node.parents.length >= 2) {
        const parentsSum = node.parents.reduce((sum, p) => sum + p.subHeight, 0)
          + GAP * (node.parents.length - 1);
        let y = node.bandTop + (node.subHeight - parentsSum) / 2;
        for (const p of node.parents) {
          p.bandTop = y;
          y += p.subHeight + GAP;
        }
      }
    }
  }

  // 3. 左から右へ各ノードの中心位置・上端位置を確定し、列内の重なりを防止
  for (const { nodes } of colEntries) {
    let prevBottom = -GAP;
    for (const node of nodes) {
      if (node.parents.length === 0) {
        node.centerY = node.bandTop + node.subHeight / 2;
      } else if (node.parents.length === 1) {
        node.centerY = node.parents[0].centerY;
      } else {
        node.centerY = (node.parents[0].centerY + node.parents[node.parents.length - 1].centerY) / 2;
      }
      node.top = node.centerY - node.height / 2;
      if (node.top < prevBottom + GAP) {
        node.top = prevBottom + GAP;
        node.centerY = node.top + node.height / 2;
      }
      prevBottom = node.top + node.height;
    }
  }

  // 4. 全体の最小 top を 0 以上に揃え、総高さを算出して DOM へ反映
  let minTop = Infinity;
  for (const node of nodeById.values()) {
    if (node.top < minTop) minTop = node.top;
  }
  const shiftY = minTop < 0 ? -minTop : 0;

  let maxBottom = 0;
  for (const node of nodeById.values()) {
    node.top += shiftY;
    const bottom = node.top + node.height;
    if (bottom > maxBottom) maxBottom = bottom;
  }
  const totalHeight = Math.ceil(maxBottom);

  for (const { matchesWrap, nodes } of colEntries) {
    matchesWrap.classList.add('is-positioned');
    matchesWrap.style.height = `${totalHeight}px`;
    for (const node of nodes) {
      node.cellEl.style.top = `${Math.round(node.top * 10) / 10}px`;
    }
  }

  return true;
}

/**
 * トーナメントツリー内の各マッチ間を線で結び、勝利確定箇所は線が伸びるアニメーションを描画する
 * @param {HTMLElement} mountEl - トーナメント表のマウント要素
 * @param {Object|null} tournament - state.tournament
 * @param {Array} teams - state.teams
 * @param {Object|null} prevSnap - 直前のスナップショット（新規確定したラインのみ伸長アニメーションを再生）
 */
export function renderBracketConnectors(mountEl, tournament, teams = [], prevSnap = null) {
  if (!mountEl || !tournament || !tournament.matches) return;

  const isSameTournament = prevSnap && prevSnap.createdAt === tournament.createdAt;
  const grids = mountEl.querySelectorAll('.b-tree-grid');

  grids.forEach((gridEl) => {
    layoutBracketTree(gridEl, tournament);

    const svgEl = gridEl.querySelector('.b-connectors-svg');
    if (!svgEl) return;

    const gridW = gridEl.scrollWidth || gridEl.offsetWidth;
    const gridH = gridEl.scrollHeight || gridEl.offsetHeight;
    if (gridW === 0 || gridH === 0) return;

    svgEl.setAttribute('viewBox', `0 0 ${gridW} ${gridH}`);
    svgEl.setAttribute('width', String(gridW));
    svgEl.setAttribute('height', String(gridH));

    const isLosersGrid = gridEl.classList.contains('is-losers-grid');
    const basePaths = [];
    const activePaths = [];

    for (const [targetId, targetMatch] of Object.entries(tournament.matches)) {
      const targetMatchEl = gridEl.querySelector(`.b-match[data-match-id="${targetId}"]`);
      if (!targetMatchEl) continue;

      const checkAndBuildConnector = (sourceDef, slotKey) => {
        const effectiveDef = unwrapByeSource(sourceDef, tournament.matches);
        if (!effectiveDef || (effectiveDef.type !== 'WINNER_OF' && effectiveDef.type !== 'LOSER_OF')) return;
        const srcId = effectiveDef.matchId;
        const srcMatch = tournament.matches[srcId];
        if (!srcMatch) return;

        // 同じグリッドセクション内にソースのマッチカードがある場合のみ接続線を描画
        const srcMatchEl = gridEl.querySelector(`.b-match[data-match-id="${srcId}"]`);
        if (!srcMatchEl) return;

        // スタート座標: ソースマッチが勝利確定している場合は勝利スロットの右端中央、未確定ならマッチカードの右端中央
        let startAnchorEl = srcMatchEl;
        const srcWinSlotEl = srcMatchEl.querySelector('.b-slot.is-winner');
        if (srcWinSlotEl && effectiveDef.type === 'WINNER_OF') {
          startAnchorEl = srcWinSlotEl;
        }
        const srcBox = getRelativeLayoutBox(startAnchorEl, gridEl);
        if (!srcBox) return;
        const x1 = Math.round(srcBox.right * 10) / 10;
        const y1 = Math.round((srcBox.top + srcBox.height / 2) * 10) / 10;

        // エンド座標: ターゲットマッチの該当スロット (A or B) の左端中央
        const targetSlotEl = targetMatchEl.querySelector(`.b-slot[data-slot-key="${slotKey}"]`) || targetMatchEl;
        const dstBox = getRelativeLayoutBox(targetSlotEl, gridEl);
        if (!dstBox) return;
        const x2 = Math.round(dstBox.left * 10) / 10;
        const y2 = Math.round((dstBox.top + dstBox.height / 2) * 10) / 10;

        if (x2 <= x1) return;

        // 直角折れ線（コーナーを少し面取りしたサイバーHUD風オルソゴナルパス）
        const midX = Math.round(((x1 + x2) / 2) * 10) / 10;
        const dy = y2 - y1;
        const absDy = Math.abs(dy);
        const r = Math.min(6, Math.floor((x2 - x1) / 4), Math.floor(absDy / 2));

        let d;
        if (absDy < 1.5 || r <= 1) {
          d = `M ${x1} ${y1} L ${x2} ${y2}`;
        } else {
          const dirY = dy > 0 ? 1 : -1;
          d = [
            `M ${x1} ${y1}`,
            `L ${midX - r} ${y1}`,
            `Q ${midX} ${y1} ${midX} ${y1 + dirY * r}`,
            `L ${midX} ${y2 - dirY * r}`,
            `Q ${midX} ${y2} ${midX + r} ${y2}`,
            `L ${x2} ${y2}`,
          ].join(' ');
        }

        const isInactiveTarget = targetMatch.status === 'inactive';
        basePaths.push(
          `<path class="b-conn-base ${isLosersGrid ? 'is-losers' : ''} ${isInactiveTarget ? 'is-inactive' : ''}" d="${d}" />`
        );

        // ソースの試合が決着しており、チームが次枠へ進出しているか判定
        let advancedTeamIndex = null;
        if (effectiveDef.type === 'WINNER_OF' && (srcMatch.status === 'completed' || srcMatch.status === 'bye')) {
          advancedTeamIndex = srcMatch.winnerTeamIndex;
        } else if (effectiveDef.type === 'LOSER_OF' && srcMatch.status === 'completed') {
          advancedTeamIndex = srcMatch.loserTeamIndex;
        }

        // Grand Finals Reset (GF-M2) が inactive の場合はアクティブ線を描かない
        if (isInactiveTarget) {
          advancedTeamIndex = null;
        }

        if (advancedTeamIndex !== null && advancedTeamIndex !== undefined) {
          const team = teams[advancedTeamIndex];
          const color = team?.color || (isLosersGrid ? 'var(--amber)' : 'var(--green)');
          const isAutoBye = srcMatch.status === 'bye' && srcMatch.isAutoResolved;

          // 直前のスナップショットと比較して「今まさに勝敗が決まって進出したライン」かどうか判定
          let isJustAdvanced = false;
          if (isSameTournament && prevSnap.matches[srcId]) {
            const prevSrc = prevSnap.matches[srcId];
            if (effectiveDef.type === 'WINNER_OF') {
              isJustAdvanced = prevSrc.status !== 'completed' || prevSrc.winnerTeamIndex !== advancedTeamIndex;
            } else if (effectiveDef.type === 'LOSER_OF') {
              isJustAdvanced = prevSrc.status !== 'completed' || prevSrc.loserTeamIndex !== advancedTeamIndex;
            }
          }

          const cls = [
            'b-conn-active',
            isAutoBye ? 'is-bye-advance' : '',
            isJustAdvanced ? 'is-just-advanced-line' : '',
          ].filter(Boolean).join(' ');

          // pathLength="100" を指定することで、実ピクセル長に依存せず stroke-dasharray: 100 で0%→100%伸長アニメーションを実現
          activePaths.push(`
            <path class="${cls}" d="${d}" pathLength="100" style="--conn-color:${color}" />
            <circle class="b-conn-dot ${isJustAdvanced ? 'is-just-advanced-dot' : ''}" cx="${x2}" cy="${y2}" r="3.2" style="--conn-color:${color}" />
          `);
        }
      };

      checkAndBuildConnector(targetMatch.sourceA, 'A');
      checkAndBuildConnector(targetMatch.sourceB, 'B');
    }

    svgEl.innerHTML = basePaths.join('') + activePaths.join('');
  });
}

/* ==========================================================================
   リザルト拡大モーダル（全画面共通・リアルタイム同期対応）
   ========================================================================== */

const RESULT_ZOOM_MIN = 0.7;
const RESULT_ZOOM_MAX = 1.6;
const RESULT_ZOOM_STEP = 0.1;

const resultModalState = {
  overlayEl: null,
  scale: 1,
  lastFocused: null,
  keyHandlerAttached: false,
  fullscreenListenerAttached: false,
  tournament: null,
  teams: [],
  title: '',
  showFighter: undefined,
  onNotify: null,
};

export async function triggerResultImageDownload(
  tournament,
  teams = [],
  { title = '', showFighter, onNotify = null, buttonEl = null } = {}
) {
  const prevDisabled = buttonEl ? buttonEl.disabled : false;
  const prevText = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = '⏳ 生成中...';
  }
  try {
    const res = await downloadResultImage(tournament, teams, { title, showFighter });
    if (res?.ok) {
      onNotify?.('リザルト画像を保存しました');
    } else {
      onNotify?.('リザルト画像の生成に失敗しました');
    }
    return res;
  } catch (err) {
    console.warn('Result image export failed:', err);
    onNotify?.('リザルト画像の生成に失敗しました');
    return { ok: false, reason: 'error' };
  } finally {
    if (buttonEl) {
      buttonEl.disabled = prevDisabled;
      buttonEl.textContent = prevText;
    }
  }
}

function renderResultMemberChips(team) {
  if (!team || !Array.isArray(team.slots)) return '';
  const chips = team.slots
    .filter(s => s?.player?.name)
    .map(s => {
      const name = escapeHtml(s.player.name);
      const fighter = s.player.fighter
        ? `<span class="rz-member-fighter">${escapeHtml(s.player.fighter)}</span>`
        : '';
      return `<span class="rz-member-chip"><span class="rz-member-name">${name}</span>${fighter}</span>`;
    })
    .join('');
  return chips || '<span class="rz-member-empty">メンバー未確定</span>';
}

/**
 * 拡大リザルト画面の本文HTMLを構築
 */
export function renderResultModalBodyHtml(tournament, teams = []) {
  const standings = computeStandings(tournament);
  if (!standings || standings.length === 0) return '';

  const champEntry = standings.find(s => s.rank === 1) || standings[0];
  const champTeam = teams[champEntry.teamIndex];

  const heroHtml = champTeam ? `
    <section class="rz-champion-hero" style="--team-color:${escapeHtml(champTeam.color || '#ffc23d')}">
      <div class="rz-hero-kicker">🏆 1ST PLACE // GRAND CHAMPION</div>
      <div class="rz-hero-main">
        <div class="rz-hero-emblem">${escapeHtml(champTeam.letter || '★')}</div>
        <div class="rz-hero-info">
          <div class="rz-hero-name">${escapeHtml(champTeam.name)}</div>
          <div class="rz-hero-members">${renderResultMemberChips(champTeam)}</div>
        </div>
      </div>
    </section>` : '';

  const podiumEntries = standings.filter(s => s.rank === 2 || s.rank === 3);
  const podiumHtml = podiumEntries.length > 0 ? `
    <section class="rz-podium-grid ${podiumEntries.length === 1 ? 'is-single' : ''}" aria-label="上位入賞チーム">
      ${podiumEntries.map(s => {
        const t = teams[s.teamIndex];
        if (!t) return '';
        const rankLabel = s.rank === 2 ? '🥈 2ND PLACE // 準優勝' : '🥉 3RD PLACE // 3位';
        return `
          <article class="rz-podium-card is-rank-${s.rank}" style="--team-color:${escapeHtml(t.color || '#00e5ff')}">
            <div class="rz-podium-rank">${rankLabel}</div>
            <div class="rz-podium-team-row">
              <span class="rz-podium-emblem">${escapeHtml(t.letter || '')}</span>
              <span class="rz-podium-name">${escapeHtml(t.name)}</span>
            </div>
            <div class="rz-podium-members">${renderResultMemberChips(t)}</div>
          </article>`;
      }).join('')}
    </section>` : '';

  const otherEntries = standings.filter(s => s.rank >= 4);
  const othersHtml = otherEntries.length > 0 ? `
    <section class="rz-others-section" aria-label="4位以降の最終順位">
      <div class="rz-others-title">ALL STANDINGS // 4位以降</div>
      <ol class="rz-others-grid">
        ${otherEntries.map(s => {
          const t = teams[s.teamIndex];
          if (!t) return '';
          return `
            <li class="rz-other-row" style="--team-color:${escapeHtml(t.color || '#00e5ff')}">
              <span class="rz-other-rank">${s.rank}位</span>
              <span class="rz-other-emblem">${escapeHtml(t.letter || '')}</span>
              <div class="rz-other-info">
                <div class="rz-other-name">${escapeHtml(t.name)}</div>
                <div class="rz-other-members">${renderResultMemberChips(t)}</div>
              </div>
            </li>`;
        }).join('')}
      </ol>
    </section>` : '';

  return `${heroHtml}${podiumHtml}${othersHtml}`;
}

function setResultModalScale(nextScale) {
  const overlay = resultModalState.overlayEl;
  const clamped = Math.round(Math.min(RESULT_ZOOM_MAX, Math.max(RESULT_ZOOM_MIN, nextScale)) * 10) / 10;
  resultModalState.scale = clamped;
  if (!overlay) return;

  const bodyEl = overlay.querySelector('#rz-body');
  if (bodyEl) {
    bodyEl.style.setProperty('--rz-scale', String(clamped));
  }
  const labelEl = overlay.querySelector('#rz-zoom-label');
  if (labelEl) {
    labelEl.textContent = `${Math.round(clamped * 100)}%`;
  }
  const zoomOutBtn = overlay.querySelector('[data-rz-action="zoom-out"]');
  const zoomInBtn = overlay.querySelector('[data-rz-action="zoom-in"]');
  if (zoomOutBtn) zoomOutBtn.disabled = clamped <= RESULT_ZOOM_MIN;
  if (zoomInBtn) zoomInBtn.disabled = clamped >= RESULT_ZOOM_MAX;
}

function updateResultFullscreenButton() {
  const overlay = resultModalState.overlayEl;
  if (!overlay) return;
  const btn = overlay.querySelector('#rz-fullscreen-btn');
  if (!btn) return;
  const isFs = document.fullscreenElement === overlay;
  btn.textContent = isFs ? '🗗 全画面解除' : '⛶ 全画面';
}

function updateResultModalContent(overlay, tournament, teams, standings) {
  const bodyEl = overlay.querySelector('#rz-body');
  if (bodyEl) {
    bodyEl.innerHTML = renderResultModalBodyHtml(tournament, teams);
  }
  const countBadge = overlay.querySelector('#rz-count-badge');
  if (countBadge) {
    countBadge.textContent = `${standings.length} TEAMS`;
  }
}

function trapResultModalFocus(e, overlay) {
  const focusables = Array.from(
    overlay.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')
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

function ensureResultOverlay() {
  if (resultModalState.overlayEl && document.body.contains(resultModalState.overlayEl)) {
    return resultModalState.overlayEl;
  }

  const existing = document.getElementById('result-zoom-overlay');
  if (existing) {
    resultModalState.overlayEl = existing;
    return existing;
  }

  const overlay = document.createElement('div');
  overlay.id = 'result-zoom-overlay';
  overlay.className = 'result-zoom-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'result-zoom-title');
  overlay.setAttribute('aria-hidden', 'true');

  const fsBtnHtml = document.fullscreenEnabled
    ? `<button type="button" class="btn btn-secondary btn-sm" data-rz-action="fullscreen" id="rz-fullscreen-btn">⛶ 全画面</button>`
    : '';

  overlay.innerHTML = `
    <div class="rz-modal panel">
      <header class="rz-header">
        <div class="rz-header-title-wrap">
          <div class="rz-kicker">TOURNAMENT FINAL RESULT // DOUBLE ELIMINATION</div>
          <div class="rz-title-row">
            <h2 class="rz-title" id="result-zoom-title">FINAL STANDINGS</h2>
            <span class="rz-count-badge" id="rz-count-badge">0 TEAMS</span>
          </div>
        </div>
        <div class="rz-header-actions">
          <div class="rz-zoom-controls" role="group" aria-label="表示倍率">
            <button type="button" class="btn btn-secondary btn-sm rz-zoom-btn" data-rz-action="zoom-out" title="縮小 (-)" aria-label="縮小">−</button>
            <button type="button" class="btn btn-secondary btn-sm rz-zoom-reset-btn" data-rz-action="zoom-reset" id="rz-zoom-label" title="100%に戻す (0)">100%</button>
            <button type="button" class="btn btn-secondary btn-sm rz-zoom-btn" data-rz-action="zoom-in" title="拡大 (+)" aria-label="拡大">＋</button>
          </div>
          <button type="button" class="btn btn-accent btn-sm rz-download-btn" data-rz-action="download" id="rz-download-btn" aria-label="リザルト画像をPNG保存">💾 画像保存</button>
          ${fsBtnHtml}
          <button type="button" class="modal-close-btn rz-close-btn" data-rz-action="close" aria-label="閉じる">&times;</button>
        </div>
      </header>
      <div class="rz-body" id="rz-body"></div>
      <footer class="rz-footer">
        <span class="rz-footer-hint">ショートカット: + / − で拡大縮小 ・ 0 で100% ・ Esc で閉じる</span>
        <button type="button" class="btn btn-primary btn-sm" data-rz-action="close">閉じる (Esc)</button>
      </footer>
    </div>`;

  document.body.appendChild(overlay);
  resultModalState.overlayEl = overlay;

  overlay.addEventListener('click', (e) => {
    if (!e.target.closest('.rz-modal')) {
      closeResultModal();
      return;
    }
    const actionBtn = e.target.closest('[data-rz-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.rzAction;
    if (action === 'close') {
      closeResultModal();
    } else if (action === 'zoom-in') {
      setResultModalScale(resultModalState.scale + RESULT_ZOOM_STEP);
    } else if (action === 'zoom-out') {
      setResultModalScale(resultModalState.scale - RESULT_ZOOM_STEP);
    } else if (action === 'zoom-reset') {
      setResultModalScale(1);
    } else if (action === 'download') {
      triggerResultImageDownload(resultModalState.tournament, resultModalState.teams, {
        title: resultModalState.title,
        showFighter: resultModalState.showFighter,
        onNotify: resultModalState.onNotify,
        buttonEl: actionBtn,
      });
    } else if (action === 'fullscreen') {
      if (document.fullscreenElement === overlay) {
        document.exitFullscreen?.().catch(() => {});
      } else {
        overlay.requestFullscreen?.().catch(() => {});
      }
    }
  });

  if (!resultModalState.fullscreenListenerAttached) {
    resultModalState.fullscreenListenerAttached = true;
    document.addEventListener('fullscreenchange', updateResultFullscreenButton);
  }

  if (!resultModalState.keyHandlerAttached) {
    resultModalState.keyHandlerAttached = true;
    window.addEventListener('keydown', (e) => {
      if (!isResultModalOpen()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (document.fullscreenElement === resultModalState.overlayEl) {
          document.exitFullscreen?.().catch(() => {});
        } else {
          closeResultModal();
        }
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        setResultModalScale(resultModalState.scale + RESULT_ZOOM_STEP);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        e.stopPropagation();
        setResultModalScale(resultModalState.scale - RESULT_ZOOM_STEP);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        e.stopPropagation();
        setResultModalScale(1);
        return;
      }
      if (e.key === 'Tab') {
        e.stopPropagation();
        trapResultModalFocus(e, resultModalState.overlayEl);
        return;
      }
      e.stopPropagation();
    }, true);
  }

  return overlay;
}

export function isResultModalOpen() {
  return Boolean(resultModalState.overlayEl && resultModalState.overlayEl.classList.contains('is-active'));
}

function applyResultModalContext(tournament, teams, options = {}) {
  resultModalState.tournament = tournament;
  resultModalState.teams = teams;
  if (options.title !== undefined) resultModalState.title = options.title;
  if (options.showFighter !== undefined) resultModalState.showFighter = options.showFighter;
  if (options.onNotify !== undefined) resultModalState.onNotify = options.onNotify;
}

export function openResultModal(tournament, teams = [], options = {}) {
  const standings = computeStandings(tournament);
  if (!standings || standings.length === 0) return false;
  const overlay = ensureResultOverlay();
  if (!isResultModalOpen()) {
    resultModalState.lastFocused = document.activeElement;
  }
  applyResultModalContext(tournament, teams, options);
  updateResultModalContent(overlay, tournament, teams, standings);
  setResultModalScale(resultModalState.scale);
  updateResultFullscreenButton();
  overlay.classList.remove('is-leaving');
  overlay.classList.add('is-active');
  overlay.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    overlay.querySelector('.rz-close-btn')?.focus();
  });
  return true;
}

export function closeResultModal() {
  const overlay = resultModalState.overlayEl;
  if (!overlay || !overlay.classList.contains('is-active')) return false;
  if (document.fullscreenElement === overlay && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
  overlay.classList.remove('is-active', 'is-leaving');
  overlay.setAttribute('aria-hidden', 'true');
  if (resultModalState.lastFocused && typeof resultModalState.lastFocused.focus === 'function') {
    resultModalState.lastFocused.focus();
  }
  resultModalState.lastFocused = null;
  return true;
}

export function syncResultModalIfOpen(tournament, teams = [], options = {}) {
  if (!isResultModalOpen()) return;
  const standings = computeStandings(tournament);
  if (!standings || standings.length === 0) {
    closeResultModal();
    return;
  }
  applyResultModalContext(tournament, teams, options);
  updateResultModalContent(resultModalState.overlayEl, tournament, teams, standings);
}
