import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';

const RISK_CONFIG_PATH = path.resolve('./risk_config.json');
const ACTIVE_TRADES_PATH = path.resolve('./active_trades.json');
const JOURNAL_PATH = path.resolve('./trade_journal.json');

const BYBIT_BASE = 'https://api.bybit.com';
const BINANCE_BASE = 'https://fapi.binance.com';
const HTTP_TIMEOUT = 15000;

const DEFAULT_RISK_CONFIG = {
  balance: 1000,
  riskPercent: 1.0,
  autoscan: false,
  newslock: false,
  killSwitchDate: '',
  ownerJid: ''
};

let sockInstance = null;
let aiAskFn = null;
let brandingFn = (t) => t;
let sendFn = null;
let autoScanTimer = null;
let lifecycleTimer = null;
let isScanning = false;
let isCheckingLifecycle = false;

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2));
      return structuredClone(fallback);
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    return raw ? JSON.parse(raw) : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function writeJson(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(`⚠️ JSON write error (${path.basename(filePath)}):`, err.message);
  }
}

function getRiskConfig() {
  return { ...DEFAULT_RISK_CONFIG, ...readJson(RISK_CONFIG_PATH, DEFAULT_RISK_CONFIG) };
}

function saveRiskConfig(patch) {
  const next = { ...getRiskConfig(), ...patch };
  writeJson(RISK_CONFIG_PATH, next);
  return next;
}

function getActiveTrades() {
  const data = readJson(ACTIVE_TRADES_PATH, []);
  return Array.isArray(data) ? data : [];
}

function saveActiveTrades(trades) {
  writeJson(ACTIVE_TRADES_PATH, Array.isArray(trades) ? trades : []);
}

function getJournal() {
  const data = readJson(JOURNAL_PATH, []);
  return Array.isArray(data) ? data : [];
}

function saveJournal(entries) {
  writeJson(JOURNAL_PATH, Array.isArray(entries) ? entries : []);
}

function getUtcDateStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

function getTradingSession(d = new Date()) {
  const h = d.getUTCHours();
  if (h < 8) return 'Asia';
  if (h < 13) return 'London';
  return 'New_York';
}

function fmtPrice(p) {
  const n = Number(p) || 0;
  if (n >= 1000) return n.toFixed(2);
  if (n >= 10) return n.toFixed(4);
  if (n >= 0.1) return n.toFixed(5);
  return n.toFixed(6);
}

async function notifyOwner(text) {
  try {
    const cfg = getRiskConfig();
    const rawId = cfg.ownerJid || sockInstance?.user?.id || '';
    const jid = rawId.replace(/:\d+@/, '@');
    if (!sockInstance || !jid) return;
    if (sendFn) {
      await sendFn(sockInstance, jid, text, null, true);
    } else {
      await sockInstance.sendMessage(jid, { text: brandingFn(text) });
    }
  } catch (err) {
    console.error('⚠️ Trading notify error:', err.message);
  }
}

