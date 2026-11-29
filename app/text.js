// Every string the page shows. Interface text is Chinese; keep it plain and say what a control does.

export const T = {
  appName: 'Skill Manager',
  units: n => `${n} 个单元`,
  loadingFailed: '示例没有载入成功。刷新页面再试一次。',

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
