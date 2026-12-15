import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve('./');
const WATCH_EXTS = new Set(['.js', '.json', '.sh', '.md']);
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'auth_info', 'tmp_media']);

let debounceTimer = null;
let isSyncing = false;
let pendingSync = false;

export async function syncToGitHub(reason = 'Auto-backup') {
  if (isSyncing) {
    pendingSync = true;
    return { skipped: true };
  }
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    return { ok: false, error: 'Git repository not initialized' };
  }

  isSyncing = true;
  try {
    await execFileAsync('git', ['add', '-A'], { cwd: ROOT, timeout: 15000 });
    const { stdout: status } = await execFileAsync('git', ['status', '--porcelain'], { cwd: ROOT, timeout: 10000 });
    if (!status.trim()) {
      return { ok: true, changed: false };
    }
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    await execFileAsync('git', ['commit', '-m', `⚡ SANJU ${reason} (${stamp})`], { cwd: ROOT, timeout: 15000 });
    await execFileAsync('git', ['push', '-u', 'origin', 'main'], { cwd: ROOT, timeout: 45000 });
    console.log(`☁️ GitHub Auto-Backup synced: ${reason}`);
    return { ok: true, changed: true };
  } catch (err) {
    console.error('⚠️ GitHub sync warning:', err.message);
    return { ok: false, error: err.message };
  } finally {
    isSyncing = false;
    if (pendingSync) {
      pendingSync = false;
      setTimeout(() => syncToGitHub('Queued update'), 2000);
    }
  }
}

export function startGitHubAutoBackup() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    console.log('ℹ️ GitHub Auto-Backup: .git not found yet (skipping watcher).');
    return;
  }
  try {
    fs.watch(ROOT, { recursive: false }, (eventType, filename) => {
      if (!filename) return;
      const base = path.basename(filename);
      if (IGNORE_DIRS.has(base) || base === '.env') return;
      const ext = path.extname(base).toLowerCase();
      if (!WATCH_EXTS.has(ext)) return;

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        syncToGitHub(`Auto-update: ${base}`);
      }, 4000);
    });
    console.log('☁️ GitHub Real-Time Auto-Backup Watcher Active!');
  } catch (err) {
    console.error('GitHub watcher error:', err.message);
  }
}
