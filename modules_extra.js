import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { askAI } from './ai_engine.js';

const execFileAsync = promisify(execFile);
const TMP_DIR = path.resolve('./tmp_media');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const NVQ_PATH = path.resolve('./nvq_progress.json');
const CATALOG_PATH = path.resolve('./store_catalog.json');
const ORDERS_PATH = path.resolve('./customer_orders.json');

export async function generateSinhalaVoiceNote(text, voice = 'si-LK-ThiliniNeural') {
  const cleanText = String(text || '')
    .replace(/[*_`~]/g, '')
    .replace(/⚡\s*POWERED BY SANJU v[\d.]+/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .trim()
    .slice(0, 750);

  if (!cleanText) throw new Error('හඬ පණිවිඩය සෑදීමට පෙළක් නොමැත.');

  const stamp = `${Date.now()}_${Math.floor(Math.random() * 9999)}`;
  const mp3Path = path.join(TMP_DIR, `tts_${stamp}.mp3`);
  const oggPath = path.join(TMP_DIR, `tts_${stamp}.ogg`);

  await execFileAsync('edge-tts', ['--voice', voice, '--text', cleanText, '--write-media', mp3Path], {
    timeout: 45000
  });
  await execFileAsync(
    'ffmpeg',
    ['-y', '-i', mp3Path, '-c:a', 'libopus', '-b:a', '32k', '-vbr', 'on', oggPath],
    { timeout: 30000 }
  );
  try { fs.unlinkSync(mp3Path); } catch {}
  if (!fs.existsSync(oggPath)) throw new Error('OGG conversion failed');
  return oggPath;
}

const NVQ_LESSONS = [
  {
    title: 'Step 1: Four-Stroke Engine Cycle & Compression',
    summary: 'Intake, Compression, Power, Exhaust ක්‍රියාවලිය, compression ratio සහ misfire හඳුනාගැනීම.'
  },
  {
    title: 'Step 2: Automotive Electrical Systems & Multimeter Diagnostics',
    summary: '12V Battery Load Test, Alternator Charging (13.8V-14.4V), Voltage Drop Test සහ Relay Circuits.'
  },
  {
    title: 'Step 3: OBD-II Diagnostics & Fuel Injection Sensors',
    summary: 'MAF, MAP, O2 Sensor, CKP/CMP Signals, Short/Long Term Fuel Trim (STFT/LTFT) විශ්ලේෂණය.'
  },
  {
    title: 'Step 4: Hybrid & EV High-Voltage (HV) Safety (NVQ Level 4)',
    summary: 'Orange HV Cables, Class 0 Insulated Gloves (1000V), Service Plug Disconnect සහ 5-10 min Capacitor Discharge wait.'
  },
  {
    title: 'Step 5: EV Battery Pack (BMS), Inverter & Regenerative Braking',
    summary: 'Cell Balancing, State of Health (SoH), DC-DC Converter, IGBT/MOSFET Inverter සහ Regen Braking.'
  }
];

const NVQ_MCQS = [
  {
    q: 'EV / Hybrid වාහනයක High-Voltage (HV) පද්ධතියක වැඩ කිරීමට පෙර Service Plug ගැලවූ පසු අවම වශයෙන් කොපමණ වේලාවක් capacitor discharge වීමට බලා සිටිය යුතුද?',
    options: ['A) තත්පර 10', 'B) විනාඩි 5 - 10', 'C) පැය 2', 'D) බලා සිටීම අවශ්‍ය නැත'],
    ans: 'B',
    exp: 'Inverter high-voltage capacitors විසර්ජනය වීමට සාමාන්‍යයෙන් විනාඩි 5 සිට 10 දක්වා කාලයක් රැඳී සිට 0V බව multimeter මගින් තහවුරු කළ යුතුය.'
  },
  {
    q: 'සාමාන්‍ය 12V වාහන බැටරියක් Engine එක පණගන්වා ඇති විට Alternator එකෙන් ලැබිය යුතු නිවැරදි Charging Voltage පරාසය කුමක්ද?',
    options: ['A) 10.5V - 11.5V', 'B) 12.0V - 12.4V', 'C) 13.8V - 14.5V', 'D) 16.5V - 18.0V'],
    ans: 'C',
    exp: 'නිරෝගී Alternator එකක් engine run වන විට 13.8V සිට 14.5V දක්වා charge කරයි.'
  },
  {
    q: 'EV වාහනවල High-Voltage (HV) රැහැන් හඳුනාගැනීම සඳහා භාවිතා කරන ජාත්‍යන්තර වර්ණය කුමක්ද?',
    options: ['A) රතු (Red)', 'B) තැඹිලි (Orange)', 'C) නිල් (Blue)', 'D) කහ (Yellow)'],
    ans: 'B',
    exp: 'සියලුම Hybrid/EV වාහනවල අධි-වෝල්ටීයතා රැහැන් තැඹිලි (Orange) පැහැයෙන් වර්ණ ගන්වා ඇත.'
  },
  {
    q: 'OBD-II Scanner එකක Long Term Fuel Trim (LTFT) +22% ලෙස පෙන්වයි නම් එයින් අදහස් වන්නේ කුමක්ද?',
    options: ['A) Engine එක Rich run වේ', 'B) Engine එක Lean run වේ (Vacuum leak හෝ Fuel pressure අඩුය)', 'C) Battery voltage වැඩිය', 'D) Coolant උෂ්ණත්වය අඩුය'],
    ans: 'B',
    exp: '+22% යනු ECU එක මගින් අමතර fuel එකතු කරමින් Lean condition නිවැරදි කිරීමට උත්සාහ කරන බවයි.'
  },
  {
    q: 'EV වාහනයක 12V Auxiliary Battery එක charge කරන්නේ කුමන උපාංගය මගින්ද?',
    options: ['A) Alternator', 'B) DC-DC Converter', 'C) Starter Motor', 'D) Spark Plug'],
    ans: 'B',
    exp: 'EV වාහනවල Alternator නොමැති අතර, HV Battery එකේ සිට DC-DC Converter මගින් 12V බැටරිය charge කරයි.'
  },
  {
    q: 'HV Battery Pack එකක සෛල (Cells) අතර Voltage සමතුලිතව තබාගැනීම සහ ආරක්ෂාව සපයන පද්ධතිය කුමක්ද?',
    options: ['A) ABS', 'B) BMS (Battery Management System)', 'C) EPS', 'D) EGR'],
    ans: 'B',
    exp: 'BMS මගින් cell voltages, උෂ්ණත්වය, SoC සහ SoH නිරීක්ෂණය කර balancing සිදු කරයි.'
  },
  {
    q: 'Four-Stroke Engine එකක Camshaft එක Crankshaft එකේ වේගයෙන් කොපමණ ප්‍රමාණයකින් කැරකේද?',
    options: ['A) සමාන වේගයෙන් (1:1)', 'B) අඩක් වේගයෙන් (1:2)', 'C) දෙගුණයක් වේගයෙන් (2:1)', 'D) හතර ගුණයකින්'],
    ans: 'B',
    exp: '4-stroke cycle එකකදී Crankshaft වට 2ක් කැරකෙන විට Camshaft කැරකෙන්නේ වට 1කි (2:1).'
  },
  {
    q: 'EV වාහනයක HV Insulation Resistance (Isolation) පරීක්ෂා කිරීමට භාවිතා කරන විශේෂ උපකරණය කුමක්ද?',
    options: ['A) Compression Tester', 'B) Megohmmeter (Insulation Tester)', 'C) Timing Light', 'D) Hydrometer'],
    ans: 'B',
    exp: 'Megohmmeter මගින් HV පද්ධතිය සහ වාහනයේ chassis අතර පරිවාරක ප්‍රතිරෝධය මනිනු ලැබේ.'
  },
  {
    q: 'Regenerative Braking මගින් සිදුවන්නේ කුමක්ද?',
    options: ['A) Brake pads උණුසුම් කිරීම', 'B) චාලක ශක්තිය විද්‍යුත් ශක්තිය බවට හරවා බැටරිය ආරෝපණය කිරීම', 'C) Fuel pump ක්‍රියාවිරහිත කිරීම', 'D) AC compressor ක්‍රියාත්මක කිරීම'],
    ans: 'B',
    exp: 'තිරිංග යෙදීමේදී Traction Motor එක Generator එකක් ලෙස ක්‍රියා කර බැටරිය charge කරයි.'
  },
  {
    q: 'OBD-II Code "P0302" මගින් පෙන්නුම් කරන්නේ කුමක්ද?',
    options: ['A) O2 Sensor Fault', 'B) Cylinder 2 Misfire Detected', 'C) Transmission Slip', 'D) EV Inverter Overheat'],
    ans: 'B',
    exp: 'P030X කේත Misfire සඳහා වන අතර අවසන් ඉලක්කම (2) මගින් Cylinder 2 පෙන්නුම් කරයි.'
  }
];

function loadNvq() {
  try {
    if (!fs.existsSync(NVQ_PATH)) {
      const init = { masterySteps: 0, currentLesson: 0, quizIndex: 0, quizScore: 0, activeQuiz: false };
      fs.writeFileSync(NVQ_PATH, JSON.stringify(init, null, 2));
      return init;
    }
    return JSON.parse(fs.readFileSync(NVQ_PATH, 'utf8'));
  } catch {
    return { masterySteps: 0, currentLesson: 0, quizIndex: 0, quizScore: 0, activeQuiz: false };
  }
}

function saveNvq(data) {
  fs.writeFileSync(NVQ_PATH, JSON.stringify(data, null, 2));
}

export function getNvqStats() {
  return loadNvq();
}

export async function handleNvqCommand(argText = '') {
  const arg = String(argText || '').trim();
  const nvq = loadNvq();

  if (!arg || arg.toLowerCase() === 'menu') {
    return (
      `🎓 *SANJU Automotive & EV NVQ Tutor*\n` +
      `📊 Mastery Steps: *${nvq.masterySteps}* | Current Lesson: *${nvq.currentLesson + 1}/${NVQ_LESSONS.length}*\n\n` +
      `• \`.nvq lesson\` — ඊළඟ NVQ පාඩම (AI විස්තරය සමඟ)\n` +
      `• \`.nvq quiz\` — 10-Question NVQ MCQ Quiz ආරම්භ කරන්න\n` +
      `• \`.nvq ans <A/B/C/D>\` — Quiz පිළිතුර ලබා දෙන්න`
    );
  }

  if (arg.toLowerCase().startsWith('lesson')) {
    const idx = nvq.currentLesson % NVQ_LESSONS.length;
    const lesson = NVQ_LESSONS[idx];
    nvq.currentLesson = (idx + 1) % NVQ_LESSONS.length;
    nvq.masterySteps += 1;
    saveNvq(nvq);

    try {
      const aiRes = await askAI({
        prompt: `Teach this NVQ Automotive/EV lesson concisely in Sinhala with practical workshop tips and safety points:\n${lesson.title}\nFocus: ${lesson.summary}`
      });
      return `📘 *${lesson.title}*\n(Mastery Steps: ${nvq.masterySteps})\n\n${aiRes.text}`;
    } catch {
      return `📘 *${lesson.title}*\n${lesson.summary}\n(Mastery Steps: ${nvq.masterySteps})`;
    }
  }

  if (arg.toLowerCase() === 'quiz') {
    nvq.activeQuiz = true;
    nvq.quizIndex = 0;
    nvq.quizScore = 0;
    saveNvq(nvq);
    const q = NVQ_MCQS[0];
    return `📝 *NVQ 10-Question MCQ Quiz (1/${NVQ_MCQS.length})*\n\n${q.q}\n\n${q.options.join('\n')}\n\n👉 පිළිතුර: \`.nvq ans A\` (හෝ B/C/D)`;
  }

  if (arg.toLowerCase().startsWith('ans')) {
    if (!nvq.activeQuiz) return '⚠️ දැනට Quiz එකක් ආරම්භ කර නැත. `.nvq quiz` ටයිප් කරන්න.';
    const letter = arg.replace(/^ans\s*/i, '').trim().toUpperCase().charAt(0);
    if (!['A', 'B', 'C', 'D'].includes(letter)) return '⚠️ කරුණාකර A, B, C හෝ D ලෙස පිළිතුර දෙන්න (උදා: `.nvq ans B`).';

    const cur = NVQ_MCQS[nvq.quizIndex];
    const correct = letter === cur.ans;
    if (correct) {
      nvq.quizScore += 1;
      nvq.masterySteps += 1;
    }
    const feedback = `${correct ? '✅ *නිවැරදියි!*' : `❌ *වැරදියි!* (නිවැරදි පිළිතුර: *${cur.ans}*)`}\n💡 ${cur.exp}`;

    nvq.quizIndex += 1;
    if (nvq.quizIndex >= NVQ_MCQS.length) {
      const finalScore = nvq.quizScore;
      nvq.activeQuiz = false;
      nvq.quizIndex = 0;
      saveNvq(nvq);
      return `${feedback}\n\n🏆 *Quiz අවසන්!* ඔබේ ලකුණු: *${finalScore}/${NVQ_MCQS.length}*\nTotal NVQ Mastery Steps: *${nvq.masterySteps}*`;
    }

    saveNvq(nvq);
    const nextQ = NVQ_MCQS[nvq.quizIndex];
    return `${feedback}\n\n📝 *ප්‍රශ්නය ${nvq.quizIndex + 1}/${NVQ_MCQS.length}*\n${nextQ.q}\n\n${nextQ.options.join('\n')}`;
  }

  return '⚠️ භාවිතය: `.nvq lesson`, `.nvq quiz`, හෝ `.nvq ans <A/B/C/D>`';
}

