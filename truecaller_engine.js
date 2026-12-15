import fs from 'node:fs';
import path from 'node:path';

const DIR_PATH = path.resolve('./caller_directory.json');

function loadDirectory() {
  try {
    if (!fs.existsSync(DIR_PATH)) {
      const init = { truecallerToken: process.env.TRUECALLER_TOKEN || '', contacts: {} };
      fs.writeFileSync(DIR_PATH, JSON.stringify(init, null, 2));
      return init;
    }
    const data = JSON.parse(fs.readFileSync(DIR_PATH, 'utf8'));
    if (!data.contacts) data.contacts = {};
    return data;
  } catch {
    return { truecallerToken: '', contacts: {} };
  }
}

function saveDirectory(data) {
  fs.writeFileSync(DIR_PATH, JSON.stringify(data, null, 2));
}

export function normalizePhone(raw) {
  let digits = String(raw || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = '+' + digits.slice(2);
  if (digits.startsWith('0') && digits.length === 10) {
    digits = '+94' + digits.slice(1);
  } else if (digits.startsWith('94') && digits.length === 11) {
    digits = '+' + digits;
  } else if (!digits.startsWith('+')) {
    digits = '+' + digits;
  }
  return digits;
}

export function saveCallerContact(rawNumber, name) {
  const num = normalizePhone(rawNumber);
  if (!num || !name) throw new Error('අංකය සහ නම නිවැරදිව ලබා දෙන්න.');
  const dir = loadDirectory();
  dir.contacts[num] = { name: String(name).trim(), updatedAt: new Date().toISOString() };
  saveDirectory(dir);
  return { number: num, name: dir.contacts[num].name };
}

export function saveTruecallerToken(token) {
  const dir = loadDirectory();
  dir.truecallerToken = String(token || '').trim();
  saveDirectory(dir);
  return Boolean(dir.truecallerToken);
}

function detectCarrierAndCountry(e164) {
  if (e164.startsWith('+94')) {
    const local = '0' + e164.slice(3);
    const p3 = local.slice(0, 3);
    const slCarriers = {
      '077': 'Dialog Axiata (Mobile)',
      '076': 'Dialog Axiata (Mobile)',
      '074': 'Dialog Axiata (Mobile)',
      '071': 'SLT-Mobitel (Mobile)',
      '070': 'SLT-Mobitel (Mobile)',
      '075': 'Airtel Lanka (Mobile)',
      '078': 'Hutch Sri Lanka (Mobile)',
      '072': 'Hutch / Etisalat (Mobile)'
    };
    const slAreas = {
      '011': 'Colombo (SLT Fixed)',
      '031': 'Negombo (SLT Fixed)',
      '033': 'Gampaha (SLT Fixed)',
      '034': 'Kalutara (SLT Fixed)',
      '035': 'Kegalle (SLT Fixed)',
      '036': 'Avissawella (SLT Fixed)',
      '037': 'Kurunegala (SLT Fixed)',
      '038': 'Panadura (SLT Fixed)',
      '041': 'Matara (SLT Fixed)',
      '045': 'Ratnapura (SLT Fixed)',
      '047': 'Hambantota (SLT Fixed)',
      '051': 'Hatton (SLT Fixed)',
      '052': 'Nuwara Eliya (SLT Fixed)',
      '055': 'Badulla (SLT Fixed)',
      '063': 'Ampara (SLT Fixed)',
      '065': 'Batticaloa (SLT Fixed)',
      '066': 'Matale (SLT Fixed)',
      '067': 'Kalmunai (SLT Fixed)',
      '081': 'Kandy (SLT Fixed)',
      '091': 'Galle (SLT Fixed)'
    };
    return {
      country: 'Sri Lanka 🇱🇰',
      localFormat: local,
      carrier: slCarriers[p3] || slAreas[p3] || 'Sri Lanka Telecom / Other'
    };
  }
  const intlPrefixes = [
    ['+1', 'USA / Canada 🇺🇸🇨🇦'],
    ['+44', 'United Kingdom 🇬🇧'],
    ['+91', 'India 🇮🇳'],
    ['+971', 'UAE 🇦🇪'],
    ['+966', 'Saudi Arabia 🇸🇦'],
    ['+974', 'Qatar 🇶🇦'],
    ['+61', 'Australia 🇦🇺'],
    ['+65', 'Singapore 🇸🇬'],
    ['+60', 'Malaysia 🇲🇾'],
    ['+81', 'Japan 🇯🇵'],
    ['+82', 'South Korea 🇰🇷']
  ];
  const matched = intlPrefixes.find(([pre]) => e164.startsWith(pre));
  return {
    country: matched ? matched[1] : 'International 🌐',
    localFormat: e164,
    carrier: 'International Carrier'
  };
}

async function queryTruecallerCloud(e164, token) {
  if (!token) return null;
  try {
    const cc = e164.startsWith('+94') ? 'LK' : '';
    const q = encodeURIComponent(e164.replace('+', ''));
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(
      `https://search5-noneu.truecaller.com/v2/search?q=${q}&countryCode=${cc}&type=4&encoding=json`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': 'Truecaller/13.40.6 (Android;13)'
        },
        signal: controller.signal
      }
    );
    clearTimeout(t);
    if (!res.ok) return null;
    const json = await res.json();
    const entry = json?.data?.[0];
    if (!entry) return null;
    return {
      name: entry.name || null,
      spamScore: entry.spamInfo?.spamScore || 0,
      spamType: entry.spamInfo?.spamType || null,
      city: entry.addresses?.[0]?.city || null
    };
  } catch {
    return null;
  }
}

