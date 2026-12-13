/**
 * result-image.js - トーナメント最終順位（リザルト）のPNG画像生成＆ダウンロード
 *
 * - 外部ライブラリ不要の純粋 HTML5 Canvas 2D レンダリング
 * - チーム数（2〜32チーム）に応じて高さを自動計算し、文字切れ・はみ出しを防止
 * - 運営画面 / OBS単体画面 / 参加者閲覧画面のすべてで共通利用可能
 */

import { computeStandings } from './tournament-engine.js';

const CANVAS_WIDTH = 1600;
const PADDING_X = 64;
const CONTENT_W = CANVAS_WIDTH - PADDING_X * 2;

const FONT_DISPLAY = '"Orbitron", "Rajdhani", "Noto Sans JP", sans-serif';
const FONT_BODY = '"Noto Sans JP", "Rajdhani", system-ui, sans-serif';

const COLOR_BG_0 = '#03070c';
const COLOR_BG_1 = '#091c2e';
const COLOR_CYAN = '#00e5ff';
const COLOR_AMBER = '#ffc23d';
const COLOR_SILVER = '#d6e4ee';
const COLOR_BRONZE = '#ff8a3d';
const COLOR_TEXT = '#eefbff';
const COLOR_FIGHTER = '#9be8ff';
const COLOR_SUB = '#89aebf';
const COLOR_MUTED = '#527080';

/**
 * HEX カラー文字列を rgba(...) へ変換する
 */
export function hexToRgba(hex, alpha = 1) {
  const a = Math.max(0, Math.min(1, Number(alpha) || 0));
  const raw = String(hex ?? '').trim().replace(/^#/, '');
  let r = 0;
  let g = 229;
  let b = 255;

  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    r = parseInt(raw[0] + raw[0], 16);
    g = parseInt(raw[1] + raw[1], 16);
    b = parseInt(raw[2] + raw[2], 16);
  } else if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    r = parseInt(raw.slice(0, 2), 16);
    g = parseInt(raw.slice(2, 4), 16);
    b = parseInt(raw.slice(4, 6), 16);
  }
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * ダウンロード用の安全なPNGファイル名を生成する
 */
export function buildResultImageFilename({ title = '', date = new Date() } = {}) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;

  const cleanTitle = String(title ?? '')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 40)
    .replace(/_+$/g, '');

  return cleanTitle
    ? `${cleanTitle}_result_${stamp}.png`
    : `unit_draft_result_${stamp}.png`;
}

/**
 * トーナメント状態とチーム一覧から画像描画用データモデルを構築する
 */
export function buildResultImageModel(tournament, teams = [], { title = '', showFighter = true, date = new Date() } = {}) {
  const standings = computeStandings(tournament);
  if (!standings || standings.length === 0) return null;

  const teamList = Array.isArray(teams) ? teams : [];
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dateLabel = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  const timestampLabel = `${dateLabel} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

  const entries = standings
    .map((s) => {
      const team = teamList[s.teamIndex];
      if (!team) return null;
      const members = Array.isArray(team.slots)
        ? team.slots
            .filter(slot => slot?.player?.name)
            .map(slot => ({
              name: String(slot.player.name),
              fighter: showFighter && slot.player.fighter ? String(slot.player.fighter) : '',
            }))
        : [];
      return {
        rank: s.rank,
        label: s.label,
        teamIndex: s.teamIndex,
        name: String(team.name || `TEAM ${team.letter || s.teamIndex + 1}`),
        letter: String(team.letter || ''),
        color: String(team.color || COLOR_CYAN),
        members,
      };
    })
    .filter(Boolean);

  if (entries.length === 0) return null;

  const champion = entries.find(e => e.rank === 1) || entries[0];
  const podium = entries.filter(e => e.rank === 2 || e.rank === 3);
  const others = entries.filter(e => e.rank >= 4);

  return {
    title: String(title ?? '').trim(),
    subtitle: 'FINAL STANDINGS',
    teamCount: entries.length,
    dateLabel,
    timestampLabel,
    champion,
    podium,
    others,
  };
}

/* ==========================================================================
   Canvas 2D 描画ヘルパー
   ========================================================================== */

function chamferPath(ctx, x, y, w, h, cut = 14) {
  const c = Math.min(cut, w / 4, h / 4);
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

function roundedRectPath(ctx, x, y, w, h, r = 4) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawHexEmblem(ctx, cx, cy, radius, fillColor, letter) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    const px = cx + radius * Math.cos(angle);
    const py = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.shadowColor = hexToRgba(fillColor, 0.55);
  ctx.shadowBlur = radius * 0.45;
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.fillStyle = COLOR_BG_0;
  ctx.font = `900 ${Math.round(radius * 0.88)}px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(letter || ''), cx, cy + 1);
  ctx.restore();
}

