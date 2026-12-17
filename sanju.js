// Global crash guard for Baileys sendRetryRequest 400/500
process.on("unhandledRejection", (err) => {
  console.error("[UNHANDLED_REJECTION]", err?.message || err);
});
process.on("uncaughtException", (err) => {
  console.error("[UNCAUGHT_EXCEPTION]", err?.message || err);
});

import { produceNovaReel } from './director_engine.js';
import { generateInvoicePdf, startTermuxBridge, startMorningBriefing } from './upgrades_engine.js';
import { initTradingPlugin, handleTradingCommand } from './tradingPlugin.js';
import { startGitHubAutoBackup } from './github_sync.js';
import fs from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  downloadMediaMessage
} from '@whiskeysockets/baileys';

import { applyAutoBranding, getSanjuVersionNum } from './sanju_branding.js';
import { loadEnv, askAI } from './ai_engine.js';
import { deepSolve, learnExperience, getExperienceSummary } from './problem_solver_brain.js';
import {
  detectSocialUrl,
  searchYouTubeDetails,
  downloadSocialVideo,
  downloadSongAudio,
  cleanupMediaFile
} from './video_engine.js';
import {
  lookupCallerId,
  saveCallerContact,
  saveTruecallerToken
} from './truecaller_engine.js';
import {
  generateSinhalaVoiceNote,
  handleNvqCommand,
  getShopText,
  createOrder,
  loadCatalog
} from './modules_extra.js';
import { startWebDashboard, runtimeToggles } from './web_chat_module.js';

loadEnv();

const botSentIds = new Set();
const pendingMediaChoices = new Map();
const sockRef = { current: null };
const logger = pino({ level: 'silent' });

function trackSent(sentMsg) {
  const id = sentMsg?.key?.id;
  if (id) {
    botSentIds.add(id);
    if (botSentIds.size > 500) {
      const first = botSentIds.values().next().value;
      botSentIds.delete(first);
    }
  }
}

async function sendText(sock, jid, text, quoted = null, withBranding = true) {
  const body = withBranding ? applyAutoBranding(text) : text;
  const sent = await sock.sendMessage(jid, { text: body }, quoted ? { quoted } : undefined);
  trackSent(sent);

  if (runtimeToggles.sinhalaVoiceAll && withBranding) {
    try {
      const oggPath = await generateSinhalaVoiceNote(text);
      const audioBuf = fs.readFileSync(oggPath);
      const voiceSent = await sock.sendMessage(
        jid,
        { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: true },
        quoted ? { quoted } : undefined
      );
      trackSent(voiceSent);
      cleanupMediaFile(oggPath);
    } catch {}
  }
  return sent;
}

function extractText(msg) {
  const m = msg.message || {};
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function extractQuotedInfo(msg) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  if (!ctx?.quotedMessage) return null;
  const qm = ctx.quotedMessage;
  const text =
    qm.conversation ||
    qm.extendedTextMessage?.text ||
    qm.imageMessage?.caption ||
    '';
  const vcard = qm.contactMessage?.vcard || qm.contactsArrayMessage?.contacts?.[0]?.vcard || '';
  const participant = ctx.participant || '';
  return { text, vcard, participant, raw: qm };
}

function extractPhoneFromVcardOrText(str = '') {
  const telMatch = str.match(/TEL[^:]*:([+\d\s()-]+)/i);
  if (telMatch) return telMatch[1].trim();
  const numMatch = str.match(/(\+?\d[\d\s-]{7,15}\d)/);
  return numMatch ? numMatch[1].trim() : '';
}

