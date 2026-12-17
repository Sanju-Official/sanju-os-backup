import { getTradingDashboardData, executeTradingAction, getChartCandles } from './tradingPlugin.js';
import http from 'node:http';
import fs from 'node:fs';
import { getSanjuVersionNum, applyAutoBranding } from './sanju_branding.js';
import { askAI, getAIState, setAIProvider, saveApiKeys } from './ai_engine.js';
import { deepSolve, learnExperience, getExperienceSummary } from './problem_solver_brain.js';
import { lookupCallerId, saveCallerContact, saveTruecallerToken } from './truecaller_engine.js';
import { searchYouTubeDetails, downloadSocialVideo, downloadSongAudio, cleanupMediaFile } from './video_engine.js';
import { syncToGitHub } from './github_sync.js';
import {
  getBusinessStats,
  addCatalogItem,
  loadCatalog,
  loadOrders,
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
<title>SANJU OS v${ver} Control Center</title>
<style>
  :root {
    --bg: #080c14; --card: #111824; --sub: #0c121c; --border: #1e2a3d;
    --accent: #00e5ff; --accent2: #7c4dff; --ok: #00e676; --text: #e6edf7; --muted: #8b9bb4;
  }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: var(--bg); color: var(--text); padding: 10px 10px 30px; }
  .wrap { max-width: 920px; margin: 0 auto; display: grid; gap: 10px; }
  .header {
    background: linear-gradient(135deg, #0f1726, #182338);
    border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px;
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;
  }
  .brand { font-weight: 800; font-size: 1rem; color: var(--accent); letter-spacing: 0.3px; }
  .badge { background: rgba(0,230,118,0.14); color: var(--ok); padding: 4px 10px; border-radius: 999px; font-size: 0.74rem; font-weight: 700; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .stat { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 10px; text-align: center; }
  .stat .num { font-size: 1.15rem; font-weight: 800; color: #fff; }
  .stat .lbl { font-size: 0.7rem; color: var(--muted); margin-top: 2px; }
  .tabs {
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
    background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 5px;
  }
  .tab-btn {
    background: transparent; color: var(--muted); border: none; padding: 9px 4px;
    border-radius: 8px; font-weight: 700; font-size: 0.78rem; cursor: pointer; text-align: center;
  }
  .tab-btn.active { background: #1c283d; color: var(--accent); border: 1px solid #2b3c58; }
  .pane { display: none; gap: 10px; }
  .pane.active { display: grid; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 13px; }
  .card h3 { margin: 0 0 10px; font-size: 0.94rem; color: var(--accent); display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .chat-box {
    height: 320px; overflow-y: auto; background: var(--sub); border: 1px solid var(--border);
    border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px;
  }
  .msg { max-width: 88%; padding: 9px 12px; border-radius: 12px; font-size: 0.86rem; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
  .msg.user { align-self: flex-end; background: #1d3557; color: #fff; }
  .msg.bot { align-self: flex-start; background: #151f30; border: 1px solid var(--border); }
  .msg img { max-width: 180px; border-radius: 8px; display: block; margin-bottom: 6px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
  .chip {
    background: #172133; border: 1px solid var(--border); color: var(--text);
    padding: 5px 10px; border-radius: 999px; font-size: 0.74rem; cursor: pointer;
  }
  .chip.active { background: var(--accent2); border-color: var(--accent2); color: #fff; font-weight: 700; }
  .row { display: flex; gap: 6px; align-items: center; }
  input[type="text"], input[type="number"], input[type="password"], select {
    width: 100%; background: var(--sub); border: 1px solid var(--border); color: var(--text);
    padding: 9px 11px; border-radius: 9px; font-size: 0.86rem; outline: none;
  }
  button {
    background: var(--accent); color: #051018; border: none; padding: 9px 13px;
    border-radius: 9px; font-weight: 700; cursor: pointer; font-size: 0.82rem; white-space: nowrap;
  }
  button.sec { background: #1a2436; color: var(--text); border: 1px solid var(--border); }
  button.purple { background: var(--accent2); color: #fff; }
  .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
  .toggle-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid #1a2333; font-size: 0.85rem; }
  .toggle-row:last-child { border-bottom: none; }
  .preview-bar { display: none; align-items: center; gap: 8px; margin-top: 6px; font-size: 0.76rem; color: var(--accent); }
  .preview-bar img { height: 40px; border-radius: 6px; border: 1px solid var(--border); }
  .media-list { display: grid; gap: 10px; margin-top: 10px; }
  .media-item {
    display: flex; flex-wrap: wrap; gap: 10px; background: var(--sub); border: 1px solid var(--border);
    border-radius: 12px; padding: 10px; align-items: center;
  }
  .media-item img { width: 112px; height: 68px; object-fit: cover; border-radius: 8px; flex-shrink: 0; }
  .media-meta { flex: 1; min-width: 190px; }
  .media-title { font-weight: 700; font-size: 0.86rem; line-height: 1.3; margin-bottom: 4px; }
  .media-sub { font-size: 0.74rem; color: var(--muted); margin-bottom: 8px; }
  .media-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .media-actions button { padding: 6px 10px; font-size: 0.75rem; }
  .list-box { max-height: 210px; overflow-y: auto; display: grid; gap: 6px; }
  .list-row { background: var(--sub); border: 1px solid var(--border); border-radius: 9px; padding: 8px 10px; font-size: 0.82rem; }
  .modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.78); align-items: center; justify-content: center; padding: 16px; z-index: 50; }
  .modal-inner { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px; width: 100%; max-width: 400px; display: grid; gap: 10px; }
</style>
<script src="https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js"></script>
</head>
<body>
<div class="wrap">
  <div class="header">
    <div>
      <div class="brand" id="osHeader">⚡ SANJU OS v${ver} FINAL • ONLINE</div>
      <div style="font-size:0.73rem;color:var(--muted);margin-top:2px;">Termux AI Control Center • Sinhala &amp; English</div>
    </div>
    <div class="row">
      <span class="badge" id="aiModelBadge">AI: AUTO</span>
      <button class="sec" onclick="openKeysModal()">🔑 Keys</button>
    </div>
  </div>

  <div class="stats">
    <div class="stat"><div class="num" id="statCatalog">0</div><div class="lbl">Store Items</div></div>
    <div class="stat"><div class="num" id="statOrders">Rs. 0</div><div class="lbl">Orders Total</div></div>
    <div class="stat"><div class="num" id="statNvq">0</div><div class="lbl">NVQ Mastery</div></div>
  </div>

  <div class="tabs">
    <button class="tab-btn active" onclick="switchTab('chat', this)">💬 AI Chat</button>
    <button class="tab-btn" onclick="switchTab('media', this)">🎬 Media</button>
    <button class="tab-btn" onclick="switchTab('tools', this)">📞 ID &amp; NVQ</button>
    <button class="tab-btn" onclick="switchTab('biz', this)">🛒 Store &amp; ⚙️</button>
  </div>

  <div class="pane active" id="pane-chat">
    <div class="card">
      <h3>
        <span>💬 Multimodal Vision Live Chat</span>
        <div class="row">
          <button class="chip" id="deepBtn" onclick="toggleDeep()">🧠 15-Point: OFF</button>
          <button class="chip" onclick="clearChat()">🗑️ Clear</button>
        </div>
      </h3>
      <div class="chat-box" id="chatBox">
        <div class="msg bot">ආයුබෝවන්! මම SANJU v${ver}. ප්‍රශ්නයක් අසන්න, 📷 රූපයක් යොමු කරන්න, නැතිනම් පහත Quick Chips භාවිතා කරන්න.</div>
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
        <span id="previewText">Image ready</span>
        <button class="sec" style="padding:3px 8px;font-size:0.72rem;" onclick="clearImage()">✕</button>
      </div>
      <div class="row" style="margin-top:6px;">
        <input type="file" id="imgInput" accept="image/*" style="display:none;" onchange="handleFile(this.files[0])" />
        <button class="sec" onclick="document.getElementById('imgInput').click()">📷</button>
        <input type="text" id="chatInput" placeholder="පණිවිඩය හෝ command එක ටයිප් කරන්න..." onkeydown="if(event.key==='Enter')sendChat()" />
        <button onclick="sendChat()" id="sendBtn">Send</button>
      </div>
    </div>
  </div>

  <div class="pane" id="pane-media">
    <div class="card">
      <h3><span>🎬 Media Studio (YouTube / FB / TikTok / IG)</span></h3>
      <div class="row" style="margin-bottom:8px;">
        <input type="text" id="mediaQuery" placeholder="ගීතයේ/වීඩියෝවේ නම හෝ Link එක paste කරන්න..." onkeydown="if(event.key==='Enter')searchMedia()" />
        <button onclick="searchMedia()" id="mediaSearchBtn">🔍 Search</button>
      </div>
      <div class="row" style="font-size:0.8rem;color:var(--muted);">
        <span>Default Quality:</span>
        <select id="mediaQuality" style="width:auto;padding:5px 8px;font-size:0.78rem;">
          <option value="hd">🎬 HD MP4 (Best)</option>
          <option value="720">📺 720p MP4</option>
          <option value="480">📱 480p Data-Saver</option>
        </select>
      </div>
      <div class="media-list" id="mediaResults">
        <div style="font-size:0.82rem;color:var(--muted);">ගීතයක් හෝ වීඩියෝවක් search කර details සහ download options බලන්න.</div>
      </div>
    </div>
  </div>

  <div class="pane" id="pane-tools">
    <div class="grid2">
      <div class="card">
        <h3><span>📞 Zero-OTP Caller ID Lookup</span></h3>
        <div class="row" style="margin-bottom:8px;">
          <input type="text" id="tcInput" placeholder="0771234567 හෝ +94..." onkeydown="if(event.key==='Enter')runTc()" />
          <button onclick="runTc()">🔍 Check</button>
        </div>
        <div id="tcResult" class="list-box" style="white-space:pre-wrap;font-size:0.82rem;color:#cbd5e1;">අංකය ඇතුළත් කර Check ඔබන්න.</div>
      </div>

      <div class="card">
        <h3><span>🎓 Automotive / EV NVQ Tutor</span></h3>
        <div class="chips" style="margin-top:0;">
          <button class="chip active" onclick="runNvq('lesson')">📘 Next Lesson</button>
          <button class="chip" onclick="runNvq('quiz')">📝 Start 10-Q Quiz</button>
          <button class="chip" onclick="runNvq('ans A')">A</button>
          <button class="chip" onclick="runNvq('ans B')">B</button>
          <button class="chip" onclick="runNvq('ans C')">C</button>
          <button class="chip" onclick="runNvq('ans D')">D</button>
        </div>
        <div id="nvqResult" class="list-box" style="white-space:pre-wrap;font-size:0.82rem;color:#cbd5e1;">පාඩමක් හෝ Quiz එකක් තෝරන්න.</div>
      </div>
    </div>
  </div>

  <div class="pane" id="pane-biz">
    <div class="grid2">
      <div class="card">
        <h3>
          <span>⚙️ AI &amp; System Controls</span>
          <button class="sec" style="padding:4px 9px;font-size:0.75rem;" onclick="syncBackup()">☁️ GitHub Backup</button>
        </h3>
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
        <div id="syncStatus" style="font-size:0.76rem;color:var(--ok);margin-top:6px;"></div>
      </div>

      <div class="card">
        <h3><span>➕ Add Store Item</span></h3>
        <div style="display:grid;gap:8px;">
          <input type="text" id="itemName" placeholder="Item Name (උදා: Hybrid Battery Fan)" />
          <input type="number" id="itemPrice" placeholder="Price in Rs. (උදා: 12500)" />
          <input type="text" id="itemSpecs" placeholder="Short Specs (උදා: Original OEM)" />
          <button onclick="addItem()">➕ Add to Catalog</button>
          <div id="catalogStatus" style="font-size:0.76rem;color:var(--ok);"></div>
        </div>
      </div>
    </div>

    <div class="grid2">
      <div class="card">
        <h3><span>🛒 Store Catalog</span></h3>
        <div class="list-box" id="catalogList"></div>
      </div>
      <div class="card">
        <h3><span>📦 Customer Orders</span></h3>
        <div class="list-box" id="ordersList"></div>
      </div>
    </div>
  </div>
</div>

<div class="modal" id="keysModal">
  <div class="modal-inner">
    <h3 style="margin:0;color:var(--accent);">🔑 Configure AI API Keys</h3>
    <input type="password" id="geminiKeyInput" placeholder="GEMINI_API_KEY" />
    <input type="password" id="groqKeyInput" placeholder="GROQ_API_KEY" />
    <div class="row" style="justify-content:flex-end;">
      <button class="sec" onclick="closeKeysModal()">Cancel</button>
      <button onclick="saveKeys()">Save Keys</button>
    </div>
  </div>
</div>

<script>
let deepMode = false;
let attachedBase64 = '';
let currentToggles = { publicAutoReply: false, sinhalaVoiceAll: false, smsCallForwarder: false };

function switchTab(id, btn) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.pane').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('pane-' + id).classList.add('active');
}

function clearChat() {
  document.getElementById('chatBox').innerHTML = '<div class="msg bot">Chat cleared. නව ප්‍රශ්නයක් අසන්න.</div>';
}

async function searchMedia() {
  const q = document.getElementById('mediaQuery').value.trim();
  if (!q) return;
  const btn = document.getElementById('mediaSearchBtn');
  const box = document.getElementById('mediaResults');
  btn.disabled = true; btn.textContent = '...';
  box.innerHTML = '<div style="font-size:0.82rem;color:var(--muted);">🔎 තොරතුරු සොයමින් පවතී...</div>';
  try {
    const res = await fetch('/api/media-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q })
    });
    const data = await res.json();
    if (!data.items || !data.items.length) {
      box.innerHTML = '<div style="font-size:0.82rem;color:#ff6b6b;">ප්‍රතිඵල හමු නොවීය.</div>';
      return;
    }
    box.innerHTML = data.items.map(it => {
      const safeUrl = encodeURIComponent(it.url);
      return '<div class="media-item">' +
        (it.thumbnail ? '<img src="' + it.thumbnail + '" alt="thumb"/>' : '') +
        '<div class="media-meta">' +
          '<div class="media-title">' + it.title + '</div>' +
          '<div class="media-sub">📺 ' + it.channel + ' • ⏱️ ' + it.duration + ' • 👁️ ' + it.views + '</div>' +
          '<div class="media-actions">' +
            '<button onclick="dlMedia(\\'' + safeUrl + '\\', \\'video\\')">🎬 MP4 Video</button>' +
            '<button class="purple" onclick="dlMedia(\\'' + safeUrl + '\\', \\'480\\')">📱 480p Fast</button>' +
            '<button class="sec" onclick="dlMedia(\\'' + safeUrl + '\\', \\'audio\\')">🎵 MP3 Audio</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  } catch (e) {
    box.innerHTML = '<div style="font-size:0.82rem;color:#ff6b6b;">⚠️ ' + e.message + '</div>';
  } finally {
    btn.disabled = false; btn.textContent = '🔍 Search';
  }
}

function dlMedia(encodedUrl, mode) {
  const q = mode === '480' ? '480' : document.getElementById('mediaQuality').value;
  const type = mode === 'audio' ? 'audio' : 'video';
  window.location.href = '/api/media-download?url=' + encodedUrl + '&type=' + type + '&quality=' + encodeURIComponent(q);
}

async function runTc() {
  const num = document.getElementById('tcInput').value.trim();
  if (!num) return;
  const box = document.getElementById('tcResult');
  box.textContent = '🔍 පරීක්ෂා කරමින් පවතී...';
  const res = await fetch('/api/webchat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '.tc ' + num })
  });
  const data = await res.json();
  box.textContent = data.reply || data.error || 'No result';
}

async function runNvq(cmd) {
  const box = document.getElementById('nvqResult');
  box.textContent = '⏳ පූරණය වෙමින් පවතී...';
  const res = await fetch('/api/webchat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '.nvq ' + cmd })
  });
  const data = await res.json();
  box.textContent = data.reply || data.error || 'No result';
  refreshStats();
}

async function syncBackup() {
  const el = document.getElementById('syncStatus');
  el.textContent = '☁️ Syncing to GitHub...';
  const res = await fetch('/api/backup', { method: 'POST' });
  const data = await res.json();
  el.textContent = data.ok ? '✅ GitHub Backup Synced!' : '⚠️ ' + (data.error || 'Failed');
}

function toggleDeep() {
  deepMode = !deepMode;
  const btn = document.getElementById('deepBtn');
  btn.textContent = '🧠 15-Point: ' + (deepMode ? 'ON' : 'OFF');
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
  if (Array.isArray(data.catalog)) {
    document.getElementById('catalogList').innerHTML = data.catalog.length
      ? data.catalog.map(c => '<div class="list-row"><b>' + c.name + '</b> — Rs. ' + Number(c.priceRs).toLocaleString() + '<br><span style="color:var(--muted);font-size:0.75rem;">' + (c.specs || '') + '</span></div>').join('')
      : '<div style="color:var(--muted);font-size:0.8rem;">No items yet.</div>';
  }
  if (Array.isArray(data.orders)) {
    document.getElementById('ordersList').innerHTML = data.orders.length
      ? data.orders.slice(0, 20).map(o => '<div class="list-row"><b>' + o.itemName + '</b> x' + o.qty + ' — Rs. ' + Number(o.totalRs).toLocaleString() + '<br><span style="color:var(--muted);font-size:0.74rem;">' + o.customer + ' • ' + o.status + '</span></div>').join('')
      : '<div style="color:var(--muted);font-size:0.8rem;">No orders yet.</div>';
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

<style>
  #sanjuTradingPanel { display:none; max-width:1000px; margin:14px auto; padding:0 12px 40px; color:#e2e8f0; }
  .st-card { background:#131a26; border:1px solid #232e42; border-radius:14px; padding:14px; margin-bottom:14px; }
  .st-card h3 { font-size:14px; color:#38bdf8; margin:0 0 10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
  .st-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:10px; }
  .st-box { background:#0f1623; border:1px solid #232e42; border-radius:10px; padding:10px; }
  .st-lbl { font-size:11px; color:#94a3b8; }
  .st-val { font-size:16px; font-weight:700; margin-top:4px; }
  .st-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .st-btn { background:#38bdf8; color:#09111e; border:none; padding:8px 13px; border-radius:9px; font-weight:700; font-size:12.5px; cursor:pointer; }
  .st-btn-sec { background:#1e293b; color:#e2e8f0; border:1px solid #232e42; }
  .st-btn-sec.st-tf-act { background:#38bdf8; color:#09111e; }
  .st-btn-grn { background:#22c55e; color:#052e16; }
  .st-inp { background:#0f1623; border:1px solid #232e42; color:#e2e8f0; padding:8px 10px; border-radius:9px; font-size:13px; }
  .st-badge { padding:3px 8px; border-radius:999px; font-size:11px; font-weight:700; }
  .st-b-grn { background:rgba(34,197,94,0.18); color:#22c55e; }
  .st-b-red { background:rgba(239,68,68,0.18); color:#ef4444; }
  .st-b-amb { background:rgba(245,158,11,0.18); color:#f59e0b; }
  .st-b-blu { background:rgba(56,189,248,0.18); color:#38bdf8; }
  .st-item { background:#0f1623; border:1px solid #232e42; border-radius:10px; padding:10px; margin-bottom:8px; font-size:13px; }
  #tvChartWrap { width:100%; height:360px; background:#0b0f17; border:1px solid #232e42; border-radius:10px; overflow:hidden; }
  .st-an-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:8px; margin-top:10px; }
  .st-an-step { background:#0f1623; border-left:3px solid #38bdf8; padding:8px 10px; border-radius:6px; font-size:12px; }
</style>

<div id="sanjuTradingPanel">
  <div class="st-card">
    <h3>🧭 Market Regime & News Lock <button class="st-btn st-btn-sec" onclick="loadTradingData()">🔄 Refresh</button></h3>
    <div class="st-grid">
      <div class="st-box"><div class="st-lbl">BTC 4H Regime</div><div class="st-val" id="tBtcRegime">--</div></div>
      <div class="st-box"><div class="st-lbl">News Lock</div><div class="st-val" id="tNewsLock">--</div></div>
      <div class="st-box"><div class="st-lbl">Win Rate / Net R</div><div class="st-val" id="tStats">--</div></div>
      <div class="st-box"><div class="st-lbl">Kill-Switch</div><div class="st-val" id="tKillSwitch">--</div></div>
    </div>
    <div class="st-row" style="margin-top:12px;">
      <button class="st-btn" onclick="tradingAction('scan')">🔍 Scan Now</button>
      <button class="st-btn st-btn-grn" onclick="tradingAction('test_alert')">🧪 Test WhatsApp Alert</button>
      <button class="st-btn st-btn-sec" id="btnAutoScan" onclick="tradingAction('toggle_autoscan')">Auto-Scan: --</button>
      <button class="st-btn st-btn-sec" id="btnNewsLock" onclick="tradingAction('toggle_newslock')">Manual NewsLock: --</button>
    </div>
    <p id="tradingActionMsg" style="margin-top:8px;font-size:12.5px;color:#38bdf8;"></p>
  </div>

  <div class="st-card" id="chartCard">
    <h3>📊 Live Signal Chart (TradingView)
      <div class="st-row">
        <select id="chartSymbolSelect" class="st-inp" style="width:auto;" onchange="renderSelectedChart(true)">
          <option value="BTCUSDT">BTCUSDT</option>
          <option value="ETHUSDT">ETHUSDT</option>
          <option value="SOLUSDT">SOLUSDT</option>
        </select>
        <button class="st-btn st-btn-sec st-tf-act" id="tf-5m" onclick="setChartTf('5m', this)">5m</button>
        <button class="st-btn st-btn-sec" id="tf-15m" onclick="setChartTf('15m', this)">15m</button>
        <button class="st-btn st-btn-sec" id="tf-4h" onclick="setChartTf('4h', this)">4H</button>
      </div>
    </h3>
    <div id="tvChartWrap"></div>
    <div id="signalAnalysisBox"></div>
  </div>

  <div class="st-card">
    <h3>⚡ Active & Pending Trades (Tap to View on Chart)</h3>
    <div id="activeTradesBox">No active trades.</div>
  </div>

  <div class="st-card">
    <h3>⚖️ Risk & Capital Config</h3>
    <div class="st-row">
      <input type="number" id="riskBal" class="st-inp" placeholder="Balance ($)" style="max-width:140px;">
      <input type="number" id="riskPct" class="st-inp" step="0.1" placeholder="Risk %" style="max-width:110px;">
      <button class="st-btn st-btn-grn" onclick="saveRiskCfg()">Update Risk</button>
    </div>
  </div>

  <div class="st-card">
    <h3>📰 Upcoming High-Impact USD News</h3>
    <div id="upcomingNewsBox">Checking calendar...</div>
  </div>

  <div class="st-card">
    <h3>📓 Recent Trade Journal</h3>
    <div id="journalBox">No closed trades yet.</div>
  </div>
</div>

<script>
(function() {
  let cachedTradingData = null, currentChartTf = '5m', tvChart = null, tvSeries = null, activePriceLines = [], chartTimer = null;

  function setupTradingTabButton() {
    if (document.getElementById('btnTabTrading')) return;
    const btns = Array.from(document.querySelectorAll('button'));
    const refBtn = btns.find(b => /chat|media|store|caller|nvq/i.test(b.textContent || ''));
    if (!refBtn || !refBtn.parentElement) return;
    const bar = refBtn.parentElement;

    Array.from(bar.querySelectorAll('button')).forEach(b => {
      b.addEventListener('click', () => {
        document.getElementById('sanjuTradingPanel').style.display = 'none';
        const btnT = document.getElementById('btnTabTrading');
        if (btnT) btnT.classList.remove('active');
      });
    });

    const tBtn = document.createElement('button');
    tBtn.id = 'btnTabTrading';
    tBtn.className = refBtn.className.replace(/active/g, '').trim();
    tBtn.textContent = '📈 Trading';
    tBtn.onclick = function() {
      Array.from(bar.querySelectorAll('button')).forEach(b => b.classList.remove('active'));
      tBtn.classList.add('active');
      document.querySelectorAll('.tab-panel, .panel, .tab-pane, .view, main > div, main > section').forEach(el => {
        if (el.id !== 'sanjuTradingPanel' && el.style.display !== 'none') {
          el.classList.remove('active');
          el.style.display = 'none';
        }
      });
      const panel = document.getElementById('sanjuTradingPanel');
      panel.style.display = 'block';
      window.loadTradingData();
      if (!chartTimer) {
        chartTimer = setInterval(() => {
          if (panel.style.display === 'block') window.renderSelectedChart(false);
        }, 15000);
      }
    };
    bar.appendChild(tBtn);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupTradingTabButton);
  else setupTradingTabButton();

  function initTvChart() {
    const c = document.getElementById('tvChartWrap');
    if (!window.LightweightCharts) return false;
    if (!tvChart) {
      c.innerHTML = '';
      tvChart = LightweightCharts.createChart(c, {
        width: c.clientWidth || 340, height: 360,
        layout: { background: { color: '#0b0f17' }, textColor: '#cbd5e1' },
        grid: { vertLines: { color: '#1e293b' }, horzLines: { color: '#1e293b' } },
        rightPriceScale: { borderColor: '#232e42' },
        timeScale: { borderColor: '#232e42', timeVisible: true, secondsVisible: false }
      });
      tvSeries = tvChart.addCandlestickSeries({ upColor:'#22c55e', downColor:'#ef4444', borderVisible:false, wickUpColor:'#22c55e', wickDownColor:'#ef4444' });
      window.addEventListener('resize', () => { if (tvChart && c.clientWidth > 0) tvChart.applyOptions({ width: c.clientWidth }); });
    }
    return true;
  }

  window.setChartTf = function(tf, btn) {
    currentChartTf = tf;
    document.querySelectorAll('[id^="tf-"]').forEach(b => b.classList.remove('st-tf-act'));
    btn.classList.add('st-tf-act');
    window.renderSelectedChart(true);
  };

  window.selectTradeForChart = function(pair) {
    document.getElementById('chartSymbolSelect').value = pair;
    window.renderSelectedChart(true);
    document.getElementById('chartCard').scrollIntoView({ behavior: 'smooth' });
  };

  window.renderSelectedChart = async function(fit) {
    if (!initTvChart()) return;
    const symbol = document.getElementById('chartSymbolSelect').value || 'BTCUSDT';
    try {
      const res = await fetch('/api/trading-chart?symbol=' + encodeURIComponent(symbol) + '&tf=' + encodeURIComponent(currentChartTf));
      const data = await res.json();
      const candles = data.candles || [];
      if (!candles.length) return;
      tvSeries.setData(candles);
      for (const pl of activePriceLines) { try { tvSeries.removePriceLine(pl); } catch {} }
      activePriceLines = [];
      tvSeries.setMarkers([]);

      const trade = (cachedTradingData?.activeTrades || []).find(t => t.pair === symbol);
      const box = document.getElementById('signalAnalysisBox');
      if (trade) {
        const addL = (p, color, title, style) => {
          if (p) activePriceLines.push(tvSeries.createPriceLine({ price: Number(p), color, lineWidth: 2, lineStyle: style || 0, axisLabelVisible: true, title }));
        };
        addL(trade.entry, '#38bdf8', 'ENTRY', 0);
        addL(trade.sl, '#ef4444', 'SL', 0);
        addL(trade.tp1, '#f59e0b', 'TP1', 2);
        addL(trade.tp2, '#22c55e', 'TP2', 0);
        addL(trade.fvgTop, '#a855f7', 'FVG TOP', 3);
        addL(trade.fvgBottom, '#a855f7', 'FVG BOT', 3);

        const refMs = trade.entryCandleTime || (trade.activatedAt ? new Date(trade.activatedAt).getTime() : new Date(trade.createdAt).getTime());
        const sigSec = Math.floor(refMs / 1000);
        let closest = candles[candles.length - 1], minD = Infinity;
        for (const k of candles) { const d = Math.abs(k.time - sigSec); if (d < minD) { minD = d; closest = k; } }
        tvSeries.setMarkers([{
          time: closest.time,
          position: trade.direction === 'SHORT' ? 'aboveBar' : 'belowBar',
          color: trade.direction === 'SHORT' ? '#ef4444' : '#22c55e',
          shape: trade.direction === 'SHORT' ? 'arrowDown' : 'arrowUp',
          text: 'ENTRY ' + trade.direction + ' @ ' + Number(trade.entry).toFixed(2)
        }]);
        box.innerHTML = '<div class="st-an-grid">'
        + '<div class="st-an-item"><b>1. HTF 4H CRT: </b>' + (trade.crtReason || (trade.analysis && trade.analysis.htf) || 'Closed 4H CRT Sweep') + '</div>'
        + '<div class="st-an-item"><b>2. Order Flow: </b>' + (trade.ofReason || (trade.analysis && trade.analysis.orderFlow) || 'OI / CVD / FR Verified') + '</div>'
        + '<div class="st-an-item"><b>3. LTF Sniper: </b>' + (trade.ltfReason || (trade.analysis && trade.analysis.ltf) || '5m MSS + Unmitigated FVG') + '</div>'
        + '<div class="st-an-item"><b>4. Size &amp; Lev: </b>$' + Number(trade.positionSizeUSD || trade.sizeUSD || 0).toFixed(2) + ' (' + (trade.requiredLeverage || trade.leverage || 1) + 'x' + (trade.leverageCapped ? ' MAX' : '') + ')</div>'
        + '</div>';
      } else {
        box.innerHTML = '<div class="st-an-grid">'
          + '<div class="st-an-item"><b>1. HTF 4H CRT: </b>' + (trade.crtReason || (trade.analysis && trade.analysis.htf) || 'Closed 4H CRT Sweep') + '</div>'
          + '<div class="st-an-item"><b>2. Order Flow: </b>' + (trade.ofReason || (trade.analysis && trade.analysis.orderFlow) || 'OI / CVD / FR Verified') + '</div>'
          + '<div class="st-an-item"><b>3. LTF Sniper: </b>' + (trade.ltfReason || (trade.analysis && trade.analysis.ltf) || '5m MSS + Unmitigated FVG') + '</div>'
          + '<div class="st-an-item"><b>4. Size &amp; Lev: </b>$' + Number(trade.positionSizeUSD || trade.positionUsdt || trade.sizeUSD || 0).toFixed(2) + ' (' + (trade.requiredLeverage || trade.safeLeverage || trade.leverage || 1) + 'x' + (trade.leverageCapped ? ' MAX' : '') + ')</div>'
          + '</div>';
      } else {
        box.innerHTML = '<div style="margin-top:8px;font-size:12px;color:#94a3b8;">ℹ️ ' + symbol + ' Live Market Chart</div>';
      }
      if (fit) tvChart.timeScale().fitContent();
    } catch (e) {}
  };

  window.loadTradingData = async function() {
    try {
      const res = await fetch('/api/trading-data');
      const d = await res.json();
      cachedTradingData = d;
      document.getElementById('tBtcRegime').innerHTML = (d.btcRegime?.state || 'UNKNOWN') + '<div style="font-size:11px;color:#94a3b8;">USD ' + Math.round(d.btcRegime?.price || 0) + '</div>';
      document.getElementById('tNewsLock').innerHTML = d.newsStatus?.locked ? '<span class="st-badge st-b-red">LOCKED</span>' : '<span class="st-badge st-b-grn">CLEAR</span>';
      document.getElementById('tStats').textContent = (d.stats?.winRate || 0) + '% | ' + (d.stats?.netR >= 0 ? '+' : '') + (d.stats?.netR || 0).toFixed(2) + 'R';
      document.getElementById('tKillSwitch').innerHTML = d.killSwitch?.locked ? '<span class="st-badge st-b-red">LOCKED</span>' : '<span class="st-badge st-b-grn">SAFE</span>';
      document.getElementById('btnAutoScan').textContent = 'Auto-Scan: ' + (d.autoScanEnabled ? 'ON 🟢' : 'OFF ⚪');
      document.getElementById('btnNewsLock').textContent = 'Manual NewsLock: ' + (d.newsStatus?.manualNewsLock ? 'ON 🔴' : 'OFF ⚪');
      if (d.riskConfig) {
        document.getElementById('riskBal').value = d.riskConfig.balance;
        document.getElementById('riskPct').value = d.riskConfig.riskPercent;
      }
      const trades = d.activeTrades || [];
      const sel = document.getElementById('chartSymbolSelect');
      const allPairs = [...new Set([...trades.map(t => t.pair), 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'])];
      sel.innerHTML = allPairs.map(p => '<option value="' + p + '">' + p + (trades.some(t => t.pair === p) ? ' ⚡' : '') + '</option>').join('');
      if (trades.length > 0) sel.value = trades[0].pair;

      document.getElementById('activeTradesBox').innerHTML = trades.length
        ? trades.map(t => '<div class="st-item" style="cursor:pointer;" data-pair="' + t.pair + '" onclick="selectTradeForChart(this.dataset.pair)"><div class="st-row" style="justify-content:space-between;"><b>' + t.pair + ' (' + t.direction + ') <span class="st-badge st-b-amb">' + t.status + '</span></b><span class="st-badge st-b-blu">📊 View Chart</span></div><div style="margin-top:4px;color:#94a3b8;">Entry: ' + Number(t.entry).toFixed(4) + ' | SL: ' + Number(t.sl).toFixed(4) + ' | TP1: ' + Number(t.tp1).toFixed(4) + ' | TP2: ' + Number(t.tp2).toFixed(4) + '</div></div>').join('')
        : '<span style="color:#94a3b8;">No active trades.</span>';

      const news = d.newsStatus?.upcomingUsdHigh || [];
      document.getElementById('upcomingNewsBox').innerHTML = news.length
        ? news.map(n => '<div class="st-item"><b>' + n.title + '</b><br><span style="color:#94a3b8;">' + new Date(n.dateMs).toLocaleString() + '</span></div>').join('')
        : '<span style="color:#94a3b8;">No upcoming High-Impact USD events.</span>';

      const jr = d.recentJournal || [];
      document.getElementById('journalBox').innerHTML = jr.length
        ? jr.map(j => '<div class="st-item"><b>' + j.pair + ' (' + j.direction + ')</b> — <span class="st-badge ' + (j.realized_r >= 0 ? 'st-b-grn' : 'st-b-red') + '">' + j.outcome + ' (' + j.realized_r + 'R)</span></div>').join('')
        : '<span style="color:#94a3b8;">No closed trades yet.</span>';

      window.renderSelectedChart(true);
    } catch (e) {}
  };

  window.tradingAction = async function(action, payload) {
    document.getElementById('tradingActionMsg').textContent = '⏳ Running ' + action + '...';
    const res = await fetch('/api/trading-action', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ action, payload: payload || {} }) });
    const d = await res.json();
    document.getElementById('tradingActionMsg').textContent = d.message || ('✅ Updated: ' + action);
    window.loadTradingData();
  };

  window.saveRiskCfg = function() {
    window.tradingAction('update_risk', { balance: document.getElementById('riskBal').value, riskPercent: document.getElementById('riskPct').value });
  };
})();
</script>

</body>
</html>`;
}

export function startWebDashboard(sockRef = { current: null }, port = 8080) {
  const server = http.createServer(async (req, res) => {
  const _reqPath = (req.url || '').split('?')[0];
  if (req.method === 'GET' && _reqPath === '/api/trading-data') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(await getTradingDashboardData()));
  }
  if (req.method === 'GET' && _reqPath === '/api/trading-chart') {
    const _u = new URL(req.url, 'http://localhost');
    const candles = await getChartCandles(_u.searchParams.get('symbol') || 'BTCUSDT', _u.searchParams.get('tf') || '5m');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ candles }));
  }
  if (req.method === 'POST' && _reqPath === '/api/trading-action') {
    let _b = '';
    for await (const ch of req) _b += ch;
    const _parsed = _b ? JSON.parse(_b) : {};
    const _out = await executeTradingAction(_parsed.action, _parsed.payload || {});
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(_out));
  }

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
          catalog: loadCatalog(),
          orders: loadOrders()
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/backup') {
        const out = await syncToGitHub('Manual Dashboard Sync');
        sendJson(res, 200, { ok: out.ok !== false, ...out });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/media-info') {
        const body = await readJsonBody(req);
        const items = await searchYouTubeDetails(String(body.query || '').trim(), 4);
        sendJson(res, 200, { ok: true, items });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/media-download') {
        const targetUrl = url.searchParams.get('url') || '';
        const type = url.searchParams.get('type') || 'video';
        const quality = url.searchParams.get('quality') || 'hd';
        const result = type === 'audio' ? await downloadSongAudio(targetUrl) : await downloadSocialVideo(targetUrl, quality);
        const ext = type === 'audio' ? 'mp3' : 'mp4';
        const mime = type === 'audio' ? 'audio/mpeg' : 'video/mp4';
        const stat = fs.statSync(result.filePath);
        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': stat.size,
          'Content-Disposition': `attachment; filename="sanju_media_${Date.now()}.${ext}"`
        });
        const stream = fs.createReadStream(result.filePath);
        stream.on('close', () => cleanupMediaFile(result.filePath));
        stream.pipe(res);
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
