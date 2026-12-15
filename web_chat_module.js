import http from 'node:http';
import { getSanjuVersionNum, applyAutoBranding } from './sanju_branding.js';
import { askAI, getAIState, setAIProvider, saveApiKeys } from './ai_engine.js';
import { deepSolve, learnExperience, getExperienceSummary } from './problem_solver_brain.js';
import { lookupCallerId, saveCallerContact, saveTruecallerToken } from './truecaller_engine.js';
import {
  getBusinessStats,
  addCatalogItem,
  loadCatalog,
  getShopText,
  handleNvqCommand
} from './modules_extra.js';

export const runtimeToggles = {
  publicAutoReply: false,
  sinhalaVoiceAll: false,
  smsCallForwarder: false
};

function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function buildDashboardHtml() {
  const ver = getSanjuVersionNum();
  return `<!DOCTYPE html>
<html lang="si">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
<title>SANJU OS v${ver} Dashboard</title>
<style>
  :root {
    --bg: #0b0f17; --card: #131a26; --border: #222d40;
    --accent: #00e5ff; --accent2: #7c4dff; --ok: #00e676; --text: #e6edf7; --muted: #8b9bb4;
  }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: var(--bg); color: var(--text); padding: 12px; }
  .wrap { max-width: 960px; margin: 0 auto; display: grid; gap: 12px; }
  .header {
    background: linear-gradient(135deg, #101829, #172238);
    border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px;
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px;
  }
  .brand { font-weight: 800; font-size: 1.05rem; letter-spacing: 0.4px; color: var(--accent); }
  .badge { background: rgba(0,230,118,0.14); color: var(--ok); padding: 4px 10px; border-radius: 999px; font-size: 0.78rem; font-weight: 700; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px; }
  .card h3 { margin: 0 0 10px; font-size: 0.98rem; color: var(--accent); display: flex; justify-content: space-between; align-items: center; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .stat { background: #0f1520; border: 1px solid var(--border); border-radius: 10px; padding: 10px; text-align: center; }
  .stat .num { font-size: 1.2rem; font-weight: 800; color: #fff; }
  .stat .lbl { font-size: 0.72rem; color: var(--muted); margin-top: 3px; }
  .chat-box {
    height: 330px; overflow-y: auto; background: #0b1019; border: 1px solid var(--border);
    border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px;
  }
  .msg { max-width: 88%; padding: 9px 12px; border-radius: 12px; font-size: 0.88rem; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
  .msg.user { align-self: flex-end; background: #1d3557; color: #fff; }
  .msg.bot { align-self: flex-start; background: #162032; border: 1px solid var(--border); }
  .msg img { max-width: 180px; border-radius: 8px; display: block; margin-bottom: 6px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
  .chip {
    background: #1a2436; border: 1px solid var(--border); color: var(--text);
    padding: 5px 10px; border-radius: 999px; font-size: 0.75rem; cursor: pointer;
  }
  .chip.active { background: var(--accent2); border-color: var(--accent2); color: #fff; font-weight: 700; }
  .input-row { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
  input[type="text"], input[type="number"], input[type="password"], select {
    width: 100%; background: #0b1019; border: 1px solid var(--border); color: var(--text);
    padding: 9px 11px; border-radius: 9px; font-size: 0.88rem; outline: none;
  }
  button {
    background: var(--accent); color: #051018; border: none; padding: 9px 13px;
    border-radius: 9px; font-weight: 700; cursor: pointer; font-size: 0.85rem; white-space: nowrap;
  }
  button.sec { background: #1e293b; color: var(--text); border: 1px solid var(--border); }
  .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
  .toggle-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid #1b2434; font-size: 0.86rem; }
  .toggle-row:last-child { border-bottom: none; }
  .preview-bar { display: none; align-items: center; gap: 8px; margin-top: 6px; font-size: 0.78rem; color: var(--accent); }
  .preview-bar img { height: 42px; border-radius: 6px; border: 1px solid var(--border); }
  .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.75); align-items: center; justify-content: center; padding: 16px; z-index: 50; }
  .modal-inner { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px; width: 100%; max-width: 400px; display: grid; gap: 10px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <div class="brand" id="osHeader">⚡ SANJU OS v${ver} FINAL • ONLINE</div>
      <div style="font-size:0.75rem;color:var(--muted);margin-top:2px;">Termux Personal &amp; Business AI • Sinhala + English</div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <span class="badge" id="aiModelBadge">AI: AUTO</span>
      <button class="sec" onclick="openKeysModal()">🔑 API Keys</button>
    </div>
  </div>

  <div class="stats">
    <div class="stat"><div class="num" id="statCatalog">0</div><div class="lbl">Store Catalog Items</div></div>
    <div class="stat"><div class="num" id="statOrders">Rs. 0</div><div class="lbl">Customer Orders (Rs.)</div></div>
    <div class="stat"><div class="num" id="statNvq">0</div><div class="lbl">NVQ Mastery Steps</div></div>
  </div>

  <div class="card">
    <h3>
      <span>💬 Multimodal Vision Live Chat</span>
      <button class="chip" id="deepBtn" onclick="toggleDeep()">🧠 15-Point Deep: OFF</button>
    </h3>
    <div class="chat-box" id="chatBox">
      <div class="msg bot">ආයුබෝවන්! මම SANJU v${ver}. ප්‍රශ්නයක් අසන්න, 📷 රූපයක් (Photo/Screenshot) යොමු කරන්න, නැතිනම් .solve / .tc / .experience භාවිතා කරන්න.</div>
    </div>
    <div class="chips">
      <button class="chip" onclick="quickCmd('.solve ')">🧠 .solve</button>
      <button class="chip" onclick="quickCmd('.experience')">📚 .experience</button>
      <button class="chip" onclick="quickCmd('.nvq lesson')">🎓 .nvq lesson</button>
      <button class="chip" onclick="quickCmd('.shop')">🛒 .shop</button>
      <button class="chip" onclick="quickCmd('.tc ')">📞 .tc</button>
    </div>
    <div class="preview-bar" id="previewBar">
      <img id="previewImg" alt="preview" />
      <span id="previewText">Image ready (compressed)</span>
      <button class="sec" style="padding:3px 8px;font-size:0.72rem;" onclick="clearImage()">✕</button>
    </div>
    <div class="input-row">
      <input type="file" id="imgInput" accept="image/*" style="display:none;" onchange="handleFile(this.files[0])" />
      <button class="sec" title="Attach Photo / Camera" onclick="document.getElementById('imgInput').click()">📷</button>
      <input type="text" id="chatInput" placeholder="පණිවිඩය හෝ command එක ටයිප් කරන්න (Paste image supported)..." onkeydown="if(event.key==='Enter')sendChat()" />
      <button onclick="sendChat()" id="sendBtn">Send</button>
    </div>
  </div>

  <div class="grid2">
    <div class="card">
      <h3>⚙️ AI &amp; Automation Controls</h3>
      <div class="toggle-row">
        <span>Active AI Brain</span>
        <select id="aiSelect" style="width:auto;" onchange="setToggle('aiProvider', this.value)">
          <option value="AUTO">AUTO (Gemini → Groq)</option>
          <option value="GEMINI">Gemini Only</option>
          <option value="GROQ">Groq Only</option>
        </select>
      </div>
      <div class="toggle-row">
        <span>Public Auto-Reply (Store)</span>
        <button class="sec" id="btnPublic" onclick="flipToggle('publicAutoReply')">OFF</button>
      </div>
      <div class="toggle-row">
        <span>Sinhala Voice All (PTT)</span>
        <button class="sec" id="btnVoice" onclick="flipToggle('sinhalaVoiceAll')">OFF</button>
      </div>
      <div class="toggle-row">
        <span>SMS / Call Forwarder</span>
        <button class="sec" id="btnSms" onclick="flipToggle('smsCallForwarder')">OFF</button>
      </div>
    </div>

    <div class="card">
      <h3>🛒 Add Store Item (Catalog)</h3>
      <div style="display:grid;gap:8px;">
        <input type="text" id="itemName" placeholder="Item Name (උදා: Hybrid Battery Fan)" />
        <input type="number" id="itemPrice" placeholder="Price in Rs. (උදා: 12500)" />
        <input type="text" id="itemSpecs" placeholder="Short Specs (උදා: Original OEM, 6 Months Warranty)" />
        <button onclick="addItem()">➕ Add to Store Catalog</button>
        <div id="catalogStatus" style="font-size:0.78rem;color:var(--ok);"></div>
      </div>
    </div>
  </div>
</div>

<div class="modal" id="keysModal">
  <div class="modal-inner">
    <h3 style="margin:0;color:var(--accent);">🔑 Configure AI API Keys</h3>
    <input type="password" id="geminiKeyInput" placeholder="GEMINI_API_KEY (Google AI Studio)" />
    <input type="password" id="groqKeyInput" placeholder="GROQ_API_KEY (Groq Console)" />
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="sec" onclick="closeKeysModal()">Cancel</button>
      <button onclick="saveKeys()">Save Keys</button>
    </div>
  </div>
</div>

<script>
let deepMode = false;
let attachedBase64 = '';
let currentToggles = { publicAutoReply: false, sinhalaVoiceAll: false, smsCallForwarder: false };

function toggleDeep() {
  deepMode = !deepMode;
  const btn = document.getElementById('deepBtn');
  btn.textContent = '🧠 15-Point Deep: ' + (deepMode ? 'ON' : 'OFF');
  btn.classList.toggle('active', deepMode);
}

function quickCmd(prefix) {
  const inp = document.getElementById('chatInput');
  inp.value = prefix;
  inp.focus();
}

function appendMsg(role, text, imgUrl) {
  const box = document.getElementById('chatBox');
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  if (imgUrl) {
    const im = document.createElement('img');
    im.src = imgUrl;
    div.appendChild(im);
  }
  const span = document.createElement('span');
  span.textContent = text;
  div.appendChild(span);
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function compressImageFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      attachedBase64 = canvas.toDataURL('image/jpeg', 0.82);
      document.getElementById('previewImg').src = attachedBase64;
      document.getElementById('previewText').textContent = 'Compressed ' + w + 'x' + h + ' JPEG';
      document.getElementById('previewBar').style.display = 'flex';
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function handleFile(file) { compressImageFile(file); }
function clearImage() {
  attachedBase64 = '';
  document.getElementById('imgInput').value = '';
  document.getElementById('previewBar').style.display = 'none';
}

document.getElementById('chatInput').addEventListener('paste', (e) => {
  const items = e.clipboardData?.items || [];
  for (const it of items) {
    if (it.type.startsWith('image/')) {
      compressImageFile(it.getAsFile());
      break;
    }
  }
});

async function sendChat() {
  const inp = document.getElementById('chatInput');
  const message = inp.value.trim();
  if (!message && !attachedBase64) return;
  const imgCopy = attachedBase64;
  appendMsg('user', message || '[Photo attached]', imgCopy);
  inp.value = '';
  clearImage();

  const btn = document.getElementById('sendBtn');
  btn.disabled = true; btn.textContent = '...';
  try {
    const res = await fetch('/api/webchat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, imageBase64: imgCopy, deepMode })
    });
    const data = await res.json();
    appendMsg('bot', data.reply || data.error || 'No response');
    refreshStats();
  } catch (err) {
    appendMsg('bot', '⚠️ Error: ' + err.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Send';
  }
}

async function setToggle(key, value) {
  const res = await fetch('/api/toggle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value })
  });
  const data = await res.json();
  syncUiState(data);
}

function flipToggle(key) {
  setToggle(key, !currentToggles[key]);
}

function syncUiState(data) {
  if (!data) return;
  if (data.toggles) {
    currentToggles = data.toggles;
    document.getElementById('btnPublic').textContent = currentToggles.publicAutoReply ? 'ON ✅' : 'OFF';
    document.getElementById('btnVoice').textContent = currentToggles.sinhalaVoiceAll ? 'ON ✅' : 'OFF';
    document.getElementById('btnSms').textContent = currentToggles.smsCallForwarder ? 'ON ✅' : 'OFF';
  }
  if (data.aiState) {
    document.getElementById('aiSelect').value = data.aiState.providerMode;
    document.getElementById('aiModelBadge').textContent = 'AI: ' + data.aiState.providerMode;
  }
  if (data.stats) {
    document.getElementById('statCatalog').textContent = data.stats.catalogCount;
    document.getElementById('statOrders').textContent = 'Rs. ' + Number(data.stats.totalOrderRs || 0).toLocaleString();
    document.getElementById('statNvq').textContent = data.stats.nvqMasterySteps;
  }
  if (data.version) {
    document.getElementById('osHeader').textContent = '⚡ SANJU OS v' + data.version + ' FINAL • ONLINE';
  }
}

async function refreshStats() {
  try {
    const res = await fetch('/api/stats');
    const data = await res.json();
    syncUiState(data);
  } catch {}
}

async function addItem() {
  const name = document.getElementById('itemName').value.trim();
  const priceRs = document.getElementById('itemPrice').value.trim();
  const specs = document.getElementById('itemSpecs').value.trim();
  if (!name) return;
  const res = await fetch('/api/catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, priceRs, specs })
  });
  const data = await res.json();
  if (data.ok) {
    document.getElementById('itemName').value = '';
    document.getElementById('itemPrice').value = '';
    document.getElementById('itemSpecs').value = '';
    document.getElementById('catalogStatus').textContent = '✅ Added: ' + data.item.name;
    refreshStats();
  }
}

function openKeysModal() { document.getElementById('keysModal').style.display = 'flex'; }
function closeKeysModal() { document.getElementById('keysModal').style.display = 'none'; }
async function saveKeys() {
  const geminiKey = document.getElementById('geminiKeyInput').value.trim();
  const groqKey = document.getElementById('groqKeyInput').value.trim();
  await fetch('/api/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ geminiKey, groqKey })
  });
  closeKeysModal();
  refreshStats();
}

refreshStats();
</script>
</body>
</html>`;
}

