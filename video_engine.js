import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const TMP_DIR = path.resolve('./tmp_media');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const SOCIAL_URL_REGEX = /(https?:\/\/(?:www\.|m\.|vm\.|vt\.|web\.)?(?:facebook\.com|fb\.watch|tiktok\.com|instagram\.com|youtube\.com|youtu\.be)[^\s<>"]+)/i;

export function detectSocialUrl(text = '') {
  const m = String(text).match(SOCIAL_URL_REGEX);
  return m ? m[1] : null;
}

function formatDuration(sec) {
  const s = Math.floor(Number(sec) || 0);
  if (!s) return 'Live / Unknown';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export async function searchYouTubeDetails(query, count = 4) {
  const target = /^https?:\/\//i.test(query) ? query : `ytsearch${count}:${query}`;
  const { stdout } = await execFileAsync(
    'yt-dlp',
    ['--dump-single-json', '--flat-playlist', '--no-warnings', target],
    { timeout: 25000 }
  );
  const data = JSON.parse(stdout || '{}');
  const rawEntries = Array.isArray(data.entries) && data.entries.length ? data.entries : [data];
  return rawEntries
    .filter(e => e && (e.id || e.webpage_url || e.url))
    .slice(0, count)
    .map(e => {
      const id = e.id || '';
      const url = e.webpage_url || (id ? `https://www.youtube.com/watch?v=${id}` : e.url);
      const thumb =
        e.thumbnail ||
        (Array.isArray(e.thumbnails) && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : '') ||
        (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '');
      return {
        id,
        title: e.title || query,
        channel: e.channel || e.uploader || 'YouTube',
        duration: e.duration_string || formatDuration(e.duration),
        views: e.view_count ? Number(e.view_count).toLocaleString() : 'N/A',
        url,
        thumbnail: thumb
      };
    });
}

async function fetchTimeout(url, options = {}, ms = 18000) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function unwrapShareUrl(rawUrl) {
  let target = String(rawUrl || '').trim();
  if (!target || !/^https?:\/\//i.test(target)) return target;

  try {
    const u = new URL(target);
    if (u.pathname.includes('/login') && u.searchParams.get('next')) {
      target = decodeURIComponent(u.searchParams.get('next'));
    }
  } catch {}

  const needsUnwrap = /\/share\/|fb\.watch|vt\.tiktok\.com|vm\.tiktok\.com|youtu\.be/i.test(target);
  if (!needsUnwrap) return target;

  const headerVariants = [
    { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
    { 'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
    { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36' }
  ];

  try {
    const resolved = await Promise.any(
      headerVariants.map(async (headers) => {
        const res = await fetchTimeout(target, { method: 'GET', redirect: 'follow', headers }, 12000);
        const finalUrl = res.url || target;
        if (finalUrl.includes('/login') && finalUrl.includes('next=')) {
          const u = new URL(finalUrl);
          const next = u.searchParams.get('next');
          if (next) return decodeURIComponent(next);
        }
        if (finalUrl && finalUrl !== target) return finalUrl;
        const html = await res.text().catch(() => '');
        const og = html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
        if (og && og[1]) return og[1].replace(/&amp;/g, '&');
        return target;
      })
    );
    return resolved || target;
  } catch {
    return target;
  }
}

async function downloadUrlToFile(mediaUrl, outPath) {
  const res = await fetchTimeout(
    mediaUrl,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      }
    },
    45000
  );
  if (!res.ok) throw new Error(`Stream download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 15000) throw new Error('Downloaded stream too small');
  if (buf.length > 56 * 1024 * 1024) throw new Error('Stream exceeds 55MB limit');
  fs.writeFileSync(outPath, buf);
  return outPath;
}

async function engineDirectStream(url, outPath) {
  const uaList = [
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
  ];
  const html = await Promise.any(
    uaList.map(async (ua) => {
      const res = await fetchTimeout(url, { headers: { 'User-Agent': ua } }, 15000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text || text.length < 500) throw new Error('Empty HTML');
      return text;
    })
  );

  const patterns = [
    /"playable_url_quality_hd":"([^"]+)"/,
    /"hd_src":"([^"]+)"/,
    /"playable_url":"([^"]+)"/,
    /"sd_src":"([^"]+)"/,
    /<meta[^>]+property=["']og:video(?::url)?["'][^>]+content=["']([^"']+)["']/i
  ];

  const foundUrls = [];
  for (const re of patterns) {
    const m = html.match(re);
    if (m && m[1]) {
      const clean = m[1].replace(/\\u0025/g, '%').replace(/\\\//g, '/').replace(/&amp;/g, '&');
      if (clean.startsWith('http')) foundUrls.push(clean);
    }
  }
  if (!foundUrls.length) throw new Error('No direct stream URL found');

  foundUrls.sort((a, b) => {
    const score = (u) => (/avc1|h264/i.test(u) ? 2 : /av01|av1/i.test(u) ? -2 : 0);
    return score(b) - score(a);
  });

  return await downloadUrlToFile(foundUrls[0], outPath);
}

async function engineCloudApis(url, outPath) {
  const tasks = [];

  if (/tiktok\.com/i.test(url)) {
    tasks.push(
      (async () => {
        const res = await fetchTimeout(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {}, 18000);
        const data = await res.json();
        const media = data?.data?.hdplay || data?.data?.play;
        if (!media) throw new Error('TikWM no media');
        return await downloadUrlToFile(media, outPath);
      })()
    );
  }

  if (/facebook\.com|fb\.watch/i.test(url)) {
    tasks.push(
      (async () => {
        const form = new URLSearchParams({ URLz: url });
        const res = await fetchTimeout('https://fdown.net/download.php', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'
          },
          body: form.toString()
        }, 18000);
        const html = await res.text();
        const hd = html.match(/id="hdlink"[^>]+href="([^"]+)"/i);
        const sd = html.match(/id="sdlink"[^>]+href="([^"]+)"/i);
        const link = (hd && hd[1]) || (sd && sd[1]);
        if (!link) throw new Error('FDown no link');
        return await downloadUrlToFile(link.replace(/&amp;/g, '&'), outPath);
      })()
    );
  }

  tasks.push(
    (async () => {
      const res = await fetchTimeout(`https://vkrdownloader.xyz/server?api_key=vkrdownloader&vkr=${encodeURIComponent(url)}`, {}, 18000);
      const data = await res.json();
      const downloads = data?.data?.downloads || [];
      const h264 = downloads.find(d => /mp4/i.test(d.format_id || d.ext || '') && d.url);
      const media = h264?.url || downloads[0]?.url;
      if (!media) throw new Error('VKR no media');
      return await downloadUrlToFile(media, outPath);
    })()
  );

  return await Promise.any(tasks);
}

async function engineYtDlp(target, outPath, quality = 'hd') {
  const fmt =
    quality === '480'
      ? 'bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480][ext=mp4]/b[height<=480]/b'
      : quality === '720'
      ? 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[height<=720]/b'
      : 'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b';

  const args = [
    '--no-playlist',
    '--max-filesize', '55M',
    '-f', fmt,
    '--merge-output-format', 'mp4',
    '-o', outPath,
    target
  ];
  await execFileAsync('yt-dlp', args, { timeout: 90000 });
  if (!fs.existsSync(outPath)) throw new Error('yt-dlp output missing');
  return outPath;
}

export async function normalizeForWhatsApp(inputPath) {
  const normalizedPath = inputPath.replace(/\.mp4$/i, '_wa.mp4');
  let codec = '';
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'default=noprint_wrappers=1:nokey=1', inputPath],
      { timeout: 15000 }
    );
    codec = String(stdout || '').trim().toLowerCase();
  } catch {
    codec = '';
  }

  if (codec === 'h264') {
    await execFileAsync('ffmpeg', ['-y', '-i', inputPath, '-c', 'copy', '-movflags', '+faststart', normalizedPath], { timeout: 30000 });
  } else {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inputPath, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', normalizedPath],
      { timeout: 120000 }
    );
  }
  try { fs.unlinkSync(inputPath); } catch {}
  return normalizedPath;
}

