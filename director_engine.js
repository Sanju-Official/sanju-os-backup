import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

const NOVA_DIRECTOR_SYSTEM_PROMPT = `You are NOVA-Director, an autonomous AI Video Production Director for a smartphone (Termux + FFmpeg) pipeline.
Analyze the user's request and automatically decide the exact format, aspect ratio, pacing, color mood, voice, visuals, and whether web research is needed.

FORMAT RULES:
- If user asks for a Reel, TikTok, or Shorts -> aspect_ratio: "9:16", style_preset: "realistic_cinematic" or "tech_promo", scene duration 2.5-4s, punchy hook, CapCut yellow subtitles.
- If user asks for a Film, Short Film, Movie, Documentary, or YouTube video -> aspect_ratio: "16:9", style_preset: "storytelling" or "documentary" or "horror_mystery", scene duration 4-6s, cinematic color grading, white cinema subtitles.
- If user asks for an Instagram/FB square post -> aspect_ratio: "1:1".
- Detect language ("si" for Sinhala, "en" for English). Voice: "si-LK-SameeraNeural" (male) / "si-LK-ThiliniNeural" (female) for Sinhala; "en-US-AndrewNeural" / "en-US-AriaNeural" for English.
- ALL "stock_query", "ai_image_prompt", and "research_queries" MUST be in English.

Respond ONLY with valid raw JSON (no markdown fences):
{
  "meta": {
    "topic": "string",
    "format_type": "reel | film | documentary | post",
    "language": "si",
    "style_preset": "realistic_cinematic | documentary | storytelling | tech_promo | horror_mystery",
    "aspect_ratio": "9:16 | 16:9 | 1:1",
    "target_duration_sec": 30,
    "needs_web_research": true,
    "research_queries": ["english topic query"]
  },
  "audio_config": {
    "tts_engine": "edge-tts",
    "tts_voice": "si-LK-SameeraNeural",
    "tts_rate": "+5%",
    "bgm_mood": "cinematic ambient",
    "bgm_volume": 0.15
  },
  "style_config": {
    "ffmpeg_color_filter": "eq=contrast=1.12:saturation=0.95",
    "subtitle_style": "capcut_pop_yellow | cinema_white"
  },
  "scenes": [
    {
      "scene_id": 1,
      "duration_sec": 3.5,
      "narration": "Spoken line for TTS",
      "subtitle_text": "Short text for screen",
      "visual_type": "stock_video | ai_realistic_image",
      "stock_query": "english search keywords",
      "ai_image_prompt": "detailed photorealistic prompt if ai_realistic_image, else null",
      "camera_motion": "zoom_in | zoom_out | pan_left"
    }
  ],
  "social_metadata": {
    "caption": "Engaging post caption",
    "hashtags": ["#tag1", "#tag2"]
  }
}`;

async function runFreeWebResearch(queries = []) {
  const facts = [];
  for (const q of queries.slice(0, 2)) {
    try {
      const ddg = await axios.get('https://api.duckduckgo.com/', {
        params: { q, format: 'json', no_html: 1, skip_disambig: 1 },
        timeout: 8000
      });
      if (ddg.data?.AbstractText) facts.push(ddg.data.AbstractText);

      const wiki = await axios.get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q.replace(/\s+/g, '_'))}`, {
        timeout: 8000
      });
      if (wiki.data?.extract) facts.push(wiki.data.extract.slice(0, 500));
    } catch {}
  }
  return facts.join('\n').slice(0, 1200);
}

async function callAI(systemMsg, userMsg, askAI) {
  const groqKey = process.env.GROQ_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (groqKey) {
    try {
      const mRes = await axios.get('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${groqKey}` },
        timeout: 15000
      });
      const models = (mRes.data?.data || [])
        .map(m => m.id)
        .filter(id => !/whisper|tts|orpheus|guard|safeguard/i.test(id));
      const preferred = models.find(id => /llama-3\.3|llama-3\.1/i.test(id)) || models.find(id => /llama|mixtral|gemma/i.test(id)) || models[0];
      if (preferred) {
        console.log('[Director] Groq picked:', preferred);
        const res = await axios.post(
          'https://api.groq.com/openai/v1/chat/completions',
          {
            model: preferred,
            messages: [
              { role: 'system', content: systemMsg },
              { role: 'user', content: userMsg }
            ],
            temperature: 0.5,
            max_tokens: 2048
          },
          { headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' }, timeout: 30000 }
        );
        const content = res.data?.choices?.[0]?.message?.content;
        if (content) return content;
      }
    } catch (e) {
      console.warn('[Director] Groq err:', e.response?.data?.error?.message || e.message);
    }
  }

  if (geminiKey) {
    try {
      const gRes = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}`, { timeout: 15000 });
      const gModels = (gRes.data?.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map(m => m.name.replace(/^models\//, ''));
      const gModel = gModels.find(n => /2\.5-flash|2\.0-flash|1\.5-flash/i.test(n)) || gModels[0];
      if (gModel) {
        console.log('[Director] Gemini picked:', gModel);
        const res = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${geminiKey}`,
          { contents: [{ parts: [{ text: `${systemMsg}\n\n${userMsg}` }] }] },
          { timeout: 30000 }
        );
        const content = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (content) return content;
      }
    } catch (e) {
      console.warn('[Director] Gemini err:', e.response?.data?.error?.message || e.message);
    }
  }

  if (askAI) return await askAI(`${systemMsg}\n\n${userMsg}`);
  throw new Error('No AI API key available for NOVA-Director');
}

