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

function getHelpMenu() {
  const ver = getSanjuVersionNum();
  return (
    `⚡ *SANJU OS v${ver} — Command Menu*\n\n` +
    `🧠 *15-Point AI & Self-Learning:*\n` +
    `• \`.solve <ගැටලුව>\` — 15-step Sinhala diagnostic\n` +
    `• \`.learn <පාඩම/නීතිය>\` — Save to permanent memory\n` +
    `• \`.experience\` — View learned lessons\n` +
    `• \`.ai <ප්‍රශ්නය>\` (හෝ Photo + caption) — Gemini/Groq AI\n\n` +
    `🎬 *Turbo Media Downloader:*\n` +
    `• \`.fb / .tt / .ig / .yt <url>\` (හෝ link paste කරන්න)\n` +
    `• \`.song <නම හෝ url>\` — MP3 ගීත බාගත කරන්න\n\n` +
    `📞 *Zero-OTP Caller ID:*\n` +
    `• \`.tc <number>\` (හෝ Contact Card/msg reply කරන්න)\n` +
    `• \`.tc save <number> <name>\` | \`.tc token <id>\`\n\n` +
    `🎓 *NVQ Tutor, Voice & Store:*\n` +
    `• \`.voice <text>\` — Sinhala Voice Note (PTT)\n` +
    `• \`.nvq lesson\` | \`.nvq quiz\` | \`.nvq ans <A/B/C/D>\`\n` +
    `• \`.shop\` | \`.order <item> | <qty> | <note>\`\n` +
    `• Web Dashboard: \`http://localhost:8080\``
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
        const isCmd = text.startsWith('.');

        if (msg.key.fromMe && !isCmd && !hasImage) continue;
        if (!text && !hasImage) continue;

        const lower = text.toLowerCase();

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

        if (lower.startsWith('.song ')) {
          const q = text.slice(6).trim();
          await sendText(sock, jid, '🎵 ගීතය බාගත වෙමින් පවතී...', msg, false);
          const audioRes = await downloadSongAudio(q);
          const buf = fs.readFileSync(audioRes.filePath);
          const sent = await sock.sendMessage(jid, { audio: buf, mimetype: 'audio/mpeg' }, { quoted: msg });
          trackSent(sent);
          cleanupMediaFile(audioRes.filePath);
          continue;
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
            prompt: `Customer message: "${text}"\nReply politely in Sinhala/English as SANJU Business Assistant using this Store Catalog: ${catalogJson}`
          });
          await sendText(sock, jid, out.text, msg);
        }
      } catch (err) {
        console.error('Message error:', err.message);
        try {
          if (msg?.key?.remoteJid) {
            await sendText(sock, msg.key.remoteJid, `⚠️ දෝෂයයකි: ${err.message}`, msg);
          }
        } catch {}
      }
    }
  });
}

startWebDashboard(sockRef, Number(process.env.PORT || 8080));
startSanju();
