/**
 * Hand-rolled candlestick chart on <canvas> — zero dependencies.
 * Draws price candles + a volume subplot, y-axis price ticks, x-axis time
 * ticks, and a dashed last-price line. Pure helpers are exported for tests.
 */
import { fmtPrice, fmtUsd, fmtAxisTime } from './format.js';

/** Price scale for a candle set. Pure — unit-testable. */
export function computePriceScale(candles, plotHeight, padRatio = 0.08) {
  if (!candles.length) return { min: 0, max: 1 };
  let min = Infinity;
  let max = -Infinity;
  for (const [, , h, l] of candles) {
    if (l < min) min = l;
    if (h > max) max = h;
  }
  if (min === max) { min *= 0.99; max *= 1.01; }
  const pad = (max - min) * padRatio;
  min -= pad;
  max += pad;
  const priceToY = (p) => plotHeight - ((p - min) / (max - min)) * plotHeight;
  return { min, max, priceToY };
}

export function drawCandles(canvas, candles, { upColor = '#2ebd85', downColor = '#f6465d' } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW === 0 || cssH === 0) return;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const axisW = 64; // right-side price labels
  const timeH = 18; // bottom time labels
  const volH = Math.round(cssH * 0.16);
  const priceH = cssH - volH - timeH - 8;
  const plotW = cssW - axisW;

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#8b93a7';

  if (!candles.length) {
    ctx.fillText('No candle data for this pool in the current data source.', 12, 24);
    return;
  }

  const scale = computePriceScale(candles, priceH);
  const maxVol = Math.max(...candles.map((c) => c[5]), 1);
  const step = plotW / candles.length;
  const bodyW = Math.max(1, Math.min(9, step * 0.65));

  // grid + y labels (5 ticks)
  ctx.strokeStyle = 'rgba(139,147,167,0.15)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const p = scale.min + ((scale.max - scale.min) * i) / 4;
    const y = Math.round(scale.priceToY(p)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(plotW, y);
    ctx.stroke();
    ctx.fillText(fmtPrice(p), plotW + 6, y + 4);
  }

  // candles + volume
  candles.forEach((c, i) => {
    const [ts, o, h, l, close, v] = c;
    const x = i * step + step / 2;
    const up = close >= o;
    ctx.strokeStyle = up ? upColor : downColor;
    ctx.fillStyle = up ? upColor : downColor;
    // wick
    ctx.beginPath();
    ctx.moveTo(x, scale.priceToY(h));
    ctx.lineTo(x, scale.priceToY(l));
    ctx.stroke();
    // body
    const yO = scale.priceToY(o);
    const yC = scale.priceToY(close);
    const top = Math.min(yO, yC);
    ctx.fillRect(x - bodyW / 2, top, bodyW, Math.max(1, Math.abs(yC - yO)));
    // volume bar
    const vh = (v / maxVol) * volH;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(x - bodyW / 2, cssH - timeH - vh, bodyW, vh);
    ctx.globalAlpha = 1;
    void ts;
  });

  // x labels: ~5 evenly spaced
  ctx.fillStyle = '#8b93a7';
  const ticks = Math.min(5, candles.length);
  for (let i = 0; i < ticks; i++) {
    const idx = Math.floor((i / Math.max(1, ticks - 1)) * (candles.length - 1));
    const x = idx * step;
    ctx.fillText(fmtAxisTime(candles[idx][0]), Math.min(x, plotW - 70), cssH - 4);
  }

  // last price dashed line + tag
  const last = candles[candles.length - 1][4];
  const yLast = scale.priceToY(last);
  ctx.strokeStyle = 'rgba(230,234,245,0.5)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, yLast);
  ctx.lineTo(plotW, yLast);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#e6eaf5';
  ctx.fillText(fmtPrice(last), plotW + 6, yLast - 6);
}

/** Y scale spanning two equity series. Pure — unit-testable. */
export function computeEquityScale(points, plotHeight, padRatio = 0.06) {
  let min = Infinity;
  let max = -Infinity;
  for (const pt of points) {
    for (const v of [pt.equity, pt.buyHold]) {
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
  if (min === max) { min *= 0.99; max *= 1.01; }
  const pad = (max - min) * padRatio;
  min -= pad;
  max += pad;
  const valueToY = (v) => plotHeight - ((v - min) / (max - min)) * plotHeight;
  return { min, max, valueToY };
}

/**
 * Two-line equity chart: strategy equity (solid accent) vs buy & hold
 * (dashed grey) over the same window, both sharing one USD scale.
 * points: [{ t, equity, buyHold }] as produced by the backtest engine.
 */
export function drawEquityCurve(canvas, points, { strategyColor = '#2ebd85', buyHoldColor = '#8b93a7' } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW === 0 || cssH === 0) return;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const axisW = 64;
  const timeH = 18;
  const plotH = cssH - timeH - 8;
  const plotW = cssW - axisW;

  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#8b93a7';

  if (!points.length) {
    ctx.fillText('No equity data — run a backtest first.', 12, 24);
    return;
  }

  const scale = computeEquityScale(points, plotH);
  const xAt = (i) => (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);

  // grid + y labels (5 ticks, USD)
  ctx.strokeStyle = 'rgba(139,147,167,0.15)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = scale.min + ((scale.max - scale.min) * i) / 4;
    const y = Math.round(scale.valueToY(v)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(plotW, y);
    ctx.stroke();
    ctx.fillText(fmtUsd(v, { dp: 0 }), plotW + 6, y + 4);
  }

  // series lines
  const drawSeries = (key, color, dashed) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    points.forEach((pt, i) => {
      const x = xAt(i);
      const y = scale.valueToY(pt[key]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  };
  drawSeries('buyHold', buyHoldColor, true);
  drawSeries('equity', strategyColor, false);

  // x labels: ~5 evenly spaced
  const ticks = Math.min(5, points.length);
  for (let i = 0; i < ticks; i++) {
    const idx = Math.floor((i / Math.max(1, ticks - 1)) * (points.length - 1));
    ctx.fillStyle = '#8b93a7';
    ctx.fillText(fmtAxisTime(points[idx].t), Math.min(xAt(idx), plotW - 70), cssH - 4);
  }

  // end-of-line value tags
  const lastPt = points[points.length - 1];
  ctx.fillStyle = strategyColor;
  ctx.fillText(fmtUsd(lastPt.equity, { dp: 0 }), Math.max(0, plotW - 76), Math.max(12, scale.valueToY(lastPt.equity) - 6));
  ctx.fillStyle = buyHoldColor;
  ctx.fillText(fmtUsd(lastPt.buyHold, { dp: 0 }), Math.max(0, plotW - 76), Math.min(plotH - 2, scale.valueToY(lastPt.buyHold) + 14));
}