function drawCrownIcon(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.shadowColor = hexToRgba(color, 0.55);
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(0, size * 0.85);
  ctx.lineTo(0, size * 0.22);
  ctx.lineTo(size * 0.28, size * 0.52);
  ctx.lineTo(size * 0.5, size * 0.1);
  ctx.lineTo(size * 0.72, size * 0.52);
  ctx.lineTo(size, size * 0.22);
  ctx.lineTo(size, size * 0.85);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, size * 0.9, size, size * 0.12);
  ctx.restore();
}

function drawMedalIcon(ctx, cx, cy, radius, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = hexToRgba(color, 0.22);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.52, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function truncateTextToWidth(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (!str || ctx.measureText(str).width <= maxWidth) return str;
  const ellipsis = '…';
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = str.slice(0, mid) + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return str.slice(0, lo) + ellipsis;
}

function drawFittedText(ctx, text, x, y, maxWidth, {
  fontFamily = FONT_BODY,
  weight = 900,
  maxSize = 48,
  minSize = 20,
  color = COLOR_TEXT,
  align = 'left',
  baseline = 'top',
  glowColor = null,
  glowBlur = 0,
} = {}) {
  ctx.save();
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  ctx.font = `${weight} ${size}px ${fontFamily}`;
  const out = truncateTextToWidth(ctx, text, maxWidth);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (glowColor && glowBlur > 0) {
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = glowBlur;
  }
  ctx.fillText(out, x, y);
  ctx.restore();
}

function layoutMemberChips(ctx, members, maxWidth, scale = 1) {
  const nameSize = Math.round(20 * scale);
  const fighterSize = Math.round(17 * scale);
  const padX = Math.round(13 * scale);
  const sepGap = Math.round(18 * scale);
  const chipH = Math.round(36 * scale);
  const gapX = Math.round(9 * scale);
  const gapY = Math.round(8 * scale);

  if (!Array.isArray(members) || members.length === 0) {
    return { rows: [], height: chipH, chipH, gapX, gapY, nameSize, fighterSize, padX, sepGap };
  }

  const measured = members.map((m) => {
    ctx.font = `700 ${nameSize}px ${FONT_BODY}`;
    const nameW = Math.ceil(ctx.measureText(m.name).width);
    let fighterW = 0;
    if (m.fighter) {
      ctx.font = `600 ${fighterSize}px ${FONT_BODY}`;
      fighterW = Math.ceil(ctx.measureText(m.fighter).width);
    }
    const rawW = padX * 2 + nameW + (fighterW > 0 ? sepGap + fighterW : 0);
    const width = Math.min(maxWidth, rawW);
    return { ...m, width, nameW, fighterW };
  });

  const rows = [];
  let currentRow = [];
  let rowW = 0;

  for (const item of measured) {
    const needed = currentRow.length === 0 ? item.width : rowW + gapX + item.width;
    if (currentRow.length > 0 && needed > maxWidth) {
      rows.push(currentRow);
      currentRow = [item];
      rowW = item.width;
    } else {
      currentRow.push(item);
      rowW = needed;
    }
  }
  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  const height = rows.length > 0
    ? rows.length * chipH + (rows.length - 1) * gapY
    : chipH;

  return { rows, height, chipH, gapX, gapY, nameSize, fighterSize, padX, sepGap };
}

function drawMemberChips(ctx, layout, startX, startY) {
  if (!layout.rows.length) {
    ctx.save();
    ctx.font = `600 ${layout.nameSize}px ${FONT_BODY}`;
    ctx.fillStyle = COLOR_MUTED;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('メンバー未確定', startX, startY + layout.chipH / 2);
    ctx.restore();
    return;
  }

  let y = startY;
  for (const row of layout.rows) {
    let x = startX;
    for (const item of row) {
      ctx.save();
      roundedRectPath(ctx, x, y, item.width, layout.chipH, 5);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 195, 220, 0.26)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const midY = y + layout.chipH / 2 + 0.5;
      let textX = x + layout.padX;
      const maxInnerW = item.width - layout.padX * 2;

      ctx.font = `700 ${layout.nameSize}px ${FONT_BODY}`;
      ctx.fillStyle = COLOR_TEXT;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      if (item.fighter) {
        const fighterMaxW = Math.min(item.fighterW, Math.floor(maxInnerW * 0.45));
        const nameMaxW = Math.max(40, maxInnerW - fighterMaxW - layout.sepGap);
        const nameText = truncateTextToWidth(ctx, item.name, nameMaxW);
        const actualNameW = Math.min(nameMaxW, ctx.measureText(nameText).width);
        ctx.fillText(nameText, textX, midY);

        const sepX = textX + actualNameW + layout.sepGap * 0.45;
        ctx.strokeStyle = 'rgba(130, 195, 220, 0.34)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sepX, y + 7);
        ctx.lineTo(sepX, y + layout.chipH - 7);
        ctx.stroke();

        ctx.font = `600 ${layout.fighterSize}px ${FONT_BODY}`;
        ctx.fillStyle = COLOR_FIGHTER;
        const fighterText = truncateTextToWidth(ctx, item.fighter, maxInnerW - actualNameW - layout.sepGap);
        ctx.fillText(fighterText, textX + actualNameW + layout.sepGap, midY);
      } else {
        const nameText = truncateTextToWidth(ctx, item.name, maxInnerW);
        ctx.fillText(nameText, textX, midY);
      }

      ctx.restore();
      x += item.width + layout.gapX;
    }
    y += layout.chipH + layout.gapY;
  }
}