export function loadCatalog() {
  try {
    if (!fs.existsSync(CATALOG_PATH)) {
      const init = [
        { id: 'item_1', name: 'OBD-II Bluetooth Scanner ELM327', priceRs: 3500, specs: 'Works with Android Torque/Car Scanner, reads & clears DTC codes' }
      ];
      fs.writeFileSync(CATALOG_PATH, JSON.stringify(init, null, 2));
      return init;
    }
    return JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  } catch {
    return [];
  }
}

export function addCatalogItem({ name, priceRs, specs }) {
  const items = loadCatalog();
  const item = {
    id: `item_${Date.now()}`,
    name: String(name || '').trim(),
    priceRs: Number(priceRs) || 0,
    specs: String(specs || '').trim(),
    createdAt: new Date().toISOString()
  };
  if (!item.name) throw new Error('Item Name අවශ්‍යයි.');
  items.push(item);
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(items, null, 2));
  return item;
}

export function loadOrders() {
  try {
    if (!fs.existsSync(ORDERS_PATH)) {
      fs.writeFileSync(ORDERS_PATH, JSON.stringify([], null, 2));
      return [];
    }
    return JSON.parse(fs.readFileSync(ORDERS_PATH, 'utf8'));
  } catch {
    return [];
  }
}

export function createOrder({ customer = 'WhatsApp Customer', itemName, qty = 1, note = '' }) {
  const catalog = loadCatalog();
  const matched = catalog.find(c => c.name.toLowerCase().includes(String(itemName || '').toLowerCase()));
  const unitPrice = matched ? Number(matched.priceRs) || 0 : 0;
  const totalRs = unitPrice * (Number(qty) || 1);

  const orders = loadOrders();
  const order = {
    id: `ORD_${Date.now()}`,
    customer,
    itemName: matched ? matched.name : String(itemName || 'Custom Item'),
    qty: Number(qty) || 1,
    totalRs,
    note,
    status: 'PENDING',
    createdAt: new Date().toISOString()
  };
  orders.unshift(order);
  fs.writeFileSync(ORDERS_PATH, JSON.stringify(orders, null, 2));
  return order;
}

export function getShopText() {
  const items = loadCatalog();
  if (!items.length) return '🛒 *SANJU Store Catalog*\nදැනට භාණ්ඩ කිසිවක් ඇතුළත් කර නැත.';
  const list = items
    .map((it, i) => `${i + 1}. *${it.name}* — *Rs. ${Number(it.priceRs).toLocaleString()}*\n   _${it.specs || 'No specs'}_`)
    .join('\n\n');
  return `🛒 *SANJU Business Catalog*\n\n${list}\n\n📦 ඇණවුම් කිරීමට: \`.order <භාණ්ඩයේ නම> | <ප්‍රමාණය> | <විස්තර>\``;
}

export function getBusinessStats() {
  const catalog = loadCatalog();
  const orders = loadOrders();
  const totalOrderRs = orders.reduce((acc, o) => acc + (Number(o.totalRs) || 0), 0);
  const nvq = getNvqStats();
  return {
    catalogCount: catalog.length,
    ordersCount: orders.length,
    totalOrderRs,
    nvqMasterySteps: nvq.masterySteps || 0
  };
}