function formatMediaCardCaption(results, index = 0) {
  const item = results[index];
  const others = results
    .map((r, i) => (i === index ? null : `  • [${i + 1}] ${r.title.slice(0, 38)} (${r.duration})`))
    .filter(Boolean)
    .join('\n');

  return (
    `🎬 *SANJU MEDIA STUDIO* (${index + 1}/${results.length})\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `📌 *Title:* ${item.title}\n` +
    `📺 *Channel:* ${item.channel}\n` +
    `⏱️ *Duration:* ${item.duration}  |  👁️ *Views:* ${item.views}\n` +
    `🔗 *URL:* ${item.url}\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `👇 *අංකයක් Reply කරන්න:*\n` +
    `*1* ➔ 🎬 Video HD (MP4)\n` +
    `*2* ➔ 📱 Video 480p (Data-Saver)\n` +
    `*3* ➔ 🎵 Audio Song (MP3)\n` +
    `*4* ➔ 📄 AI Details / Summary\n` +
    (results.length > 1 ? `*5* ➔ 🔄 ඊළඟ ප්‍රතිඵලය බලන්න\n\n*වෙනත් ප්‍රතිඵල:*\n${others}` : '')
  );
}

async function sendMediaChoiceCard(sock, jid, results, index, quoted) {
  const item = results[index];
  pendingMediaChoices.set(jid, { results, index, expiresAt: Date.now() + 5 * 60 * 1000 });
  const caption = applyAutoBranding(formatMediaCardCaption(results, index));
  if (item.thumbnail) {
    try {
      const sent = await sock.sendMessage(
        jid,
        { image: { url: item.thumbnail }, caption },
        quoted ? { quoted } : undefined
      );
      trackSent(sent);
      return;
    } catch {}
  }
  await sendText(sock, jid, caption, quoted, false);
}

function getHelpMenu() {
  const ver = getSanjuVersionNum();
  return (
    `╔══════════════════════════╗\n` +
    `   ⚡ *SANJU OS v${ver}* ⚡\n` +
    `╚══════════════════════════╝\n\n` +
    `🧠 *15-Point AI & Self-Learning*\n` +
    `├ \`.solve <ගැටලුව>\` — 15-step විසඳුම්\n` +
    `├ \`.learn <පාඩම>\` — මතකයේ සුරැකීම\n` +
    `├ \`.experience\` — ඉගෙනගත් පාඩම්\n` +
    `└ \`.ai <ප්‍රශ්නය>\` — Gemini/Groq + Vision\n\n` +
    `🎬 *Media Studio (Details + 5 Options)*\n` +
    `├ \`.yt <නම හෝ url>\` — HD/480p/MP3 Card\n` +
    `├ \`.song <නම හෝ url>\` — MP3 Card\n` +
    `└ \`.fb / .tt / .ig <url>\` — Turbo Video\n\n` +
    `📞 *Zero-OTP Caller ID*\n` +
    `├ \`.tc <number>\` (හෝ Contact reply)\n` +
    `└ \`.tc save <num> <name>\`\n\n` +
    `🎓 *NVQ Tutor, Voice & Store*\n` +
    `├ \`.voice <text>\` — Sinhala Voice PTT\n` +
    `├ \`.nvq lesson\` | \`.nvq quiz\`\n` +
    `├ \`.shop\` | \`.order <item> | <qty>\`\n` +
    `└ 🌐 Web UI: \`http://localhost:8080\``
  );
}

