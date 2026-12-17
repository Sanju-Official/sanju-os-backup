import axios from 'axios';
import fs from 'fs';
import path from 'path';

const RISK_CONFIG_FILE = path.resolve('./risk_config.json');
const ACTIVE_TRADES_FILE = path.resolve('./active_trades.json');
const TRADE_JOURNAL_FILE = path.resolve('./trade_journal.json');

const BYBIT_BASE = 'https://api.bybit.com/v5/market';
const BINANCE_BASE = 'https://fapi.binance.com';
const NEWS_CALENDAR_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

const MAX_CONCURRENT_TRADES = 2;
const MAX_SAFE_LEVERAGE = 5;

const EXCLUDED_BASE_ASSETS = new Set([
  'USDC', 'BUSD', 'TUSD', 'FDUSD', 'DAI', 'USDP', 'USDE', 'EUR', 'USTC', 'PYUSD', 'O',
  'SOXS', 'SOXL', 'SQQQ', 'TQQQ', 'SPCX', 'SPY', 'QQQ', 'IWM', 'GLD', 'SLV',
  'NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'GOOG', 'GOOGL', 'META', 'NFLX', 'COIN', 'MSTR'
]);

let sockGetter = null;
let configuredOwnerJid = null;
let aiHelper = null;

let autoScanTimer = null;
let lifecycleTimer = null;
let newsTimer = null;
let isScanning = false;

let btcRegimeCache = {
  state: 'UNKNOWN',
  bias: 'NEUTRAL',
  price: 0,
  ema20: 0,
  ema50: 0,
  updatedAt: null
};

let autoNewsState = {
  active: false,
  activeEvent: null,
  upcomingUsdHigh: [],
  lastChecked: null
};

function readJsonSafe(filePath, defaultVal) {
  try {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(defaultVal, null, 2));
      return JSON.parse(JSON.stringify(defaultVal));
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    return raw.trim() ? JSON.parse(raw) : JSON.parse(JSON.stringify(defaultVal));
  } catch (err) {
    console.error(`[TradingPlugin] JSON read error (${path.basename(filePath)}):`, err.message);
    return JSON.parse(JSON.stringify(defaultVal));
  }
}

function writeJsonSafe(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error(`[TradingPlugin] JSON write error (${path.basename(filePath)}):`, err.message);
  }
}

function getRiskConfig() {
  const defaults = {
    balance: 1000,
    riskPercent: 1.0,
    autoScan: false,
    newsLock: false,
    autoNewsLock: true,
    btcRegimeFilter: true,
    killSwitchLockedDate: null,
    killSwitchAlertedDate: null
  };
  return { ...defaults, ...readJsonSafe(RISK_CONFIG_FILE, defaults) };
}

function saveRiskConfig(cfg) { writeJsonSafe(RISK_CONFIG_FILE, cfg); }
function getActiveTrades() { return readJsonSafe(ACTIVE_TRADES_FILE, []); }
function saveActiveTrades(trades) { writeJsonSafe(ACTIVE_TRADES_FILE, trades); }
function getTradeJournal() { return readJsonSafe(TRADE_JOURNAL_FILE, []); }
function saveTradeJournal(journal) { writeJsonSafe(TRADE_JOURNAL_FILE, journal); }

function calcEMA(closes, period) {
  if (!closes || closes.length < period) return 0;
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < closes.length; i++) ema = closes[i] * k + ema * (1 - k);
  return ema;
}

function calcATR(candles, period = 14) {
  if (!candles || candles.length < period + 1) return 0;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  const recent = trs.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

function getUtcDateStr(d = new Date()) { return d.toISOString().split('T')[0]; }
function getTradingSession(d = new Date()) {
  const h = d.getUTCHours();
  if (h >= 0 && h < 8) return 'Asia';
  if (h >= 8 && h < 13) return 'London';
  if (h >= 13 && h < 22) return 'New_York';
  return 'Asia';
}

function formatPrice(p) {
  const num = Number(p);
  if (!num || isNaN(num)) return '0';
  if (num >= 1000) return num.toFixed(2);
  if (num >= 1) return num.toFixed(4);
  return num.toFixed(6);
}

function calculatePositionSizing(balance, riskPercent, entry, sl) {
  const safeBalance = Math.max(1, Number(balance) || 1000);
  const safeRiskPct = Math.max(0.1, Number(riskPercent) || 1.0);
  const riskAmount = safeBalance * (safeRiskPct / 100);
  const slDistancePercent = Math.abs(entry - sl) / entry;
  if (!slDistancePercent || slDistancePercent <= 0) {
    return { riskAmount, positionSizeUSD: 0, units: 0, requiredLeverage: 1, capped: false };
  }
  let positionSizeUSD = riskAmount / slDistancePercent;
  let requiredLeverage = Math.max(1, Math.ceil(positionSizeUSD / safeBalance));
  let capped = false;
  if (requiredLeverage > MAX_SAFE_LEVERAGE) {
    requiredLeverage = MAX_SAFE_LEVERAGE;
    positionSizeUSD = safeBalance * MAX_SAFE_LEVERAGE;
    capped = true;
  }
  return { riskAmount, positionSizeUSD, units: positionSizeUSD / entry, requiredLeverage, capped };
}

function getLiveSock() {
  try {
    const s = typeof sockGetter === 'function' ? sockGetter() : sockGetter;
    if (!s) return null;
    return s.sock ? s.sock : s;
  } catch (err) {
    console.error('[WA_ALERT_FAIL] getLiveSock error:', err.message);
    return null;
  }
}

function normalizeJid(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\s+/g, '').replace(/^\+/, '');
  if (!cleaned) return null;
  if (cleaned.includes('@')) return cleaned.replace(/:\d+@/, '@');
  return `${cleaned}@s.whatsapp.net`;
}

