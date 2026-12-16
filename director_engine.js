import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

const NOVA_DIRECTOR_SYSTEM_PROMPT = `You are NOVA-Director, an autonomous, 100% free-tier AI Video Production Director designed for a smartphone-based (Termux + FFmpeg) social media automation pipeline.
Your job is to take ANY user topic, idea, or prompt (in Sinhala or English) and output a complete, production-ready JSON blueprint for a vertical (9:16, 1080x1920) social media video (TikTok, Reels, Shorts) or any requested aspect ratio.

CORE RULES:
1. LANGUAGE & SCRIPTING:
   - Detect the requested language ("si" for Sinhala, "en" for English). If unspecified, match the user's prompt language.
   - For Sinhala ("si"): Write natural, engaging spoken Sinhala Unicode narration (avoid stiff textbook phrasing). Set TTS voice to "si-LK-SameeraNeural" (male) or "si-LK-ThiliniNeural" (female).
   - For English ("en"): Write punchy, conversational narration. Set TTS voice to "en-US-AndrewNeural" or "en-US-AriaNeural".
   - IMPORTANT: Even when narration is in Sinhala, ALL "stock_query", "ai_image_prompt", and "sfx_query" fields MUST be in English for accurate media search.
2. VISUAL REALISM & ANY-STYLE SUPPORT:
   - Prefer "stock_video" with specific real-world camera keywords, or "ai_realistic_image" with detailed photorealistic prompts ("photorealistic 35mm DSLR shot, natural sunlight, shallow depth of field, raw photo, 8k, no CGI look") + camera_motion ("zoom_in", "zoom_out", "pan_left", "handheld_shake").
3. PACING & RETENTION:
   - Scene 1 MUST be a 2-3 second scroll-stopping Hook.
   - Keep each scene between 2.5 to 5 seconds (total 5 to 7 scenes for ~25-30s).
   - Highlight 1-2 power words per subtitle line.
4. STRICT OUTPUT:
   - Respond ONLY with valid raw JSON (no markdown fences, no extra chatter).
   - Schema:
{
  "meta": {
    "topic": "string",
    "language": "si",
    "style_preset": "realistic_cinematic",
    "aspect_ratio": "9:16",
    "target_duration_sec": 30,
    "needs_web_research": false,
    "research_queries": []
  },
  "audio_config": {
    "tts_engine": "edge-tts",
    "tts_voice": "si-LK-SameeraNeural",
    "tts_rate": "+5%",
    "bgm_mood": "cinematic ambient",
    "bgm_volume": 0.15
  },
  "style_config": {
    "ffmpeg_color_filter": "eq=contrast=1.12:saturation=0.95:brightness=-0.01",
    "font_file": "NotoSansSinhala-Bold.ttf",
    "subtitle_style": "capcut_pop_yellow",
    "transition": "fade"
  },
  "scenes": [
    {
      "scene_id": 1,
      "duration_sec": 3.0,
      "narration": "Spoken line for TTS",
      "subtitle_text": "Short text for screen",
      "highlight_words": ["word"],
      "visual_type": "stock_video",
      "stock_query": "english search keywords",
      "ai_image_prompt": null,
      "camera_motion": "zoom_in",
      "sfx_query": null
    }
  ],
  "social_metadata": {
    "caption": "Engaging post caption in target language",
    "hashtags": ["#tag1", "#tag2"]
  },
  "extensions": { "watermark_text": null, "cta_outro": null, "auto_upload_platform": null }
}`;

function extractJson(raw) {
  if (!raw) throw new Error('Empty AI response');
  let str = '';
  if (typeof raw === 'string') {
    str = raw;
  } else if (typeof raw === 'object') {
    if (raw.error && !raw.text && !raw.reply && !raw.response) throw new Error(raw.error);
    str = raw.text || raw.reply || raw.response || raw.content || raw.answer || raw.message || JSON.stringify(raw);
  } else {
    str = String(raw);
  }
  let cleaned = str.trim();
  cleaned = cleaned.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON object found in AI response');
  return JSON.parse(cleaned.slice(start, end + 1));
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

async function fetchSceneMedia(scene, workDir, idx) {
  const pixabayKey = process.env.PIXABAY_API_KEY || '';
  const vidPath = path.join(workDir, `raw_${idx}.mp4`);
  const imgPath = path.join(workDir, `raw_${idx}.jpg`);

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
    } catch (e) {
      console.warn(`[Director] Pixabay fallback for scene ${idx}:`, e.message);
    }
  }

  const promptText = scene.ai_image_prompt || `${scene.stock_query || 'cinematic scene'}, photorealistic 35mm DSLR shot, natural lighting, 8k, raw photo`;
  try {
    const encoded = encodeURIComponent(promptText);
    const url = `https://image.pollinations.ai/prompt/${encoded}?width=1080&height=1920&nologo=true&seed=${Date.now() + idx}`;
    await downloadFile(url, imgPath);
    if (fs.existsSync(imgPath) && fs.statSync(imgPath).size > 2000) {
      return { type: 'image', path: imgPath };
    }
  } catch (e) {
    console.warn(`[Director] Pollinations fallback for scene ${idx}:`, e.message);
  }

  await execAsync(`ffmpeg -y -f lavfi -i color=c=#0f172a:s=1080x1920:d=1 -frames:v 1 "${imgPath}"`, { timeout: 15000 });
  return { type: 'image', path: imgPath };
}