function calcATR14(candles) {
  if (!Array.isArray(candles) || candles.length < 15) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  const recent = trs.slice(-14);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

function detectHTFSweep(candles4h) {
  if (!Array.isArray(candles4h) || candles4h.length < 4) return null;
  const pairs = [
    { sweep: candles4h[candles4h.length - 2], ref: candles4h[candles4h.length - 3], label: 'Closed 4H CRT' },
    { sweep: candles4h[candles4h.length - 1], ref: candles4h[candles4h.length - 2], label: 'Live 4H CRT' }
  ];

  for (const { sweep, ref, label } of pairs) {
    const bearishSweep = sweep.high > ref.high && sweep.close <= ref.high && sweep.close >= ref.low;
    if (bearishSweep) {
      return { direction: 'SHORT', setup: `${label} Bearish High Sweep`, swingLevel: sweep.high };
    }
    const bullishSweep = sweep.low < ref.low && sweep.close >= ref.low && sweep.close <= ref.high;
    if (bullishSweep) {
      return { direction: 'LONG', setup: `${label} Bullish Low Sweep`, swingLevel: sweep.low };
    }
  }
  return null;
}

function detectLTFTrigger(candles15m, candles5m, direction) {
  const cSet = candles5m && candles5m.length >= 20 ? candles5m : candles15m;
  if (!cSet || cSet.length < 15) return null;

  const recent = cSet.slice(-15);
  const last = recent[recent.length - 1];

  const lookback = recent.slice(0, -2);
  const swingHigh = Math.max(...lookback.map(c => c.high));
  const swingLow = Math.min(...lookback.map(c => c.low));

  const mssBull = direction === 'LONG' && last.close > swingHigh;
  const mssBear = direction === 'SHORT' && last.close < swingLow;
  if (!mssBull && !mssBear) return null;

  for (let i = recent.length - 3; i >= 1; i--) {
    const c1 = recent[i - 1];
    const c3 = recent[i + 1];
    if (direction === 'LONG' && c3.low > c1.high) {
      const gapLow = c1.high;
      const gapHigh = c3.low;
      const laterLow = Math.min(...recent.slice(i + 2).map(x => x.low), Infinity);
      if (laterLow > gapLow) {
        return {
          trigger: '5m MSS + Bullish FVG',
          entryZoneLow: gapLow,
          entryZoneHigh: gapHigh,
          entry: (gapLow + gapHigh) / 2
        };
      }
    }
    if (direction === 'SHORT' && c3.high < c1.low) {
      const gapHigh = c1.low;
      const gapLow = c3.high;
      const laterHigh = Math.max(...recent.slice(i + 2).map(x => x.high), -Infinity);
      if (laterHigh < gapHigh) {
        return {
          trigger: '5m MSS + Bearish FVG',
          entryZoneLow: gapLow,
          entryZoneHigh: gapHigh,
          entry: (gapLow + gapHigh) / 2
        };
      }
    }
  }
  return null;
}

async function getTop25LiquidPairs() {
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/tickers?category=linear`, { timeout: HTTP_TIMEOUT });
    const list = res.data?.result?.list || [];
    const filtered = list
      .filter(t => t.symbol && t.symbol.endsWith('USDT') && !t.symbol.includes('-'))
      .map(t => ({
        symbol: t.symbol,
        turnover: Number(t.turnover24h) || 0,
        lastPrice: Number(t.lastPrice) || 0,
        fundingRate: Number(t.fundingRate) || 0,
        exchange: 'Bybit'
      }))
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 25);
    if (filtered.length) return filtered;
  } catch {}

  const res = await axios.get(`${BINANCE_BASE}/fapi/v1/ticker/24hr`, { timeout: HTTP_TIMEOUT });
  return (res.data || [])
    .filter(t => t.symbol && t.symbol.endsWith('USDT'))
    .map(t => ({
      symbol: t.symbol,
      turnover: Number(t.quoteVolume) || 0,
      lastPrice: Number(t.lastPrice) || 0,
      fundingRate: 0,
      exchange: 'Binance'
    }))
    .sort((a, b) => b.turnover - a.turnover)
    .slice(0, 25);
}

async function getKlines(symbol, intervalBybit, intervalBinance, limit = 30) {
  try {
    const res = await axios.get(
      `${BYBIT_BASE}/v5/market/kline?category=linear&symbol=${symbol}&interval=${intervalBybit}&limit=${limit}`,
      { timeout: HTTP_TIMEOUT }
    );
    const list = res.data?.result?.list || [];
    if (list.length) {
      return list
        .map(k => ({
          time: Number(k[0]),
          open: Number(k[1]),
          high: Number(k[2]),
          low: Number(k[3]),
          close: Number(k[4]),
          volume: Number(k[5])
        }))
        .reverse();
    }
  } catch {}

  const res = await axios.get(
    `${BINANCE_BASE}/fapi/v1/klines?symbol=${symbol}&interval=${intervalBinance}&limit=${limit}`,
    { timeout: HTTP_TIMEOUT }
  );
  return (res.data || []).map(k => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5])
  }));
}

async function getOrderFlowConfluence(symbol, direction, fundingRate = 0) {
  let oiDelta = 0;
  let cvdFirst = 0;
  let cvdSecond = 0;
  let cvdTotal = 0;

  try {
    const oiRes = await axios.get(
      `${BYBIT_BASE}/v5/market/open-interest?category=linear&symbol=${symbol}&intervalTime=1h&limit=6`,
      { timeout: HTTP_TIMEOUT }
    );
    const list = oiRes.data?.result?.list || [];
    if (list.length >= 2) {
      oiDelta = (Number(list[0].openInterest) || 0) - (Number(list[1].openInterest) || 0);
    }
  } catch {
    try {
      const oiRes = await axios.get(
        `${BINANCE_BASE}/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=6`,
        { timeout: HTTP_TIMEOUT }
      );
      const list = oiRes.data || [];
      if (list.length >= 2) {
        oiDelta = Number(list[list.length - 1].sumOpenInterest) - Number(list[list.length - 2].sumOpenInterest);
      }
    } catch {}
  }

  try {
    const trRes = await axios.get(
      `${BYBIT_BASE}/v5/market/recent-trade?category=linear&symbol=${symbol}&limit=100`,
      { timeout: HTTP_TIMEOUT }
    );
    const trades = (trRes.data?.result?.list || []).reverse();
    const mid = Math.floor(trades.length / 2);
    trades.forEach((t, idx) => {
      const qty = Number(t.size) || 0;
      const signed = t.side === 'Buy' ? qty : -qty;
      cvdTotal += signed;
      if (idx < mid) cvdFirst += signed;
      else cvdSecond += signed;
    });
  } catch {
    try {
      const trRes = await axios.get(
        `${BINANCE_BASE}/fapi/v1/aggTrades?symbol=${symbol}&limit=100`,
        { timeout: HTTP_TIMEOUT }
      );
      const trades = trRes.data || [];
      const mid = Math.floor(trades.length / 2);
      trades.forEach((t, idx) => {
        const qty = Number(t.q) || 0;
        const signed = t.m ? -qty : qty;
        cvdTotal += signed;
        if (idx < mid) cvdFirst += signed;
        else cvdSecond += signed;
      });
    } catch {}
  }

  if (direction === 'SHORT') {
    const oiDrop = oiDelta < 0;
    const cvdBearDiv = cvdSecond < cvdFirst || cvdTotal < 0;
    if (oiDrop || cvdBearDiv) {
      return `OI ${oiDrop ? 'Drop' : 'Flat'} + CVD Bearish (${fundingRate ? `FR ${(fundingRate * 100).toFixed(3)}%` : 'Spot/Perp Div'})`;
    }
  } else {
    const oiDrop = oiDelta < 0;
    const cvdBullDiv = cvdSecond > cvdFirst || cvdTotal > 0;
    if (oiDrop || cvdBullDiv) {
      return `OI ${oiDrop ? 'Drop' : 'Flat'} + CVD Bullish (${fundingRate ? `FR ${(fundingRate * 100).toFixed(3)}%` : 'Absorption'})`;
    }
  }
  return null;
}

async function getLivePrice(symbol) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/tickers?category=linear&symbol=${symbol}`, { timeout: 10000 });
    const p = Number(res.data?.result?.list?.[0]?.lastPrice);
    if (p > 0) return p;
  } catch {}
  const res = await axios.get(`${BINANCE_BASE}/fapi/v1/ticker/price?symbol=${symbol}`, { timeout: 10000 });
  return Number(res.data?.price) || 0;
}

