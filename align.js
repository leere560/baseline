/**
 * align.js — Precision landmark coordinate transforms, 2D Procrustes auto-alignment,
 * and 100% client-side before/after comparison PNG export.
 *
 * Coordinate conventions:
 * - Landmarks per photo are stored in image-normalized [0..1] x [0..1] coordinates:
 *     landmarks = { head: {x, y}, shoulder: {x, y}, waist: {x, y} }
 * - Alignment offsets align.x and align.y are expressed as percentages of the photo's
 *   rendered contained height (hr), so framing stays pixel-locked when switching
 *   between Side-by-Side, Slider, Overlay, mobile/desktop viewports, and PNG export.
 */

export const LANDMARK_KEYS = ['head', 'shoulder', 'waist'];

export const LANDMARK_META = {
  head: { label: 'Head', short: 'H', hint: 'eyes / chin', color: '#7ea3c2' },
  shoulder: { label: 'Shoulder', short: 'S', hint: 'collarbone', color: '#d2a467' },
  waist: { label: 'Waist', short: 'W', hint: 'navel / waist', color: '#6da892' },
};

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Compute rendered image dimensions inside an object-fit: contain box.
 */
export function getContainedRect(vpW, vpH, natW, natH) {
  const safeVpW = Math.max(1, vpW || 1);
  const safeVpH = Math.max(1, vpH || 1);
  const w = natW && natW > 0 ? natW : safeVpW;
  const h = natH && natH > 0 ? natH : safeVpH;
  const s = Math.min(safeVpW / w, safeVpH / h);
  return {
    w: w * s,
    h: h * s,
    vpW: safeVpW,
    vpH: safeVpH,
  };
}

/**
 * Build the exact CSS transform string for an <img> inside a viewport of size (vpW, vpH).
 */
export function alignTransformCss(align, vpW, vpH, natW, natH) {
  const a = align || { scale: 1, x: 0, y: 0, rotate: 0 };
  const { h: hr } = getContainedRect(vpW, vpH, natW, natH);
  const txPx = ((a.x || 0) / 100) * hr;
  const tyPx = ((a.y || 0) / 100) * hr;
  return `translate(${txPx.toFixed(2)}px, ${tyPx.toFixed(2)}px) scale(${(a.scale || 1).toFixed(3)}) rotate(${(a.rotate || 0).toFixed(1)}deg)`;
}

/**
 * Map an image-normalized point (u, v in [0..1]) to viewport pixel coordinates (px, py)
 * accounting for object-fit: contain and the photo's alignment transform.
 */
export function imagePointToViewport(pt, align, vpW, vpH, natW, natH) {
  const { w: wr, h: hr } = getContainedRect(vpW, vpH, natW, natH);
  const a = align || { scale: 1, x: 0, y: 0, rotate: 0 };
  const dx0 = (pt.x - 0.5) * wr;
  const dy0 = (pt.y - 0.5) * hr;

  const rad = (a.rotate || 0) * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const k = a.scale || 1;

  const rx = dx0 * cos - dy0 * sin;
  const ry = dx0 * sin + dy0 * cos;

  const sx = rx * k + ((a.x || 0) / 100) * hr;
  const sy = ry * k + ((a.y || 0) / 100) * hr;

  return {
    x: vpW / 2 + sx,
    y: vpH / 2 + sy,
  };
}

/**
 * Inverse mapping: viewport pixel coordinates (px, py) -> image-normalized (u, v in [0..1]).
 */
export function viewportPointToImage(px, py, align, vpW, vpH, natW, natH) {
  const { w: wr, h: hr } = getContainedRect(vpW, vpH, natW, natH);
  const a = align || { scale: 1, x: 0, y: 0, rotate: 0 };
  const k = a.scale || 1;
  const rad = (a.rotate || 0) * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const sx = px - vpW / 2 - ((a.x || 0) / 100) * hr;
  const sy = py - vpH / 2 - ((a.y || 0) / 100) * hr;

  const rx = sx / k;
  const ry = sy / k;

  const dx0 = rx * cos + ry * sin;
  const dy0 = -rx * sin + ry * cos;

  const u = Math.max(0, Math.min(1, 0.5 + dx0 / wr));
  const v = Math.max(0, Math.min(1, 0.5 + dy0 / hr));

  return {
    x: Number(u.toFixed(4)),
    y: Number(v.toFixed(4)),
  };
}

/**
 * Exact 2D Procrustes similarity solver:
 * Finds { scale, x, y, rotate } (with x, y normalized to srcHr) mapping source points
 * onto target offsets relative to viewport center.
 */
