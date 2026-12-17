import fs from "fs";
import path from "path";
import axios from "axios";

const DATA_DIR = process.cwd();
const RISK_FILE = path.join(DATA_DIR, "risk_config.json");
const ACTIVE_FILE = path.join(DATA_DIR, "active_trades.json");
const JOURNAL_FILE = path.join(DATA_DIR, "trade_journal.json");
const STATE_FILE = path.join(DATA_DIR, "trading_state.json");

const BYBIT_BASE = "https://api.bybit.com";
const BINANCE_BASE = "https://fapi.binance.com";

const MAX_CONCURRENT_TRADES = 2;
const MAX_SAFE_LEVERAGE = 5;
const MIN_TURNOVER_USD = 10_000_000;
const MONITOR_INTERVAL_MS = 35_000;
const SCAN_INTERVAL_MS = 5 * 60_000;

const BLOCKED_BASES = new Set([
  "SOXS","SOXL","SQQQ","TQQQ","SPCX","SPY","QQQ","O","AAPL","TSLA","NVDA","MSFT","AMZN","META","GOOG","GOOGL","AMD","PLTR","COIN","MSTR",
  "USDC","FDUSD","TUSD","BUSD","DAI","USDE","USDP","PYUSD","EUR","GBP","XAUT","PAXG","1000SHIB"
]);

let sockGetter = null;
let directSock = null;
let configuredOwnerJid = null;
let monitorTimer = null;
let scanTimer = null;
let isScanning = false;
let isMonitoring = false;

function readJson(file, fallback) {
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback; }
  catch { return fallback; }
}
function writeJson(file, data) {
  try { fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8"); }
  catch (err) { console.error("[TRADING_IO_WRITE]", path.basename(file), err.message); }
}
function getRiskConfig() {
  const cfg = readJson(RISK_FILE, { balance: 100, riskPercent: 1.0, maxLeverage: MAX_SAFE_LEVERAGE });
  return {
    balance: Number(cfg.balance) > 0 ? Number(cfg.balance) : 100,
    riskPercent: Number(cfg.riskPercent) > 0 ? Number(cfg.riskPercent) : 1.0,
    maxLeverage: Math.min(MAX_SAFE_LEVERAGE, Math.max(1, Number(cfg.maxLeverage) || MAX_SAFE_LEVERAGE)),
  };
}
function getState() {
  return readJson(STATE_FILE, {
    killSwitchAlertedDate: null, lastScanAt: null, lastScanSummary: "Not scanned yet",
    btcRegime: { state: "UNKNOWN", price: 0, change24h: 0 }, autoScan: true,
    dataSource: "NONE", topPairsCount: 0,
  });
}
function saveState(patch) {
  const next = { ...getState(), ...patch };
  writeJson(STATE_FILE, next);
  return next;
}
function utcDateKey(ts = Date.now()) { return new Date(ts).toISOString().slice(0, 10); }
function normalizeJid(raw) {
  if (!raw) return "";
  const str = String(raw).trim();
  if (str.endsWith("@lid")) return str;
  const digits = str.split("@")[0].split(":")[0].replace(/\D/g, "");
  return digits ? `${digits}@s.whatsapp.net` : "";
}
function getLiveSock() {
  try {
    if (typeof sockGetter === "function") {
      const live = sockGetter();
      if (live && typeof live.sendMessage === "function") return live;
    }
  } catch {}
  return directSock && typeof directSock.sendMessage === "function" ? directSock : null;
}

async function notifyOwner(text) {
  try {
    const s = getLiveSock();
    if (!s) {
      console.error("[WA_ALERT_FAIL] No live WhatsApp socket");
      return { ok: false, error: "No live WhatsApp socket" };
    }
    const cleanText = typeof text === "string" ? text.trim() : String(text?.text || "").trim();
    if (!cleanText) return { ok: false, error: "Empty alert text" };

    const candidates = [];
    for (const raw of [configuredOwnerJid, s.user?.id, s.user?.lid]) {
      const j = raw && String(raw).endsWith("@lid") ? raw : normalizeJid(raw);
      if (j && !candidates.includes(j)) candidates.push(j);
    }
    if (!candidates.length) {
      console.error("[WA_ALERT_FAIL] Unable to resolve ownerJid. sock.user =", s.user);
      return { ok: false, error: "ownerJid unresolved" };
    }
    let lastErr = null;
    for (const target of candidates) {
      try {
        await s.sendMessage(target, { text: cleanText });
        console.log("[WA_ALERT_OK]", target);
        return { ok: true, jid: target };
      } catch (err) {
        lastErr = err;
        console.error("[WA_ALERT_FAIL]", target, err?.message || err, err?.output?.statusCode || "");
      }
    }
    return { ok: false, error: lastErr?.message || "Send failed" };
  } catch (err) {
    console.error("[WA_ALERT_FAIL]", err?.message || err);
    return { ok: false, error: err?.message || "Unexpected error" };
  }
}

export function isValidCryptoPerp(symbol, turnover24h = 0) {
  if (!symbol || typeof symbol !== "string" || !symbol.endsWith("USDT")) return false;
  const base = symbol.slice(0, -4).toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(base) || BLOCKED_BASES.has(base)) return false;
  if (/(3L|3S|5L|5S|UP|DOWN|BULL|BEAR)$/.test(base)) return false;
  return Number(turnover24h) >= MIN_TURNOVER_USD;
}

