import { SANJU_SYSTEM_PROMPT } from "./sanju_persona.js";
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';

dns.setDefaultResultOrder('ipv4first');

const ENV_PATH = path.resolve('./.env');
const REQUEST_TIMEOUT_MS = 55000;

const state = {
  providerMode: 'AUTO',
  geminiKey: '',
  groqKey: '',
  cachedGeminiModel: '',
  cachedGroqModel: '',
  discoveredGeminiModels: [],
  discoveredGroqModels: []
};

export function loadEnv() {
  try {
    if (!fs.existsSync(ENV_PATH)) return;
    const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      let val = trimmed.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {}
  state.geminiKey = process.env.GEMINI_API_KEY || state.geminiKey || '';
  state.groqKey = process.env.GROQ_API_KEY || state.groqKey || '';
  if (process.env.AI_PROVIDER) {
    const mode = process.env.AI_PROVIDER.toUpperCase();
    if (['AUTO', 'GEMINI', 'GROQ'].includes(mode)) state.providerMode = mode;
  }
}

loadEnv();

export function getAIState() {
  return {
    providerMode: state.providerMode,
    hasGeminiKey: Boolean(state.geminiKey),
    hasGroqKey: Boolean(state.groqKey),
    cachedGeminiModel: state.cachedGeminiModel || 'auto-discover',
    cachedGroqModel: state.cachedGroqModel || 'auto-discover'
  };
}

export function setAIProvider(mode) {
  const m = String(mode || '').toUpperCase();
  if (['AUTO', 'GEMINI', 'GROQ'].includes(m)) {
    state.providerMode = m;
  }
  return state.providerMode;
}

export function saveApiKeys({ geminiKey, groqKey }) {
  if (typeof geminiKey === 'string' && geminiKey.trim()) {
    state.geminiKey = geminiKey.trim();
    process.env.GEMINI_API_KEY = state.geminiKey;
    state.cachedGeminiModel = '';
    state.discoveredGeminiModels = [];
  }
  if (typeof groqKey === 'string' && groqKey.trim()) {
    state.groqKey = groqKey.trim();
    process.env.GROQ_API_KEY = state.groqKey;
    state.cachedGroqModel = '';
    state.discoveredGroqModels = [];
  }
  const existing = {};
  if (fs.existsSync(ENV_PATH)) {
    for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
      const idx = line.indexOf('=');
      if (idx > 0) existing[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  if (state.geminiKey) existing.GEMINI_API_KEY = state.geminiKey;
  if (state.groqKey) existing.GROQ_API_KEY = state.groqKey;
  existing.AI_PROVIDER = state.providerMode;
  const out = Object.entries(existing).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  fs.writeFileSync(ENV_PATH, out);
  return getAIState();
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverGeminiModels(apiKey) {
  if (!apiKey) return [];
  const res = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  if (!res.ok) throw new Error(`Gemini model discovery HTTP ${res.status}`);
  const data = await res.json();
  const models = (data.models || [])
    .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map(m => String(m.name || '').replace(/^models\//, ''))
    .filter(name => /gemini/i.test(name) && !/embedding|aqa|imagen|veo|tts/i.test(name));

  models.sort((a, b) => {
    const score = (n) => {
      let s = 0;
      if (/flash/i.test(n)) s += 50;
      if (/2\.5|2\.0|3\./.test(n)) s += 30;
      if (/lite/i.test(n)) s -= 5;
      if (/exp|preview/i.test(n)) s -= 2;
      return s;
    };
    return score(b) - score(a);
  });

  state.discoveredGeminiModels = models;
  if (models.length && !state.cachedGeminiModel) state.cachedGeminiModel = models[0];
  return models;
}

export async function discoverGroqModels(apiKey) {
  if (!apiKey) return [];
  const res = await fetchWithTimeout('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  if (!res.ok) throw new Error(`Groq model discovery HTTP ${res.status}`);
  const data = await res.json();
  const models = (data.data || [])
    .filter(m => m.active !== false)
    .map(m => m.id)
    .filter(id => id && !/whisper|tts|guard|embed|distil/i.test(id));

  models.sort((a, b) => {
    const score = (n) => {
      let s = 0;
      if (/llama-3\.3|llama-4|qwen|deepseek/i.test(n)) s += 40;
      if (/70b|versatile/i.test(n)) s += 20;
      if (/instant|8b/i.test(n)) s += 10;
      return s;
    };
    return score(b) - score(a);
  });

  state.discoveredGroqModels = models;
  if (models.length && !state.cachedGroqModel) state.cachedGroqModel = models[0];
  return models;
}

async function callGemini({ prompt, systemPrompt, imageBase64, mimeType }) {
  if (!state.geminiKey) throw new Error('Gemini API key not configured');
  if (!state.cachedGeminiModel || !state.discoveredGeminiModels.length) {
    await discoverGeminiModels(state.geminiKey);
  }
  const candidates = Array.from(new Set([state.cachedGeminiModel, ...state.discoveredGeminiModels].filter(Boolean)));
  if (!candidates.length) throw new Error('No Gemini models available from live discovery');

  const parts = [];
  if (imageBase64) {
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/jpeg',
        data: imageBase64.replace(/^data:[^;]+;base64,/, '')
      }
    });
  }
  parts.push({ text: prompt || 'Analyze this image and reply in Sinhala.' });

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.6, maxOutputTokens: 2048 }
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  let lastErr = null;
  for (const model of candidates.slice(0, 4)) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(state.geminiKey)}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if ([400, 404, 429, 503].includes(res.status)) {
      lastErr = new Error(`Gemini ${model} HTTP ${res.status}`);
      await discoverGeminiModels(state.geminiKey).catch(() => {});
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
    if (text) {
      state.cachedGeminiModel = model;
      return { text, provider: 'Gemini', model };
    }
  }
  throw lastErr || new Error('Gemini failed across all discovered models');
}

async function callGroq({ prompt, systemPrompt, imageBase64, mimeType }) {
  if (!state.groqKey) throw new Error('Groq API key not configured');

  let candidates = [];
  if (imageBase64) {
    candidates = ['meta-llama/llama-4-scout-17b-16e-instruct'];
  } else {
    if (!state.cachedGroqModel || !state.discoveredGroqModels.length) {
      await discoverGroqModels(state.groqKey);
    }
    candidates = Array.from(new Set([state.cachedGroqModel, ...state.discoveredGroqModels].filter(Boolean)));
  }
  if (!candidates.length) throw new Error('No Groq models available from live discovery');

  const userContent = imageBase64
    ? [
        { type: 'text', text: prompt || 'Analyze this image and reply in Sinhala.' },
        {
          type: 'image_url',
          image_url: {
            url: `data:${mimeType || 'image/jpeg'};base64,${imageBase64.replace(/^data:[^;]+;base64,/, '')}`
          }
        }
      ]
    : prompt;

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userContent });

  let lastErr = null;
  for (const model of candidates.slice(0, 4)) {
    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.groqKey}`
      },
      body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 2048 })
    });

    if ([400, 404, 429, 503].includes(res.status)) {
      lastErr = new Error(`Groq ${model} HTTP ${res.status}`);
      if (!imageBase64) await discoverGroqModels(state.groqKey).catch(() => {});
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Groq HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (text) {
      if (!imageBase64) state.cachedGroqModel = model;
      return { text, provider: 'Groq', model };
    }
  }
  throw lastErr || new Error('Groq failed across all discovered models');
}

export async function askAI({ prompt, systemPrompt = '', imageBase64 = '', mimeType = 'image/jpeg', preferProvider = '' }) {
  const mode = (preferProvider || state.providerMode || 'AUTO').toUpperCase();
  let baseSystem =
    systemPrompt ||
    'You are SANJU, a helpful, intelligent personal and business AI assistant running on Android Termux. Reply naturally in clear Sinhala and English as appropriate. Never discuss cryptocurrency, stocks, or trading.';

  const order =
    mode === 'GEMINI'
      ? ['GEMINI', 'GROQ']
      : mode === 'GROQ'
      ? ['GROQ', 'GEMINI']
      : ['GEMINI', 'GROQ'];

  if (!systemPrompt) { baseSystem = SANJU_SYSTEM_PROMPT; } // SANJU_OVERRIDE
    const errors = [];
  for (const provider of order) {
    try {
      if (provider === 'GEMINI' && state.geminiKey) {
        return await callGemini({ prompt, systemPrompt: baseSystem, imageBase64, mimeType });
      }
      if (provider === 'GROQ' && state.groqKey) {
        return await callGroq({ prompt, systemPrompt: baseSystem, imageBase64, mimeType });
      }
    } catch (err) {
      errors.push(`${provider}: ${err.message}`);
    }
  }

  if (!state.geminiKey && !state.groqKey) {
    throw new Error('⚠️ API Keys සකසා නැත! `.env` ගොනුවට හෝ Web Dashboard (http://localhost:8080) හරහා GEMINI_API_KEY හෝ GROQ_API_KEY ඇතුළත් කරන්න.');
  }
  throw new Error(`AI Engine Error (${errors.join(' | ')})`);
}