function solveProcrustesToTarget(srcOffsets, targetOffsets, srcHr) {
  const n = srcOffsets.length;
  if (n < 2) return null;

  let qx = 0, qy = 0, px = 0, py = 0;
  for (let i = 0; i < n; i++) {
    qx += srcOffsets[i].x;
    qy += srcOffsets[i].y;
    px += targetOffsets[i].x;
    py += targetOffsets[i].y;
  }
  qx /= n;
  qy /= n;
  px /= n;
  py /= n;

  let denom = 0;
  let numA = 0;
  let numB = 0;

  for (let i = 0; i < n; i++) {
    const qdx = srcOffsets[i].x - qx;
    const qdy = srcOffsets[i].y - qy;
    const pdx = targetOffsets[i].x - px;
    const pdy = targetOffsets[i].y - py;
    denom += qdx * qdx + qdy * qdy;
    numA += qdx * pdx + qdy * pdy;
    numB += qdx * pdy - qdy * pdx;
  }

  if (denom < 4) return null;

  const rawA = numA / denom;
  const rawB = numB / denom;
  const rawScale = Math.hypot(rawA, rawB);
  const rawAngleDeg = Math.atan2(rawB, rawA) * RAD2DEG;

  const scale = Math.max(0.5, Math.min(3.0, rawScale));
  const rotate = Math.max(-15, Math.min(15, rawAngleDeg));

  const rad = rotate * DEG2RAD;
  const a = scale * Math.cos(rad);
  const b = scale * Math.sin(rad);

  const txPx = px - (a * qx - b * qy);
  const tyPx = py - (b * qx + a * qy);

  const x = Math.max(-120, Math.min(120, (txPx / srcHr) * 100));
  const y = Math.max(-120, Math.min(120, (tyPx / srcHr) * 100));

  return {
    scale: Number(scale.toFixed(3)),
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    rotate: Number(rotate.toFixed(1)),
  };
}

/**
 * Given Photo A and Photo B (each with landmarks + natural dimensions), computes:
 *   - alignA: gently levels & horizontally centers Photo A while keeping natural framing
 *   - alignB: exact 2D similarity transform mapping B's landmarks onto A's aligned landmarks
 *   - guideShoulderY / guideWaistY: synced percentage positions of Shoulder & Waist guides
 *   - matchedKeys: array of matched landmark names (requires >= 2 shared landmarks)
 */
export function computeAutoAlignment(photoA, photoB, vpW, vpH) {
  const lmA = photoA?.landmarks || {};
  const lmB = photoB?.landmarks || {};
  const matchedKeys = LANDMARK_KEYS.filter((k) => lmA[k] && lmB[k]);
  if (matchedKeys.length < 2) return null;

  const rectA = getContainedRect(vpW, vpH, photoA.width, photoA.height);
  const rectB = getContainedRect(vpW, vpH, photoB.width, photoB.height);

  const rawA = matchedKeys.map((k) => ({
    key: k,
    x: (lmA[k].x - 0.5) * rectA.w,
    y: (lmA[k].y - 0.5) * rectA.h,
  }));

  // Level Photo A upright using its topmost and bottommost matched landmarks
  const topA = rawA[0];
  const botA = rawA[rawA.length - 1];
  const axisDx = botA.x - topA.x;
  const axisDy = botA.y - topA.y;

  let rotA = 0;
  if (Math.hypot(axisDx, axisDy) > 10 && axisDy > 0) {
    const tiltFromVertical = Math.atan2(axisDx, axisDy) * RAD2DEG;
    rotA = Math.max(-10, Math.min(10, tiltFromVertical));
  }

  const radA = rotA * DEG2RAD;
  const cosA = Math.cos(radA);
  const sinA = Math.sin(radA);

  let meanRotAx = 0;
  for (const pt of rawA) {
    meanRotAx += pt.x * cosA - pt.y * sinA;
  }
  meanRotAx /= rawA.length;

  const txA = Math.max(-45, Math.min(45, (-meanRotAx / rectA.h) * 100));
  const alignA = {
    scale: 1,
    x: Number(txA.toFixed(2)),
    y: 0,
    rotate: Number(rotA.toFixed(1)),
  };

  // Target coordinates of A's aligned landmarks relative to viewport center
  const targetOffsets = matchedKeys.map((k) => {
    const vpPt = imagePointToViewport(lmA[k], alignA, vpW, vpH, photoA.width, photoA.height);
    return { x: vpPt.x - vpW / 2, y: vpPt.y - vpH / 2 };
  });

  // Raw coordinates of B's landmarks relative to viewport center
  const srcOffsetsB = matchedKeys.map((k) => ({
    x: (lmB[k].x - 0.5) * rectB.w,
    y: (lmB[k].y - 0.5) * rectB.h,
  }));

  const alignB = solveProcrustesToTarget(srcOffsetsB, targetOffsets, rectB.h);
  if (!alignB) return null;

  let guideShoulderY = null;
  let guideWaistY = null;
  if (lmA.shoulder) {
    const sp = imagePointToViewport(lmA.shoulder, alignA, vpW, vpH, photoA.width, photoA.height);
    guideShoulderY = Number(Math.max(6, Math.min(94, (sp.y / vpH) * 100)).toFixed(1));
  }
  if (lmA.waist) {
    const wp = imagePointToViewport(lmA.waist, alignA, vpW, vpH, photoA.width, photoA.height);
    guideWaistY = Number(Math.max(6, Math.min(94, (wp.y / vpH) * 100)).toFixed(1));
  }

  return {
    alignA,
    alignB,
    matchedKeys,
    guideShoulderY,
    guideWaistY,
  };
}