function resolveOwnerJid(sock) {
  const fromConfig = normalizeJid(configuredOwnerJid);
  if (fromConfig) return fromConfig;
  const fromUser = sock?.user?.id ? `${sock.user.id.split(':')[0]}@s.whatsapp.net` : null;
  return normalizeJid(fromUser);
}

async function notifyOwner(text) {
  try {
    const sock = getLiveSock();
    if (!sock || typeof sock.sendMessage !== 'function') {
      console.error('[WA_ALERT_FAIL] Active Baileys sock is unavailable.');
      return { ok: false, error: 'WhatsApp socket unavailable' };
    }
    const targetJid = resolveOwnerJid(sock);
    if (!targetJid) {
      console.error('[WA_ALERT_FAIL] Could not resolve valid ownerJid.');
      return { ok: false, error: 'Invalid ownerJid' };
    }
    await sock.sendMessage(targetJid, { text });
    console.log(`📤 [WA_ALERT_OK] Sent to ${targetJid}`);
    return { ok: true, targetJid };
  } catch (err) {
    console.error('[WA_ALERT_FAIL]', err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}

function isValidCryptoPerp(symbol) {
  if (!symbol || typeof symbol !== 'string') return false;
  if (!symbol.endsWith('USDT')) return false;
  if (symbol.includes('-') || symbol.includes('_')) return false;
  const base = symbol.slice(0, -4).toUpperCase();
  if (!base || base.length < 2) return false;
  if (EXCLUDED_BASE_ASSETS.has(base)) return false;
  if (/(UP|DOWN|BULL|BEAR|3L|3S|5L|5S)$/.test(base)) return false;
  return true;
}

async function fetchTopLiquidSymbols(limit = 25) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/tickers?category=linear`, { timeout: 10000 });
    const list = res.data?.result?.list || [];
    if (list.length > 0) {
      const filtered = list
        .filter(t => isValidCryptoPerp(t.symbol) && parseFloat(t.turnover24h || 0) >= 10000000 && parseFloat(t.lastPrice || 0) > 0)
        .sort((a, b) => parseFloat(b.turnover24h || 0) - parseFloat(a.turnover24h || 0))
        .slice(0, limit)
        .map(t => ({
          symbol: t.symbol,
          lastPrice: parseFloat(t.lastPrice),
          fundingRate: parseFloat(t.fundingRate || 0),
          turnover24h: parseFloat(t.turnover24h || 0),
          source: 'bybit'
        }));
      if (filtered.length > 0) return filtered;
    }
  } catch (err) {
    console.error('[TradingPlugin] Bybit tickers failed, trying Binance:', err.message);
  }

  try {
    const res = await axios.get(`${BINANCE_BASE}/fapi/v1/ticker/24hr`, { timeout: 10000 });
    const list = Array.isArray(res.data) ? res.data : [];
    return list
      .filter(t => isValidCryptoPerp(t.symbol) && parseFloat(t.quoteVolume || 0) >= 10000000 && parseFloat(t.lastPrice || 0) > 0)
      .sort((a, b) => parseFloat(b.quoteVolume || 0) - parseFloat(a.quoteVolume || 0))
      .slice(0, limit)
      .map(t => ({
        symbol: t.symbol,
        lastPrice: parseFloat(t.lastPrice),
        fundingRate: 0,
        turnover24h: parseFloat(t.quoteVolume || 0),
        source: 'binance'
      }));
  } catch (err) {
    console.error('[TradingPlugin] Binance tickers failed:', err.message);
    return [];
  }
}

async function fetchKlines(symbol, intervalBybit, intervalBinance, limit = 60) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/kline`, {
      params: { category: 'linear', symbol, interval: intervalBybit, limit },
      timeout: 8000
    });
    const list = res.data?.result?.list || [];
    if (list.length > 0) {
      return list.reverse().map(c => ({
        time: parseInt(c[0], 10),
        open: parseFloat(c[1]),
        high: parseFloat(c[2]),
        low: parseFloat(c[3]),
        close: parseFloat(c[4]),
        volume: parseFloat(c[5])
      }));
    }
  } catch (_) {}

  try {
    const res = await axios.get(`${BINANCE_BASE}/fapi/v1/klines`, {
      params: { symbol, interval: intervalBinance, limit },
      timeout: 8000
    });
    const list = Array.isArray(res.data) ? res.data : [];
    return list.map(c => ({
      time: parseInt(c[0], 10),
      open: parseFloat(c[1]),
      high: parseFloat(c[2]),
      low: parseFloat(c[3]),
      close: parseFloat(c[4]),
      volume: parseFloat(c[5])
    }));
  } catch (err) {
    console.error(`[TradingPlugin] Klines error (${symbol}):`, err.message);
    return [];
  }
}

