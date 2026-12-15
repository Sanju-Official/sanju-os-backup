import fs from 'node:fs';
import path from 'node:path';

const META_PATH = path.resolve('./sanju_meta.json');

const DEFAULT_META = {
  name: 'SANJU OS',
  version: '1.0',
  updatedAt: new Date().toISOString(),
  history: [{ version: '1.0', note: 'Initial SANJU OS release', date: new Date().toISOString() }]
};

export function getSanjuMeta() {
  try {
    if (!fs.existsSync(META_PATH)) {
      fs.writeFileSync(META_PATH, JSON.stringify(DEFAULT_META, null, 2));
      return { ...DEFAULT_META };
    }
    const raw = fs.readFileSync(META_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.version) parsed.version = '1.0';
    return parsed;
  } catch {
    return { ...DEFAULT_META };
  }
}

export function getSanjuVersionNum() {
  return String(getSanjuMeta().version || '1.0');
}

export function bumpSanjuVersion(note = 'System auto-evolution') {
  const meta = getSanjuMeta();
  const parts = String(meta.version || '1.0').split('.').map(n => parseInt(n, 10) || 0);
  const major = parts[0] || 1;
  const minor = (parts[1] || 0) + 1;
  const nextVersion = `${major}.${minor}`;
  const now = new Date().toISOString();
  meta.version = nextVersion;
  meta.updatedAt = now;
  if (!Array.isArray(meta.history)) meta.history = [];
  meta.history.unshift({ version: nextVersion, note, date: now });
  meta.history = meta.history.slice(0, 30);
  fs.writeFileSync(META_PATH, JSON.stringify(meta, null, 2));
  return meta;
}

export function getSanjuFooter() {
  return `⚡ *POWERED BY SANJU v${getSanjuVersionNum()}*`;
}

export function applyAutoBranding(text = '') {
  const clean = String(text || '')
    .replace(/(?:\r?\n)*⚡\s*\*?POWERED BY SANJU v[\d.]+\*?/gi, '')
    .trimEnd();
  if (!clean) return getSanjuFooter();
  return `${clean}\n\n${getSanjuFooter()}`;
}