export function startWebDashboard(sockRef = { current: null }, port = 8080) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://localhost:${port}`);

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buildDashboardHtml());
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/stats') {
        sendJson(res, 200, {
          version: getSanjuVersionNum(),
          aiState: getAIState(),
          toggles: runtimeToggles,
          stats: getBusinessStats(),
          catalog: loadCatalog()
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/toggle') {
        const body = await readJsonBody(req);
        if (body.key === 'aiProvider') {
          setAIProvider(body.value);
        } else if (body.key in runtimeToggles) {
          runtimeToggles[body.key] = Boolean(body.value);
        }
        sendJson(res, 200, {
          ok: true,
          version: getSanjuVersionNum(),
          aiState: getAIState(),
          toggles: runtimeToggles,
          stats: getBusinessStats()
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/keys') {
        const body = await readJsonBody(req);
        const aiState = saveApiKeys({ geminiKey: body.geminiKey, groqKey: body.groqKey });
        sendJson(res, 200, { ok: true, aiState });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/catalog') {
        const body = await readJsonBody(req);
        const item = addCatalogItem(body);
        sendJson(res, 200, { ok: true, item, stats: getBusinessStats() });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/webchat') {
        const body = await readJsonBody(req);
        const msg = String(body.message || '').trim();
        const imageBase64 = String(body.imageBase64 || '');
        const deepMode = Boolean(body.deepMode);

        let replyText = '';
        if (msg.startsWith('.solve')) {
          const q = msg.replace(/^\.solve\s*/i, '').trim() || 'Analyze this problem/image';
          const out = await deepSolve({ query: q, imageBase64 });
          replyText = out.text;
        } else if (msg.startsWith('.learn')) {
          const lesson = msg.replace(/^\.learn\s*/i, '').trim();
          const saved = learnExperience(lesson);
          replyText = `✅ අත්දැකීම මතකයේ සුරැකුණි: "${saved.lesson}"`;
        } else if (msg === '.experience') {
          replyText = getExperienceSummary();
        } else if (msg.startsWith('.tc save ')) {
          const rest = msg.replace(/^\.tc save\s+/i, '').trim().split(/\s+/);
          const num = rest.shift();
          const name = rest.join(' ');
          const saved = saveCallerContact(num, name);
          replyText = `✅ Saved: ${saved.number} → ${saved.name}`;
        } else if (msg.startsWith('.tc token ')) {
          const tok = msg.replace(/^\.tc token\s+/i, '').trim();
          saveTruecallerToken(tok);
          replyText = '✅ Truecaller token updated.';
        } else if (msg.startsWith('.tc') || msg.startsWith('.truecaller')) {
          const num = msg.replace(/^\.(?:tc|truecaller)\s*/i, '').trim();
          replyText = await lookupCallerId(num, sockRef.current);
        } else if (msg.startsWith('.nvq')) {
          replyText = await handleNvqCommand(msg.replace(/^\.nvq\s*/i, ''));
        } else if (msg === '.shop') {
          replyText = getShopText();
        } else if (deepMode) {
          const out = await deepSolve({ query: msg || 'Analyze this image carefully.', imageBase64 });
          replyText = out.text;
        } else {
          const out = await askAI({
            prompt: msg || 'මෙම රූපය විශ්ලේෂණය කර සිංහලෙන් පැහැදිලි කරන්න.',
            imageBase64
          });
          replyText = out.text;
        }

        sendJson(res, 200, { reply: applyAutoBranding(replyText), version: getSanjuVersionNum() });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Server error' });
    }
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`🌐 SANJU Web Dashboard running at http://localhost:${port}`);
  });
  return server;
}