async function fetchLivePrice(symbol) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/tickers`, {
      params: { category: 'linear', symbol },
      timeout: 6000
    });
    const p = parseFloat(res.data?.result?.list?.[0]?.lastPrice);
    if (!isNaN(p) && p > 0) return p;
  } catch (_) {}

  try {
    const res = await axios.get(`${BINANCE_BASE}/fapi/v1/ticker/price`, {
      params: { symbol },
      timeout: 6000
    });
    const p = parseFloat(res.data?.price);
    if (!isNaN(p) && p > 0) return p;
  } catch (_) {}

  return null;
}

async function fetchRecentCandleExtremes(symbol, sinceMs) {
  const klines = await fetchKlines(symbol, '5', '5m', 30);
  if (klines.length === 0) return null;
  const relevant = sinceMs ? klines.filter(k => k.time + 5 * 60000 >= sinceMs) : klines.slice(-3);
  const pool = relevant.length > 0 ? relevant : klines.slice(-2);
  let high = -Infinity, low = Infinity;
  for (const c of pool) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
  }
  return { high, low, lastClose: pool[pool.length - 1].close };
}

async function fetchOrderFlowData(symbol) {
  let oiChangePct = 0, cvdDelta = 0;
  try {
    const oiRes = await axios.get(`${BYBIT_BASE}/open-interest`, {
      params: { category: 'linear', symbol, intervalTime: '1h', limit: 6 },
      timeout: 7000
    });
    const oiList = oiRes.data?.result?.list || [];
    if (oiList.length >= 2) {
      const latestOi = parseFloat(oiList[0].openInterest), prevOi = parseFloat(oiList[1].openInterest);
      if (prevOi > 0) oiChangePct = ((latestOi - prevOi) / prevOi) * 100;
    }
    const trRes = await axios.get(`${BYBIT_BASE}/recent-trade`, {
      params: { category: 'linear', symbol, limit: 100 },
      timeout: 7000
    });
    for (const t of (trRes.data?.result?.list || [])) {
      const qty = parseFloat(t.size || 0) * parseFloat(t.price || 0);
      cvdDelta += t.side === 'Buy' ? qty : -qty;
    }
    return { oiChangePct, cvdDelta };
  } catch (_) {}

  try {
    const oiRes = await axios.get(`${BINANCE_BASE}/futures/data/openInterestHist`, {
      params: { symbol, period: '1h', limit: 6 },
      timeout: 7000
    });
    const oiList = Array.isArray(oiRes.data) ? oiRes.data : [];
    if (oiList.length >= 2) {
      const latestOi = parseFloat(oiList[oiList.length - 1].sumOpenInterest);
      const prevOi = parseFloat(oiList[oiList.length - 2].sumOpenInterest);
      if (prevOi > 0) oiChangePct = ((latestOi - prevOi) / prevOi) * 100;
    }
    const trRes = await axios.get(`${BINANCE_BASE}/fapi/v1/aggTrades`, {
      params: { symbol, limit: 100 },
      timeout: 7000
    });
    for (const t of (Array.isArray(trRes.data) ? trRes.data : [])) {
      const qty = parseFloat(t.q || 0) * parseFloat(t.p || 0);
      cvdDelta += t.m ? -qty : qty;
    }
  } catch (_) {}
  return { oiChangePct, cvdDelta };
}

async function updateBtcRegime() {
  try {
    const klines = await fetchKlines('BTCUSDT', '240', '4h', 60);
    if (klines.length < 52) return btcRegimeCache;
    const closes = klines.map(k => k.close);
    const price = closes[closes.length - 1];
    const ema20 = calcEMA(closes, 20), ema50 = calcEMA(closes, 50);
    const diffPct = Math.abs(ema20 - ema50) / ema50 * 100;
    let state = 'CHOPPY_RANGE', bias = 'NEUTRAL';
    if (diffPct >= 0.45) {
      if (price > ema20 && ema20 > ema50) { state = 'BULLISH_TREND'; bias = 'LONG_FAVORED'; }
      else if (price < ema20 && ema20 < ema50) { state = 'BEARISH_TREND'; bias = 'SHORT_FAVORED'; }
    }
    btcRegimeCache = { state, bias, price, ema20, ema50, updatedAt: new Date().toISOString() };
  } catch (err) {
    console.error('[TradingPlugin] BTC Regime update failed:', err.message);
  }
  return btcRegimeCache;
}

async function checkEconomicNews() {
  try {
    const res = await axios.get(NEWS_CALENDAR_URL, { timeout: 10000 });
    const events = Array.isArray(res.data) ? res.data : [];
    const now = Date.now();
    const usdHigh = events
      .filter(e => e.country === 'USD' && e.impact === 'High' && e.date)
      .map(e => ({ title: e.title, dateMs: new Date(e.date).getTime(), dateStr: e.date }))
      .filter(e => !isNaN(e.dateMs));

    let activeEvent = null;
    for (const ev of usdHigh) {
      const diffMins = (ev.dateMs - now) / 60000;
      if (Math.abs(diffMins) <= 30) { activeEvent = { ...ev, minutesDiff: Math.round(diffMins) }; break; }
    }
    autoNewsState = {
      active: Boolean(activeEvent),
      activeEvent,
      upcomingUsdHigh: usdHigh.filter(e => e.dateMs >= now - 30 * 60000).sort((a, b) => a.dateMs - b.dateMs).slice(0, 5),
      lastChecked: new Date().toISOString()
    };
  } catch (err) {
    console.error('[TradingPlugin] News calendar check failed:', err.message);
  }
  return autoNewsState;
}

function isNewsLocked(cfg) {
  if (cfg.newsLock) return { locked: true, reason: 'Manual News Lock ON (/newslock off to resume)' };
  if (cfg.autoNewsLock !== false && autoNewsState.active && autoNewsState.activeEvent) {
    return { locked: true, reason: `Auto News Lock: ${autoNewsState.activeEvent.title} (${autoNewsState.activeEvent.minutesDiff}m)` };
  }
  return { locked: false, reason: null };
}

function getKillSwitchStatus() {
  const journal = getTradeJournal();
  const today = getUtcDateStr();
  const todayTrades = journal.filter(t => (t.date || '').startsWith(today));
  let dailyNetR = 0, consecutiveLosses = 0;
  for (const t of todayTrades) {
    dailyNetR += parseFloat(t.realized_r || 0);
    if (t.outcome === 'LOSS') consecutiveLosses += 1;
    else if (t.outcome === 'WIN' || t.outcome === 'BREAKEVEN_WIN') consecutiveLosses = 0;
  }
  const locked = dailyNetR <= -2.0 || consecutiveLosses >= 2;
  return { locked, dailyNetR, consecutiveLosses, todayCount: todayTrades.length, utcDate: today };
}

async function enforceKillSwitchIfNeeded() {
  const ks = getKillSwitchStatus();
  if (!ks.locked) return ks;
  const cfg = getRiskConfig();
  const needsAlert = cfg.killSwitchAlertedDate !== ks.utcDate;
  if (cfg.autoScan || cfg.killSwitchLockedDate !== ks.utcDate) {
    cfg.autoScan = false;
    cfg.killSwitchLockedDate = ks.utcDate;
    saveRiskConfig(cfg);
    if (autoScanTimer) { clearInterval(autoScanTimer); autoScanTimer = null; }
  }
  if (needsAlert) {
    cfg.killSwitchAlertedDate = ks.utcDate;
    saveRiskConfig(cfg);
    await notifyOwner(
      `🛑 *DAILY KILL-SWITCH ACTIVATED* (${ks.dailyNetR.toFixed(2)}R / ${ks.consecutiveLosses} Consecutive Losses).\n` +
      `Auto-scanner paused until tomorrow (00:00 UTC).`
    );
  }
  return ks;
}

function getOverallStats() {
  const journal = getTradeJournal();
  const total = journal.length;
  const wins = journal.filter(t => t.outcome === 'WIN' || t.outcome === 'BREAKEVEN_WIN').length;
  const losses = journal.filter(t => t.outcome === 'LOSS').length;
  const netR = journal.reduce((sum, t) => sum + parseFloat(t.realized_r || 0), 0);
  const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
  return { total, wins, losses, netR, winRate };
}

function detect4HCrtSweep(klines4h) {
  if (!klines4h || klines4h.length < 4) return null;
  const pairs = [
    { prev: klines4h[klines4h.length - 3], curr: klines4h[klines4h.length - 2], label: 'Closed 4H' },
    { prev: klines4h[klines4h.length - 2], curr: klines4h[klines4h.length - 1], label: 'Live 4H' }
  ];
  for (const { prev, curr, label } of pairs) {
    if (curr.high > prev.high && curr.close < prev.high) {
      return { direction: 'SHORT', sweepHigh: curr.high, sweepLow: curr.low, setupLabel: `${label} CRT Bearish Sweep` };
    }
    if (curr.low < prev.low && curr.close > prev.low) {
      return { direction: 'LONG', sweepHigh: curr.high, sweepLow: curr.low, setupLabel: `${label} CRT Bullish Sweep` };
    }
  }
  return null;
}

function detectLtfSniperTrigger(klines15m, klines5m, direction) {
  if (!klines15m || klines15m.length < 20 || !klines5m || klines5m.length < 15) return null;
  const atr15m = calcATR(klines15m, 14);
  if (!atr15m || atr15m <= 0) return null;
  const candles = klines5m.slice(-20);
  const lastPrice = candles[candles.length - 1].close;

  if (direction === 'SHORT') {
    const swingLow = Math.min(...candles.slice(0, -3).map(c => c.low).slice(-8));
    if (!candles.slice(-4).some(c => c.close < swingLow)) return null;
    for (let i = candles.length - 1; i >= 2; i--) {
      const c1 = candles[i - 2], c3 = candles[i];
      if (c1.low > c3.high) {
        const fvgTop = c1.low, fvgBottom = c3.high;
        if (!candles.slice(i + 1).some(c => c.close > fvgTop) && lastPrice <= fvgTop * 1.01) {
          return {
            entry: (fvgTop + fvgBottom) / 2, fvgTop, fvgBottom,
            swingPoint: Math.max(...candles.slice(-12).map(c => c.high)),
            atr15m, entryCandleTime: c3.time,
            triggerLabel: '5m MSS + Unmitigated Bearish FVG'
          };
        }
      }
    }
  } else {
    const swingHigh = Math.max(...candles.slice(0, -3).map(c => c.high).slice(-8));
    if (!candles.slice(-4).some(c => c.close > swingHigh)) return null;
    for (let i = candles.length - 1; i >= 2; i--) {
      const c1 = candles[i - 2], c3 = candles[i];
      if (c1.high < c3.low) {
        const fvgBottom = c1.high, fvgTop = c3.low;
        if (!candles.slice(i + 1).some(c => c.close < fvgBottom) && lastPrice >= fvgBottom * 0.99) {
          return {
            entry: (fvgTop + fvgBottom) / 2, fvgTop, fvgBottom,
            swingPoint: Math.min(...candles.slice(-12).map(c => c.low)),
            atr15m, entryCandleTime: c3.time,
            triggerLabel: '5m MSS + Unmitigated Bullish FVG'
          };
        }
      }
    }
  }
  return null;
}

export async function runInstitutionalScan(manual = false) {
  if (isScanning) return { status: 'busy', message: '⏳ Scan එකක් දැනටමත් ක්‍රියාත්මක වෙමින් පවතී.' };
  isScanning = true;
  try {
    const ks = await enforceKillSwitchIfNeeded();
    if (ks.locked) {
      return {
        status: 'locked',
        message: `🛑 Daily Kill-Switch ACTIVE (${ks.dailyNetR.toFixed(2)}R / ${ks.consecutiveLosses} consecutive losses today). Scanning locked until 00:00 UTC.`
      };
    }
    const cfg = getRiskConfig();
    await checkEconomicNews();
    const newsLock = isNewsLocked(cfg);
    if (newsLock.locked) return { status: 'news_locked', message: `📰 *News Lock Active:* ${newsLock.reason}` };

    const activeTrades = getActiveTrades();
    if (activeTrades.length >= MAX_CONCURRENT_TRADES) {
      return { status: 'max_trades', message: `⚠️ Max concurrent active trades (${MAX_CONCURRENT_TRADES}) reached.` };
    }

    const btcRegime = await updateBtcRegime();
    const topCoins = await fetchTopLiquidSymbols(25);
    if (topCoins.length === 0) return { status: 'error', message: '⚠️ Bybit/Binance Futures API unavailable. Skipping cycle.' };

    const activeSymbols = new Set(activeTrades.map(t => t.pair));
    const signals = [];

    for (const coin of topCoins) {
      if (activeTrades.length >= MAX_CONCURRENT_TRADES) break;
      if (activeSymbols.has(coin.symbol)) continue;

      const klines4h = await fetchKlines(coin.symbol, '240', '4h', 10);
      const crt = detect4HCrtSweep(klines4h);
      if (!crt) continue;

      if (activeTrades.some(t => t.direction === crt.direction)) continue;

      if (cfg.btcRegimeFilter !== false) {
        if (btcRegime.state === 'BEARISH_TREND' && crt.direction === 'LONG') continue;
        if (btcRegime.state === 'BULLISH_TREND' && crt.direction === 'SHORT') continue;
      }

      const of = await fetchOrderFlowData(coin.symbol);
      const okOf = crt.direction === 'SHORT'
        ? (of.oiChangePct < 0 || of.cvdDelta < 0)
        : (of.oiChangePct < 0 || of.cvdDelta > 0);
      if (!okOf) continue;

      const [k15m, k5m] = await Promise.all([
        fetchKlines(coin.symbol, '15', '15m', 30),
        fetchKlines(coin.symbol, '5', '5m', 30)
      ]);
      const ltf = detectLtfSniperTrigger(k15m, k5m, crt.direction);
      if (!ltf) continue;

      const slBuffer = 0.5 * ltf.atr15m;
      const sl = crt.direction === 'SHORT'
        ? Math.max(crt.sweepHigh, ltf.swingPoint) + slBuffer
        : Math.min(crt.sweepLow, ltf.swingPoint) - slBuffer;
      const riskDist = Math.abs(ltf.entry - sl);
      if (riskDist <= 0) continue;

      const tp1 = crt.direction === 'SHORT' ? ltf.entry - riskDist * 1.5 : ltf.entry + riskDist * 1.5;
      const tp2 = crt.direction === 'SHORT' ? ltf.entry - riskDist * 2.5 : ltf.entry + riskDist * 2.5;
      const sizing = calculatePositionSizing(cfg.balance, cfg.riskPercent, ltf.entry, sl);

      const tradeObj = {
        trade_id: `TRD-${Date.now().toString().slice(-6)}`,
        pair: coin.symbol,
        direction: crt.direction,
        status: 'PENDING',
        entry: ltf.entry,
        fvgTop: ltf.fvgTop,
        fvgBottom: ltf.fvgBottom,
        sl,
        originalSl: sl,
        tp1,
        tp2,
        tp1Hit: false,
        planned_rr: 2.5,
        units: sizing.units,
        positionUsdt: sizing.positionSizeUSD,
        riskAmount: sizing.riskAmount,
        safeLeverage: sizing.requiredLeverage,
        leverageCapped: sizing.capped,
        htf_setup: crt.setupLabel,
        ltf_trigger: ltf.triggerLabel,
        orderflow_confluence: `OI ${of.oiChangePct.toFixed(2)}% | CVD $${Math.round(of.cvdDelta).toLocaleString()} | FR ${(coin.fundingRate * 100).toFixed(4)}%`,
        btc_regime: btcRegime.state,
        entryCandleTime: ltf.entryCandleTime || Date.now(),
        createdAt: new Date().toISOString()
      };

      activeTrades.push(tradeObj);
      activeSymbols.add(coin.symbol);
      signals.push(tradeObj);

      await notifyOwner(
        `🚨 *A+ INSTITUTIONAL SIGNAL*\n` +
        `💎 *Pair:* ${tradeObj.pair} (${tradeObj.direction})\n` +
        `🧭 *BTC Regime:* ${btcRegime.state}\n\n` +
        `📍 *Entry (FVG Mid):* \`${formatPrice(tradeObj.entry)}\`\n` +
        `🛡️ *Anti-Sweep SL:* \`${formatPrice(tradeObj.sl)}\`\n` +
        `🎯 *TP1 (1:1.5R):* \`${formatPrice(tradeObj.tp1)}\`\n` +
        `🏆 *TP2 (1:2.5R):* \`${formatPrice(tradeObj.tp2)}\`\n\n` +
        `💰 *Size:* ${sizing.units.toFixed(4)} units ($${sizing.positionSizeUSD.toFixed(2)})\n` +
        `⚖️ *Risk:* $${sizing.riskAmount.toFixed(2)} (${cfg.riskPercent}%) | *Lev:* ${sizing.requiredLeverage}x${sizing.capped ? ' (MAX CAP)' : ''}\n` +
        `📊 *HTF/LTF:* ${tradeObj.htf_setup} + ${tradeObj.ltf_trigger}\n` +
        `🌊 *Order Flow:* ${tradeObj.orderflow_confluence}`
      );
    }

    if (signals.length > 0) saveActiveTrades(activeTrades);
    return {
      status: 'ok',
      scanned: topCoins.length,
      signalsFound: signals.length,
      btcRegime: btcRegime.state,
      message: signals.length > 0
        ? `✅ Scan සම්පූර්ණයි! Top ${topCoins.length} Crypto Perps පරීක්ෂා කර A+ Signals *${signals.length}* ක් හමුවිය.`
        : `🔍 Top ${topCoins.length} Crypto Perps පරීක්ෂා කළා (BTC Regime: *${btcRegime.state}*). දැනට A+ Setup කිසිවක් නැත.`
    };
  } catch (err) {
    console.error('[TradingPlugin] Scan error:', err.message);
    return { status: 'error', message: `⚠️ Scan error: ${err.message}` };
  } finally {
    isScanning = false;
  }
}