function extractJson(raw) {
  if (!raw) throw new Error('Empty AI response');
  let str = typeof raw === 'string'
    ? raw
    : (raw.text || raw.reply || raw.response || raw.content || raw.answer || JSON.stringify(raw));
  let cleaned = str.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) {
    console.error('[Director] Raw AI response:', cleaned.slice(0, 300));
    throw new Error('No JSON object found in AI response');
  }
  let jsonStr = cleaned.slice(start, end + 1)
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/([\[,]\s*)(#[A-Za-z0-9_]+)/g, '$1"$2"');
  return JSON.parse(jsonStr);
}

function getDimensions(aspectRatio) {
  if (aspectRatio === '16:9') return { w: 1280, h: 720, isLandscape: true };
  if (aspectRatio === '1:1') return { w: 1080, h: 1080, isLandscape: false };
  return { w: 1080, h: 1920, isLandscape: false };
}

function findBestFont() {
  const candidates = [
    path.resolve('./fonts/NotoSansSinhala-Bold.ttf'),
    path.resolve('./fonts/NotoSansSinhala-Regular.ttf'),
    '/system/fonts/NotoSansSinhala-Bold.ttf',
    '/system/fonts/NotoSansSinhala-Regular.ttf',
    '/system/fonts/Roboto-Bold.ttf'
  ];
  return candidates.find(p => fs.existsSync(p) && fs.statSync(p).size > 5000) || null;
}

function wrapSubtitle(text, maxChars = 24) {
  const words = (text || '').trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > maxChars) {
      if (current) lines.push(current);
      current = w;
    } else {
      current = (current + ' ' + w).trim();
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3).join('\n');
}

async function ensureAmbientBgm() {
  const customBgm = path.resolve('./assets/bgm.mp3');
  if (fs.existsSync(customBgm)) return customBgm;
  const dir = path.resolve('./assets');
  fs.mkdirSync(dir, { recursive: true });
  const ambientPath = path.join(dir, 'bgm_ambient.mp3');
  if (!fs.existsSync(ambientPath)) {
    await execAsync(
      `ffmpeg -y -f lavfi -i "sine=frequency=110:duration=15" -f lavfi -i "sine=frequency=164.81:duration=15" -f lavfi -i "sine=frequency=220:duration=15" -filter_complex "amix=inputs=3,lowpass=f=420,afade=t=in:st=0:d=2,afade=t=out:st=13:d=2,volume=0.14" "${ambientPath}"`,
      { timeout: 20000 }
    );
  }
  return ambientPath;
}

async function getAudioDuration(filePath) {
  try {
    const { stdout } = await execAsync(
      `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${filePath}"`,
      { timeout: 10000 }
    );
    const d = parseFloat(stdout.trim());
    return !isNaN(d) && d > 0 ? d : 3.5;
  } catch {
    return 3.5;
  }
}

async function downloadFile(url, destPath) {
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000 });
  fs.writeFileSync(destPath, Buffer.from(res.data));
}