function drawBackground(ctx, width, height) {
  ctx.fillStyle = COLOR_BG_0;
  ctx.fillRect(0, 0, width, height);

  const radGrad = ctx.createRadialGradient(width * 0.5, -height * 0.05, 40, width * 0.5, height * 0.2, width * 0.8);
  radGrad.addColorStop(0, 'rgba(0, 150, 215, 0.22)');
  radGrad.addColorStop(0.55, 'rgba(9, 28, 46, 0.35)');
  radGrad.addColorStop(1, 'rgba(3, 7, 12, 0)');
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, width, height);

  // 控えめなサイバーグリッド線
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.045)';
  ctx.lineWidth = 1;
  const step = 64;
  for (let gx = 0; gx <= width; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }
  ctx.restore();

  // 外枠と上部アクセントライン
  ctx.save();
  chamferPath(ctx, 20, 20, width - 40, height - 40, 22);
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const topLineGrad = ctx.createLinearGradient(20, 20, width - 20, 20);
  topLineGrad.addColorStop(0, 'rgba(0, 229, 255, 0.9)');
  topLineGrad.addColorStop(0.5, 'rgba(61, 255, 168, 0.75)');
  topLineGrad.addColorStop(1, 'rgba(0, 229, 255, 0.15)');
  ctx.strokeStyle = topLineGrad;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(42, 20);
  ctx.lineTo(width - 20, 20);
  ctx.stroke();
  ctx.restore();
}