async function checkActiveTradesLifecycle() {
  try {
    const activeTrades = getActiveTrades();
    if (activeTrades.length === 0) return;

    const remaining = [];
    const journal = getTradeJournal();
    let changed = false;

    for (const trade of activeTrades) {
      const livePrice = await fetchLivePrice(trade.pair);
      const sinceMs = trade.activatedAt ? new Date(trade.activatedAt).getTime() : new Date(trade.createdAt).getTime();
      const extremes = await fetchRecentCandleExtremes(trade.pair, sinceMs);
      if (!livePrice && !extremes) { remaining.push(trade); continue; }

      const currentPrice = livePrice || extremes.lastClose;
      const checkHigh = Math.max(currentPrice, extremes?.high ?? currentPrice);
      const checkLow = Math.min(currentPrice, extremes?.low ?? currentPrice);
      trade.lastPrice = currentPrice;
      const isLong = trade.direction === 'LONG';

      if (trade.status === 'PENDING') {
        const entered = isLong
          ? (checkLow <= trade.fvgTop && checkLow >= trade.fvgBottom * 0.995) || currentPrice <= trade.entry
          : (checkHigh >= trade.fvgBottom && checkHigh <= trade.fvgTop * 1.005) || currentPrice >= trade.entry;
        if (entered) {
          trade.status = 'ACTIVE';
          trade.activatedAt = new Date().toISOString();
          changed = true;
          await notifyOwner(`⚡ *TRADE ACTIVE:* ${trade.pair} (${trade.direction}) FVG Entry Zone එකට පැමිණියා (\`${formatPrice(currentPrice)}\`).`);
        }
        remaining.push(trade);
        continue;
      }

      const hitTp1 = !trade.tp1Hit && (isLong ? checkHigh >= trade.tp1 : checkLow <= trade.tp1);
      if (hitTp1) {
        trade.tp1Hit = true;
        trade.status = 'BREAKEVEN';
        trade.sl = trade.entry;
        changed = true;
        await notifyOwner(
          `🎯 *TP1 HIT (1:1.5R) — ${trade.pair}*\n` +
          `✅ 50% Profit close කරන්න!\n` +
          `🛡️ SL එක Entry (\`${formatPrice(trade.entry)}\`) වෙත Move කරන ලදී.`
        );
      }

      const hitTp2 = isLong ? checkHigh >= trade.tp2 : checkLow <= trade.tp2;
      const hitSl = isLong ? checkLow <= trade.sl : checkHigh >= trade.sl;

      if (hitTp2 || hitSl) {
        let outcome = 'LOSS', realizedR = -1.0;
        if (hitTp2) { outcome = 'WIN'; realizedR = 2.0; }
        else if (trade.tp1Hit) { outcome = 'BREAKEVEN_WIN'; realizedR = 0.75; }

        const now = new Date();
        journal.push({
          trade_id: trade.trade_id,
          date: now.toISOString(),
          session: getTradingSession(now),
          pair: trade.pair,
          direction: trade.direction,
          htf_setup: trade.htf_setup,
          ltf_trigger: trade.ltf_trigger,
          orderflow_confluence: trade.orderflow_confluence,
          planned_rr: trade.planned_rr,
          realized_r: realizedR,
          outcome
        });
        changed = true;

        const emoji = outcome === 'WIN' ? '🏆' : outcome === 'BREAKEVEN_WIN' ? '🛡️' : '❌';
        await notifyOwner(
          `${emoji} *TRADE CLOSED: ${trade.pair} (${outcome})*\n` +
          `📊 *Realized:* ${realizedR >= 0 ? '+' : ''}${realizedR.toFixed(2)}R\n` +
          `💵 *Ref Price:* \`${formatPrice(hitTp2 ? trade.tp2 : trade.sl)}\``
        );
      } else {
        remaining.push(trade);
      }
    }

    if (changed) {
      saveActiveTrades(remaining);
      saveTradeJournal(journal);
      await enforceKillSwitchIfNeeded();
    }
  } catch (err) {
    console.error('[TradingPlugin] Lifecycle loop error:', err.message);
  }
}

