import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getBusinessStats, loadOrders } from './modules_extra.js';

const execFileAsync = promisify(execFile);
const TMP_DIR = path.resolve('./tmp_media');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

function pdfEscape(str = '') {
  return String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/[^\x20-\x7E]/g, ' ');
}

export function generateInvoicePdf(order) {
  const filePath = path.join(TMP_DIR, `invoice_${order.id}.pdf`);
  const dateStr = new Date(order.createdAt || Date.now()).toISOString().slice(0, 10);
  const unitPrice = order.qty > 0 ? Math.round((Number(order.totalRs) || 0) / order.qty) : Number(order.totalRs) || 0;

  const lines = [
    { x: 50, y: 760, size: 18, text: 'SANJU BUSINESS OS - OFFICIAL INVOICE' },
    { x: 50, y: 738, size: 10, text: `Invoice ID: ${order.id}   |   Date: ${dateStr}` },
    { x: 50, y: 720, size: 10, text: '------------------------------------------------------------------' },
    { x: 50, y: 695, size: 12, text: `Customer: ${order.customer || 'WhatsApp Customer'}` },
    { x: 50, y: 675, size: 12, text: `Item: ${order.itemName}` },
    { x: 50, y: 655, size: 12, text: `Quantity: ${order.qty}   |   Unit Price: Rs. ${unitPrice.toLocaleString()}` },
    { x: 50, y: 635, size: 12, text: `Note: ${order.note || 'N/A'}` },
    { x: 50, y: 610, size: 10, text: '------------------------------------------------------------------' },
    { x: 50, y: 585, size: 15, text: `TOTAL AMOUNT: Rs. ${(Number(order.totalRs) || 0).toLocaleString()}` },
    { x: 50, y: 555, size: 10, text: `Status: ${order.status || 'PENDING'}` },
    { x: 50, y: 520, size: 9, text: 'Thank you for your business! Powered by SANJU OS.' }
  ];

  const streamContent = lines
    .map(l => `BT /F1 ${l.size} Tf ${l.x} ${l.y} Td (${pdfEscape(l.text)}) Tj ET`)
    .join('\n');

  const objects = [];
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj');
  objects.push('3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj');
  objects.push(`4 0 obj << /Length ${Buffer.byteLength(streamContent, 'utf8')} >> stream\n${streamContent}\nendstream endobj`);
  objects.push('5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj');

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  fs.writeFileSync(filePath, pdf, 'utf8');
  return filePath;
}

let lastSmsId = null;
let lastCallDate = null;
let lowBatteryAlerted = false;
let termuxTimer = null;

export function startTermuxBridge(notifyFn, toggles) {
  if (termuxTimer) clearInterval(termuxTimer);
  termuxTimer = setInterval(async () => {
    if (!toggles?.smsCallForwarder) return;
    try {
      try {
        const { stdout } = await execFileAsync('termux-battery-status', [], { timeout: 6000 });
        const bat = JSON.parse(stdout || '{}');
        if (bat.percentage <= 15 && bat.status !== 'CHARGING' && !lowBatteryAlerted) {
          lowBatteryAlerted = true;
          await notifyFn(`🔋 *Low Battery Alert:* Phone battery is at *${bat.percentage}%*! Charger සම්බන්ධ කරන්න.`);
        } else if (bat.percentage > 25) {
          lowBatteryAlerted = false;
        }
      } catch {}

      try {
        const { stdout } = await execFileAsync('termux-sms-list', ['-l', '2'], { timeout: 8000 });
        const list = JSON.parse(stdout || '[]');
        const latest = list[0];
        if (latest && latest._id !== lastSmsId) {
          if (lastSmsId !== null && !/\b(otp|code|pin|verification)\b/i.test(latest.body || '')) {
            await notifyFn(`📩 *New SMS (${latest.number || 'Unknown'}):*\n${String(latest.body || '').slice(0, 250)}`);
          }
          lastSmsId = latest._id;
        }
      } catch {}

      try {
        const { stdout } = await execFileAsync('termux-call-log', ['-l', '2'], { timeout: 8000 });
        const calls = JSON.parse(stdout || '[]');
        const latest = calls[0];
        if (latest && latest.date !== lastCallDate) {
          if (lastCallDate !== null && String(latest.type).toUpperCase() === 'MISSED') {
            await notifyFn(`📞 *Missed Call:* ${latest.name || latest.phone_number || 'Unknown'} (${latest.date})`);
          }
          lastCallDate = latest.date;
        }
      } catch {}
    } catch {}
  }, 60 * 1000);
}

let lastBriefingDate = '';
let briefingTimer = null;

export function startMorningBriefing(notifyFn, getTradingStatsFn) {
  if (briefingTimer) clearInterval(briefingTimer);
  briefingTimer = setInterval(async () => {
    try {
      const now = new Date();
      const slt = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
      const dateStr = slt.toISOString().slice(0, 10);
      const hour = slt.getUTCHours();
      const min = slt.getUTCMinutes();

      if (hour === 7 && min === 0 && lastBriefingDate !== dateStr) {
        lastBriefingDate = dateStr;
        let weather = 'N/A';
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 8000);
          const res = await fetch('https://wttr.in/Colombo?format=%C+%t', { signal: controller.signal });
          clearTimeout(t);
          if (res.ok) weather = (await res.text()).trim();
        } catch {}

        const biz = getBusinessStats();
        const orders = loadOrders().slice(0, 3);
        const tr = getTradingStatsFn ? getTradingStatsFn() : null;

        const msg =
          `🌅 *සුභ උදෑසනක්! SANJU Daily Briefing (${dateStr})*\n` +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `🌤️ *කාලගුණය:* ${weather}\n` +
          `🎓 *NVQ Mastery Steps:* ${biz.nvqMasterySteps}\n` +
          `🛒 *Store Orders:* ${biz.ordersCount} (Rs. ${biz.totalOrderRs.toLocaleString()})\n` +
          (orders.length ? `📦 *Latest Order:* ${orders[0].itemName} (${orders[0].status})\n` : '') +
          (tr ? `📈 *Trading:* Win Rate ${tr.winRate}% | Net R: ${tr.netR}R | Active: ${tr.activeCount}\n` : '') +
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `අද දවස සාර්ථක කරගනිමු!`;

        await notifyFn(msg);
      }
    } catch {}
  }, 60 * 1000);
}