export function calculatePositionSizing({ balance, riskPercent, maxLeverage = MAX_SAFE_LEVERAGE, entry, sl }) {
  const safeBal = Math.max(1, Number(balance) || 100);
  const safeRiskPct = Math.max(0.1, Number(riskPercent) || 1.0);
  const riskAmount = safeBal * (safeRiskPct / 100);
  const slDistancePercent = Math.abs(entry - sl) / entry;
  if (!Number.isFinite(slDistancePercent) || slDistancePercent <= 0.0005) return null;
  const rawPos = riskAmount / slDistancePercent;
  const maxNotional = safeBal * maxLeverage;
  const leverageCapped = rawPos > maxNotional;
  const positionSizeUSD = leverageCapped ? maxNotional : rawPos;
  const requiredLeverage = Math.max(1, Math.min(maxLeverage, Math.ceil(positionSizeUSD / safeBal)));
  return {
    riskAmount: Number((positionSizeUSD * slDistancePercent).toFixed(2)),
    slDistancePercent: Number((slDistancePercent * 100).toFixed(2)),
    positionSizeUSD: Number(positionSizeUSD.toFixed(2)),
    requiredLeverage,
    leverageCapped,
    highRiskWarning: safeRiskPct > 2.0,
  };
}

function fmtPrice(p) {
  const n = Number(p);
  if (!Number.isFinite(n)) return "0.00";
  return n >= 1000 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toFixed(6);
}

export function getDailyStats() {
  const journal = readJson(JOURNAL_FILE, []);
  const today = utcDateKey();
  const todayTrades = journal.filter((t) => (t.closedAt || t.date || "").startsWith(today));
  let netR = 0, consecutiveLosses = 0, wins = 0, losses = 0;
  for (const t of todayTrades) {
    const r = Number(t.realizedR ?? t.rResult ?? 0);
    netR += r;
    if (r > 0) { wins++; consecutiveLosses = 0; }
    else if (r < 0) { losses++; consecutiveLosses++; }
  }
  const locked = netR <= -2.0 || consecutiveLosses >= 2;
  return {
    date: today, count: todayTrades.length, wins, losses,
    netR: Number(netR.toFixed(2)), consecutiveLosses, locked,
    reason: netR <= -2.0 ? `Net R ${netR.toFixed(2)}R <= -2.0R` : consecutiveLosses >= 2 ? `${consecutiveLosses} consecutive losses` : "CLEAR",
  };
}