function getKillSwitchStatus() {
  const today = getUtcDateStr();
  const journal = getJournal().filter(t => t.date === today);
  const dailyNetR = journal.reduce((sum, t) => sum + (Number(t.realized_r) || 0), 0);

  let consecutiveLosses = 0;
  for (let i = 0; i < journal.length; i++) {
    if (journal[i].outcome === 'LOSS') consecutiveLosses += 1;
    else break;
  }

  const cfg = getRiskConfig();
  const tripped = dailyNetR <= -2.0 || consecutiveLosses >= 2 || cfg.killSwitchDate === today;
  return { tripped, dailyNetR, consecutiveLosses, todayTrades: journal.length };
}

export async function runInstitutionalScan(manual = false) {
  if (isScanning) return '⏳ *Scanner දැනටමත් ක්‍රියාත්මක වෙමින් පවතී...*';
  const cfg = getRiskConfig();
  if (cfg.newslock) {
    return '🔒 *News Lockout ON:* ඉහළ බලපෑමක් ඇති පුවත් හේතුවෙන් නව entries තාවකාලිකව නවතා ඇත. (`/newslock off`)';
  }
  const ks = getKillSwitchStatus();
  if (ks.tripped) {
    return `🛑 *Daily Kill-Switch Active!* අද දිනයේ Net R: *${ks.dailyNetR.toFixed(2)}R* (Consecutive Losses: ${ks.consecutiveLosses}). හෙට UTC 00:00 දක්වා auto-scan අගුළු දමා ඇත.`;
  }

  isScanning = true;
  try {
    const top25 = await getTop25LiquidPairs();
    const activeTrades = getActiveTrades();
    const activeSymbols = new Set(activeTrades.map(t => t.pair));
    const signals = [];

    for (let i = 0; i < top25.length; i += 5) {
      const batch = top25.slice(i, i + 5);
      await Promise.all(
        batch.map(async (coin) => {
          try {
            if (activeSymbols.has(coin.symbol)) return;
            const k4h = await getKlines(coin.symbol, '240', '4h', 12);
            const htf = detectHTFSweep(k4h);
            if (!htf) return;

            const confluence = await getOrderFlowConfluence(coin.symbol, htf.direction, coin.fundingRate);
            if (!confluence) return;

            const [k15m, k5m] = await Promise.all([
              getKlines(coin.symbol, '15', '15m', 25),
              getKlines(coin.symbol, '5', '5m', 25)
            ]);
            const ltf = detectLTFTrigger(k15m, k5m, htf.direction);
            if (!ltf) return;

            const atr15m = calcATR14(k15m);
            if (!atr15m) return;

            const entry = ltf.entry;
            const sl =
              htf.direction === 'LONG'
                ? Math.min(htf.swingLevel, entry) - 0.5 * atr15m
                : Math.max(htf.swingLevel, entry) + 0.5 * atr15m;
            const riskDist = Math.abs(entry - sl);
            if (!riskDist) return;

            const tp1 = htf.direction === 'LONG' ? entry + 1.5 * riskDist : entry - 1.5 * riskDist;
            const tp2 = htf.direction === 'LONG' ? entry + 2.5 * riskDist : entry - 2.5 * riskDist;
            const totalRR = Math.abs(tp2 - entry) / riskDist;
            if (totalRR < 2.5) return;

            const riskUsd = cfg.balance * (cfg.riskPercent / 100);
            const units = riskUsd / riskDist;
            const notionalUsdt = units * entry;
            const safeLev = Math.min(20, Math.max(1, Math.ceil(notionalUsdt / (cfg.balance * 0.5))));

            const trade = {
              trade_id: `TRD_${Date.now()}_${coin.symbol}`,
              pair: coin.symbol,
              exchange: coin.exchange,
              direction: htf.direction,
              status: 'PENDING',
              entry,
              entryZoneLow: ltf.entryZoneLow,
              entryZoneHigh: ltf.entryZoneHigh,
              sl,
              originalSl: sl,
              tp1,
              tp2,
              tp1Hit: false,
              planned_rr: Number(totalRR.toFixed(2)),
              riskUsd: Number(riskUsd.toFixed(2)),
              units: Number(units.toFixed(4)),
              notionalUsdt: Number(notionalUsdt.toFixed(2)),
              leverage: safeLev,
              htf_setup: htf.setup,
              ltf_trigger: ltf.trigger,
              orderflow_confluence: confluence,
              createdAt: new Date().toISOString()
            };
            signals.push(trade);
          } catch {}
        })
      );
    }

    if (signals.length) {
      const updated = [...signals, ...activeTrades];
      saveActiveTrades(updated);
      for (const s of signals) {
        const msg =
          `🚨 *A+ INSTITUTIONAL SIGNAL (${s.direction})*\n` +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `• *Pair:* ${s.pair} (${s.exchange})\n` +
          `• *Entry Zone:* ${fmtPrice(s.entryZoneLow)} – ${fmtPrice(s.entryZoneHigh)}\n` +
          `• *Mid Entry:* ${fmtPrice(s.entry)}\n` +
          `• *Anti-Sweep SL:* ${fmtPrice(s.sl)}\n` +
          `• *TP1 (1:1.5R):* ${fmtPrice(s.tp1)}\n` +
          `• *TP2 (1:${s.planned_rr}R):* ${fmtPrice(s.tp2)}\n` +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `• *Size:* ${s.units} units (~$${s.notionalUsdt})\n` +
          `• *Risk:* $${s.riskUsd} (${cfg.riskPercent}%) | *Rec. Lev:* ${s.leverage}x\n` +
          `• *HTF:* ${s.htf_setup}\n` +
          `• *Order Flow:* ${s.orderflow_confluence}\n` +
          `• *LTF Trigger:* ${s.ltf_trigger}`;
        if (!manual) await notifyOwner(msg);
      }
      return signals
        .map(
          (s) =>
            `🚨 *A+ SIGNAL: ${s.pair} (${s.direction})*\n• Entry: ${fmtPrice(s.entry)}\n• SL: ${fmtPrice(s.sl)}\n• TP1: ${fmtPrice(s.tp1)} | TP2: ${fmtPrice(s.tp2)}\n• Size: ${s.units} ($${s.notionalUsdt}) @ ${s.leverage}x\n• Confluence: ${s.orderflow_confluence}`
        )
        .join('\n\n');
    }

    return `🔍 *4-Layer Scan Complete (Top 25 USDT Perps)*\n• A+ Institutional setups හමු නොවීය.\n• Active Trades: *${activeTrades.length}*`;
  } catch (err) {
    return `⚠️ Scan Error: ${err.message}`;
  } finally {
    isScanning = false;
  }
}