async function fetchAiHordeImage(prompt, dims, destPath) {
  const w = dims.isLandscape ? 1024 : 576;
  const h = dims.isLandscape ? 576 : 1024;
  const submit = await axios.post(
    'https://stablehorde.net/api/v2/generate/async',
    {
      prompt: `${prompt}, photorealistic, cinematic lighting, 8k, sharp focus`,
      params: { width: w, height: h, steps: 20, n: 1 },
      nsfw: false
    },
    { headers: { apikey: '0000000000', 'Content-Type': 'application/json' }, timeout: 12000 }
  );
  const id = submit.data?.id;
  if (!id) throw new Error('No AI Horde job ID');

  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 3000));
    const st = await axios.get(`https://stablehorde.net/api/v2/generate/status/${id}`, { timeout: 10000 });
    if (st.data?.done && st.data?.generations?.[0]?.img) {
      await downloadFile(st.data.generations[0].img, destPath);
      return true;
    }
  }
  throw new Error('AI Horde timeout');
}

async function fetchSceneMedia(scene, dims, workDir, idx) {
  const pixabayKey = process.env.PIXABAY_API_KEY || '';
  const pexelsKey = process.env.PEXELS_API_KEY || '';
  const vidPath = path.join(workDir, `raw_${idx}.mp4`);
  const imgPath = path.join(workDir, `raw_${idx}.jpg`);
  const query = scene.stock_query || 'technology';

  if (scene.visual_type === 'stock_video' && pixabayKey && scene.stock_query) {
    try {
      const res = await axios.get('https://pixabay.com/api/videos/', {
        params: { key: pixabayKey, q: scene.stock_query, per_page: 3 },
        timeout: 12000
      });
      const hit = res.data?.hits?.[0];
      const videoUrl = hit?.videos?.medium?.url || hit?.videos?.small?.url;
      if (videoUrl) {
        await downloadFile(videoUrl, vidPath);
        return { type: 'video', path: vidPath };
      }
    } catch {}
  }

  if (scene.visual_type === 'stock_video' && pexelsKey && scene.stock_query) {
    try {
      const res = await axios.get('https://api.pexels.com/videos/search', {
        params: { query: scene.stock_query, orientation: dims.isLandscape ? 'landscape' : 'portrait', per_page: 2 },
        headers: { Authorization: pexelsKey },
        timeout: 12000
      });
      const files = res.data?.videos?.[0]?.video_files || [];
      const hd = files.find(f => f.quality === 'hd') || files[0];
      if (hd?.link) {
        await downloadFile(hd.link, vidPath);
        return { type: 'video', path: vidPath };
      }
    } catch {}
  }

  if (scene.visual_type === 'ai_realistic_image' && scene.ai_image_prompt) {
    try {
      await fetchAiHordeImage(scene.ai_image_prompt, dims, imgPath);
      if (fs.existsSync(imgPath) && fs.statSync(imgPath).size > 4000) return { type: 'image', path: imgPath };
    } catch {}
  }

  try {
    const wRes = await axios.get('https://commons.wikimedia.org/w/api.php', {
      params: {
        action: 'query', generator: 'search', gsrnamespace: 6, gsrsearch: query,
        gsrlimit: 5, prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: dims.w, format: 'json'
      },
      headers: { 'User-Agent': 'NOVA-Director/1.0' },
      timeout: 10000
    });
    const pages = Object.values(wRes.data?.query?.pages || {});
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (info && /image\/(jpeg|jpg|png)/i.test(info.mime || '')) {
        await downloadFile(info.thumburl || info.url, imgPath);
        if (fs.existsSync(imgPath) && fs.statSync(imgPath).size > 4000) return { type: 'image', path: imgPath };
      }
    }
  } catch {}

  try {
    const tags = query.split(/\s+/).slice(0, 3).join(',');
    const url = `https://loremflickr.com/${dims.w}/${dims.h}/${encodeURIComponent(tags)}?lock=${idx + 1}`;
    await downloadFile(url, imgPath);
    if (fs.existsSync(imgPath) && fs.statSync(imgPath).size > 4000) return { type: 'image', path: imgPath };
  } catch {}

  await execAsync(`ffmpeg -y -f lavfi -i color=c=#0f172a:s=${dims.w}x${dims.h}:d=1 -frames:v 1 "${imgPath}"`, { timeout: 15000 });
  return { type: 'image', path: imgPath };
}