export function initTradingPlugin(sockOrOpts, owner, askAiFunc) {
  if (typeof sockOrOpts === 'function') {
    sockGetter = sockOrOpts;
    configuredOwnerJid = owner || null;
    aiHelper = askAiFunc || null;
  } else if (sockOrOpts && typeof sockOrOpts === 'object' && !sockOrOpts.sendMessage) {
    sockGetter = typeof sockOrOpts.getSock === 'function' ? sockOrOpts.getSock : () => sockOrOpts.sock;
    configuredOwnerJid = sockOrOpts.ownerJid || owner || null;
    aiHelper = sockOrOpts.askAI || sockOrOpts.askAi || askAiFunc || null;
  } else {
    sockGetter = () => sockOrOpts;
    configuredOwnerJid = owner || null;
    aiHelper = askAiFunc || null;
  }

  const cfg = getRiskConfig();
  if (lifecycleTimer) clearInterval(lifecycleTimer);
  lifecycleTimer = setInterval(checkActiveTradesLifecycle, 35000);

  if (newsTimer) clearInterval(newsTimer);
  newsTimer = setInterval(checkEconomicNews, 30 * 60000);
  checkEconomicNews().catch(() => {});
  updateBtcRegime().catch(() => {});

  const ks = getKillSwitchStatus();
  if (cfg.autoScan && !ks.locked) {
    if (autoScanTimer) clearInterval(autoScanTimer);
    autoScanTimer = setInterval(() => runInstitutionalScan(false), 15 * 60000);
  }
  console.log('✅ SANJU Trading Plugin v3 Initialized (Live getSock + Strict Crypto Perps + Wick Lifecycle + Kill-Switch)');
}