function drawHeader(ctx, model) {
  const x = PADDING_X;
  const y = 48;

  ctx.save();
  ctx.font = `700 15px ${FONT_DISPLAY}`;
  ctx.fillStyle = COLOR_CYAN;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('SMASH 3ON3 // DOUBLE ELIMINATION FINAL RESULT', x, y);

  const mainTitle = model.title || model.subtitle;
  drawFittedText(ctx, mainTitle, x, y + 26, CONTENT_W - 340, {
    fontFamily: model.title ? FONT_BODY : FONT_DISPLAY,
    weight: 900,
    maxSize: 44,
    minSize: 24,
    color: '#ffffff',
    glowColor: 'rgba(0, 229, 255, 0.28)',
    glowBlur: 12,
  });

  if (model.title) {
    ctx.font = `700 15px ${FONT_DISPLAY}`;
    ctx.fillStyle = COLOR_SUB;
    ctx.fillText('FINAL STANDINGS // 最終順位', x, y + 80);
  }

  // 右側バッジ群 (TEAMS / DATE)
  const badgeText = `${model.teamCount} TEAMS`;
  ctx.font = `800 16px ${FONT_DISPLAY}`;
  const teamBadgeW = Math.max(120, Math.ceil(ctx.measureText(badgeText).width) + 32);
  const dateBadgeW = 148;
  const badgeH = 38;
  const rightEdge = CANVAS_WIDTH - PADDING_X;

  const teamBx = rightEdge - teamBadgeW;
  const dateBx = teamBx - 12 - dateBadgeW;
  const by = y + 26;

  // 日付バッジ
  chamferPath(ctx, dateBx, by, dateBadgeW, badgeH, 8);
  ctx.fillStyle = 'rgba(5, 16, 28, 0.9)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 195, 220, 0.32)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = COLOR_SUB;
  ctx.font = `700 15px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(model.dateLabel, dateBx + dateBadgeW / 2, by + badgeH / 2 + 1);

  // チーム数バッジ
  chamferPath(ctx, teamBx, by, teamBadgeW, badgeH, 8);
  ctx.fillStyle = 'rgba(0, 229, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.65)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = COLOR_CYAN;
  ctx.font = `800 16px ${FONT_DISPLAY}`;
  ctx.fillText(badgeText, teamBx + teamBadgeW / 2, by + badgeH / 2 + 1);

  // ヘッダー区切り線
  const lineY = y + 108;
  ctx.strokeStyle = 'rgba(130, 195, 220, 0.24)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, lineY);
  ctx.lineTo(rightEdge, lineY);
  ctx.stroke();
  ctx.restore();

  return lineY + 26;
}

function computeLayout(ctx, model) {
  let cursorY = 48 + 108 + 26;

  // 1位 Hero
  const heroPaddingX = 38;
  const heroEmblemD = 128;
  const heroTextW = CONTENT_W - heroPaddingX * 2 - heroEmblemD - 32;
  const heroChips = layoutMemberChips(ctx, model.champion.members, heroTextW, 1.08);
  const heroHeight = Math.max(216, 134 + heroChips.height + 34);
  const heroLayout = {
    x: PADDING_X,
    y: cursorY,
    w: CONTENT_W,
    h: heroHeight,
    chips: heroChips,
    textW: heroTextW,
  };
  cursorY += heroHeight + 26;

  // 2位・3位 Podium
  const podiumRows = [];
  if (model.podium.length > 0) {
    const isSingle = model.podium.length === 1;
    const colGap = 24;
    const colW = isSingle ? CONTENT_W : (CONTENT_W - colGap) / 2;

    for (let i = 0; i < model.podium.length; i += 2) {
      const pair = isSingle ? [model.podium[i]] : model.podium.slice(i, i + 2);
      const cardLayouts = pair.map((entry, idx) => {
        const chips = layoutMemberChips(ctx, entry.members, colW - 60, 0.94);
        const cardH = Math.max(156, 108 + chips.height + 24);
        return {
          entry,
          x: PADDING_X + idx * (colW + colGap),
          w: colW,
          h: cardH,
          chips,
        };
      });
      const rowH = Math.max(...cardLayouts.map(c => c.h));
      for (const c of cardLayouts) {
        c.y = cursorY;
        c.h = rowH;
      }
      podiumRows.push(...cardLayouts);
      cursorY += rowH + 22;
    }
    cursorY += 6;
  }

  // 4位以降
  let othersHeaderY = null;
  const otherCards = [];
  if (model.others.length > 0) {
    othersHeaderY = cursorY;
    cursorY += 44;

    const colGap = 20;
    const colW = (CONTENT_W - colGap) / 2;
    const innerTextW = colW - 156;

    for (let i = 0; i < model.others.length; i += 2) {
      const pair = model.others.slice(i, i + 2);
      const pairLayouts = pair.map((entry, idx) => {
        const chips = layoutMemberChips(ctx, entry.members, innerTextW, 0.84);
        const cardH = Math.max(98, 56 + chips.height + 20);
        return {
          entry,
          x: PADDING_X + idx * (colW + colGap),
          w: colW,
          h: cardH,
          chips,
          textW: innerTextW,
        };
      });
      const rowH = Math.max(...pairLayouts.map(c => c.h));
      for (const c of pairLayouts) {
        c.y = cursorY;
        c.h = rowH;
      }
      otherCards.push(...pairLayouts);
      cursorY += rowH + 14;
    }
  }

  const footerTop = Math.max(900 - 72, cursorY + 18);
  const totalHeight = footerTop + 72;

  return {
    totalHeight,
    footerTop,
    heroLayout,
    podiumRows,
    othersHeaderY,
    otherCards,
  };
}

function drawChampionHero(ctx, champion, layout) {
  const { x, y, w, h, chips, textW } = layout;
  const teamColor = champion.color || COLOR_AMBER;

  ctx.save();
  chamferPath(ctx, x, y, w, h, 20);
  const bgGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  bgGrad.addColorStop(0, hexToRgba(teamColor, 0.28));
  bgGrad.addColorStop(0.55, 'rgba(5, 16, 28, 0.96)');
  bgGrad.addColorStop(1, 'rgba(3, 10, 18, 0.98)');
  ctx.fillStyle = bgGrad;
  ctx.fill();

  ctx.shadowColor = hexToRgba(teamColor, 0.5);
  ctx.shadowBlur = 28;
  ctx.strokeStyle = teamColor;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 左アクセントバー
  ctx.fillStyle = teamColor;
  ctx.fillRect(x, y + 20, 6, h - 20);

  // 王冠アイコン + キッカー
  drawCrownIcon(ctx, x + 36, y + 24, 22, COLOR_AMBER);
  ctx.font = `900 17px ${FONT_DISPLAY}`;
  ctx.fillStyle = COLOR_AMBER;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(255, 194, 61, 0.5)';
  ctx.shadowBlur = 10;
  ctx.fillText('1ST PLACE // GRAND CHAMPION', x + 68, y + 26);
  ctx.shadowBlur = 0;

  // 大型エンブレム
  const emblemCx = x + 38 + 64;
  const emblemCy = y + 72 + (h - 72) / 2 - 4;
  drawHexEmblem(ctx, emblemCx, emblemCy, 60, teamColor, champion.letter || '★');

  // チーム名 + メンバーチップ
  const infoX = x + 38 + 128 + 32;
  const nameY = y + 68;
  drawFittedText(ctx, champion.name, infoX, nameY, textW, {
    fontFamily: FONT_BODY,
    weight: 900,
    maxSize: 52,
    minSize: 26,
    color: '#ffffff',
    glowColor: hexToRgba(teamColor, 0.6),
    glowBlur: 16,
  });

  drawMemberChips(ctx, chips, infoX, nameY + 64);
  ctx.restore();
}

function drawPodiumCard(ctx, cardLayout) {
  const { entry, x, y, w, h, chips } = cardLayout;
  const isSecond = entry.rank === 2;
  const accentColor = isSecond ? COLOR_SILVER : COLOR_BRONZE;
  const teamColor = entry.color || COLOR_CYAN;
  const rankLabel = isSecond ? '2ND PLACE // 準優勝' : '3RD PLACE // 3位';

  ctx.save();
  chamferPath(ctx, x, y, w, h, 14);
  const bgGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  bgGrad.addColorStop(0, hexToRgba(accentColor, 0.12));
  bgGrad.addColorStop(0.65, 'rgba(5, 16, 28, 0.94)');
  bgGrad.addColorStop(1, 'rgba(3, 10, 18, 0.96)');
  ctx.fillStyle = bgGrad;
  ctx.fill();

  ctx.strokeStyle = hexToRgba(accentColor, 0.42);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 左端アクセントバー
  ctx.fillStyle = accentColor;
  ctx.fillRect(x, y + 14, 5, h - 14);

  // メダル + ランクテキスト
  drawMedalIcon(ctx, x + 36, y + 32, 10, accentColor);
  ctx.font = `800 15px ${FONT_DISPLAY}`;
  ctx.fillStyle = accentColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(rankLabel, x + 56, y + 33);

  // エンブレム + チーム名
  drawHexEmblem(ctx, x + 46, y + 76, 22, teamColor, entry.letter);
  drawFittedText(ctx, entry.name, x + 80, y + 77, w - 110, {
    fontFamily: FONT_BODY,
    weight: 800,
    maxSize: 30,
    minSize: 18,
    color: '#ffffff',
    baseline: 'middle',
  });

  // メンバーチップ
  drawMemberChips(ctx, chips, x + 30, y + 108);
  ctx.restore();
}

function drawOthersSection(ctx, othersHeaderY, otherCards) {
  ctx.save();
  ctx.font = `700 15px ${FONT_DISPLAY}`;
  ctx.fillStyle = COLOR_SUB;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('ALL STANDINGS // 4位以降', PADDING_X, othersHeaderY);

  ctx.strokeStyle = 'rgba(130, 195, 220, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING_X, othersHeaderY + 26);
  ctx.lineTo(CANVAS_WIDTH - PADDING_X, othersHeaderY + 26);
  ctx.stroke();
  ctx.restore();

  for (const card of otherCards) {
    const { entry, x, y, w, h, chips, textW } = card;
    const teamColor = entry.color || COLOR_CYAN;

    ctx.save();
    chamferPath(ctx, x, y, w, h, 10);
    ctx.fillStyle = 'rgba(4, 13, 24, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 195, 220, 0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = teamColor;
    ctx.fillRect(x, y + 10, 4, h - 10);

    // 順位
    ctx.font = `800 20px ${FONT_DISPLAY}`;
    ctx.fillStyle = COLOR_AMBER;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${entry.rank}位`, x + 20, y + 20);

    // エンブレム
    drawHexEmblem(ctx, x + 102, y + 32, 18, teamColor, entry.letter);

    // チーム名 + メンバー
    const infoX = x + 134;
    drawFittedText(ctx, entry.name, infoX, y + 16, textW, {
      fontFamily: FONT_BODY,
      weight: 800,
      maxSize: 22,
      minSize: 15,
      color: '#ffffff',
    });

    drawMemberChips(ctx, chips, infoX, y + 48);
    ctx.restore();
  }
}

