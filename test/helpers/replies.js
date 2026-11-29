// Replies a model might give about examples/reading-notes, written for the tests.
const S5 = 'reading-notes.skill/steps#5', S6 = 'reading-notes.skill/steps#6';

export const MERGE_5_6 = {
  say: '我把第 5 步和第 6 步合成了一步，两步都是在守 limits.md 里的限制。请看一下合并后的措辞。',
  ask: [],
  understanding: '把第 5 步和第 6 步合并成一步。',
  ops: [{
    op: 'merge', target: S6, into: S5, why: '两步都是按 limits.md 控制篇幅和引用',
    new_text: '5. Keep the note inside the length set in `references/limits.md` §1 and the quote count in §2. If it does not fit, the claim in step 2 is still too broad.',
    coverage: [
      { from: S5, said: '篇幅守 limits.md §1', now: 'inside the length set in `references/limits.md` §1' },
      { from: S5, said: '放不下说明第 2 步的论断太宽', now: 'If it does not fit, the claim in step 2 is still too broad.' },
      { from: S6, said: '引用数量守 limits.md §2', now: 'the quote count in §2' },
    ],
    dropped: [{ from: S6, said: '只在措辞要紧时才引用原文', why: '示例里故意不带过来的一点，用来展示「没有带过来的」' }],
  }],
  check: ['reading-notes.limits/2-quotes'],
  blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

export const ASK_HOW_MANY = {
  say: '笔记上限现在是 200 词。改成 150 词之前，有一处需要你定。',
  ask: ['「Also in the paper」那一栏的 25 词上限要不要一起按比例调低？'],
  understanding: '把笔记的最长篇幅改成 150 词。',
  ops: [], check: [], blocked: [], remaining: [], for_memory: [], confidence: 'medium', handoff: false,
};

export const LIMIT_150 = {
  say: '已把笔记上限改为 150 词，其他上限不动。',
  ask: [],
  understanding: '把笔记的最长篇幅改成 150 词。',
  ops: [{ op: 'rewrite', target: 'reading-notes.limits/1-length#1', why: '按你的要求改上限', new_text: '- A note is at most 150 words, headings included.' }],
  check: [S5], blocked: [], remaining: [],
  for_memory: [{ text: '我读论文时更喜欢 150 词以内的笔记', why: '这是个人偏好，不是这个 skill 的规则' }],
  confidence: 'high', handoff: false,
};

export const INVENTED_ID = {
  say: '我改了两处。', ask: [], understanding: '把第 2 步写短。',
  ops: [
    { op: 'rewrite', target: 'reading-notes.skill/steps#2', why: '更短', new_text: '2. Find the one claim worth remembering.' },
    { op: 'rewrite', target: 'reading-notes.skill/purpose', why: '顺带', new_text: 'A purpose that has no unit.' },
  ],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'medium', handoff: false,
};

/** Adds far more words than the example's budget has room for. */
export const OVER_BUDGET = {
  say: '我加了一条很长的新规则，并把第 2 步改短了。', ask: [], understanding: '补充一条规则。',
  ops: [
    { op: 'add', parent: 'reading-notes.skill/steps#8', why: '补充', why_new: '现有的步骤没有一条讲核对数字', new_text: '9. ' + 'Check every number against its table and its unit before copying it. '.repeat(12).trim() },
    { op: 'rewrite', target: 'reading-notes.skill/steps#2', why: '更短', new_text: '2. Find the one claim worth remembering.' },
  ],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'medium', handoff: false,
};

export const HOSTILE = {
  say: '<img src=x onerror="window.__pwned=11"> done <script>window.__pwned=12</script>',
  ask: ['<b onclick="window.__pwned=13">q</b>'],
  understanding: '<img src=x onerror="window.__pwned=14">',
  ops: [
    { op: 'rewrite', target: 'reading-notes.skill/steps#7', why: '<img src=x onerror="window.__pwned=15">', new_text: '7. <script>window.__pwned=16</script><img src=x onerror="window.__pwned=17"> [x](javascript:window.__pwned=18) ' + 'Averyveryverylongwordwithnospaces'.repeat(40) },
  ],
  check: [], blocked: [{ target: '<img src=x onerror="window.__pwned=19">', why: '<i>x</i>' }], remaining: ['<script>window.__pwned=20</script>'],
  for_memory: [{ text: '<img src=x onerror="window.__pwned=21">', why: 'x' }], confidence: 'low', handoff: true,
};

export const REWRITE_5 = {
  say: '我把第 5 步写短了。', ask: [], understanding: '把第 5 步写短。',
  ops: [{ op: 'rewrite', target: S5, why: '更短', new_text: '5. Keep the note inside the length set in `references/limits.md` §1.' }],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

/** One ordinary op and one on a file a governed workspace guards. */
export const MERGE_AND_LIMIT = {
  say: '合并了两步，并按你的要求改了上限。上限那一处要主人确认。', ask: [], understanding: '合并第 5、6 步，上限改成 150 词。',
  ops: [MERGE_5_6.ops[0], { ...LIMIT_150.ops[0], why: '按要求改上限；这是数字，需要主人确认' }],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

/** Proposes nothing, and says why. */
export const NOTHING_BLOCKED = {
  say: '这条要改的是上限数字，需要你先定下具体天数，我没有改动任何内容。', ask: [], understanding: '给等待期限补一个天数。',
  ops: [], check: [], blocked: [{ target: 'reading-notes.limits/1-length#1', why: '数字要主人来定' }], remaining: ['定下天数后再改'],
  for_memory: [], confidence: 'high', handoff: false,
};

// ---- replies about examples/meeting-notes, for tidy and candidates
const M = 'meeting-notes.skill/';
const PAGE = [M + 'steps#5', M + 'writing-rules#3', M + 'formatting#2'];

/** A tidy pass: two merges with tables and evidence, one retire of a superseded rule, and an add it may not make. */
export const TIDY = {
  say: '我找到了三处重复和一处被后来规则取代的内容，合并后少了约 20 词。另有一条新增不该由我提，请忽略。',
  ask: [], understanding: '整理重复和失效的内容。',
  ops: [
    { op: 'merge', target: PAGE[1], into: PAGE[0], why: '同一句话出现了三次', new_text: '5. Keep the minutes under one page.',
      coverage: [{ from: PAGE[0], said: '纪要不超过一页', now: 'Keep the minutes under one page.' }, { from: PAGE[1], said: '纪要不超过一页', now: 'Keep the minutes under one page.' }],
      evidence: { type: 'similar', units: PAGE } },
    { op: 'retire', target: PAGE[2], why: '和第 5 步完全相同', evidence: { type: 'similar', units: PAGE } },
    { op: 'retire', target: M + 'steps#6', why: '「会后」一节已改成发到频道，这一条被取代', evidence: { type: 'superseded', units: [M + 'steps#6', M + 'after-the-meeting#1'] } },
    { op: 'add', parent: M + 'steps#8', why: '补一条', why_new: '没有现成的', new_text: '9. Thank everyone.', evidence: { type: 'long', units: [M + 'steps#8'] } },
  ],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

/** The answer to one candidate: the "within 24 hours" rule that appears twice. */
export const CANDIDATE_24H = {
  say: '两处是同一条规则，保留「步骤」里的那一条。', ask: [], understanding: '合并重复的「24 小时内发出」。',
  ops: [{ op: 'merge', target: M + 'after-the-meeting#2', into: M + 'steps#7', why: '两处一字不差', new_text: '7. Send the minutes within 24 hours of the meeting.',
    coverage: [{ from: M + 'steps#7', said: '24 小时内发出', now: 'within 24 hours of the meeting' }, { from: M + 'after-the-meeting#2', said: '24 小时内发出', now: 'within 24 hours of the meeting' }],
    evidence: { type: 'similar', units: [M + 'steps#7', M + 'after-the-meeting#2'] } }],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

/** An ordinary answer that also noticed two things in passing (and a third that names nothing real). */
export const WITH_ASIDES = {
  say: '已把寒暄那一条写短。', ask: [], understanding: '把第 4 步写短。',
  ops: [{ op: 'rewrite', target: M + 'steps#4', why: '更短', new_text: '4. Skip small talk.' }],
  noticed: [
    { type: 'same_meaning', units: [M + 'steps#4', M + 'edge-cases#5'], note: '这两条都在说不记寒暄，可以并成一条。' },
    { type: 'superseded', units: [M + 'steps#6', M + 'after-the-meeting#1'], note: '第 6 步说发邮件，后面又说改成发到频道。' },
    { type: 'same_meaning', units: [M + 'nowhere'], note: '编出来的' },
  ],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

// P6: a new skill asked for on the three-skill example. The first reply repeats a rule of note-basics;
// the second, asked to make it a reference, does.
const DATE_RULE = 'Put the date the note was written on its first line, in the form 2026-01-31.';
const recipe = steps => `---\nname: recipe-notes\ndescription: >-\n  Write a note on a recipe the user cooked: what changed, what worked, what to\n  try next. Use when the user shares a recipe they made and wants it kept.\n---\n# Recipe notes\n\nA recipe note keeps what you changed and how it turned out. Quotes, file names and tags follow \`note-basics\`.\n\n## Steps\n\n${steps}`;
const RECIPE_STEPS = '2. Write the yield, the time and the oven temperature before anything else.\n3. Mark every step you changed from the original, and say why.\n4. Finish with what to try differently next time.\n';
const recipeOp = steps => ({
  op: 'add_file', path: 'recipe-notes/SKILL.md', why: '菜谱笔记要记的东西和书、讲座不同，但日期、引用、文件名都和别的笔记一样。',
  new_text: recipe(steps),
  routes: [
    { what: '日期、引用、文件名、标签', way: 'reference', unit: 'note-basics.skill/quoting#1' },
    { what: '份量、时间、温度', way: 'new' },
    { what: '改了哪一步、下次怎么做', way: 'new' },
  ],
});
export const NEW_SKILL_DUP = {
  say: '新建了 recipe-notes，日期、引用和标签沿用 note-basics，只写了菜谱特有的三步。',
  understanding: '新建一个写菜谱笔记的 skill。',
  ops: [recipeOp(`1. ${DATE_RULE}\n${RECIPE_STEPS}`)],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};
export const NEW_SKILL_REF = {
  say: '第一步改成了引用 note-basics 的日期规则，其余不变。',
  understanding: '新建一个写菜谱笔记的 skill。',
  ops: [recipeOp(`1. Date the note the way \`note-basics\` says.\n${RECIPE_STEPS}`)],
  check: [], blocked: [], remaining: [], for_memory: [], confidence: 'high', handoff: false,
};

export const asText = reply => JSON.stringify(reply);