async function checkActiveTradesLifecycle() {
  if (isCheckingLifecycle) return;
  const trades = getActiveTrades();
  if (!trades.length) return;

  isCheckingLifecycle = true;
  try {
    const remaining = [];
    const journal = getJournal();

    for (const t of trades) {
      try {
        const price = await getLivePrice(t.pair);
        if (!price) {
          remaining.push(t);
          continue;
        }

        const isLong = t.direction === 'LONG';

        if (t.status === 'PENDING') {
          const inZone = price >= t.entryZoneLow && price <= t.entryZoneHigh;
          const crossed = isLong ? price <= t.entry : price >= t.entry;
          if (inZone || crossed) {
            t.status = 'ACTIVE';
            await notifyOwner(`✅ *ENTRY FILLED:* ${t.pair} (${t.direction}) @ *${fmtPrice(price)}*`);
          }
          remaining.push(t);
          continue;
        }

        const hitTp2 = isLong ? price >= t.tp2 : price <= t.tp2;
        if (hitTp2) {
          const closed = {
            trade_id: t.trade_id,
            date: getUtcDateStr(),
            session: getTradingSession(),
            pair: t.pair,
            direction: t.direction,
            htf_setup: t.htf_setup,
            ltf_trigger: t.ltf_trigger,
            orderflow_confluence: t.orderflow_confluence,
            planned_rr: t.planned_rr,
            realized_r: 2.0,
            outcome: 'WIN'
          };
          journal.unshift(closed);
          await notifyOwner(`🏆 *TP2 FINAL HIT (+2.0R WIN):* ${t.pair} (${t.direction}) @ *${fmtPrice(price)}*`);
          continue;
        }

        const hitTp1 = isLong ? price >= t.tp1 : price <= t.tp1;
        if (!t.tp1Hit && hitTp1) {
          t.tp1Hit = true;
          t.status = 'BREAKEVEN';
          t.sl = t.entry;
          await notifyOwner(
            `🎯 *TP1 HIT (1:1.5R):* ${t.pair} @ *${fmtPrice(price)}*\n👉 *50% Profit Close කර SL එක Entry (${fmtPrice(t.entry)}) වෙත ගෙන එන්න!*`
          );
          remaining.push(t);
          continue;
        }

        const hitSl = isLong ? price <= t.sl : price >= t.sl;
        if (hitSl) {
          const isBeWin = Boolean(t.tp1Hit);
          const realizedR = isBeWin ? 0.75 : -1.0;
          const outcome = isBeWin ? 'BREAKEVEN_WIN' : 'LOSS';
          const closed = {
            trade_id: t.trade_id,
            date: getUtcDateStr(),
            session: getTradingSession(),
            pair: t.pair,
            direction: t.direction,
            htf_setup: t.htf_setup,
            ltf_trigger: t.ltf_trigger,
            orderflow_confluence: t.orderflow_confluence,
            planned_rr: t.planned_rr,
            realized_r: realizedR,
            outcome
          };
          journal.unshift(closed);
          await notifyOwner(
            isBeWin
              ? `🛡️ *BREAKEVEN_WIN (+0.75R):* ${t.pair} SL hit after TP1 @ *${fmtPrice(price)}*`
              : `❌ *STOP LOSS (-1.0R LOSS):* ${t.pair} @ *${fmtPrice(price)}*`
          );
          continue;
        }

        remaining.push(t);
      } catch {
        remaining.push(t);
      }
    }

    saveActiveTrades(remaining);
    saveJournal(journal.slice(0, 500));

    const ks = getKillSwitchStatus();
    const cfg = getRiskConfig();
    if (ks.tripped && cfg.killSwitchDate !== getUtcDateStr()) {
      saveRiskConfig({ killSwitchDate: getUtcDateStr(), autoscan: false });
      await notifyOwner(
        `🛑 *DAILY KILL-SWITCH TRIGGERED!*\nඅද Net R: *${ks.dailyNetR.toFixed(2)}R* | Consecutive Losses: *${ks.consecutiveLosses}*\nඅද දිනය සඳහා Auto-Scanning නවතා ඇත.`
      );
    }
  } catch (err) {
    console.error('⚠️ Lifecycle check error:', err.message);
  } finally {
    isCheckingLifecycle = false;
  }
}

