import http from 'http';
import fs from 'fs';
import path from 'path';
import { getTradingDashboardData, executeTradingAction } from './tradingPlugin.js';

const PORT = parseInt(process.env.WEB_PORT || '8080', 10);

function readJson(file, fallback) {
  try {
    const p = path.resolve(file);
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 15 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
<title>SANJU OS v2 — Control Center</title>
<style>
  :root {
    --bg: #0b0f17; --card: #131a26; --border: #232e42;
    --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8;
    --green: #22c55e; --red: #ef4444; --amber: #f59e0b;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { background: var(--bg); color: var(--text); min-height: 100vh; display: flex; flex-direction: column; }
  header { background: var(--card); border-bottom: 1px solid var(--border); padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; position: sticky; top: 0; z-index: 20; }
  .brand { font-weight: 700; font-size: 16px; color: var(--accent); display: flex; align-items: center; gap: 8px; }
  .tabs { display: flex; gap: 6px; padding: 10px 12px; background: var(--card); border-bottom: 1px solid var(--border); overflow-x: auto; }
  .tab-btn { background: #1e293b; color: var(--muted); border: 1px solid var(--border); padding: 8px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: 0.2s; }
  .tab-btn.active { background: var(--accent); color: #09111e; border-color: var(--accent); }
  main { flex: 1; padding: 14px; max-width: 960px; width: 100%; margin: 0 auto; }
  .panel { display: none; flex-direction: column; gap: 14px; }
  .panel.active { display: flex; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px; }
  .card h3 { font-size: 14px; color: var(--accent); margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .stat-box { background: #0f1623; border: 1px solid var(--border); border-radius: 10px; padding: 10px; }
  .stat-label { font-size: 11px; color: var(--muted); }
  .stat-val { font-size: 18px; font-weight: 700; margin-top: 4px; }
  .btn { background: var(--accent); color: #09111e; border: none; padding: 9px 14px; border-radius: 9px; font-weight: 700; font-size: 13px; cursor: pointer; }
  .btn-sec { background: #1e293b; color: var(--text); border: 1px solid var(--border); }
  .btn-green { background: var(--green); color: #052e16; }
  input, select { width: 100%; background: #0f1623; border: 1px solid var(--border); color: var(--text); padding: 10px; border-radius: 9px; font-size: 13px; outline: none; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .chat-box { height: 52vh; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 10px; background: #0f1623; border-radius: 10px; border: 1px solid var(--border); }
  .msg { max-width: 85%; padding: 10px 12px; border-radius: 12px; font-size: 13.5px; line-height: 1.45; white-space: pre-wrap; }
  .msg.user { align-self: flex-end; background: #1d4ed8; color: #fff; }
  .msg.bot { align-self: flex-start; background: #1e293b; color: var(--text); border: 1px solid var(--border); }
  .badge { padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .b-green { background: rgba(34,197,94,0.18); color: var(--green); }
  .b-red { background: rgba(239,68,68,0.18); color: var(--red); }
  .b-amber { background: rgba(245,158,11,0.18); color: var(--amber); }
  .list-item { background: #0f1623; border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-bottom: 8px; font-size: 13px; }
  .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.75); z-index: 50; justify-content: center; align-items: center; padding: 16px; }
  .modal.open { display: flex; }
</style>
</head>
<body>
<header>
  <div class="brand">⚡ SANJU OS <span class="badge b-green">ONLINE</span></div>
  <button class="btn btn-sec" onclick="openSettings()">⚙️ Keys & Settings</button>
</header>

<div class="tabs">
  <button class="tab-btn active" onclick="switchTab('chat', this)">💬 AI Chat</button>
  <button class="tab-btn" onclick="switchTab('media', this)">🎬 Media Studio</button>
  <button class="tab-btn" onclick="switchTab('tools', this)">📞 Caller & NVQ</button>
  <button class="tab-btn" onclick="switchTab('store', this)">🛒 Store & Orders</button>
  <button class="tab-btn" onclick="switchTab('trading', this)">📈 Trading</button>
</div>

<main>
  <section id="tab-chat" class="panel active">
    <div class="card">
      <h3>SANJU AI Assistant
        <label style="font-size:12px; color:var(--muted); display:flex; align-items:center; gap:5px;">
          <input type="checkbox" id="deepMode" style="width:auto;"> 15-Point Deep Mode
        </label>
      </h3>
      <div class="chat-box" id="chatBox"></div>
      <div style="margin-top:10px; display:flex; flex-direction:column; gap:8px;">
        <div class="row">
          <input type="file" id="imgInput" accept="image/*" style="max-width:220px;" onchange="handleImgSelect(event)">
          <span id="imgStatus" style="font-size:12px; color:var(--muted);"></span>
        </div>
        <div class="row">
          <input type="text" id="chatInput" placeholder="Ask anything in Sinhala or English... (Ctrl+V image supported)" onkeydown="if(event.key==='Enter')sendChat()">
          <button class="btn" onclick="sendChat()">Send</button>
        </div>
      </div>
    </div>
  </section>

  <section id="tab-media" class="panel">
    <div class="card">
      <h3>🎬 Media Studio (YouTube / TikTok / FB / Song)</h3>
      <div class="row" style="margin-bottom:10px;">
        <input type="text" id="mediaQuery" placeholder="Paste video URL or YouTube song name...">
      </div>
      <div class="row">
        <select id="mediaType" style="max-width:180px;">
          <option value="video">🎬 Video (HD)</option>
          <option value="song">🎵 Audio (MP3)</option>
        </select>
        <button class="btn" onclick="requestMedia()">Send to My WhatsApp</button>
      </div>
      <p id="mediaStatus" style="margin-top:10px; font-size:13px; color:var(--muted);"></p>
    </div>
  </section>

  <section id="tab-tools" class="panel">
    <div class="card">
      <h3>📞 Caller ID Lookup</h3>
      <div class="row">
        <input type="text" id="tcNumber" placeholder="Enter phone number (e.g. 0771234567)">
        <button class="btn" onclick="lookupCaller()">Check</button>
      </div>
      <div id="tcResult" style="margin-top:10px; font-size:13px;"></div>
    </div>
    <div class="card">
      <h3>🚗 Automotive / EV NVQ Progress</h3>
      <div id="nvqBox" style="font-size:13px; color:var(--muted);">Loading...</div>
    </div>
  </section>

  <section id="tab-store" class="panel">
    <div class="card">
      <h3>🛒 Store Catalog</h3>
      <div id="catalogBox">Loading...</div>
    </div>
    <div class="card">
      <h3>📦 Recent Customer Orders</h3>
      <div id="ordersBox">Loading...</div>
    </div>
  </section>

  <section id="tab-trading" class="panel">
    <div class="card">
      <h3>🧭 Market Regime & News Lock
        <button class="btn btn-sec" onclick="loadTradingData()">🔄 Refresh</button>
      </h3>
      <div class="grid-2">
        <div class="stat-box"><div class="stat-label">BTC 4H Regime</div><div class="stat-val" id="tBtcRegime">--</div></div>
        <div class="stat-box"><div class="stat-label">News Lock</div><div class="stat-val" id="tNewsLock">--</div></div>
        <div class="stat-box"><div class="stat-label">Win Rate / Net R</div><div class="stat-val" id="tStats">--</div></div>
        <div class="stat-box"><div class="stat-label">Kill-Switch</div><div class="stat-val" id="tKillSwitch">--</div></div>
      </div>
      <div class="row" style="margin-top:12px;">
        <button class="btn" onclick="tradingAction('scan')">🔍 Scan Now</button>
        <button class="btn btn-sec" id="btnAutoScan" onclick="tradingAction('toggle_autoscan')">Auto-Scan: --</button>
        <button class="btn btn-sec" id="btnNewsLock" onclick="tradingAction('toggle_newslock')">Manual NewsLock: --</button>
      </div>
      <p id="tradingActionMsg" style="margin-top:8px; font-size:12.5px; color:var(--accent);"></p>
    </div>

    <div class="card">
      <h3>⚖️ Risk & Capital Config</h3>
      <div class="row">
        <input type="number" id="riskBal" placeholder="Balance ($)" style="max-width:140px;">
        <input type="number" id="riskPct" step="0.1" placeholder="Risk %" style="max-width:120px;">
        <button class="btn btn-green" onclick="saveRiskCfg()">Update Risk</button>
      </div>
    </div>

    <div class="card">
      <h3>⚡ Active & Pending Trades</h3>
      <div id="activeTradesBox">No active trades.</div>
    </div>

    <div class="card">
      <h3>📰 Upcoming High-Impact USD News</h3>
      <div id="upcomingNewsBox">Checking calendar...</div>
    </div>

    <div class="card">
      <h3>📓 Recent Trade Journal</h3>
      <div id="journalBox">No closed trades yet.</div>
    </div>
  </section>
</main>

<div class="modal" id="settingsModal">
  <div class="card" style="max-width:420px; width:100%;">
    <h3>⚙️ API Keys (.env) <button class="btn btn-sec" onclick="closeSettings()">✕</button></h3>
    <div style="display:flex; flex-direction:column; gap:10px;">
      <label style="font-size:12px;">Gemini API Key<input type="password" id="envGemini" placeholder="Leave blank to keep current"></label>
      <label style="font-size:12px;">Groq API Key<input type="password" id="envGroq" placeholder="Leave blank to keep current"></label>
      <button class="btn" onclick="saveEnvKeys()">Save Keys</button>
    </div>
  </div>
</div>

<script>
let compressedImgBase64 = null;

function switchTab(id, btn) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('tab-' + id).classList.add('active');
  btn.classList.add('active');
  if (id === 'tools') loadToolsData();
  if (id === 'store') loadStoreData();
  if (id === 'trading') loadTradingData();
}

function appendMsg(role, text) {
  const box = document.getElementById('chatBox');
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  div.textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function compressImage(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let w = img.width, h = img.height;
      if (w > 1280) { h = Math.round(h * (1280 / w)); w = 1280; }
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      compressedImgBase64 = canvas.toDataURL('image/jpeg', 0.82);
      document.getElementById('imgStatus').textContent = '✅ Image ready (' + w + 'x' + h + ')';
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function handleImgSelect(e) {
  if (e.target.files[0]) compressImage(e.target.files[0]);
}

document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items || [];
  for (const it of items) {
    if (it.type.startsWith('image/')) compressImage(it.getAsFile());
  }
});

async function sendChat() {
  const inp = document.getElementById('chatInput');
  const text = inp.value.trim();
  if (!text && !compressedImgBase64) return;
  appendMsg('user', text || '[Image]');
  inp.value = '';
  const imgData = compressedImgBase64;
  compressedImgBase64 = null;
  document.getElementById('imgStatus').textContent = '';

  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ prompt: text, image: imgData, deep: document.getElementById('deepMode').checked })
  });
  const data = await res.json();
  appendMsg('bot', data.reply || data.error || 'No response');
}

async function requestMedia() {
  const q = document.getElementById('mediaQuery').value.trim();
  const type = document.getElementById('mediaType').value;
  if (!q) return;
  document.getElementById('mediaStatus').textContent = '⏳ Processing & sending to WhatsApp...';
  const res = await fetch('/api/media', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ query: q, type })
  });
  const d = await res.json();
  document.getElementById('mediaStatus').textContent = d.message || d.error || 'Done';
}

async function loadToolsData() {
  const res = await fetch('/api/tools-data');
  const d = await res.json();
  document.getElementById('nvqBox').innerHTML = '<pre style="white-space:pre-wrap;">' + JSON.stringify(d.nvq || {}, null, 2) + '</pre>';
}

async function lookupCaller() {
  const num = document.getElementById('tcNumber').value.trim();
  if (!num) return;
  document.getElementById('tcResult').textContent = 'Searching...';
  const res = await fetch('/api/caller?num=' + encodeURIComponent(num));
  const d = await res.json();
  document.getElementById('tcResult').textContent = d.result || 'Not found';
}

async function loadStoreData() {
  const res = await fetch('/api/store-data');
  const d = await res.json();
  const cat = d.catalog || [];
  const ord = d.orders || [];
  document.getElementById('catalogBox').innerHTML = cat.length
    ? cat.map(i => '<div class="list-item"><b>' + (i.name || i.title) + '</b> — Rs.' + i.price + '</div>').join('')
    : '<span style="color:var(--muted)">Catalog is empty.</span>';
  document.getElementById('ordersBox').innerHTML = ord.length
    ? ord.slice(-10).reverse().map(o => '<div class="list-item"><b>' + (o.id || o.orderId || 'Order') + '</b>: ' + (o.item || o.product) + ' (' + (o.customer || o.phone || '') + ')</div>').join('')
    : '<span style="color:var(--muted)">No orders yet.</span>';
}

async function loadTradingData() {
  try {
    const res = await fetch('/api/trading-data');
    const d = await res.json();
    document.getElementById('tBtcRegime').innerHTML = (d.btcRegime?.state || 'UNKNOWN') + '<div style="font-size:11px;color:var(--muted)">$' + Math.round(d.btcRegime?.price || 0) + '</div>';
    document.getElementById('tNewsLock').innerHTML = d.newsStatus?.locked
      ? '<span class="badge b-red">LOCKED</span><div style="font-size:11px;color:var(--muted);margin-top:4px;">' + (d.newsStatus.reason || '') + '</div>'
      : '<span class="badge b-green">CLEAR</span>';
    document.getElementById('tStats').textContent = (d.stats?.winRate || 0) + '% | ' + (d.stats?.netR >= 0 ? '+' : '') + (d.stats?.netR || 0).toFixed(2) + 'R';
    document.getElementById('tKillSwitch').innerHTML = d.killSwitch?.locked
      ? '<span class="badge b-red">LOCKED</span>'
      : '<span class="badge b-green">SAFE (' + (d.killSwitch?.dailyNetR || 0).toFixed(2) + 'R)</span>';

    document.getElementById('btnAutoScan').textContent = 'Auto-Scan: ' + (d.autoScanEnabled ? 'ON 🟢' : 'OFF ⚪');
    document.getElementById('btnNewsLock').textContent = 'Manual NewsLock: ' + (d.newsStatus?.manualNewsLock ? 'ON 🔴' : 'OFF ⚪');

    if (d.riskConfig) {
      document.getElementById('riskBal').value = d.riskConfig.balance;
      document.getElementById('riskPct').value = d.riskConfig.riskPercent;
    }

    const trades = d.activeTrades || [];
    document.getElementById('activeTradesBox').innerHTML = trades.length
      ? trades.map(t => '<div class="list-item"><b>' + t.pair + ' (' + t.direction + ')</b> <span class="badge b-amber">' + t.status + '</span><br>Entry: ' + t.entry + ' | SL: ' + t.sl + ' | TP1: ' + t.tp1 + ' | TP2: ' + t.tp2 + '</div>').join('')
      : '<span style="color:var(--muted)">No active trades.</span>';

    const news = d.newsStatus?.upcomingUsdHigh || [];
    document.getElementById('upcomingNewsBox').innerHTML = news.length
      ? news.map(n => '<div class="list-item"><b>' + n.title + '</b><br><span style="color:var(--muted)">' + new Date(n.dateMs).toLocaleString() + '</span></div>').join('')
      : '<span style="color:var(--muted)">No upcoming High-Impact USD events found.</span>';

    const jr = d.recentJournal || [];
    document.getElementById('journalBox').innerHTML = jr.length
      ? jr.map(j => '<div class="list-item"><b>' + j.pair + ' (' + j.direction + ')</b> — <span class="badge ' + (j.realized_r >= 0 ? 'b-green' : 'b-red') + '">' + j.outcome + ' (' + j.realized_r + 'R)</span><br><span style="color:var(--muted)">' + j.session + ' | ' + (j.date || '').slice(0,10) + '</span></div>').join('')
      : '<span style="color:var(--muted)">No closed trades yet.</span>';
  } catch (e) { console.error(e); }
}

async function tradingAction(action, payload = {}) {
  document.getElementById('tradingActionMsg').textContent = '⏳ Executing ' + action + '...';
  const res = await fetch('/api/trading-action', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ action, payload })
  });
  const d = await res.json();
  document.getElementById('tradingActionMsg').textContent = d.message || ('✅ Updated: ' + action);
  loadTradingData();
}

function saveRiskCfg() {
  const balance = document.getElementById('riskBal').value;
  const riskPercent = document.getElementById('riskPct').value;
  tradingAction('update_risk', { balance, riskPercent });
}

function openSettings() { document.getElementById('settingsModal').classList.add('open'); }
function closeSettings() { document.getElementById('settingsModal').classList.remove('open'); }
async function saveEnvKeys() {
  const gemini = document.getElementById('envGemini').value.trim();
  const groq = document.getElementById('envGroq').value.trim();
  await fetch('/api/save-keys', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ gemini, groq })
  });
  closeSettings();
  alert('API Keys updated!');
}
</script>
</body>
</html>`;

export function startWebServer(arg1, arg2 = {}) {
  const opts = (arg1 && typeof arg1 === 'object' && !arg1.sendMessage) ? arg1 : { sock: arg1, ...arg2 };
  const sock = opts.sock || null;
  const ownerJid = opts.ownerJid || null;

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://localhost:${PORT}`);
      const p = urlObj.pathname;

      if (req.method === 'GET' && p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(DASHBOARD_HTML);
        return;
      }

      if (req.method === 'GET' && p === '/api/trading-data') {
        return sendJson(res, 200, await getTradingDashboardData());
      }

      if (req.method === 'POST' && p === '/api/trading-action') {
        const body = await readBody(req);
        return sendJson(res, 200, await executeTradingAction(body.action, body.payload || {}));
      }

      if (req.method === 'GET' && p === '/api/store-data') {
        return sendJson(res, 200, {
          catalog: readJson('./store_catalog.json', []),
          orders: readJson('./customer_orders.json', [])
        });
      }

      if (req.method === 'GET' && p === '/api/tools-data') {
        return sendJson(res, 200, { nvq: readJson('./nvq_progress.json', {}) });
      }

      if (req.method === 'GET' && p === '/api/caller') {
        const num = urlObj.searchParams.get('num') || '';
        const dir = readJson('./caller_directory.json', {});
        const clean = num.replace(/\D/g, '');
        const match = dir[clean] || dir[num] || null;
        return sendJson(res, 200, {
          result: match ? JSON.stringify(match) : `Checked local directory for ${num}: No saved record.`
        });
      }

      if (req.method === 'POST' && p === '/api/chat') {
        const body = await readBody(req);
        let askFn = opts.askAi;
        if (!askFn) {
          try {
            const aiMod = await import('./ai_engine.js');
            askFn = aiMod.askAi || aiMod.askGeminiOrGroq || aiMod.default;
          } catch {}
        }
        if (!askFn) return sendJson(res, 200, { error: 'AI Engine not connected.' });
        const reply = await askFn(body.prompt || 'Hello', { imageBase64: body.image, deep: body.deep });
        return sendJson(res, 200, { reply });
      }

      if (req.method === 'POST' && p === '/api/media') {
        const body = await readBody(req);
        if (sock && ownerJid) {
          const cmd = body.type === 'song' ? `.song ${body.query}` : `.yt ${body.query}`;
          await sock.sendMessage(ownerJid, { text: `📥 Web Studio Request: \`${cmd}\`` });
        }
        return sendJson(res, 200, { message: `Request queued for WhatsApp: ${body.query}` });
      }

      if (req.method === 'POST' && p === '/api/save-keys') {
        const body = await readBody(req);
        const envPath = path.resolve('./.env');
        let envText = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        if (body.gemini) {
          envText = envText.match(/^GEMINI_API_KEY=/m)
            ? envText.replace(/^GEMINI_API_KEY=.*/m, `GEMINI_API_KEY=${body.gemini}`)
            : envText + `\nGEMINI_API_KEY=${body.gemini}`;
        }
        if (body.groq) {
          envText = envText.match(/^GROQ_API_KEY=/m)
            ? envText.replace(/^GROQ_API_KEY=.*/m, `GROQ_API_KEY=${body.groq}`)
            : envText + `\nGROQ_API_KEY=${body.groq}`;
        }
        fs.writeFileSync(envPath, envText.trim() + '\n');
        return sendJson(res, 200, { ok: true });
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 SANJU OS Web Dashboard running at http://localhost:${PORT}`);
  });
  return server;
}

export const startWebChat = startWebServer;
export default startWebServer;

export const startWebDashboard = startWebServer;
export const runtimeToggles = {
  aiEnabled: true,
  autoReply: true,
  voiceEnabled: true,
  deepMode: false,
  nvqEnabled: true,
  storeEnabled: true,
  truecallerEnabled: true
};
