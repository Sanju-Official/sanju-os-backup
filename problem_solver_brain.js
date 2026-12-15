import fs from 'node:fs';
import path from 'node:path';
import { askAI } from './ai_engine.js';
import { bumpSanjuVersion } from './sanju_branding.js';

const MEMORY_PATH = path.resolve('./sanju_experience_memory.json');

export const CORE_PRINCIPLES = [
  '1. Define the problem clearly (ගැටලුව පැහැදිලිව හඳුනාගැනීම)',
  '2. Gather information (තොරතුරු රැස් කිරීම)',
  '3. Analyze from different perspectives (විවිධ කෝණවලින් විශ්ලේෂණය)',
  '4. Brainstorm (විකල්ප අදහස් ගොඩනැගීම)',
  '5. Prioritize solutions (ප්‍රමුඛතාව අනුව විසඳුම් පෙළගැස්වීම)',
  '6. Use critical thinking (විචාරශීලීව සිතීම)',
  '7. Collaborate with others (අන් අයගේ/මූලාශ්‍රවල සහාය ලබාගැනීම)',
  '8. Break down complex problems (සංකීර්ණ ගැටලු කුඩා කොටස්වලට බෙදීම)',
  '9. Draw from past experiences (පෙර අත්දැකීම්වලින් පාඩම් ගැනීම)',
  '10. Learn consistently (නිරන්තරයෙන් අලුත් දේ ඉගෙනීම)',
  '11. Trial and error (Plan B / Plan C විකල්ප සැලසුම්)',
  '12. Time management is golden (Quick Wins vs Deeper Fixes)',
  '13. Embrace creativity (නිර්මාණශීලී විසඳුම්)',
  '14. Stay calm under pressure (පීඩනය යටතේ සන්සුන්ව කටයුතු කිරීම)',
  '15. Implement and evaluate (ක්‍රියාත්මක කිරීම සහ සත්‍යාපන පරීක්ෂාව)'
];

function loadMemory() {
  try {
    if (!fs.existsSync(MEMORY_PATH)) {
      const init = { totalSolved: 0, experiences: [] };
      fs.writeFileSync(MEMORY_PATH, JSON.stringify(init, null, 2));
      return init;
    }
    const data = JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf8'));
    if (!Array.isArray(data.experiences)) data.experiences = [];
    return data;
  } catch {
    return { totalSolved: 0, experiences: [] };
  }
}

function saveMemory(mem) {
  fs.writeFileSync(MEMORY_PATH, JSON.stringify(mem, null, 2));
}

export function recallRelevantExperiences(query, limit = 3) {
  const mem = loadMemory();
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[\s,.;:!?/\\()]+/)
    .filter(t => t.length >= 3);
  if (!tokens.length || !mem.experiences.length) return [];

  const scored = mem.experiences.map(item => {
    const hay = `${item.problem || ''} ${item.lesson || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
    let score = 0;
    for (const tk of tokens) {
      if (hay.includes(tk)) score += 1;
    }
    return { item, score };
  });

  return scored
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(x => x.item);
}

export function learnExperience(lesson, problem = 'User Rule / Experience', tags = []) {
  const mem = loadMemory();
  const entry = {
    id: `exp_${Date.now()}`,
    problem: String(problem).slice(0, 200),
    lesson: String(lesson).trim(),
    tags: Array.isArray(tags) ? tags : [],
    createdAt: new Date().toISOString()
  };
  mem.experiences.unshift(entry);
  mem.experiences = mem.experiences.slice(0, 250);
  mem.totalSolved = (mem.totalSolved || 0) + 1;
  saveMemory(mem);
  bumpSanjuVersion(`Learned: ${entry.lesson.slice(0, 45)}`);
  return entry;
}

export function getExperienceSummary(limit = 6) {
  const mem = loadMemory();
  const recent = mem.experiences.slice(0, limit);
  if (!recent.length) {
    return '🧠 *SANJU Experience Memory*\nතවමත් අත්දැකීම් කිසිවක් සුරැකී නැත.\n`.learn <නීතිය/පාඩම>` හෝ `.solve <ගැටලුව>` මගින් මතකය ගොඩනගන්න.';
  }
  const lines = recent.map(
    (e, i) => `${i + 1}. *${e.problem}* — ${e.lesson.slice(0, 120)}${e.lesson.length > 120 ? '...' : ''}`
  );
  return (
    `🧠 *SANJU Self-Learning Memory*\n` +
    `📊 මුළු අත්දැකීම්: *${mem.experiences.length}* (Total Solved: ${mem.totalSolved || mem.experiences.length})\n\n` +
    `*මෑතකදී ඉගෙනගත් පාඩම්:*\n${lines.join('\n')}`
  );
}

export async function deepSolve({ query, imageBase64 = '', mimeType = 'image/jpeg', context = '' }) {
  const past = recallRelevantExperiences(query, 3);
  const pastBlock = past.length
    ? `\n\nRELEVANT PAST EXPERIENCES FROM MEMORY:\n${past.map((p, i) => `${i + 1}. Problem: ${p.problem} | Lesson: ${p.lesson}`).join('\n')}`
    : '';

  const systemPrompt = `You are SANJU's 15-Point Problem-Solving & Self-Learning Advisory Brain.
Respond in clear, structured Sinhala with natural English technical terms where helpful.
Never mention cryptocurrency, stocks, or trading.
You MUST analyze and structure your response using ALL 15 Core Principles clearly numbered 1 to 15:
${CORE_PRINCIPLES.join('\n')}

Make sure:
- Step 11 explicitly provides Plan B and Plan C.
- Step 12 separates Quick Wins (ක්ෂණික විසඳුම්) vs Deeper Fixes (ගැඹුරු විසඳුම්).
- Step 15 includes a concrete Verification Check (සත්‍යාපන පරීක්ෂාව).
At the very end, add a single line starting with "LESSON_LEARNED:" summarizing the core takeaway in 1 concise sentence.${pastBlock}`;

  const prompt = context ? `Context: ${context}\n\nProblem/Query: ${query}` : query;
  const res = await askAI({ prompt, systemPrompt, imageBase64, mimeType });

  let replyText = res.text || '';
  const lessonMatch = replyText.match(/LESSON_LEARNED:\s*(.+)$/im);
  const lesson = lessonMatch ? lessonMatch[1].trim() : `Solved: ${String(query).slice(0, 90)}`;
  replyText = replyText.replace(/LESSON_LEARNED:\s*.+$/im, '').trim();

  learnExperience(lesson, String(query || 'Visual Diagnostic').slice(0, 100), ['15-point', res.provider]);

  return {
    text: replyText,
    provider: res.provider,
    model: res.model,
    recalledCount: past.length
  };
}