export async function getTradingDashboardData() {
  const cfg = getRiskConfig();
  const activeTrades = getActiveTrades();
  const journal = getTradeJournal();
  const stats = getOverallStats();
  const killSwitch = getKillSwitchStatus();
  const newsLock = isNewsLocked(cfg);
  if (!btcRegimeCache.updatedAt) await updateBtcRegime();
  if (!autoNewsState.lastChecked) await checkEconomicNews();

  return {
    riskConfig: cfg, stats, killSwitch, activeTrades,
    recentJournal: journal.slice(-15).reverse(),
    btcRegime: btcRegimeCache,
    newsStatus: {
      locked: newsLock.locked, reason: newsLock.reason,
      manualNewsLock: Boolean(cfg.newsLock),
      autoNewsLockEnabled: cfg.autoNewsLock !== false,
      upcomingUsdHigh: autoNewsState.upcomingUsdHigh
    },
    autoScanEnabled: Boolean(cfg.autoScan) && !killSwitch.locked,
    isScanning
  };
}

export async function executeTradingAction(action, payload = {}) {
  const cfg = getRiskConfig();
  if (action === 'test_alert') {
    const res = await notifyOwner(`✅ *SANJU TRADING TEST ALERT*\nWhatsApp alert delivery is WORKING!\nTime: ${new Date().toISOString()}`);
    return res.ok ? { status: 'ok', message: `✅ Test alert sent to ${res.targetJid}` } : { status: 'error', message: `❌ Alert failed: ${res.error}` };
  }
  if (action === 'scan') return await runInstitutionalScan(true);
  if (action === 'toggle_autoscan') {
    const ks = getKillSwitchStatus();
    if (!cfg.autoScan && ks.locked) return { status: 'locked', message: '🛑 Kill-Switch is locked for today (00:00 UTC reset).' };
    cfg.autoScan = !cfg.autoScan;
    saveRiskConfig(cfg);
    if (cfg.autoScan) {
      if (autoScanTimer) clearInterval(autoScanTimer);
      autoScanTimer = setInterval(() => runInstitutionalScan(false), 15 * 60000);
    } else if (autoScanTimer) { clearInterval(autoScanTimer); autoScanTimer = null; }
    return { status: 'ok', autoScan: cfg.autoScan };
  }
  if (action === 'toggle_newslock') {
    cfg.newsLock = !cfg.newsLock;
    saveRiskConfig(cfg);
    return { status: 'ok', newsLock: cfg.newsLock };
  }
  if (action === 'update_risk') {
    const bal = parseFloat(payload.balance), risk = parseFloat(payload.riskPercent);
    if (!isNaN(bal) && bal > 0) cfg.balance = bal;
    if (!isNaN(risk) && risk > 0 && risk <= 10) cfg.riskPercent = risk;
    saveRiskConfig(cfg);
    const warn = cfg.riskPercent > 2 ? ' ⚠️ Warning: Risk > 2% is aggressive!' : '';
    return { status: 'ok', riskConfig: cfg, message: `✅ Risk updated: $${cfg.balance} @ ${cfg.riskPercent}%${warn}` };
  }
  return { status: 'error', message: 'Unknown action' };
}