async function startSanju() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false,
    browser: ['Ubuntu', 'Chrome', '20.0.04']
  });
  sockRef.current = sock;

  const pairArg = process.argv.find(a => a.startsWith('--pair='));
  const pairingPhone = (pairArg ? pairArg.split('=')[1] : process.env.PAIRING_PHONE || '').replace(/\D/g, '');
  if (!state.creds.registered && pairingPhone) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(pairingPhone);
        console.log(`\n🔐 WhatsApp Pairing Code (${pairingPhone}): ${code}\n`);
      } catch (err) {
        console.error('Pairing code error:', err.message);
      }
    }, 3000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr && !pairingPhone) {
      console.log('\n📱 WhatsApp Link කිරීමට පහත QR Code එක Scan කරන්න:\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      console.log(`⚠️ Connection closed (code ${code}). Reconnecting: ${shouldReconnect}`);
      if (shouldReconnect) setTimeout(startSanju, 3000);
    } else if (connection === 'open') {
      console.log(`✅ SANJU OS v${getSanjuVersionNum()} WhatsApp Connected!`);
      initTradingPlugin({ getSock: () => sockRef.sock || sock, ownerJid: (sockRef.sock || sock)?.user?.id?.split(':')[0] + '@s.whatsapp.net', askAI });

    if (!globalThis.__sanjuUpgradesStarted) {
      globalThis.__sanjuUpgradesStarted = true;
      const _ownerJid = typeof OWNER_JID !== 'undefined' ? OWNER_JID : (typeof ownerJid !== 'undefined' ? ownerJid : sock.user?.id?.replace(/:.*@/, '@'));
      try { startTermuxBridge(sock, _ownerJid); } catch (e) { console.error('TermuxBridge:', e.message); }
      try { startMorningBriefing(sock, _ownerJid); } catch (e) { console.error('MorningBriefing:', e.message); }
    }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        if (!msg.message) continue;
        const msgId = msg.key?.id;
        if (msgId && botSentIds.has(msgId)) continue;

        const jid = msg.key?.remoteJid;
        if (!jid || jid === 'status@broadcast') continue;

        const text = extractText(msg);
        const hasImage = Boolean(msg.message?.imageMessage);
        const isCmd = text.startsWith('.') || text.startsWith('/');
        const pending = pendingMediaChoices.get(jid);
        const isChoiceReply = Boolean(pending && Date.now() < pending.expiresAt && ['1', '2', '3', '4', '5'].includes(text));

        if (msg.key.fromMe && !isCmd && !hasImage && !isChoiceReply) continue;
        if (!text && !hasImage) continue;

        const lower = text.toLowerCase();

        if (lower.startsWith('/')) {
          const tradeReply = await handleTradingCommand(text, jid);
          if (tradeReply) {
            await sendText(sock, jid, tradeReply, msg);
            continue;
          }
        }

      if (/^\.(reel|shorts|director|video|film)\b/i.test(lower)) {
        const topic = text.replace(/^\.(reel|shorts|director|video|film)\s*/i, '').trim();
        if (topic) {
          await produceNovaReel({ topic, askAI, sock, jid, replyMsg: msg });
        } else {
          await sendText(sock, jid, '🎬 භාවිතය: `.reel <topic>` (උදා: `.reel Sri Lanka EV market ගැන සිංහලෙන්`)', msg);
        }
        continue;
      }

        if (isChoiceReply) {
          const item = pending.results[pending.index];
          if (text === '5' && pending.results.length > 1) {
            const nextIdx = (pending.index + 1) % pending.results.length;
            await sendMediaChoiceCard(sock, jid, pending.results, nextIdx, msg);
            continue;
          }
          if (text === '4') {
            const info = await askAI({
              prompt: `Give a short Sinhala overview/summary of this video/song: Title: "${item.title}", Channel: "${item.channel}", Duration: "${item.duration}", URL: ${item.url}`
            });
            await sendText(sock, jid, `📄 *${item.title}*\n\n${info.text}`, msg);
            continue;
          }
          pendingMediaChoices.delete(jid);
          if (text === '1' || text === '2') {
            const q = text === '2' ? '480' : 'hd';
            await sendText(sock, jid, `⚡ *${item.title}* (${q === '480' ? '480p' : 'HD'} MP4) බාගත වෙමින් පවතී...`, msg, false);
            const vidRes = await downloadSocialVideo(item.url, q);
            const vBuf = fs.readFileSync(vidRes.filePath);
            const sent = await sock.sendMessage(
              jid,
              { video: vBuf, mimetype: 'video/mp4', caption: applyAutoBranding(`🎬 *${item.title}*`) },
              { quoted: msg }
            );
            trackSent(sent);
            cleanupMediaFile(vidRes.filePath);
            continue;
          }
          if (text === '3') {
            await sendText(sock, jid, `🎵 *${item.title}* (MP3) බාගත වෙමින් පවතී...`, msg, false);
            const audioRes = await downloadSongAudio(item.url);
            const buf = fs.readFileSync(audioRes.filePath);
            const sent = await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg' }, { quoted: msg });
            trackSent(sent);
            cleanupMediaFile(audioRes.filePath);
            continue;
          }
        }

        if (lower === '.menu' || lower === '.help' || lower === '.sanju') {
          await sendText(sock, jid, getHelpMenu(), msg);
          continue;
        }

        if (lower.startsWith('.solve')) {
          const quoted = extractQuotedInfo(msg);
          const qText = text.replace(/^\.solve\s*/i, '').trim() || quoted?.text || 'Analyze this image/problem';
          let imgB64 = '';
          if (hasImage) {
            const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
            imgB64 = buf.toString('base64');
          }
          await sendText(sock, jid, '🧠 *SANJU 15-Point Deep Analysis* ක්‍රියාත්මක වේ...', msg, false);
          const out = await deepSolve({ query: qText, imageBase64: imgB64, context: quoted?.text || '' });
          await sendText(sock, jid, out.text, msg);
          continue;
        }

        if (lower.startsWith('.learn ')) {
          const lesson = text.slice(7).trim();
          const saved = learnExperience(lesson);
          await sendText(sock, jid, `✅ නව අත්දැකීම මතකයේ සුරැකුණි!\n📝 "${saved.lesson}"`, msg);
          continue;
        }

        if (lower === '.experience') {
          await sendText(sock, jid, getExperienceSummary(), msg);
          continue;
        }

        if (lower.startsWith('.tc save ')) {
          const parts = text.slice(9).trim().split(/\s+/);
          const num = parts.shift();
          const name = parts.join(' ');
          const saved = saveCallerContact(num, name);
          await sendText(sock, jid, `✅ Directory Updated: *${saved.number}* → *${saved.name}*`, msg);
          continue;
        }

        if (lower.startsWith('.tc token ')) {
          const tok = text.slice(10).trim();
          saveTruecallerToken(tok);
          await sendText(sock, jid, '✅ Truecaller installationId token සුරැකුණි.', msg);
          continue;
        }

        if (lower.startsWith('.tc') || lower.startsWith('.truecaller')) {
          let targetNum = text.replace(/^\.(?:tc|truecaller)\s*/i, '').trim();
          if (!targetNum) {
            const quoted = extractQuotedInfo(msg);
            if (quoted) {
              targetNum =
                extractPhoneFromVcardOrText(quoted.vcard) ||
                extractPhoneFromVcardOrText(quoted.text) ||
                quoted.participant.split('@')[0];
            }
          }
          const report = await lookupCallerId(targetNum, sock);
          await sendText(sock, jid, report, msg);
          continue;
        }

        if (lower.startsWith('.voice ')) {
          const say = text.slice(7).trim();
          const oggPath = await generateSinhalaVoiceNote(say);
          const audioBuf = fs.readFileSync(oggPath);
          const sent = await sock.sendMessage(jid, { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
          trackSent(sent);
          cleanupMediaFile(oggPath);
          continue;
        }

        if (lower.startsWith('.nvq')) {
          const nvqReply = await handleNvqCommand(text.replace(/^\.nvq\s*/i, ''));
          await sendText(sock, jid, nvqReply, msg);
          continue;
        }

        if (lower === '.shop') {
          await sendText(sock, jid, getShopText(), msg);
          continue;
        }

        if (lower.startsWith('.order ')) {
          const raw = text.slice(7).trim();
          const [itemName, qtyRaw, note] = raw.split('|').map(s => (s || '').trim());
          const order = createOrder({
            customer: msg.pushName || jid.split('@')[0],
            itemName,
            qty: parseInt(qtyRaw || '1', 10) || 1,
            note: note || ''
          });
          await sendText(
            sock,
            jid,
            `✅ *ඇණවුම සටහන් විය!* (${order.id})\n📦 භාණ්ඩය: *${order.itemName}* x ${order.qty}\n💰 මුළු මුදල: *Rs. ${order.totalRs.toLocaleString()}*`,
            msg
          );
          continue;
        }

        if (lower.startsWith('.song ') || lower.startsWith('.yt ')) {
          const query = text.replace(/^\.(?:song|yt)\s+/i, '').trim();
          if (!/^https?:\/\//i.test(query)) {
            await sendText(sock, jid, `🔎 *"${query}"* සඳහා තොරතුරු සොයමින් පවතී...`, msg, false);
            const results = await searchYouTubeDetails(query, 4);
            if (!results.length) throw new Error('කිසිදු ප්‍රතිඵලයක් හමු නොවීය.');
            await sendMediaChoiceCard(sock, jid, results, 0, msg);
            continue;
          }
          if (lower.startsWith('.song ')) {
            await sendText(sock, jid, '🎵 ගීතය බාගත වෙමින් පවතී...', msg, false);
            const audioRes = await downloadSongAudio(query);
            const buf = fs.readFileSync(audioRes.filePath);
            const sent = await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg' }, { quoted: msg });
            trackSent(sent);
            cleanupMediaFile(audioRes.filePath);
            continue;
          }
        }

        const explicitVideoCmd = /^\.(?:fb|tt|ig|yt)\s+/i.test(text);
        const socialUrl = explicitVideoCmd ? text.replace(/^\.(?:fb|tt|ig|yt)\s+/i, '').trim() : detectSocialUrl(text);
        if (socialUrl && (!msg.key.fromMe || explicitVideoCmd)) {
          await sendText(sock, jid, '⚡ වීඩියෝව වේගයෙන් බාගත කර WhatsApp සඳහා සකසමින් පවතී...', msg, false);
          const vidRes = await downloadSocialVideo(socialUrl);
          const vBuf = fs.readFileSync(vidRes.filePath);
          const sent = await sock.sendMessage(
            jid,
            { video: vBuf, mimetype: 'video/mp4', caption: applyAutoBranding('🎬 Downloaded by SANJU Turbo Engine') },
            { quoted: msg }
          );
          trackSent(sent);
          cleanupMediaFile(vidRes.filePath);
          continue;
        }

        if (hasImage && (lower.startsWith('.ai') || !msg.key.fromMe)) {
          const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage });
          const imgB64 = buf.toString('base64');
          const prompt = text.replace(/^\.ai\s*/i, '').trim() || 'මෙම රූපය විශ්ලේෂණය කර සිංහලෙන් පැහැදිලි කරන්න.';
          const out = await askAI({ prompt, imageBase64: imgB64 });
          await sendText(sock, jid, out.text, msg);
          continue;
        }

        if (lower.startsWith('.ai ')) {
          const out = await askAI({ prompt: text.slice(4).trim() });
          await sendText(sock, jid, out.text, msg);
          continue;
        }

        if (!msg.key.fromMe && !jid.endsWith('@g.us') && runtimeToggles.publicAutoReply) {
          const catalogJson = JSON.stringify(loadCatalog());
          const out = await askAI({
            prompt: `Customer message: "${text}"\nReply in your natural Sanju style (playful/silly for casual talk, logical 4-step for serious questions). Only if they ask about buying products, use this Store Catalog: ${catalogJson}`
          });
          await sendText(sock, jid, out.text, msg);
        }
      } catch (err) {
        console.error('Message error:', err.message);
        try {
          if (msg?.key?.remoteJid) {
            await sendText(sock, msg.key.remoteJid, `⚠️ දෝෂයකි: ${err.message}`, msg);
          }
        } catch {}
      }
    }
  });
}

startWebDashboard(sockRef, Number(process.env.PORT || 8080));
startSanju();
startGitHubAutoBackup();