export async function downloadSocialVideo(rawInput, quality = 'hd') {
  const input = String(rawInput || '').trim();
  const isUrl = /^https?:\/\//i.test(input);
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 9999)}`;

  if (!isUrl) {
    const rawOut = path.join(TMP_DIR, `vid_search_${stamp}.mp4`);
    await engineYtDlp(`ytsearch1:${input}`, rawOut, quality);
    const finalPath = await normalizeForWhatsApp(rawOut);
    return { filePath: finalPath, type: 'video', resolvedUrl: input };
  }

  const resolvedUrl = await unwrapShareUrl(input);
  if (quality === '480' || quality === '720') {
    const rawOut = path.join(TMP_DIR, `vid_q_${stamp}.mp4`);
    await engineYtDlp(resolvedUrl, rawOut, quality);
    const finalPath = await normalizeForWhatsApp(rawOut);
    return { filePath: finalPath, type: 'video', resolvedUrl };
  }

  const rawOut1 = path.join(TMP_DIR, `vid1_${stamp}.mp4`);
  const rawOut2 = path.join(TMP_DIR, `vid2_${stamp}.mp4`);
  const rawOut3 = path.join(TMP_DIR, `vid3_${stamp}.mp4`);

  let winnerPath = '';
  try {
    winnerPath = await Promise.any([
      engineDirectStream(resolvedUrl, rawOut1),
      engineCloudApis(resolvedUrl, rawOut2),
      engineYtDlp(resolvedUrl, rawOut3, quality)
    ]);
  } catch (err) {
    const details = err?.errors ? err.errors.map(e => e.message).join(' | ') : err.message;
    throw new Error(`වීඩියෝව බාගත කිරීමට නොහැකි විය (${details})`);
  } finally {
    for (const p of [rawOut1, rawOut2, rawOut3]) {
      if (p !== winnerPath && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch {}
      }
    }
  }

  const finalPath = await normalizeForWhatsApp(winnerPath);
  return { filePath: finalPath, type: 'video', resolvedUrl };
}

export async function downloadSongAudio(queryOrUrl) {
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 9999)}`;
  const outTemplate = path.join(TMP_DIR, `song_${stamp}.%(ext)s`);
  const target = /^https?:\/\//i.test(queryOrUrl) ? queryOrUrl : `ytsearch1:${queryOrUrl}`;
  await execFileAsync(
    'yt-dlp',
    ['--no-playlist', '--max-filesize', '35M', '-x', '--audio-format', 'mp3', '--audio-quality', '128K', '-o', outTemplate, target],
    { timeout: 90000 }
  );
  const mp3Path = path.join(TMP_DIR, `song_${stamp}.mp3`);
  if (!fs.existsSync(mp3Path)) throw new Error('Audio extraction failed');
  return { filePath: mp3Path, type: 'audio', title: queryOrUrl };
}

export function cleanupMediaFile(filePath) {
  if (filePath && fs.existsSync(filePath)) {
    try { fs.unlinkSync(filePath); } catch {}
  }
}