function drawFooter(ctx, model, footerTop) {
  ctx.save();
  ctx.strokeStyle = 'rgba(130, 195, 220, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING_X, footerTop);
  ctx.lineTo(CANVAS_WIDTH - PADDING_X, footerTop);
  ctx.stroke();

  const textY = footerTop + 20;
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  ctx.fillStyle = COLOR_MUTED;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('UNIT DRAFT // SMASH 3ON3 TOURNAMENT SYSTEM', PADDING_X, textY);

  ctx.textAlign = 'right';
  ctx.fillText(`GENERATED ${model.timestampLabel}`, CANVAS_WIDTH - PADDING_X, textY);
  ctx.restore();
}

/**
 * トーナメント最終順位を描画した HTMLCanvasElement を生成する
 */
export async function renderResultImageCanvas(tournament, teams = [], options = {}) {
  if (typeof document === 'undefined') {
    throw new Error('Canvas is not available');
  }
  const model = buildResultImageModel(tournament, teams, options);
  if (!model) {
    throw new Error('No tournament standings available');
  }

  try {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  } catch {
    // フォントロード待機が失敗してもデフォルトフォントで描画続行
  }

  // Pass 1: レイアウト計測
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = CANVAS_WIDTH;
  measureCanvas.height = 100;
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('Canvas 2D context is not available');
  }
  const layout = computeLayout(measureCtx, model);

  // Pass 2: 実キャンバス描画
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_WIDTH;
  canvas.height = layout.totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is not available');
  }

  drawBackground(ctx, canvas.width, canvas.height);
  drawHeader(ctx, model);
  drawChampionHero(ctx, model.champion, layout.heroLayout);

  for (const card of layout.podiumRows) {
    drawPodiumCard(ctx, card);
  }
  if (layout.othersHeaderY !== null && layout.otherCards.length > 0) {
    drawOthersSection(ctx, layout.othersHeaderY, layout.otherCards);
  }
  drawFooter(ctx, model, layout.footerTop);

  return canvas;
}

