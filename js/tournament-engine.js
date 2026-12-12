/**
 * tournament-engine.js - ダブルイリミネーション・トーナメント生成＆進行管理エンジン
 *
 * - 任意のチーム数（2チーム以上）に対応し、2のべき乗（4, 8, 16, 32...）サイズに自動拡張してBYE（不戦勝）を均等配置
 * - ランダムシャッフル配置（Web Crypto API による偏りのない Fisher-Yates シャッフル）
 * - Winners Bracket / Losers Bracket / Grand Finals (+ Reset Match) の完全構築
 * - Losers Bracket の交差シード配置（同じ山から落ちてきたチーム同士の早期再戦を防止）
 * - BYE（不戦勝）の自動消化と、勝敗・スコア更新時の下流マッチへの自動伝播（再計算エンジン）
 */

import { store, normalizeStationsList, normalizeStationKind } from './state.js';

function secureRandomIndex(max) {
  if (max <= 1) return 0;
  const cryptoObj = typeof window !== 'undefined' ? window.crypto : (typeof crypto !== 'undefined' ? crypto : null);
  if (cryptoObj && cryptoObj.getRandomValues) {
    const array = new Uint32Array(1);
    cryptoObj.getRandomValues(array);
    return array[0] % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * 配列をランダムシャッフルして新しい配列を返す
 */
export function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = secureRandomIndex(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * 2のべき乗の標準シード順（1 vs N, ... で BYE が均等に分散する順序）を返す
 * 例: size=8 -> [1, 8, 4, 5, 2, 7, 3, 6]
 */
export function generateSeedOrder(size) {
  let rounds = Math.round(Math.log2(size));
  let seeds = [1, 2];
  for (let r = 1; r < rounds; r++) {
    const next = [];
    const sum = seeds.length * 2 + 1;
    for (const s of seeds) {
      next.push(s, sum - s);
    }
    seeds = next;
  }
  return seeds;
}

/**
 * 次の2のべき乗を返す（最小2）
 */
export function nextPowerOfTwo(n) {
  let p = 2;
  while (p < n) p *= 2;
  return p;
}

/**
 * Losers Bracket へ落ちてくる Winners 敗者の配置順を決定（早期再戦防止の交差配置）
 */
function buildLoserDropOrder(count, roundIndex) {
  const indices = Array.from({ length: count }, (_, i) => i);
  if (count <= 1) return indices;
  const mode = roundIndex % 3;
  if (mode === 1) {
    // 逆順
    return indices.reverse();
  }
  if (mode === 2 && count >= 4) {
    // 前半と後半を入れ替え
    const half = count / 2;
    return [...indices.slice(half), ...indices.slice(0, half)];
  }
  // ペアごとに反転して逆順
  return indices.reverse();
}

/**
 * チーム配列からアルファベット順（A→Z, AA, AB...）のチームインデックス配列を返す
 */
export function getAlphabeticalTeamIndices(teams = []) {
  if (!Array.isArray(teams)) return [];
  return teams
    .map((team, idx) => ({
      idx,
      letter: String(team?.letter ?? '').trim().toUpperCase(),
    }))
    .sort((a, b) => {
      if (a.letter && b.letter) {
        if (a.letter.length !== b.letter.length) {
          return a.letter.length - b.letter.length;
        }
        const cmp = a.letter.localeCompare(b.letter, 'en');
        if (cmp !== 0) return cmp;
      } else if (a.letter || b.letter) {
        return a.letter ? -1 : 1;
      }
      return a.idx - b.idx;
    })
    .map(item => item.idx);
}

/**
 * チーム一覧からダブルイリミネーション・ブラケット構造を構築する
 * @param {Array} teams - state.teams
 * @param {{ shuffle?: boolean, order?: 'random'|'alphabetical'|'custom'|null, seedTeamIndices?: Array<number>|null, initialSlots?: Array|null }} options
 */
export function createDoubleEliminationTournament(teams, {
  shuffle = true,
  order = null,
  seedTeamIndices = null,
  initialSlots: customInitialSlots = null,
} = {}) {
  const count = teams ? teams.length : 0;
  if (count < 2) return null;

  const size = nextPowerOfTwo(count);
  const k = Math.round(Math.log2(size)); // Winners ラウンド数

  const hasCustomSlots = Array.isArray(customInitialSlots) && customInitialSlots.length === size;
  const hasSeedIndices = Array.isArray(seedTeamIndices) && seedTeamIndices.length === count;
  const effectiveOrder = hasCustomSlots || hasSeedIndices
    ? (order === 'random' || order === 'alphabetical' ? order : 'custom')
    : (order === 'alphabetical' || order === 'random' ? order : (shuffle ? 'random' : 'alphabetical'));

  let initialSlots;
  let orderedIndices;

  if (hasCustomSlots) {
    initialSlots = customInitialSlots.map(slot => (
      slot && slot.type === 'TEAM' && typeof slot.teamIndex === 'number'
        ? { type: 'TEAM', teamIndex: slot.teamIndex, seed: slot.seed ?? null }
        : { type: 'BYE', teamIndex: null, seed: null }
    ));
    orderedIndices = initialSlots
      .filter(s => s.type === 'TEAM')
      .map(s => s.teamIndex);
  } else {
    // 参加チームの並び順（指定順 / アルファベット順 / ランダム）
    if (hasSeedIndices) {
      orderedIndices = [...seedTeamIndices];
    } else if (effectiveOrder === 'alphabetical') {
      orderedIndices = getAlphabeticalTeamIndices(teams);
    } else {
      orderedIndices = shuffleArray(Array.from({ length: count }, (_, i) => i));
    }

    // 標準シード枠で BYE 位置を均等分散させつつ、実チーム枠へ上から順番に配置する
    const seedOrder = generateSeedOrder(size);
    let teamCursor = 0;
    initialSlots = seedOrder.map((seedNum) => {
      if (seedNum <= count) {
        const teamIndex = orderedIndices[teamCursor++];
        return { type: 'TEAM', teamIndex, seed: seedNum };
      }
      return { type: 'BYE', teamIndex: null, seed: null };
    });
  }

  const matches = {};
  const winnersRounds = [];
  const losersRounds = [];
  let matchNumber = 1;

  // --- 1. Winners Bracket 構築 ---
  for (let r = 1; r <= k; r++) {
    const matchCount = size / Math.pow(2, r);
    const roundMatchIds = [];
    const roundTitle = r === k
      ? 'Winners Final'
      : r === k - 1 && k >= 3
        ? 'Winners Semi-Final'
        : `Winners Round ${r}`;

    for (let m = 0; m < matchCount; m++) {
      const id = `W-R${r}-M${m + 1}`;
      const match = {
        id,
        code: `W${matchNumber}`,
        number: matchNumber++,
        bracket: 'winners',
        round: r,
        roundTitle,
        indexInRound: m,
        sourceA: r === 1
          ? { type: initialSlots[m * 2].type, teamIndex: initialSlots[m * 2].teamIndex, seed: initialSlots[m * 2].seed }
          : { type: 'WINNER_OF', matchId: `W-R${r - 1}-M${m * 2 + 1}` },
        sourceB: r === 1
          ? { type: initialSlots[m * 2 + 1].type, teamIndex: initialSlots[m * 2 + 1].teamIndex, seed: initialSlots[m * 2 + 1].seed }
          : { type: 'WINNER_OF', matchId: `W-R${r - 1}-M${m * 2 + 2}` },
        teamA: null,
        teamB: null,
        scoreA: 0,
        scoreB: 0,
        manualWinnerSlot: null, // 'A' | 'B' | null
        winnerTeamIndex: null,
        loserTeamIndex: null,
        status: 'pending', // 'pending' | 'ready' | 'completed' | 'bye' | 'inactive'
        isAutoResolved: false,
        stationId: null,
      };
      matches[id] = match;
      roundMatchIds.push(id);
    }
    winnersRounds.push({
      round: r,
      title: roundTitle,
      matchIds: roundMatchIds,
    });
  }

  // --- 2. Losers Bracket 構築 (k >= 2 のとき 2*(k-1) ラウンド) ---
  if (k >= 2) {
    const totalLoserRounds = 2 * (k - 1);
    for (let lr = 1; lr <= totalLoserRounds; lr++) {
      const pairIdx = Math.ceil(lr / 2); // 1 .. k-1
      const matchCount = size / Math.pow(2, pairIdx + 1);
      const isMinor = lr % 2 === 1; // 奇数ラウンド: 同ラウンド内で対決、偶数ラウンド: Winners敗者が合流
      const roundMatchIds = [];

      const roundTitle = lr === totalLoserRounds
        ? 'Losers Final'
        : lr === totalLoserRounds - 1 && totalLoserRounds >= 3
          ? 'Losers Semi-Final'
          : `Losers Round ${lr}`;

      // 偶数ラウンドで落ちてくる Winners Round (pairIdx + 1) の敗者リスト順（交差配置）
      const dropOrder = !isMinor ? buildLoserDropOrder(matchCount, pairIdx) : [];

      for (let m = 0; m < matchCount; m++) {
        const id = `L-R${lr}-M${m + 1}`;
        let sourceA;
        let sourceB;

        if (lr === 1) {
          // Losers Round 1: Winners Round 1 の敗者同士
          sourceA = { type: 'LOSER_OF', matchId: `W-R1-M${m * 2 + 1}` };
          sourceB = { type: 'LOSER_OF', matchId: `W-R1-M${m * 2 + 2}` };
        } else if (!isMinor) {
          // 偶数ラウンド (LR2, LR4...): Winners Round (pairIdx+1) の敗者 vs 直前Losersラウンドの勝者
          const wMatchIdx = dropOrder[m] + 1;
          sourceA = { type: 'LOSER_OF', matchId: `W-R${pairIdx + 1}-M${wMatchIdx}` };
          sourceB = { type: 'WINNER_OF', matchId: `L-R${lr - 1}-M${m + 1}` };
        } else {
          // 奇数ラウンド (LR3, LR5...): 直前Losersラウンドの勝者同士
          sourceA = { type: 'WINNER_OF', matchId: `L-R${lr - 1}-M${m * 2 + 1}` };
          sourceB = { type: 'WINNER_OF', matchId: `L-R${lr - 1}-M${m * 2 + 2}` };
        }

        const match = {
          id,
          code: `L${lr}-${m + 1}`,
          number: matchNumber++,
          bracket: 'losers',
          round: lr,
          roundTitle,
          indexInRound: m,
          sourceA,
          sourceB,
          teamA: null,
          teamB: null,
          scoreA: 0,
          scoreB: 0,
          manualWinnerSlot: null,
          winnerTeamIndex: null,
          loserTeamIndex: null,
          status: 'pending',
          isAutoResolved: false,
          stationId: null,
        };
        matches[id] = match;
        roundMatchIds.push(id);
      }

      losersRounds.push({
        round: lr,
        title: roundTitle,
        matchIds: roundMatchIds,
      });
    }
  }

  // --- 3. Grand Finals & Reset Match ---
  const wfMatchId = `W-R${k}-M1`;
  const lfMatchId = k >= 2 ? `L-R${2 * (k - 1)}-M1` : `W-R1-M1`;

  const gfMatch = {
    id: 'GF-M1',
    code: 'GF',
    number: matchNumber++,
    bracket: 'finals',
    round: 1,
    roundTitle: 'Grand Finals',
    indexInRound: 0,
    sourceA: { type: 'WINNER_OF', matchId: wfMatchId },
    sourceB: k >= 2
      ? { type: 'WINNER_OF', matchId: lfMatchId }
      : { type: 'LOSER_OF', matchId: wfMatchId },
    teamA: null,
    teamB: null,
    scoreA: 0,
    scoreB: 0,
    manualWinnerSlot: null,
    winnerTeamIndex: null,
    loserTeamIndex: null,
    status: 'pending',
    isAutoResolved: false,
    stationId: null,
  };
  matches[gfMatch.id] = gfMatch;

  const gfResetMatch = {
    id: 'GF-M2',
    code: 'GF2',
    number: matchNumber++,
    bracket: 'finals',
    round: 2,
    roundTitle: 'Grand Finals Reset',
    indexInRound: 0,
    sourceA: { type: 'WINNER_OF', matchId: 'GF-M1' },
    sourceB: { type: 'LOSER_OF', matchId: 'GF-M1' },
    teamA: null,
    teamB: null,
    scoreA: 0,
    scoreB: 0,
    manualWinnerSlot: null,
    winnerTeamIndex: null,
    loserTeamIndex: null,
    status: 'inactive',
    isAutoResolved: false,
    stationId: null,
  };
  matches[gfResetMatch.id] = gfResetMatch;

  const finalsRounds = [
    { round: 1, title: 'Grand Finals', matchIds: ['GF-M1'] },
    { round: 2, title: 'Grand Finals Reset', matchIds: ['GF-M2'] },
  ];

  // 実戦マッチ（2チームが対戦する試合）のみを対象に連番コード・番号・タイトルを正規化
  let playableSeq = 1;
  for (const r of winnersRounds) {
    for (const id of r.matchIds) {
      const m = matches[id];
      if (isMatchPlayable(m, matches)) {
        m.code = `W${playableSeq}`;
        m.number = playableSeq++;
      } else {
        m.code = 'BYE';
        m.number = 0;
      }
    }
  }

  const visibleLosersRounds = losersRounds.filter(r =>
    r.matchIds.some(id => isMatchPlayable(matches[id], matches))
  );
  const visibleLosersTotal = visibleLosersRounds.length;
  visibleLosersRounds.forEach((r, idx) => {
    const visibleLr = idx + 1;
    const roundTitle = visibleLr === visibleLosersTotal
      ? 'Losers Final'
      : visibleLr === visibleLosersTotal - 1 && visibleLosersTotal >= 3
        ? 'Losers Semi-Final'
        : `Losers Round ${visibleLr}`;
    r.title = roundTitle;
    let mIdx = 0;
    for (const id of r.matchIds) {
      const m = matches[id];
      if (isMatchPlayable(m, matches)) {
        mIdx++;
        m.code = `L${visibleLr}-${mIdx}`;
        m.number = playableSeq++;
        m.roundTitle = roundTitle;
      } else {
        m.code = 'BYE';
        m.number = 0;
      }
    }
  });

  gfMatch.number = playableSeq++;
  gfResetMatch.number = playableSeq++;

  const tournament = {
    createdAt: Date.now(),
    teamCount: count,
    bracketSize: size,
    seedMode: effectiveOrder,
    seedTeamIndices: orderedIndices,
    winnersRounds,
    losersRounds,
    finalsRounds,
    matches,
    championTeamIndex: null,
    needsReset: false,
  };

  recalculateTournament(tournament);
  return tournament;
}

/**
 * ソースが構造的に常に BYE になるかどうかを判定する
 */
export function isSourceAlwaysBye(source, matches, visited = new Set()) {
  if (!source) return true;
  if (source.type === 'BYE') return true;
  if (source.type === 'TEAM') return false;
  if (!matches || !source.matchId) return false;

  const visitKey = `${source.type}:${source.matchId}`;
  if (visited.has(visitKey)) return false;
  const nextVisited = new Set(visited);
  nextVisited.add(visitKey);

  const refMatch = matches[source.matchId];
  if (!refMatch) return false;

  if (source.type === 'WINNER_OF') {
    return isSourceAlwaysBye(refMatch.sourceA, matches, nextVisited)
      && isSourceAlwaysBye(refMatch.sourceB, matches, nextVisited);
  }
  if (source.type === 'LOSER_OF') {
    return isSourceAlwaysBye(refMatch.sourceA, matches, nextVisited)
      || isSourceAlwaysBye(refMatch.sourceB, matches, nextVisited);
  }
  return false;
}

/**
 * 2チームが実際に対戦する実戦マッチかどうかを判定する（1チームのみBYEや両側BYEは false）
 */
export function isMatchPlayable(match, matches) {
  if (!match) return false;
  if (match.id === 'GF-M2') return true;
  return !isSourceAlwaysBye(match.sourceA, matches)
    && !isSourceAlwaysBye(match.sourceB, matches);
}

/**
 * 片側のみ BYE の不戦勝マッチを透過し、実質的な供給元ソースを返す
 */
export function unwrapByeSource(source, matches, visited = new Set()) {
  if (!source || source.type !== 'WINNER_OF' || !matches || !source.matchId) {
    return source;
  }
  if (visited.has(source.matchId)) return source;
  const refMatch = matches[source.matchId];
  if (!refMatch) return source;

  const byeA = isSourceAlwaysBye(refMatch.sourceA, matches);
  const byeB = isSourceAlwaysBye(refMatch.sourceB, matches);

  if (byeA !== byeB) {
    const nextVisited = new Set(visited);
    nextVisited.add(source.matchId);
    const activeSrc = byeA ? refMatch.sourceB : refMatch.sourceA;
    return unwrapByeSource(activeSrc, matches, nextVisited);
  }
  return source;
}

/**
 * ソース定義（TEAM / BYE / WINNER_OF / LOSER_OF）からスロットの状態を解決する
 * @returns {{ state: 'TEAM'|'BYE'|'TBD', teamIndex: number|null, label: string }}
 */
function resolveSlotSource(source, matches) {
  const effectiveSource = unwrapByeSource(source, matches);
  if (!effectiveSource) return { state: 'TBD', teamIndex: null, label: 'TBD' };

  if (effectiveSource.type === 'TEAM') {
    return { state: 'TEAM', teamIndex: effectiveSource.teamIndex, seed: effectiveSource.seed || null, label: '' };
  }
  if (effectiveSource.type === 'BYE' || isSourceAlwaysBye(effectiveSource, matches)) {
    return { state: 'BYE', teamIndex: null, seed: null, label: 'BYE' };
  }

  const refMatch = matches[effectiveSource.matchId];
  if (!refMatch) return { state: 'TBD', teamIndex: null, label: 'TBD' };

  if (effectiveSource.type === 'WINNER_OF') {
    if (refMatch.status === 'completed' || refMatch.status === 'bye') {
      if (refMatch.winnerTeamIndex !== null && refMatch.winnerTeamIndex !== undefined) {
        return { state: 'TEAM', teamIndex: refMatch.winnerTeamIndex, label: '' };
      }
      return { state: 'BYE', teamIndex: null, label: 'BYE' };
    }
    return { state: 'TBD', teamIndex: null, label: `${refMatch.code} 勝者` };
  }

  if (effectiveSource.type === 'LOSER_OF') {
    if (refMatch.status === 'completed' || refMatch.status === 'bye') {
      if (refMatch.loserTeamIndex !== null && refMatch.loserTeamIndex !== undefined) {
        return { state: 'TEAM', teamIndex: refMatch.loserTeamIndex, label: '' };
      }
      // 親マッチが BYE（不戦勝）または片方不在だった場合、敗者枠も BYE となる
      return { state: 'BYE', teamIndex: null, label: 'BYE' };
    }
    return { state: 'TBD', teamIndex: null, label: `${refMatch.code} 敗者` };
  }

  return { state: 'TBD', teamIndex: null, label: 'TBD' };
}

/**
 * トーナメント全体の進行状態・BYE自動進出・勝敗伝播を再計算する
 */
export function recalculateTournament(tournament) {
  if (!tournament || !tournament.matches) return tournament;

  const { matches, winnersRounds, losersRounds } = tournament;

  // トポロジカル順序（Winners 全ラウンド → Losers 全ラウンド → Grand Finals）
  const orderedIds = [];
  for (const r of winnersRounds) orderedIds.push(...r.matchIds);
  for (const r of losersRounds) orderedIds.push(...r.matchIds);
  orderedIds.push('GF-M1');

  for (const id of orderedIds) {
    const m = matches[id];
    if (!m) continue;

    const prevTeamA = m.teamA?.teamIndex ?? null;
    const prevTeamB = m.teamB?.teamIndex ?? null;

    const slotA = resolveSlotSource(m.sourceA, matches);
    const slotB = resolveSlotSource(m.sourceB, matches);

    m.teamA = slotA;
    m.teamB = slotB;

    // 対戦カードが変わった場合は手動勝敗とスコア、対戦台をリセット
    if (prevTeamA !== slotA.teamIndex || prevTeamB !== slotB.teamIndex) {
      if (prevTeamA !== null || prevTeamB !== null) {
        m.manualWinnerSlot = null;
        m.scoreA = 0;
        m.scoreB = 0;
        m.stationId = null;
      }
    }

    // 1. 両方 BYE の場合
    if (slotA.state === 'BYE' && slotB.state === 'BYE') {
      m.status = 'bye';
      m.isAutoResolved = true;
      m.winnerTeamIndex = null;
      m.loserTeamIndex = null;
      m.manualWinnerSlot = null;
      m.stationId = null;
      continue;
    }

    // 2. 片方が TEAM で、もう片方が BYE の場合 → 即座に不戦勝確定
    if (slotA.state === 'TEAM' && slotB.state === 'BYE') {
      m.status = 'bye';
      m.isAutoResolved = true;
      m.winnerTeamIndex = slotA.teamIndex;
      m.loserTeamIndex = null;
      m.manualWinnerSlot = 'A';
      m.stationId = null;
      continue;
    }
    if (slotB.state === 'TEAM' && slotA.state === 'BYE') {
      m.status = 'bye';
      m.isAutoResolved = true;
      m.winnerTeamIndex = slotB.teamIndex;
      m.loserTeamIndex = null;
      m.manualWinnerSlot = 'B';
      m.stationId = null;
      continue;
    }

    // 3. 両方 TEAM が揃っている場合
    if (slotA.state === 'TEAM' && slotB.state === 'TEAM') {
      m.isAutoResolved = false;
      if (m.manualWinnerSlot === 'A') {
        m.status = 'completed';
        m.winnerTeamIndex = slotA.teamIndex;
        m.loserTeamIndex = slotB.teamIndex;
        m.stationId = null;
      } else if (m.manualWinnerSlot === 'B') {
        m.status = 'completed';
        m.winnerTeamIndex = slotB.teamIndex;
        m.loserTeamIndex = slotA.teamIndex;
        m.stationId = null;
      } else {
        m.status = 'ready';
        m.winnerTeamIndex = null;
        m.loserTeamIndex = null;
      }
      continue;
    }

    // 4. まだ TBD が残っている場合
    m.isAutoResolved = false;
    m.status = 'pending';
    m.winnerTeamIndex = null;
    m.loserTeamIndex = null;
    m.manualWinnerSlot = null;
  }

  // --- Grand Finals Reset (GF-M2) の特別処理 ---
  const gf1 = matches['GF-M1'];
  const gf2 = matches['GF-M2'];
  tournament.championTeamIndex = null;
  tournament.needsReset = false;

  if (gf1 && gf2) {
    if (gf1.status === 'completed') {
      if (gf1.manualWinnerSlot === 'A') {
        // Winners側 (slot A) が勝利 → リセットなしで優勝決定
        tournament.championTeamIndex = gf1.winnerTeamIndex;
        tournament.needsReset = false;
        gf2.status = 'inactive';
        gf2.teamA = { state: 'TBD', teamIndex: null, label: 'リセット不要' };
        gf2.teamB = { state: 'TBD', teamIndex: null, label: 'リセット不要' };
        gf2.manualWinnerSlot = null;
        gf2.winnerTeamIndex = null;
        gf2.loserTeamIndex = null;
        gf2.scoreA = 0;
        gf2.scoreB = 0;
        gf2.stationId = null;
      } else if (gf1.manualWinnerSlot === 'B') {
        // Losers側 (slot B) が勝利 → ブラケットリセット発動 (GF-M2 へ)
        tournament.needsReset = true;
        const prevA = gf2.teamA?.teamIndex ?? null;
        const prevB = gf2.teamB?.teamIndex ?? null;
        gf2.teamA = { state: 'TEAM', teamIndex: gf1.teamA.teamIndex, label: 'W側代表' };
        gf2.teamB = { state: 'TEAM', teamIndex: gf1.teamB.teamIndex, label: 'L側代表' };
        if (prevA !== gf2.teamA.teamIndex || prevB !== gf2.teamB.teamIndex) {
          gf2.manualWinnerSlot = null;
          gf2.scoreA = 0;
          gf2.scoreB = 0;
          gf2.stationId = null;
        }
        if (gf2.manualWinnerSlot === 'A') {
          gf2.status = 'completed';
          gf2.winnerTeamIndex = gf2.teamA.teamIndex;
          gf2.loserTeamIndex = gf2.teamB.teamIndex;
          gf2.stationId = null;
          tournament.championTeamIndex = gf2.winnerTeamIndex;
        } else if (gf2.manualWinnerSlot === 'B') {
          gf2.status = 'completed';
          gf2.winnerTeamIndex = gf2.teamB.teamIndex;
          gf2.loserTeamIndex = gf2.teamA.teamIndex;
          gf2.stationId = null;
          tournament.championTeamIndex = gf2.winnerTeamIndex;
        } else {
          gf2.status = 'ready';
          gf2.winnerTeamIndex = null;
          gf2.loserTeamIndex = null;
        }
      }
    } else {
      gf2.status = 'inactive';
      gf2.teamA = { state: 'TBD', teamIndex: null, label: 'GF1でL側勝利時のみ' };
      gf2.teamB = { state: 'TBD', teamIndex: null, label: 'GF1でL側勝利時のみ' };
      gf2.manualWinnerSlot = null;
      gf2.winnerTeamIndex = null;
      gf2.loserTeamIndex = null;
      gf2.scoreA = 0;
      gf2.scoreB = 0;
      gf2.stationId = null;
    }
  }

  return tournament;
}

/**
 * 最終順位を算出する（優勝決定後のみ。未決定なら null）
 * - 1位: 優勝 / 2位: 決勝敗者 / 以降: Losers Bracket の敗退ラウンドが遅い順（同ラウンド敗退は同順位）
 * @returns {Array<{ rank: number, teamIndex: number, label: string }>|null}
 */
export function computeStandings(tournament) {
  if (!tournament || !tournament.matches) return null;
  const champ = tournament.championTeamIndex;
  if (champ === null || champ === undefined) return null;
  const { matches } = tournament;

  const finalMatch = tournament.needsReset ? matches['GF-M2'] : matches['GF-M1'];
  const runnerUp = finalMatch?.loserTeamIndex;

  const eliminated = []; // { teamIndex, round }
  for (const m of Object.values(matches)) {
    if (m.bracket === 'losers' && m.status === 'completed' && m.loserTeamIndex !== null && m.loserTeamIndex !== undefined) {
      eliminated.push({ teamIndex: m.loserTeamIndex, round: m.round });
    }
  }
  eliminated.sort((a, b) => b.round - a.round);

  const result = [{ rank: 1, teamIndex: champ, label: '優勝' }];
  let placed = 1;
  if (runnerUp !== null && runnerUp !== undefined) {
    result.push({ rank: 2, teamIndex: runnerUp, label: '準優勝' });
    placed = 2;
  }
  let i = 0;
  while (i < eliminated.length) {
    const round = eliminated[i].round;
    const rank = placed + 1;
    while (i < eliminated.length && eliminated[i].round === round) {
      result.push({ rank, teamIndex: eliminated[i].teamIndex, label: `${rank}位` });
      i++;
      placed++;
    }
  }
  return result;
}

/**
 * 各対戦台の使用中・空き・予約状況を集計する
 * 進行中 (`status === 'ready'`) のマッチに割り当てられている台を「使用中」、それ以外を「空き」と定義する
 */
export function getStationOccupancy(tournament, stations = []) {
  const occupiedMap = new Map();
  const reservedMap = new Map();

  if (tournament && tournament.matches) {
    for (const m of Object.values(tournament.matches)) {
      if (!m || !m.stationId) continue;
      if (m.status === 'ready') {
        if (!occupiedMap.has(m.stationId)) occupiedMap.set(m.stationId, []);
        occupiedMap.get(m.stationId).push(m);
      } else if (m.status === 'pending') {
        if (!reservedMap.has(m.stationId)) reservedMap.set(m.stationId, []);
        reservedMap.get(m.stationId).push(m);
      }
    }
  }

  const list = Array.isArray(stations) ? stations : [];
  const freePlayStations = list.filter(st => st.kind === 'free');
  const streamStations = list.filter(st => st.kind === 'stream');
  const progressionStations = list.filter(st => st.kind !== 'free');
  const freeStations = progressionStations.filter(st => !occupiedMap.has(st.id));
  const freeStreamStations = freeStations.filter(st => st.kind === 'stream');
  const autoFreeStations = freeStations
    .filter(st => st.kind === 'stream' || st.autoAssign !== false)
    .sort((a, b) => (a.kind === 'stream' ? 0 : 1) - (b.kind === 'stream' ? 0 : 1));

  const stationStatuses = list.map(st => {
    const activeMatches = st.kind === 'free' ? [] : (occupiedMap.get(st.id) || []);
    const reservedMatches = st.kind === 'free' ? [] : (reservedMap.get(st.id) || []);
    return {
      station: st,
      activeMatches,
      activeMatch: activeMatches[0] || null,
      reservedMatches,
      isOccupied: activeMatches.length > 0,
      isConflict: activeMatches.length > 1,
      isFreePlay: st.kind === 'free',
      isStream: st.kind === 'stream',
    };
  });

  return {
    occupiedMap,
    reservedMap,
    freeStations,
    freeStreamStations,
    autoFreeStations,
    freePlayStations,
    streamStations,
    progressionStations,
    stationStatuses,
  };
}

/**
 * 自動割当用の進行可能マッチ優先度（数値が小さいほど優先）
 */
export function getReadyMatchPriority(match) {
  if (!match) return 9999;
  if (match.bracket === 'winners') {
    const r = match.round || 1;
    return r === 1 ? 1 : (r - 1) * 2;
  }
  if (match.bracket === 'losers') {
    const lr = match.round || 1;
    return lr + 1;
  }
  return 990 + (match.round || 1);
}

const BRACKET_PRIORITY_ORDER = { winners: 0, losers: 1, finals: 2 };
const STREAM_BRACKET_PRIORITY_ORDER = { winners: 0, finals: 1, losers: 2 };

function compareReadyMatches(a, b) {
  const pa = getReadyMatchPriority(a);
  const pb = getReadyMatchPriority(b);
  if (pa !== pb) return pa - pb;
  const ba = BRACKET_PRIORITY_ORDER[a.bracket] ?? 9;
  const bb = BRACKET_PRIORITY_ORDER[b.bracket] ?? 9;
  if (ba !== bb) return ba - bb;
  const ia = a.indexInRound ?? 0;
  const ib = b.indexInRound ?? 0;
  if (ia !== ib) return ia - ib;
  return (a.number ?? 0) - (b.number ?? 0);
}

/**
 * 配信台向けの進行可能マッチ優先度比較（Winners → Finals → Losers の順で優先）
 */
export function compareStreamReadyMatches(a, b) {
  const ba = STREAM_BRACKET_PRIORITY_ORDER[a?.bracket] ?? 9;
  const bb = STREAM_BRACKET_PRIORITY_ORDER[b?.bracket] ?? 9;
  if (ba !== bb) return ba - bb;
  return compareReadyMatches(a, b);
}

/**
 * 対戦台が未設定の進行可能 (`ready`) マッチを優先度順に取得
 */
export function getUnassignedReadyMatches(tournament, { preferWinners = false } = {}) {
  if (!tournament || !tournament.matches) return [];
  return Object.values(tournament.matches)
    .filter(m => m && m.status === 'ready' && !m.stationId)
    .sort(preferWinners ? compareStreamReadyMatches : compareReadyMatches);
}

/**
 * 一括自動割当（または空き配信台への振り替え）が実行可能かどうかを判定
 */
export function canAutoAssignStations(tournament, stations = []) {
  if (!tournament || !tournament.matches) return false;
  const list = Array.isArray(stations) ? stations : [];
  const { autoFreeStations, freeStreamStations } = getStationOccupancy(tournament, list);
  if (autoFreeStations.length > 0 && getUnassignedReadyMatches(tournament).length > 0) {
    return true;
  }
  if (freeStreamStations.length > 0) {
    const stationById = new Map(list.map(st => [st.id, st]));
    const hasMovableReadyMatch = Object.values(tournament.matches).some(m =>
      m && m.status === 'ready' && m.stationId && stationById.get(m.stationId)?.kind !== 'stream'
    );
    if (hasMovableReadyMatch) return true;
  }
  return false;
}

/**
 * 空いている自動割当対象台（配信台最優先）を、未割当の `ready` 試合へ順番に割り当てる（ミューテーション版）
 * rebalanceStream が true の場合、空き配信台が残っていれば通常台に割当済みの `ready` 試合も配信台へ振り替える
 * @returns {Array<{ matchId: string, matchCode: string, stationId: string, stationName: string }>}
 */
export function autoAssignFreeStationsInPlace(tournament, stations = [], { rebalanceStream = false } = {}) {
  if (!tournament || !tournament.matches) return [];
  const list = Array.isArray(stations) ? stations : [];
  const assigned = [];

  // Step 1: 未割当の ready 試合を配信台優先（配信台は Winners 優先）で空き台へ割り当てる
  const { autoFreeStations } = getStationOccupancy(tournament, list);
  const remainingMatches = getUnassignedReadyMatches(tournament);
  if (autoFreeStations.length > 0 && remainingMatches.length > 0) {
    for (const st of autoFreeStations) {
      if (remainingMatches.length === 0) break;
      const cmp = st.kind === 'stream' ? compareStreamReadyMatches : compareReadyMatches;
      let bestIdx = 0;
      for (let i = 1; i < remainingMatches.length; i++) {
        if (cmp(remainingMatches[i], remainingMatches[bestIdx]) < 0) {
          bestIdx = i;
        }
      }
      const [match] = remainingMatches.splice(bestIdx, 1);
      match.stationId = st.id;
      assigned.push({
        matchId: match.id,
        matchCode: match.code,
        stationId: st.id,
        stationName: st.name,
      });
    }
  }

  // Step 2: すべての ready 試合が通常台に埋まっていて配信台だけ空いている場合、配信台へ振り替える
  if (rebalanceStream) {
    const { freeStreamStations } = getStationOccupancy(tournament, list);
    if (freeStreamStations.length > 0) {
      const stationById = new Map(list.map(st => [st.id, st]));
      const movableMatches = Object.values(tournament.matches)
        .filter(m => m && m.status === 'ready' && m.stationId && stationById.get(m.stationId)?.kind !== 'stream')
        .sort((a, b) => {
          const aZero = (a.scoreA ?? 0) === 0 && (a.scoreB ?? 0) === 0;
          const bZero = (b.scoreA ?? 0) === 0 && (b.scoreB ?? 0) === 0;
          if (aZero !== bZero) return aZero ? -1 : 1;
          return compareStreamReadyMatches(a, b);
        });

      const moveCount = Math.min(freeStreamStations.length, movableMatches.length);
      for (let i = 0; i < moveCount; i++) {
        const st = freeStreamStations[i];
        const match = movableMatches[i];
        match.stationId = st.id;
        assigned.push({
          matchId: match.id,
          matchCode: match.code,
          stationId: st.id,
          stationName: st.name,
        });
      }
    }
  }

  return assigned;
}

/**
 * ストアに新しいダブルイリミネーション・トーナメントを生成・保存する
 */
export function generateAndSaveTournament({ shuffle = true, order = null } = {}) {
  const state = store.getState();
  if (!state.teams || state.teams.length < 2) return null;
  const tournament = createDoubleEliminationTournament(state.teams, { shuffle, order });
  if (state.settings?.autoAssignStations) {
    autoAssignFreeStationsInPlace(tournament, state.settings.stations);
  }
  store.setState({ tournament });
  return tournament;
}

/**
 * 試合結果を記録または更新する
 * @param {string} matchId
 * @param {{ winnerSlot?: 'A'|'B'|null, scoreA?: number, scoreB?: number }} payload
 */
export function updateMatchResult(matchId, { winnerSlot, scoreA, scoreB }) {
  const state = store.getState();
  const tournament = state.tournament;
  if (!tournament || !tournament.matches || !tournament.matches[matchId]) return null;

  const match = tournament.matches[matchId];
  if (match.isAutoResolved || match.status === 'inactive') return null;
  if (match.teamA?.state !== 'TEAM' || match.teamB?.state !== 'TEAM') return null;

  if (typeof scoreA === 'number' && !Number.isNaN(scoreA)) {
    match.scoreA = Math.max(0, Math.min(99, Math.floor(scoreA)));
  }
  if (typeof scoreB === 'number' && !Number.isNaN(scoreB)) {
    match.scoreB = Math.max(0, Math.min(99, Math.floor(scoreB)));
  }
  if (winnerSlot !== undefined) {
    match.manualWinnerSlot = winnerSlot;
  }

  recalculateTournament(tournament);
  if (state.settings?.autoAssignStations) {
    autoAssignFreeStationsInPlace(tournament, state.settings.stations);
  }
  store.setState({ tournament });
  return tournament;
}

/**
 * 進行中の試合結果をすべてクリアし、現在の配置のまま初期状態に戻す
 */
export function resetTournamentResults() {
  const state = store.getState();
  const t = state.tournament;
  if (!t || !state.teams || state.teams.length < 2) return null;
  const r1Slots = [];
  for (const r1Id of (t.winnersRounds?.[0]?.matchIds || [])) {
    const m = t.matches?.[r1Id];
    if (!m) continue;
    r1Slots.push(m.sourceA ? { ...m.sourceA } : { type: 'BYE', teamIndex: null, seed: null });
    r1Slots.push(m.sourceB ? { ...m.sourceB } : { type: 'BYE', teamIndex: null, seed: null });
  }
  const fresh = createDoubleEliminationTournament(state.teams, {
    shuffle: false,
    order: t.seedMode || null,
    seedTeamIndices: t.seedTeamIndices,
    initialSlots: r1Slots.length === t.bracketSize ? r1Slots : null,
  });
  if (state.settings?.autoAssignStations) {
    autoAssignFreeStationsInPlace(fresh, state.settings.stations);
  }
  store.setState({ tournament: fresh });
  return fresh;
}

/**
 * トーナメント表の2つのスロット間でチームの初期シード配置を入れ替える
 * - Winners Round 1 の直接スロット（TEAM または BYE）はもちろん、
 *   Winners Round 2 で不戦勝自動進出したチーム枠からのドラッグにも対応（元の W-R1 枠を自動特定してスワップ）
 * @param {{ matchId: string, slot: 'A'|'B' }} from
 * @param {{ matchId: string, slot: 'A'|'B' }} to
 * @returns {Object|null} 更新後の tournament
 */
export function swapTournamentSlots(from, to) {
  const state = store.getState();
  const tournament = state.tournament;
  if (!tournament || !tournament.matches) return null;
  if (!from || !to) return null;
  if (from.matchId === to.matchId && from.slot === to.slot) return null;

  // スロットから Winners Round 1 のシードソース参照 (match.sourceA または match.sourceB) を解決する
  const resolveRootSourceRef = ({ matchId, slot }) => {
    const m = tournament.matches[matchId];
    if (!m) return null;
    if (m.bracket === 'winners' && m.round === 1) {
      return { match: m, key: slot === 'A' ? 'sourceA' : 'sourceB' };
    }
    // W-R2 で、親の W-R1 が BYE 自動決着だった場合、その親の TEAM 側ソースを辿れるようにする
    const src = slot === 'A' ? m.sourceA : m.sourceB;
    if (src && src.type === 'WINNER_OF') {
      const parent = tournament.matches[src.matchId];
      if (parent && parent.bracket === 'winners' && parent.round === 1 && parent.status === 'bye') {
        if (parent.sourceA?.type === 'TEAM') return { match: parent, key: 'sourceA' };
        if (parent.sourceB?.type === 'TEAM') return { match: parent, key: 'sourceB' };
      }
    }
    return null;
  };

  const refA = resolveRootSourceRef(from);
  const refB = resolveRootSourceRef(to);
  if (!refA || !refB) return null;
  if (refA.match.id === refB.match.id && refA.key === refB.key) return null;

  const srcA = { ...refA.match[refA.key] };
  const srcB = { ...refB.match[refB.key] };

  // 両方 BYE の入れ替えは無意味なのでスキップ
  if (srcA.type === 'BYE' && srcB.type === 'BYE') return null;

  refA.match[refA.key] = srcB;
  refB.match[refB.key] = srcA;

  // seedTeamIndices も現在の W-R1 配置に合わせて同期更新
  const nextSeeds = [];
  for (const r1Id of (tournament.winnersRounds[0]?.matchIds || [])) {
    const m = tournament.matches[r1Id];
    if (m?.sourceA?.type === 'TEAM') nextSeeds.push(m.sourceA.teamIndex);
    if (m?.sourceB?.type === 'TEAM') nextSeeds.push(m.sourceB.teamIndex);
  }
  if (nextSeeds.length === tournament.teamCount) {
    tournament.seedTeamIndices = nextSeeds;
  }

  recalculateTournament(tournament);
  if (state.settings?.autoAssignStations) {
    autoAssignFreeStationsInPlace(tournament, state.settings.stations);
  }
  store.setState({ tournament });
  return tournament;
}

/**
 * 現在の全 `ready` 未割当試合に、空いている台を一括で自動割り当てする
 */
export function autoAssignAllStations() {
  const state = store.getState();
  const tournament = state.tournament;
  const stations = state.settings?.stations || [];
  if (!tournament || !tournament.matches) {
    return { tournament: null, assigned: [] };
  }
  const assigned = autoAssignFreeStationsInPlace(tournament, stations, { rebalanceStream: true });
  if (assigned.length > 0) {
    store.setState({ tournament });
  }
  return { tournament, assigned };
}

/**
 * 指定された1つの `ready` 試合に、空いている台を1つ自動で割り当てる
 */
export function autoAssignStationToMatch(matchId) {
  const state = store.getState();
  const tournament = state.tournament;
  const stations = state.settings?.stations || [];
  const match = tournament?.matches?.[matchId];
  if (!match || match.status !== 'ready') {
    return { ok: false, reason: 'invalid_match' };
  }
  if (match.stationId) {
    return { ok: false, reason: 'already_assigned' };
  }
  const { autoFreeStations } = getStationOccupancy(tournament, stations);
  if (autoFreeStations.length === 0) {
    return { ok: false, reason: 'no_free_station' };
  }
  const hasWaitingWinnersOrFinals = match.bracket === 'losers' && Object.values(tournament.matches).some(
    m => m && m.id !== match.id && m.status === 'ready' && !m.stationId && (m.bracket === 'winners' || m.bracket === 'finals')
  );
  const station = hasWaitingWinnersOrFinals
    ? (autoFreeStations.find(st => st.kind !== 'stream') || autoFreeStations[0])
    : autoFreeStations[0];
  match.stationId = station.id;
  store.setState({ tournament });
  return { ok: true, tournament, match, station };
}

/**
 * 空いている指定台に、待ち試合の中で最も優先度の高い試合を割り当てる
 */
export function assignNextMatchToStation(stationId) {
  const state = store.getState();
  const tournament = state.tournament;
  const stations = state.settings?.stations || [];
  const station = stations.find(st => st.id === stationId);
  if (!tournament || !tournament.matches || !station) {
    return { ok: false, reason: 'not_found' };
  }
  if (station.kind === 'free') {
    return { ok: false, reason: 'free_station' };
  }
  const { occupiedMap } = getStationOccupancy(tournament, stations);
  if (occupiedMap.has(station.id)) {
    return { ok: false, reason: 'station_occupied' };
  }
  const waiting = getUnassignedReadyMatches(tournament, { preferWinners: station.kind === 'stream' });
  if (waiting.length === 0) {
    return { ok: false, reason: 'no_waiting_match' };
  }
  const match = waiting[0];
  match.stationId = station.id;
  store.setState({ tournament });
  return { ok: true, tournament, match, station };
}

/**
 * 試合の対戦台を手動で設定または解除する
 * `ready` 試合同士で同じ台を選んだ場合は、前の試合から台を移動して二重割当を防ぐ
 */
export function setMatchStation(matchId, stationId) {
  const state = store.getState();
  const tournament = state.tournament;
  const stations = state.settings?.stations || [];
  const match = tournament?.matches?.[matchId];
  if (!match) return null;
  if (match.status !== 'ready' && match.status !== 'pending') return null;

  const nextStationId = stationId ? String(stationId) : null;
  const station = nextStationId ? (stations.find(st => st.id === nextStationId) || null) : null;
  if (nextStationId && (!station || station.kind === 'free')) return null;

  let movedFromMatch = null;
  if (nextStationId && match.status === 'ready') {
    for (const other of Object.values(tournament.matches)) {
      if (other && other.id !== match.id && other.status === 'ready' && other.stationId === nextStationId) {
        other.stationId = null;
        movedFromMatch = { id: other.id, code: other.code };
        break;
      }
    }
  }

  match.stationId = nextStationId;
  store.setState({ tournament });
  return { tournament, match, station, movedFromMatch };
}

/**
 * 全マッチの対戦台割り当てを解除する
 */
export function clearAllMatchStations() {
  const state = store.getState();
  const tournament = state.tournament;
  if (!tournament || !tournament.matches) return 0;

  let cleared = 0;
  for (const m of Object.values(tournament.matches)) {
    if (m && m.stationId) {
      m.stationId = null;
      cleared++;
    }
  }
  if (cleared > 0) {
    store.setState({ tournament });
  }
  return cleared;
}

/**
 * 対戦台設定リストおよび自動割当モードを保存する
 */
export function saveStationsConfig(rawStations, { autoAssignStations } = {}) {
  const state = store.getState();
  const normalized = Array.isArray(rawStations) ? normalizeStationsList(rawStations) : [];

  const nextAutoAssign = autoAssignStations !== undefined
    ? Boolean(autoAssignStations)
    : Boolean(state.settings?.autoAssignStations);

  const nextSettings = {
    ...state.settings,
    stations: normalized,
    autoAssignStations: nextAutoAssign,
  };

  const validProgressionIds = new Set(
    normalized.filter(st => st.kind !== 'free').map(st => st.id)
  );
  const tournament = state.tournament;
  if (tournament && tournament.matches) {
    for (const m of Object.values(tournament.matches)) {
      if (m && m.stationId && !validProgressionIds.has(m.stationId)) {
        m.stationId = null;
      }
    }
  }

  let assigned = [];
  if (nextAutoAssign && tournament) {
    assigned = autoAssignFreeStationsInPlace(tournament, normalized, { rebalanceStream: true });
  }

  store.setState({
    settings: nextSettings,
    tournament,
  });

  return {
    stations: normalized,
    autoAssignStations: nextAutoAssign,
    assigned,
  };
}

/**
 * 1つの対戦台の種別 ('match' | 'stream' | 'free') を切り替える
 * 'free' に変更した場合は割り当て中の試合から自動解放する
 */
export function setStationKind(stationId, nextKind) {
  const kind = normalizeStationKind(nextKind);
  const state = store.getState();
  const stations = (state.settings?.stations || []).map(st => ({ ...st }));
  const target = stations.find(st => st.id === stationId);
  if (!target) return null;

  target.kind = kind;
  target.autoAssign = kind !== 'free';

  const tournament = state.tournament;
  const releasedMatchCodes = [];
  if (kind === 'free' && tournament && tournament.matches) {
    for (const m of Object.values(tournament.matches)) {
      if (m && m.stationId === stationId) {
        m.stationId = null;
        releasedMatchCodes.push(m.code);
      }
    }
  }

  let assigned = [];
  if (kind !== 'free' && state.settings?.autoAssignStations && tournament) {
    assigned = autoAssignFreeStationsInPlace(tournament, stations, { rebalanceStream: kind === 'stream' });
  }

  store.setState({
    settings: { ...state.settings, stations },
    tournament,
  });

  return { station: target, stations, releasedMatchCodes, assigned };
}

/**
 * 配信に使用する台を選択する（他の従来の配信台は通常進行台に戻す）
 */
export function selectPrimaryStreamStation(stationIdOrEmpty) {
  const targetId = stationIdOrEmpty ? String(stationIdOrEmpty) : '';
  const state = store.getState();
  const stations = (state.settings?.stations || []).map(st => ({ ...st }));

  if (targetId) {
    const target = stations.find(st => st.id === targetId);
    if (!target || target.kind === 'free') return null;
  }

  let streamStation = null;
  for (const st of stations) {
    if (st.kind === 'free') continue;
    if (targetId && st.id === targetId) {
      st.kind = 'stream';
      st.autoAssign = true;
      streamStation = st;
    } else if (st.kind === 'stream') {
      st.kind = 'match';
      st.autoAssign = true;
    }
  }

  const tournament = state.tournament;
  let assigned = [];
  if (state.settings?.autoAssignStations && tournament) {
    assigned = autoAssignFreeStationsInPlace(tournament, stations, { rebalanceStream: Boolean(streamStation) });
  }

  store.setState({
    settings: { ...state.settings, stations },
    tournament,
  });

  return { streamStation, stations, assigned };
}

/**
 * 空き台の自動割当モードを切り替え、ON時は即時割り当てを実行する
 */
export function toggleAutoAssignStations(forceValue = null) {
  const state = store.getState();
  const nextEnabled = forceValue === null
    ? !Boolean(state.settings?.autoAssignStations)
    : Boolean(forceValue);

  const nextSettings = {
    ...state.settings,
    autoAssignStations: nextEnabled,
  };

  const tournament = state.tournament;
  let assigned = [];
  if (nextEnabled && tournament) {
    assigned = autoAssignFreeStationsInPlace(tournament, nextSettings.stations || [], { rebalanceStream: true });
  }

  store.setState({
    settings: nextSettings,
    tournament,
  });

  return { enabled: nextEnabled, assigned };
}