async function enforceKillSwitchIfNeeded() {
  const stats = getDailyStats();
  if (!stats.locked) return false;
  const st = getState();
  if (st.killSwitchAlertedDate !== stats.date) {
    saveState({ killSwitchAlertedDate: stats.date });
    await notifyOwner(`🛑 *DAILY KILL-SWITCH ACTIVATED*\nReason: ${stats.reason}\nToday (${stats.date} UTC): ${stats.netR}R | ${stats.wins}W/${stats.losses}L\nAuto-scanner paused until tomorrow 00:00 UTC.`);
  }
  return true;
}

async function fetchTopTickers() {
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/tickers?category=linear`, { timeout: 10000 });
    const list = (res.data?.result?.list || [])
      .filter((t) => isValidCryptoPerp(t.symbol, t.turnover24h))
      .map((t) => ({ symbol: t.symbol, price: Number(t.lastPrice), turnover24h: Number(t.turnover24h), change24h: Number(t.price24hPcnt || 0) * 100, fundingRate: Number(t.fundingRate || 0) * 100, source: "BYBIT" }))
      .filter((t) => Number.isFinite(t.price) && t.price > 0)
      .sort((a, b) => b.turnover24h - a.turnover24h).slice(0, 25);
    if (list.length >= 5) return list;
  } catch (err) { console.error("[BYBIT_TICKERS_FAIL]", err.message); }

  try {
    const res = await axios.get(`${BINANCE_BASE}/fapi/v1/ticker/24hr`, { timeout: 10000 });
    const list = (Array.isArray(res.data) ? res.data : [])
      .filter((t) => isValidCryptoPerp(t.symbol, t.quoteVolume))
      .map((t) => ({ symbol: t.symbol, price: Number(t.lastPrice), turnover24h: Number(t.quoteVolume), change24h: Number(t.priceChangePercent || 0), fundingRate: 0, source: "BINANCE" }))
      .filter((t) => Number.isFinite(t.price) && t.price > 0)
      .sort((a, b) => b.turnover24h - a.turnover24h).slice(0, 25);
    if (list.length >= 5) return list;
  } catch (err) { console.error("[BINANCE_TICKERS_FAIL]", err.message); }
  return [];
}

async function fetchKlines(symbol, interval = "5", limit = 120) {
  const bMap = { "5": "5m", "15": "15m", "240": "4h" };
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/kline`, { params: { category: "linear", symbol, interval, limit }, timeout: 8000 });
    const list = res.data?.result?.list || [];
    if (list.length) return list.map((k) => ({ time: Math.floor(Number(k[0]) / 1000), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) })).reverse();
  } catch {}
  try {
    const res = await axios.get(`${BINANCE_BASE}/fapi/v1/klines`, { params: { symbol, interval: bMap[interval] || "5m", limit }, timeout: 8000 });
    return (Array.isArray(res.data) ? res.data : []).map((k) => ({ time: Math.floor(Number(k[0]) / 1000), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: Number(k[5]) }));
  } catch { return []; }
}