/**
 * Load an image Blob into an HTMLImageElement purely locally via object URL.
 */
function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image for export.'));
    };
    img.src = url;
  });
}

function drawAlignedIntoPane(ctx, img, align, paneX, paneY, paneW, paneH) {
  const { w: wr, h: hr } = getContainedRect(paneW, paneH, img.naturalWidth, img.naturalHeight);
  const a = align || { scale: 1, x: 0, y: 0, rotate: 0 };

  ctx.save();
  ctx.beginPath();
  ctx.rect(paneX, paneY, paneW, paneH);
  ctx.clip();

  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(paneX, paneY, paneW, paneH);

  const cx = paneX + paneW / 2 + ((a.x || 0) / 100) * hr;
  const cy = paneY + paneH / 2 + ((a.y || 0) / 100) * hr;

  ctx.translate(cx, cy);
  ctx.scale(a.scale || 1, a.scale || 1);
  ctx.rotate((a.rotate || 0) * DEG2RAD);
  ctx.drawImage(img, -wr / 2, -hr / 2, wr, hr);
  ctx.restore();
}

function drawPill(ctx, x, y, slotLabel, slotColor, slotInk, text) {
  ctx.save();
  ctx.font = '600 24px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
  const textW = ctx.measureText(text).width;
  const pillH = 52;
  const pillW = 54 + textW + 24;
  const r = pillH / 2;

  ctx.fillStyle = 'rgba(15, 16, 19, 0.80)';
  ctx.beginPath();
  ctx.roundRect(x, y, pillW, pillH, r);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = slotColor;
  ctx.beginPath();
  ctx.arc(x + 26, y + pillH / 2, 16, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = slotInk;
  ctx.font = '700 20px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(slotLabel, x + 26, y + pillH / 2 + 1);

  ctx.fillStyle = '#f4f2ee';
  ctx.font = '500 24px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + 52, y + pillH / 2 + 1);
  ctx.restore();
}

/**
 * Renders a crisp, high-resolution side-by-side composite PNG locally via <canvas>.
 * Respects exact zoom/pan/tilt alignment for both A and B, with optional dates/weights.
 */
export async function renderComparisonPng({
  photoA,
  photoB,
  alignA,
  alignB,
  title = '',
  deltaText = '',
  dateA = '',
  dateB = '',
  weightA = '',
  weightB = '',
  includeLabels = true,
  includeWeights = true,
}) {
  const [imgA, imgB] = await Promise.all([
    loadImageElement(photoA.blob),
    loadImageElement(photoB.blob),
  ]);

  const paneW = 900;
  const paneH = 1200;
  const gap = 16;
  const pad = 28;
  const headerH = includeLabels ? 96 : 0;

  const canvasW = pad * 2 + paneW * 2 + gap;
  const canvasH = pad * 2 + headerH + paneH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, canvasW, canvasH);

  if (includeLabels) {
    ctx.fillStyle = '#f3f1ec';
    ctx.font = '600 34px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(title || 'Progress Comparison', pad, pad + 34);

    if (deltaText) {
      ctx.fillStyle = '#a1a6ae';
      ctx.font = '500 24px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(deltaText, canvasW - pad, pad + 34);
    }
  }

  const paneY = pad + headerH;
  const leftX = pad;
  const rightX = pad + paneW + gap;

  drawAlignedIntoPane(ctx, imgA, alignA || photoA.align, leftX, paneY, paneW, paneH);
  drawAlignedIntoPane(ctx, imgB, alignB || photoB.align, rightX, paneY, paneW, paneH);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 2;
  ctx.strokeRect(leftX, paneY, paneW, paneH);
  ctx.strokeRect(rightX, paneY, paneW, paneH);

  if (includeLabels) {
    const labelA = includeWeights && weightA ? `${dateA}  ·  ${weightA}` : dateA;
    const labelB = includeWeights && weightB ? `${dateB}  ·  ${weightB}` : dateB;
    if (labelA) drawPill(ctx, leftX + 20, paneY + 20, 'A', '#7ea3c2', '#0e1318', labelA);
    if (labelB) drawPill(ctx, rightX + 20, paneY + 20, 'B', '#d2a467', '#16110a', labelB);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to render comparison image.'));
      },
      'image/png',
      0.95
    );
  });
}
