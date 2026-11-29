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

export const asText = reply => JSON.stringify(reply);