async function fetchRecentTradesCVD(symbol) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/recent-trade`, { params: { category: "linear", symbol, limit: 200 }, timeout: 7000 });
    let cvd = 0;
    for (const tr of res.data?.result?.list || []) cvd += tr.side === "Buy" ? Number(tr.price) * Number(tr.size) : -(Number(tr.price) * Number(tr.size));
    return Number(cvd.toFixed(0));
  } catch { return 0; }
}

async function fetchOpenInterestDelta(symbol) {
  try {
    const res = await axios.get(`${BYBIT_BASE}/v5/market/open-interest`, { params: { category: "linear", symbol, intervalTime: "5min", limit: 3 }, timeout: 7000 });
    const list = res.data?.result?.list || [];
    if (list.length >= 2 && Number(list[1].openInterest) > 0) {
      return Number((((Number(list[0].openInterest) - Number(list[1].openInterest)) / Number(list[1].openInterest)) * 100).toFixed(2));
    }
  } catch {}
  return 0;
}

function detect4HCRT(c4h) {
  if (c4h.length < 4) return null;
  const prev = c4h[c4h.length - 3], swept = c4h[c4h.length - 2];
  if (swept.high > prev.high && swept.close < prev.high) return { direction: "SHORT", reason: `Closed 4H CRT Bearish Sweep (${fmtPrice(prev.high)})` };
  if (swept.low < prev.low && swept.close > prev.low) return { direction: "LONG", reason: `Closed 4H CRT Bullish Sweep (${fmtPrice(prev.low)})` };
  return null;
}

function detect5mSniperFVG(c5m, direction) {
  if (c5m.length < 15) return null;
  for (let i = c5m.length - 2; i >= c5m.length - 12; i--) {
    const c1 = c5m[i - 2], c2 = c5m[i - 1], c3 = c5m[i];
    if (!c1 || !c2 || !c3) continue;
    if (direction === "SHORT" && c3.high < c1.low && c2.close < c2.open) {
      const entry = c3.high, sl = Math.max(c1.high, c2.high) * 1.0015, risk = sl - entry;
      if (risk > 0 && risk / entry <= 0.03) return { entry: +entry.toFixed(6), sl: +sl.toFixed(6), tp1: +(entry - risk * 1.5).toFixed(6), tp2: +(entry - risk * 2.5).toFixed(6), entryCandleTime: c3.time, reason: "5m MSS + Unmitigated Bearish FVG" };
    }
    if (direction === "LONG" && c3.low > c1.high && c2.close > c2.open) {
      const entry = c3.low, sl = Math.min(c1.low, c2.low) * 0.9985, risk = entry - sl;
      if (risk > 0 && risk / entry <= 0.03) return { entry: +entry.toFixed(6), sl: +sl.toFixed(6), tp1: +(entry + risk * 1.5).toFixed(6), tp2: +(entry + risk * 2.5).toFixed(6), entryCandleTime: c3.time, reason: "5m MSS + Unmitigated Bullish FVG" };
    }
  }
  return null;
}

export async function runMarketScan(manual = false) {
  if (isScanning) return { ok: false, message: "Scan already running" };
  isScanning = true;
  try {
    const locked = await enforceKillSwitchIfNeeded();
    const tickers = await fetchTopTickers();
    if (!tickers.length) {
      saveState({ lastScanAt: new Date().toISOString(), lastScanSummary: "Market API failed (skipped)", dataSource: "ERROR" });
      return { ok: false, message: "Live market APIs unavailable" };
    }
    const btc = tickers.find((t) => t.symbol === "BTCUSDT");
    if (btc) saveState({ btcRegime: { state: btc.change24h >= 1 ? "BULLISH" : btc.change24h <= -1 ? "BEARISH" : "RANGE", price: btc.price, change24h: +btc.change24h.toFixed(2) } });
    saveState({ lastScanAt: new Date().toISOString(), dataSource: tickers[0].source, topPairsCount: tickers.length });

    if (locked) {
      saveState({ lastScanSummary: "LOCKED by Daily Kill-Switch" });
      return { ok: false, message: "Daily Kill-Switch LOCKED — no new trades opened" };
    }
    const active = readJson(ACTIVE_FILE, []);
    if (active.length >= MAX_CONCURRENT_TRADES) {
      saveState({ lastScanSummary: `Max trades active (${active.length}/${MAX_CONCURRENT_TRADES})` });
      return { ok: true, message: `Max concurrent trades active (${active.length}/${MAX_CONCURRENT_TRADES})` };
    }
    const riskCfg = getRiskConfig();
    let opened = 0;
    for (const tk of tickers.slice(0, 15)) {
      if (active.length >= MAX_CONCURRENT_TRADES) break;
      if (active.some((a) => a.symbol === tk.symbol)) continue;
      const crt = detect4HCRT(await fetchKlines(tk.symbol, "240", 10));
      if (!crt || active.some((a) => a.direction === crt.direction)) continue;
      const sniper = detect5mSniperFVG(await fetchKlines(tk.symbol, "5", 30), crt.direction);
      if (!sniper) continue;
      const sizing = calculatePositionSizing({ balance: riskCfg.balance, riskPercent: riskCfg.riskPercent, maxLeverage: riskCfg.maxLeverage, entry: sniper.entry, sl: sniper.sl });
      if (!sizing) continue;
      const oi = await fetchOpenInterestDelta(tk.symbol);
      const cvd = await fetchRecentTradesCVD(tk.symbol);
      const inZone = crt.direction === "SHORT" ? tk.price >= sniper.entry : tk.price <= sniper.entry;
      const trade = {
        id: `${tk.symbol}-${Date.now()}`, symbol: tk.symbol, direction: crt.direction,
        status: inZone ? "ACTIVE" : "PENDING", entry: sniper.entry, sl: sniper.sl, activeSL: sniper.sl,
        tp1: sniper.tp1, tp2: sniper.tp2, entryCandleTime: sniper.entryCandleTime, openedAt: new Date().toISOString(),
        crtReason: crt.reason, ofReason: `OI ${oi >= 0 ? "+" : ""}${oi}% | CVD $${cvd} | FR ${tk.fundingRate.toFixed(4)}%`,
        ltfReason: sniper.reason, ...sizing, source: tk.source,
      };
      active.push(trade);
      writeJson(ACTIVE_FILE, active);
      opened++;
      await notifyOwner(`🚨 *A+ ${trade.direction}: ${trade.symbol}* (${trade.status})\nEntry: ${fmtPrice(trade.entry)} | SL: ${fmtPrice(trade.sl)}\nTP1: ${fmtPrice(trade.tp1)} | TP2: ${fmtPrice(trade.tp2)}\nSize: $${trade.positionSizeUSD} (${trade.requiredLeverage}x${trade.leverageCapped ? " MAX" : ""})\n1. ${trade.crtReason}\n2. ${trade.ofReason}\n3. ${trade.ltfReason}`);
    }
    const msg = opened ? `Opened ${opened} new A+ signal(s)` : `Scanned ${tickers.length} pairs (${tickers[0].source}) — no A+ setup`;
    saveState({ lastScanSummary: msg });
    return { ok: true, message: msg, opened };
  } catch (err) {
    console.error("[SCAN_ERROR]", err.message);
    return { ok: false, message: err.message };
  } finally { isScanning = false; }
}

export async function monitorActiveTrades() {
  if (isMonitoring) return;
  isMonitoring = true;
  try {
    const active = readJson(ACTIVE_FILE, []);
    if (!active.length) return;
    const journal = readJson(JOURNAL_FILE, []), remaining = [];
    for (const tr of active) {
      const candles = await fetchKlines(tr.symbol, "5", 3);
      if (!candles.length) { remaining.push(tr); continue; }
      const last = candles[candles.length - 1], prev = candles[candles.length - 2] || last;
      const high = Math.max(last.high, prev.high), low = Math.min(last.low, prev.low);
      let closed = null;
      if (tr.direction === "SHORT") {
        if (tr.status === "PENDING" && high >= tr.entry) { tr.status = "ACTIVE"; await notifyOwner(`⚡ *ACTIVE: ${tr.symbol} (SHORT)* @ ${fmtPrice(last.close)}`); }
        if (tr.status === "ACTIVE" || tr.status === "BREAKEVEN") {
          if (low <= tr.tp2) closed = { outcome: "WIN", realizedR: 2.0, exitPrice: tr.tp2 };
          else if (tr.status === "ACTIVE" && high >= tr.sl) closed = { outcome: "LOSS", realizedR: -1.0, exitPrice: tr.sl };
          else if (tr.status === "ACTIVE" && low <= tr.tp1) { tr.status = "BREAKEVEN"; tr.activeSL = tr.entry; await notifyOwner(`🎯 *TP1 HIT: ${tr.symbol} (SHORT)* — Close 50%, move SL to Entry ${fmtPrice(tr.entry)}`); }
          else if (tr.status === "BREAKEVEN" && high >= tr.entry) closed = { outcome: "BREAKEVEN_WIN", realizedR: 0.75, exitPrice: tr.entry };
        }
      } else {
        if (tr.status === "PENDING" && low <= tr.entry) { tr.status = "ACTIVE"; await notifyOwner(`⚡ *ACTIVE: ${tr.symbol} (LONG)* @ ${fmtPrice(last.close)}`); }
        if (tr.status === "ACTIVE" || tr.status === "BREAKEVEN") {
          if (high >= tr.tp2) closed = { outcome: "WIN", realizedR: 2.0, exitPrice: tr.tp2 };
          else if (tr.status === "ACTIVE" && low <= tr.sl) closed = { outcome: "LOSS", realizedR: -1.0, exitPrice: tr.sl };
          else if (tr.status === "ACTIVE" && high >= tr.tp1) { tr.status = "BREAKEVEN"; tr.activeSL = tr.entry; await notifyOwner(`🎯 *TP1 HIT: ${tr.symbol} (LONG)* — Close 50%, move SL to Entry ${fmtPrice(tr.entry)}`); }
          else if (tr.status === "BREAKEVEN" && low <= tr.entry) closed = { outcome: "BREAKEVEN_WIN", realizedR: 0.75, exitPrice: tr.entry };
        }
      }
      if (closed) {
        journal.unshift({ ...tr, status: "CLOSED", ...closed, closedAt: new Date().toISOString() });
        await notifyOwner(`${closed.realizedR > 0 ? "🏆" : "🛑"} *CLOSED: ${tr.symbol} (${tr.direction})* — ${closed.outcome} (${closed.realizedR > 0 ? "+" : ""}${closed.realizedR}R)`);
      } else { tr.lastPrice = last.close; remaining.push(tr); }
    }
    writeJson(ACTIVE_FILE, remaining);
    writeJson(JOURNAL_FILE, journal.slice(0, 100));
    await enforceKillSwitchIfNeeded();
  } finally { isMonitoring = false; }
}

export function getDashboardData() {
  return { state: getState(), riskConfig: getRiskConfig(), dailyStats: getDailyStats(), activeTrades: readJson(ACTIVE_FILE, []), journal: readJson(JOURNAL_FILE, []).slice(0, 25), now: new Date().toISOString() };
}
export async function getChartCandles(symbol = "BTCUSDT", tf = "5") {
  const interval = ["5", "15", "240"].includes(String(tf)) ? String(tf) : "5";
  const candles = await fetchKlines(symbol.toUpperCase(), interval, 120);
  const trade = readJson(ACTIVE_FILE, []).find((t) => t.symbol === symbol.toUpperCase()) || null;
  return { symbol: symbol.toUpperCase(), tf: interval, candles, trade };
}
export async function handleDashboardAction(body = {}) {
  if (body.action === "test_alert") return await notifyOwner(`✅ *SANJU TRADING TEST ALERT*\nWhatsApp alert delivery is WORKING!\nUTC: ${new Date().toISOString()}`);
  if (body.action === "scan_now") return await runMarketScan(true);
  if (body.action === "update_risk") {
    const balance = Math.max(10, Number(body.balance) || 100);
    const riskPercent = Math.max(0.1, Number(body.riskPercent) || 1.0);
    const maxLeverage = Math.min(MAX_SAFE_LEVERAGE, Math.max(1, Number(body.maxLeverage) || MAX_SAFE_LEVERAGE));
    writeJson(RISK_FILE, { balance, riskPercent, maxLeverage });
    return { ok: true, riskConfig: { balance, riskPercent, maxLeverage }, warning: riskPercent > 2 ? "Risk > 2% is aggressive. Recommended: 1.0%." : null };
  }
  if (body.action === "clear_bad") {
    const active = readJson(ACTIVE_FILE, []);
    const clean = active.filter((t) => isValidCryptoPerp(t.symbol, MIN_TURNOVER_USD));
    writeJson(ACTIVE_FILE, clean);
    return { ok: true, removed: active.length - clean.length };
  }
  return { ok: false, error: "Unknown action" };
}
export function initTradingPlugin(opts = {}) {
  if (typeof opts.getSock === "function") sockGetter = opts.getSock;
  if (opts.sock) directSock = opts.sock;
  if (opts.ownerJid || opts.owner) configuredOwnerJid = opts.ownerJid || opts.owner;
  if (monitorTimer) clearInterval(monitorTimer);
  if (scanTimer) clearInterval(scanTimer);
  monitorTimer = setInterval(() => monitorActiveTrades().catch((e) => console.error("[MONITOR_TICK]", e.message)), MONITOR_INTERVAL_MS);
  scanTimer = setInterval(() => { if (getState().autoScan) runMarketScan(false).catch((e) => console.error("[SCAN_TICK]", e.message)); }, SCAN_INTERVAL_MS);
  console.log("✅ SANJU Trading Plugin v4 (Clean Rebuild) Initialized");
  enforceKillSwitchIfNeeded().catch(() => {});
  setTimeout(() => runMarketScan(false).catch((e) => console.error("[INIT_SCAN]", e.message)), 8000);
}
export async function handleTradingCommand(arg1, arg2, arg3) {
  let text = typeof arg1 === "string" ? arg1.trim() : typeof arg3 === "string" ? arg3.trim() : "";
  if (arg1?.sendMessage) directSock = arg1;
  if (!text) return null;
  const lower = text.toLowerCase();
  if (lower === "/testalert") {
    const res = await notifyOwner(`✅ *SANJU TRADING TEST ALERT*\nWhatsApp delivery WORKING!\nUTC: ${new Date().toISOString()}`);
    return res.ok ? `✅ Test alert sent to ${res.jid}` : `❌ Alert failed: ${res.error}`;
  }
  if (lower === "/scan") { const res = await runMarketScan(true); return `🔍 ${res.message}`; }
  if (lower === "/stats") {
    const d = getDashboardData();
    return `📊 *SANJU TRADING STATS*\nKill-Switch: ${d.dailyStats.locked ? `🔴 LOCKED (${d.dailyStats.reason})` : "🟢 CLEAR"}\nToday UTC: ${d.dailyStats.netR}R | ${d.dailyStats.wins}W/${d.dailyStats.losses}L\nBTC: ${d.state.btcRegime.state} ($${d.state.btcRegime.price})\nFeed: ${d.state.dataSource} (${d.state.topPairsCount} pairs)\nActive: ${d.activeTrades.length}/${MAX_CONCURRENT_TRADES}\nRisk: $${d.riskConfig.balance} @ ${d.riskConfig.riskPercent}%`;
  }
  if (lower.startsWith("/risk")) {
    const p = text.split(/\s+/);
    if (p.length >= 3) {
      const r = await handleDashboardAction({ action: "update_risk", balance: +p[1], riskPercent: +p[2] });
      return `⚖️ Risk updated: $${r.riskConfig.balance} @ ${r.riskConfig.riskPercent}%${r.warning ? "\n⚠️ " + r.warning : ""}`;
    }
    const c = getRiskConfig();
    return `⚖️ Risk: $${c.balance} @ ${c.riskPercent}% (max ${c.maxLeverage}x)`;
  }
  if (lower === "/clearbad") {
    const r = await handleDashboardAction({ action: "clear_bad" });
    return `🧹 Removed ${r.removed} invalid symbol(s).`;
  }
  return null;
}