export async function handleTradingCommand(text, jid) {
  const trimmed = String(text || '').trim();
  const lower = trimmed.toLowerCase();

  if (jid) saveRiskConfig({ ownerJid: jid });

  if (lower === '/tradehelp') {
    return (
      `📊 *SANJU Institutional Trading Commands*\n\n` +
      `• \`/scan\` — 4-Layer Institutional Scan දැන්ම කරන්න\n` +
      `• \`/autoscan on\` | \`/autoscan off\` — 15m Auto-Scan\n` +
      `• \`/active\` — Live Active/Breakeven Trades බලන්න\n` +
      `• \`/risk <balance> <risk%>\` — Capital & Risk % (උදා: \`/risk 500 1\`)\n` +
      `• \`/stats\` — Win Rate, Net R & Kill-Switch තත්ත්වය\n` +
      `• \`/newslock on\` | \`/newslock off\` — News Lockout\n` +
      `• \`/journal_ai\` — AI Self-Diagnostics (සිංහලෙන්)`
    );
  }

  if (lower === '/scan') {
    return await runInstitutionalScan(true);
  }

  if (lower === '/autoscan on' || lower === '/autoscan off') {
    const on = lower.endsWith('on');
    saveRiskConfig({ autoscan: on });
    return on
      ? '✅ *Auto-Scan ON:* සෑම විනාඩි 15කට වරක් 4-Layer Institutional Scan ක්‍රියාත්මක වේ.'
      : '⏸️ *Auto-Scan OFF:* පසුබිම් scan කිරීම නවතා ඇත.';
  }

  if (lower === '/newslock on' || lower === '/newslock off') {
    const on = lower.endsWith('on');
    saveRiskConfig({ newslock: on });
    return on
      ? '🔒 *News Lockout ON:* නව trades සෙවීම තාවකාලිකව අගුළු දමා ඇත.'
      : '🔓 *News Lockout OFF:* නව setups සෙවීම නැවත සක්‍රියයි.';
  }

  if (lower.startsWith('/risk ')) {
    const parts = trimmed.slice(6).trim().split(/\s+/);
    const bal = parseFloat(parts[0]);
    const rp = parseFloat(parts[1]);
    if (!Number.isFinite(bal) || bal <= 0 || !Number.isFinite(rp) || rp <= 0 || rp > 10) {
      return '⚠️ නිවැරදි ආකෘතිය: `/risk 500 1` (Balance > 0, Risk 0.1% - 10%)';
    }
    const cfg = saveRiskConfig({ balance: bal, riskPercent: rp });
    const riskUsd = (cfg.balance * cfg.riskPercent) / 100;
    return `✅ *Risk Settings Updated*\n• Balance: *$${cfg.balance}*\n• Risk per Trade: *${cfg.riskPercent}%* (*$${riskUsd.toFixed(2)}*)`;
  }

  if (lower === '/active') {
    const trades = getActiveTrades();
    if (!trades.length) return '📭 දැනට Active හෝ Pending Trades කිසිවක් නැත.';
    const lines = await Promise.all(
      trades.map(async (t, i) => {
        const live = await getLivePrice(t.pair).catch(() => 0);
        const riskDist = Math.abs(t.entry - t.originalSl) || 1;
        const pnlR = live
          ? ((t.direction === 'LONG' ? live - t.entry : t.entry - live) / riskDist).toFixed(2)
          : 'N/A';
        return (
          `${i + 1}. *${t.pair}* (${t.direction}) — *[${t.status}]*\n` +
          `   • Entry: ${fmtPrice(t.entry)} | Live: ${live ? fmtPrice(live) : 'N/A'} (*${pnlR}R*)\n` +
          `   • SL: ${fmtPrice(t.sl)} | TP1: ${fmtPrice(t.tp1)} | TP2: ${fmtPrice(t.tp2)}`
        );
      })
    );
    return `📈 *Live Tracked Trades (${trades.length})*\n\n${lines.join('\n\n')}`;
  }

  if (lower === '/stats') {
    const journal = getJournal();
    const ks = getKillSwitchStatus();
    const cfg = getRiskConfig();
    const total = journal.length;
    const wins = journal.filter(t => t.outcome === 'WIN' || t.outcome === 'BREAKEVEN_WIN').length;
    const winRate = total ? ((wins / total) * 100).toFixed(1) : '0.0';
    const netR = journal.reduce((s, t) => s + (Number(t.realized_r) || 0), 0).toFixed(2);
    return (
      `📊 *SANJU Trading Performance*\n` +
      `• Total Closed Trades: *${total}*\n` +
      `• Win Rate: *${winRate}%* (${wins}/${total})\n` +
      `• All-Time Net R: *${netR}R*\n` +
      `• Today UTC Net R: *${ks.dailyNetR.toFixed(2)}R*\n` +
      `• Kill-Switch: *${ks.tripped ? 'TRIPPED 🛑' : 'SAFE ✅'}*\n` +
      `• News Lock: *${cfg.newslock ? 'ON 🔒' : 'OFF'}* | AutoScan: *${cfg.autoscan ? 'ON' : 'OFF'}*`
    );
  }

  if (lower === '/journal_ai') {
    const journal = getJournal();
    if (!journal.length) {
      return '📓 *Trade Journal හිස්ය.* AI විශ්ලේෂණය සඳහා අවම වශයෙන් closed trades 1ක්වත් අවශ්‍ය වේ.';
    }
    if (!aiAskFn) return '⚠️ AI Engine සම්බන්ධ වී නොමැත.';

    const prompt = `Analyze this crypto futures trade journal JSON and respond in clear, actionable Sinhala:
${JSON.stringify(journal.slice(0, 60))}

Required sections in Sinhala:
1. හොඳම සහ නරකම Trading Session (Asia / London / New_York) Win-Rates.
2. වැඩිම ලාභයක් ගෙන දුන් Setup + Order Flow Confluence එක.
3. නැවත නැවත සිදුවන වැරදි සහ ඊළඟ Trades 20 සඳහා දැඩිව පිළිපැදිය යුතු 1 විශේෂ නීතිය (1 Strict Rule Adjustment).`;

    const res = await aiAskFn({ prompt });
    return `🧠 *SANJU AI Trade Journal Diagnostics*\n\n${res.text}`;
  }

  return null;
}

export function initTradingPlugin({ sock, askAI, applyAutoBranding, sendText }) {
  sockInstance = sock;
  aiAskFn = askAI;
  if (applyAutoBranding) brandingFn = applyAutoBranding;
  if (sendText) sendFn = sendText;

  getRiskConfig();
  getActiveTrades();
  getJournal();

  if (autoScanTimer) clearInterval(autoScanTimer);
  if (lifecycleTimer) clearInterval(lifecycleTimer);

  autoScanTimer = setInterval(async () => {
    try {
      const cfg = getRiskConfig();
      if (cfg.autoscan) await runInstitutionalScan(false);
    } catch (err) {
      console.error('⚠️ AutoScan loop error:', err.message);
    }
  }, 15 * 60 * 1000);

  lifecycleTimer = setInterval(async () => {
    try {
      await checkActiveTradesLifecycle();
    } catch (err) {
      console.error('⚠️ Lifecycle loop error:', err.message);
    }
  }, 45 * 1000);

  console.log('📈 SANJU Trading Plugin Initialized (45s Lifecycle + 15m AutoScan)');
}