function canvasToPngUrl(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      try {
        canvas.toBlob((blob) => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            resolve({ url, isObjectUrl: true });
          } else {
            try {
              resolve({ url: canvas.toDataURL('image/png'), isObjectUrl: false });
            } catch (e) {
              reject(e);
            }
          }
        }, 'image/png');
        return;
      } catch {
        // toDataURL にフォールバック
      }
    }
    try {
      resolve({ url: canvas.toDataURL('image/png'), isObjectUrl: false });
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * リザルト画像をPNGとして生成しブラウザからダウンロードする
 */
export async function downloadResultImage(tournament, teams = [], options = {}) {
  const model = buildResultImageModel(tournament, teams, options);
  if (!model) {
    return { ok: false, reason: 'no_standings' };
  }

  const showFighter = options.showFighter !== undefined
    ? Boolean(options.showFighter)
    : (typeof document !== 'undefined' ? !document.body.classList.contains('hide-fighter') : true);

  const canvas = await renderResultImageCanvas(tournament, teams, { ...options, showFighter });
  const filename = buildResultImageFilename({ title: options.title || '', date: options.date });
  const { url, isObjectUrl } = await canvasToPngUrl(canvas);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();

  if (isObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch {}
    }, 5000);
  }

  return {
    ok: true,
    filename,
    width: canvas.width,
    height: canvas.height,
  };
}