async function generateSceneTts(text, voice, rate, outMp3) {
  const safeText = (text || '...').replace(/"/g, "'").replace(/[`$\\]/g, '');
  try {
    await execAsync(
      `edge-tts --voice "${voice || 'si-LK-SameeraNeural'}" --rate="${rate || '+0%'}" --text "${safeText}" --write-media "${outMp3}"`,
      { timeout: 30000 }
    );
  } catch {
    await execAsync(`ffmpeg -y -f lavfi -i anullsrc=r=44100:cl=stereo -t 3.0 "${outMp3}"`, { timeout: 10000 });
  }
}

async function renderSceneClip(media, audioPath, durationSec, motion, subtitleText, dims, styleCfg, workDir, idx, outClip) {
  const dur = Math.max(2.0, durationSec).toFixed(2);
  const fps = 30;
  const totalFrames = Math.ceil(parseFloat(dur) * fps);

  const isCinema = dims.isLandscape || styleCfg?.subtitle_style === 'cinema_white';
  const subFile = path.join(workDir, `sub_${idx}.txt`);
  const wrapped = wrapSubtitle(subtitleText, isCinema ? 42 : 22);
  fs.writeFileSync(subFile, wrapped || ' ');

  const fontPath = findBestFont();
  const fontArg = fontPath ? `fontfile='${fontPath.replace(/:/g, '\\:')}':` : '';
  const fontSize = isCinema ? 36 : 54;
  const fontColor = isCinema ? 'white' : 'yellow';
  const yPos = isCinema ? 'h-110' : 'h-380';
  const colorFilter = isCinema ? 'eq=contrast=1.16:saturation=0.88:brightness=-0.02' : 'eq=contrast=1.10:saturation=1.05';

  const drawTextFilter = wrapped
    ? `,drawtext=${fontArg}textfile='${subFile.replace(/:/g, '\\:')}':fontsize=${fontSize}:fontcolor=${fontColor}:borderw=3:bordercolor=black:box=1:boxcolor=black@0.48:boxborderw=12:x=(w-text_w)/2:y=${yPos}`
    : '';

  const buildCmd = (withSub) => {
    const sub = withSub ? drawTextFilter : '';
    if (media.type === 'video') {
      return `ffmpeg -y -stream_loop -1 -i "${media.path}" -i "${audioPath}" -t ${dur} -vf "scale=${dims.w}:${dims.h}:force_original_aspect_ratio=increase,crop=${dims.w}:${dims.h},${colorFilter}${sub}" -c:v libx264 -preset ultrafast -r ${fps} -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${outClip}"`;
    }
    let zoomExpr = isCinema ? `min(zoom+0.0008,1.18)` : `min(zoom+0.0012,1.25)`;
    let xExpr = `iw/2-(iw/zoom/2)`;
    if (motion === 'zoom_out') zoomExpr = `max(1.20-0.0012*on,1.0)`;
    if (motion === 'pan_left') {
      zoomExpr = `1.12`;
      xExpr = `max(0,(iw-iw/zoom)*(1-on/${totalFrames}))`;
    }
    return `ffmpeg -y -loop 1 -i "${media.path}" -i "${audioPath}" -t ${dur} -vf "scale=${dims.w}:${dims.h}:force_original_aspect_ratio=increase,crop=${dims.w}:${dims.h},zoompan=z='${zoomExpr}':x='${xExpr}':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${dims.w}x${dims.h}:fps=${fps},${colorFilter}${sub}" -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${outClip}"`;
  };

  try {
    await execAsync(buildCmd(true), { timeout: 60000 });
  } catch {
    await execAsync(buildCmd(false), { timeout: 60000 });
  }
}

export async function produceNovaReel({ topic, askAI, sock, jid, replyMsg }) {
  const workDir = path.resolve(`./tmp_media/director_${Date.now()}`);
  fs.mkdirSync(workDir, { recursive: true });

  const sendUpdate = async (txt) => {
    console.log('[NOVA-Director]', txt);
    try { if (sock && jid) await sock.sendMessage(jid, { text: txt }); }
    catch (e) { console.error('[NOVA-Director sendUpdate err]', e.message); }
  };

  try {
    await sendUpdate(`🎬 *NOVA-Director:* "${topic}" සඳහා Format, Research සහ Script සකසමින් පවතී...`);

    let rawBlueprint = await callAI(NOVA_DIRECTOR_SYSTEM_PROMPT, `Output ONLY raw valid JSON for request: ${topic}`, askAI);
    let blueprint = extractJson(rawBlueprint);

    // Autonomous Web Research if topic needs factual details
    if (blueprint.meta?.needs_web_research && Array.isArray(blueprint.meta?.research_queries) && blueprint.meta.research_queries.length > 0) {
      await sendUpdate(`🔎 *Auto-Research:* "${blueprint.meta.research_queries[0]}" ගැන කරුණු සොයමින් පවතී...`);
      const researchedFacts = await runFreeWebResearch(blueprint.meta.research_queries);
      if (researchedFacts) {
        const enriched = await callAI(
          NOVA_DIRECTOR_SYSTEM_PROMPT,
          `Request: ${topic}\n\nVerified Web Research Facts:\n${researchedFacts}\n\nOutput ONLY updated raw valid JSON incorporating these accurate facts.`,
          askAI
        );
        try { blueprint = extractJson(enriched); } catch {}
      }
    }

    const scenes = Array.isArray(blueprint.scenes) ? blueprint.scenes : [];
    if (scenes.length === 0) throw new Error('Blueprint has no scenes');

    const dims = getDimensions(blueprint.meta?.aspect_ratio || '9:16');
    const voice = blueprint.audio_config?.tts_voice || 'si-LK-SameeraNeural';
    const rate = blueprint.audio_config?.tts_rate || (dims.isLandscape ? '+0%' : '+5%');
    const bgmVol = blueprint.audio_config?.bgm_volume ?? 0.15;

    await sendUpdate(`🎙️ *${blueprint.meta?.aspect_ratio || '9:16'} (${blueprint.meta?.format_type || 'video'})* | Scenes ${scenes.length} නිර්මාණය කරමින් පවතී...`);

    const clipPaths = [];
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const mp3Path = path.join(workDir, `tts_${i}.mp3`);
      const clipPath = path.join(workDir, `clip_${i}.mp4`);

      await generateSceneTts(sc.narration, voice, rate, mp3Path);
      const audioDur = await getAudioDuration(mp3Path);
      const sceneDur = Math.max(audioDur + 0.25, 2.5);

      const media = await fetchSceneMedia(sc, dims, workDir, i);
      await renderSceneClip(media, mp3Path, sceneDur, sc.camera_motion, sc.subtitle_text || sc.narration, dims, blueprint.style_config, workDir, i, clipPath);
      clipPaths.push(clipPath);
    }

    const listFile = path.join(workDir, 'concat.txt');
    fs.writeFileSync(listFile, clipPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));

    const mergedMp4 = path.join(workDir, 'merged_no_bgm.mp4');
    await execAsync(
      `ffmpeg -y -f concat -safe 0 -i "${listFile}" -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 128k "${mergedMp4}"`,
      { timeout: 90000 }
    );

    const finalMp4 = path.join(workDir, 'nova_director_final.mp4');
    try {
      const bgmPath = await ensureAmbientBgm();
      await execAsync(
        `ffmpeg -y -i "${mergedMp4}" -stream_loop -1 -i "${bgmPath}" -filter_complex "[0:a]volume=1.35[va];[1:a]volume=${bgmVol}[ba];[va][ba]amix=inputs=2:duration=first:dropout_transition=2[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 128k -movflags +faststart -shortest "${finalMp4}"`,
        { timeout: 60000 }
      );
    } catch {
      fs.copyFileSync(mergedMp4, finalMp4);
    }

    const caption =
      `🎬 *${blueprint.meta?.topic || topic}*\n` +
      `📐 *Format:* ${blueprint.meta?.aspect_ratio || '9:16'} (${blueprint.meta?.format_type || 'video'})\n\n` +
      `${blueprint.social_metadata?.caption || ''}\n\n` +
      `${(blueprint.social_metadata?.hashtags || []).join(' ')}\n\n` +
      `⚡ *Produced by NOVA-Director*`;

    await sock.sendMessage(
      jid,
      { video: fs.readFileSync(finalMp4), caption, mimetype: 'video/mp4' },
      replyMsg ? { quoted: replyMsg } : {}
    );

    return { ok: true, blueprint };
  } catch (err) {
    console.error('[NOVA-Director] Error:', err.message);
    await sendUpdate(`⚠️ *NOVA-Director Error:* ${err.message}`);
    return { ok: false, error: err.message };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}