async function queryWhatsAppProfile(sock, e164) {
  if (!sock) return null;
  try {
    const jid = `${e164.replace('+', '')}@s.whatsapp.net`;
    const [exists] = await sock.onWhatsApp(jid);
    if (!exists?.exists) return { onWhatsApp: false };
    const [statusRes, bizRes] = await Promise.allSettled([
      sock.fetchStatus(exists.jid).catch(() => null),
      sock.getBusinessProfile(exists.jid).catch(() => null)
    ]);
    const bio = statusRes.status === 'fulfilled' ? statusRes.value?.status || '' : '';
    const biz = bizRes.status === 'fulfilled' ? bizRes.value : null;
    return {
      onWhatsApp: true,
      jid: exists.jid,
      bio,
      businessName: biz?.description || biz?.category || ''
    };
  } catch {
    return null;
  }
}

async function checkPublicSpam(e164) {
  try {
    const clean = e164.replace('+', '');
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`https://tellows.com/num/${clean}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal
    });
    clearTimeout(t);
    if (!res.ok) return 'No public spam flags found';
    const html = await res.text();
    const scoreMatch = html.match(/Score\s*(\d+)/i);
    if (scoreMatch) return `Public Tellows Risk Score: ${scoreMatch[1]}/9`;
    return 'No public spam complaints detected';
  } catch {
    return 'Public spam check unavailable';
  }
}

export async function lookupCallerId(rawNumber, sock = null) {
  const e164 = normalizePhone(rawNumber);
  if (!e164 || e164.length < 8) {
    throw new Error('වලංගු දුරකථන අංකයක් ලබා දෙන්න (උදා: `.tc 0771234567`).');
  }

  const dir = loadDirectory();
  const localHit = dir.contacts[e164] || null;
  const carrierInfo = detectCarrierAndCountry(e164);

  const [tcCloud, waProfile, spamCheck] = await Promise.all([
    queryTruecallerCloud(e164, dir.truecallerToken),
    queryWhatsAppProfile(sock, e164),
    checkPublicSpam(e164)
  ]);

  const bestName =
    localHit?.name ||
    tcCloud?.name ||
    (waProfile?.businessName ? `WA Business: ${waProfile.businessName}` : null) ||
    'Unknown / නම හමු නොවීය';

  const lines = [
    `🔍 *SANJU Multi-Source Caller ID*`,
    `📞 *Number:* ${e164} (${carrierInfo.localFormat})`,
    `👤 *Identified Name:* *${bestName}*`,
    `🌍 *Country:* ${carrierInfo.country}`,
    `📡 *Carrier:* ${carrierInfo.carrier}`,
    `📁 *Local Directory:* ${localHit ? `Saved (${localHit.name})` : 'Not saved'}`,
    `☁️ *Truecaller Cloud:* ${tcCloud ? `${tcCloud.name || 'No name'}${tcCloud.spamScore ? ` ⚠️ Spam: ${tcCloud.spamScore}` : ''}` : dir.truecallerToken ? 'No match' : 'Token not set (.tc token <id>)'}`,
    `💬 *WhatsApp:* ${waProfile === null ? 'Offline check' : waProfile.onWhatsApp ? `Active ✅${waProfile.bio ? ` | Bio: "${waProfile.bio}"` : ''}` : 'Not on WhatsApp ❌'}`,
    `🛡️ *Spam Check:* ${spamCheck}`
  ];

  return lines.join('\n');
}