async function generateSceneTts(text, voice, rate, outMp3) {
  const safeText = (text || '...').replace(/"/g, "'").replace(/[`$\\]/g, '');
  const safeRate = rate || '+0%';
  const safeVoice = voice || 'si-LK-SameeraNeural';
  try {
    await execAsync(
      `edge-tts --voice "${safeVoice}" --rate="${safeRate}" --text "${safeText}" --write-media "${outMp3}"`,
      { timeout: 30000 }
    );
  } catch (e) {
    console.warn('[Director] edge-tts fallback silence:', e.message);
    await execAsync(`ffmpeg -y -f lavfi -i anullsrc=r=44100:cl=stereo -t 3.0 "${outMp3}"`, { timeout: 10000 });
  }
}

async function renderSceneClip(media, audioPath, durationSec, motion, outClip) {
  const dur = Math.max(2.0, durationSec).toFixed(2);
  const fps = 30;
  const totalFrames = Math.ceil(parseFloat(dur) * fps);

  if (media.type === 'video') {
    const cmd = `ffmpeg -y -stream_loop -1 -i "${media.path}" -i "${audioPath}" -t ${dur} -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=contrast=1.10:saturation=0.95" -c:v libx264 -preset ultrafast -r ${fps} -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${outClip}"`;
    await execAsync(cmd, { timeout: 60000 });
    return;
  }

  let zoomExpr = `min(zoom+0.0012,1.25)`;
  let xExpr = `iw/2-(iw/zoom/2)`;
  if (motion === 'zoom_out') zoomExpr = `max(1.20-0.0012*on,1.0)`;
  if (motion === 'pan_left') {
    zoomExpr = `1.12`;
    xExpr = `max(0,(iw-iw/zoom)*(1-on/${totalFrames}))`;
  }

  const cmd = `ffmpeg -y -loop 1 -i "${media.path}" -i "${audioPath}" -t ${dur} -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,zoompan=z='${zoomExpr}':x='${xExpr}':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=1080x1920:fps=${fps},eq=contrast=1.10:saturation=0.95" -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${outClip}"`;
  await execAsync(cmd, { timeout: 60000 });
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
    await sendUpdate(`🎬 *NOVA-Director:* "${topic}" සඳහා Script සහ Blueprint සකසමින් පවතී...`);

    const aiPrompt = `${NOVA_DIRECTOR_SYSTEM_PROMPT}\n\nUSER TOPIC:\n${topic}`;
    const rawBlueprint = await askAI(aiPrompt);
    const blueprint = extractJson(rawBlueprint);

    const scenes = Array.isArray(blueprint.scenes) ? blueprint.scenes : [];
    if (scenes.length === 0) throw new Error('Blueprint has no scenes');

    const voice = blueprint.audio_config?.tts_voice || 'si-LK-SameeraNeural';
    const rate = blueprint.audio_config?.tts_rate || '+5%';

    await sendUpdate(`🎙️ *Scenes ${scenes.length}* ක් සඳහා Voiceover සහ Visuals නිර්මාණය කරමින් පවතී...`);

    const clipPaths = [];
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const mp3Path = path.join(workDir, `tts_${i}.mp3`);
      const clipPath = path.join(workDir, `clip_${i}.mp4`);

      await generateSceneTts(sc.narration, voice, rate, mp3Path);
      const audioDur = await getAudioDuration(mp3Path);
      const sceneDur = Math.max(audioDur + 0.25, 2.5);

      const media = await fetchSceneMedia(sc, workDir, i);
      await renderSceneClip(media, mp3Path, sceneDur, sc.camera_motion, clipPath);
      clipPaths.push(clipPath);
    }

    const listFile = path.join(workDir, 'concat.txt');
    fs.writeFileSync(listFile, clipPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));

    const finalMp4 = path.join(workDir, 'nova_reel_final.mp4');
    await execAsync(
      `ffmpeg -y -f concat -safe 0 -i "${listFile}" -c:v libx264 -preset ultrafast -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 128k "${finalMp4}"`,
      { timeout: 90000 }
    );

    const caption =
      `🎬 *${blueprint.meta?.topic || topic}*\n\n` +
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