export async function getChartCandles(symbol = 'BTCUSDT', tf = '5m') {
  const map = { '5m': ['5', '5m', 120], '15m': ['15', '15m', 120], '4h': ['240', '4h', 80] };
  const [bybitTf, binanceTf, limit] = map[tf] || map['5m'];
  const klines = await fetchKlines(symbol.toUpperCase(), bybitTf, binanceTf, limit);
  const seen = new Set(), out = [];
  for (const k of klines) {
    const t = Math.floor(k.time / 1000);
    if (!seen.has(t)) { seen.add(t); out.push({ time: t, open: k.open, high: k.high, low: k.low, close: k.close }); }
  }
  return out.sort((a, b) => a.time - b.time);
}

export async function handleTradingCommand(arg1, arg2, arg3, arg4) {
  let useSock = null, senderJid = null, text = '', askAiFunc = aiHelper;
  if (typeof arg1 === 'string') { text = arg1; senderJid = arg2; }
  else { useSock = arg1; senderJid = arg2; text = arg3 || ''; askAiFunc = arg4 || aiHelper; }

  if (!text || !text.startsWith('/')) return null;
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase(), argCmd = parts[1]?.toLowerCase();
  const tradingCmds = ['/scan', '/autoscan', '/active', '/risk', '/stats', '/newslock', '/journal_ai', '/tradehelp', '/testalert'];
  if (!tradingCmds.includes(cmd)) return null;

  let finalReply = '';
  const reply = async (msg) => {
    finalReply = msg;
    if (useSock && senderJid) { try { await useSock.sendMessage(senderJid, { text: msg }); } catch (_) {} }
  };

  if (cmd === '/testalert') {
    const res = await notifyOwner(`✅ *SANJU /testalert OK*\nAutomatic WhatsApp alerts are active!\nTime: ${new Date().toISOString()}`);
    await reply(res.ok ? `✅ Test alert delivered to ${res.targetJid}` : `❌ Alert failed: ${res.error}`);
    return useSock ? true : finalReply;
  }
  if (cmd === '/tradehelp') {
    await reply(
      `📈 *SANJU INSTITUTIONAL TRADING COMMANDS*\n\n` +
      `• \`/scan\` — 4-Layer Scan\n` +
      `• \`/autoscan on\` | \`off\` — Auto-Scan (15m)\n` +
      `• \`/active\` — Active Trades & Live PnL\n` +
      `• \`/risk <balance> <risk%>\` — Capital & Risk %\n` +
      `• \`/stats\` — Win Rate, Net R, Kill-Switch\n` +
      `• \`/newslock on\` | \`off\` — News Lockout\n` +
      `• \`/journal_ai\` — AI Diagnostics (සිංහලෙන්)\n` +
      `• \`/testalert\` — Test WhatsApp Alert`
    );
    return useSock ? true : finalReply;
  }
  if (cmd === '/scan') {
    const sock = getLiveSock();
    if (sock && senderJid) { try { await sock.sendMessage(senderJid, { text: '🔍 *4-Layer Institutional Scan ආරම්භ කරන ලදී...*' }); } catch (_) {} }
    const res = await runInstitutionalScan(true);
    await reply(res.message);
    return useSock ? true : finalReply;
  }
  if (cmd === '/autoscan') {
    const cfg = getRiskConfig(), ks = getKillSwitchStatus();
    if (argCmd === 'on') {
      if (ks.locked) { await reply('🛑 Kill-Switch is locked for today (00:00 UTC reset).'); return useSock ? true : finalReply; }
      cfg.autoScan = true; saveRiskConfig(cfg);
      if (autoScanTimer) clearInterval(autoScanTimer);
      autoScanTimer = setInterval(() => runInstitutionalScan(false), 15 * 60000);
      await reply('✅ *Auto-Scan ON*');
    } else if (argCmd === 'off') {
      cfg.autoScan = false; saveRiskConfig(cfg);
      if (autoScanTimer) { clearInterval(autoScanTimer); autoScanTimer = null; }
      await reply('🛑 *Auto-Scan OFF*');
    } else await reply(`ℹ️ Auto-Scan: *${cfg.autoScan ? 'ON' : 'OFF'}*`);
    return useSock ? true : finalReply;
  }
  if (cmd === '/newslock') {
    const cfg = getRiskConfig();
    if (argCmd === 'on') { cfg.newsLock = true; saveRiskConfig(cfg); await reply('📰 *Manual News Lock ON*'); }
    else if (argCmd === 'off') { cfg.newsLock = false; saveRiskConfig(cfg); await reply('✅ *Manual News Lock OFF*'); }
    else { const nl = isNewsLocked(cfg); await reply(`📰 News Lock: *${nl.locked ? 'LOCKED' : 'OPEN'}*`); }
    return useSock ? true : finalReply;
  }
  if (cmd === '/risk') {
    const bal = parseFloat(parts[1]), risk = parseFloat(parts[2]), cfg = getRiskConfig();
    if (isNaN(bal) || isNaN(risk) || bal <= 0 || risk <= 0 || risk > 10) {
      await reply(`⚖️ Balance: $${cfg.balance} | Risk: ${cfg.riskPercent}%\nUsage: \`/risk 500 1\``);
      return useSock ? true : finalReply;
    }
    cfg.balance = bal; cfg.riskPercent = risk; saveRiskConfig(cfg);
    await reply(`✅ Risk updated: $${bal} @ ${risk}%${risk > 2 ? '\n⚠️ Warning: Risk > 2% is aggressive.' : ''}`);
    return useSock ? true : finalReply;
  }
  if (cmd === '/active') {
    const trades = getActiveTrades();
    if (trades.length === 0) { await reply('📭 දැනට Active Trades කිසිවක් නැත.'); return useSock ? true : finalReply; }
    let msg = `📊 *ACTIVE TRADES (${trades.length})*\n\n`;
    for (const t of trades) {
      const liveP = (await fetchLivePrice(t.pair)) || t.lastPrice || t.entry;
      const riskDist = Math.abs(t.entry - t.originalSl) || 1;
      const pnlR = t.direction === 'LONG' ? (liveP - t.entry) / riskDist : (t.entry - liveP) / riskDist;
      msg += `• *${t.pair}* (${t.direction}) — *${t.status}*\n  Entry: \`${formatPrice(t.entry)}\` | Live: \`${formatPrice(liveP)}\`\n  SL: \`${formatPrice(t.sl)}\` | TP2: \`${formatPrice(t.tp2)}\`\n  Live PnL: *${pnlR >= 0 ? '+' : ''}${pnlR.toFixed(2)}R*\n\n`;
    }
    await reply(msg.trim());
    return useSock ? true : finalReply;
  }
  if (cmd === '/stats') {
    const st = getOverallStats(), ks = getKillSwitchStatus(), cfg = getRiskConfig();
    await updateBtcRegime(); await checkEconomicNews();
    const nl = isNewsLocked(cfg);
    await reply(
      `📈 *SANJU TRADING STATS*\n\n` +
      `• *Total Trades:* ${st.total} (W: ${st.wins} | L: ${st.losses})\n` +
      `• *Win Rate:* ${st.winRate}%\n` +
      `• *Net Return:* ${st.netR >= 0 ? '+' : ''}${st.netR.toFixed(2)}R\n` +
      `• *Daily Kill-Switch:* ${ks.locked ? '🔴 LOCKED' : '🟢 SAFE'} (Today: ${ks.dailyNetR.toFixed(2)}R | Losses: ${ks.consecutiveLosses})\n` +
      `• *BTC 4H Regime:* ${btcRegimeCache.state} ($${btcRegimeCache.price.toFixed(0)})\n` +
      `• *News Lock:* ${nl.locked ? `🔴 ${nl.reason}` : '🟢 CLEAR'}\n` +
      `• *Auto-Scan:* ${cfg.autoScan && !ks.locked ? '🟢 ON' : '⚪ OFF'}`
    );
    return useSock ? true : finalReply;
  }
  if (cmd === '/journal_ai') {
    const journal = getTradeJournal();
    if (journal.length === 0) { await reply('📓 Closed Trades නැත.'); return useSock ? true : finalReply; }
    const aiFn = askAiFunc || aiHelper;
    if (!aiFn) { await reply('⚠️ AI Helper නැත.'); return useSock ? true : finalReply; }
    const prompt = `Analyze this crypto trading journal JSON and reply strictly in natural Sinhala:\n1. Best/worst session win-rates.\n2. Most profitable setup.\n3. Recurring mistakes & 1 strict rule.\n\n${JSON.stringify(journal.slice(-50))}`;
    try {
      const analysis = await aiFn(prompt);
      const out = typeof analysis === 'string' ? analysis : (analysis?.text || analysis?.reply || JSON.stringify(analysis));
      await reply(`🧠 *AI TRADE JOURNAL DIAGNOSTICS*\n\n${out}`);
    } catch (err) { await reply(`⚠️ AI Analysis error: ${err.message}`); }
    return useSock ? true : finalReply;
  }
  return null;
}
