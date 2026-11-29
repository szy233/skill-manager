// Every string the page shows. Interface text is Chinese; keep it plain and say what a control does.

export const T = {
  appName: 'Skill Manager',
  units: n => `${n} 个单元`,
  wordsUnit: '词',
  budgetLabel: '体量',
  switchSkill: '换一个 skill',
  help: '帮助',
  dismiss: '知道了',
  governed: '只导出',
  governedHint: '这个 skill 的主人设了规矩：页面只给出改动清单，不直接改文件。',
  budgetHint: { ok: '体量在预算之内。', near: '快到预算上限了。再加内容之前，先看看有没有可以合并的。', over: '已经超过预算上限。新增内容需要同时删减别处。' },
  budgetFlag: { near: '接近上限', over: '超出上限' },
  loadingFailed: '示例没有载入成功。刷新页面再试一次。',

  map: {
    up: '上一层', zoomIn: '放大', zoomOut: '缩小', fit: '适应窗口',
    search: '搜索名称或内容', noResults: '没有找到',
    more: n => `还有 ${n} 个`,
    sub: (kind, words) => `${kind} · ${words.toLocaleString('en-US')} 词`,
  },
  panel: {
    close: '关闭', out: '它指向', in: '指向它', parts: '里面有',
    guarded: '改动要主人同意',
    words: n => `${n.toLocaleString('en-US')} 词`,
    outside: '不在这个 skill 里的文件',
  },
  kind: { skill: 'Skill', file: '文件', script: '脚本', section: '小节', rule: '规则', prose: '正文', table: '表格', code: '代码', frontmatter: '触发描述' },
  layer: { open: '可改', protected: '受保护', record: '记录' },
  // Reference groups: what a unit points at (out), and what points at it (in).
  refs: {
    read: { out: '要先读', in: '先读它的' },
    number: { out: '数字来自', in: '用它的数字' },
    constraint: { out: '受它约束', in: '被它约束的' },
    handoff: { out: '交给', in: '交给它的' },
    artifact: { out: '产物', in: null },
    mention: { out: '提到', in: '提到它的' },
  },

  intake: {
    empty: '里面没有可以读的文件。',
    wrongCase: found => `没有找到 SKILL.md。里面有一个 ${found}，文件名要写成全大写的 SKILL.md。`,
    noSkill: names => `没有找到 SKILL.md，所以认不出哪个文件夹是 skill。这里面有：${names}。请放入带 SKILL.md 的文件夹，或它的压缩包。`,
    tooBig: mb => `内容有 ${mb} MB，超过了 8 MB 的上限。请去掉不属于 skill 的大文件再试。`,
    leftOut: n => `另有 ${n} 个文件不在任何 skill 文件夹里，没有载入。`,
    oversized: n => `${n} 个超过 2 MB 的非文本文件没有载入。`,
    upperCase: names => `${names} 的扩展名是大写，不会按 Markdown 解析。改成 .md 后重新放入即可。`,
    notUtf8: names => `${names} 不是 UTF-8 编码，内容读不出来。另存为 UTF-8 后重新放入即可。`,
  },
};
