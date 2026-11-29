# skill-manager

把一个 Claude skill 看成一张结构图：用一两句话提建议，由 Claude 分析会动到哪些部分，商量之后逐个单元落地，并且每一次都能撤销。

项目分期进行。现在完成了三期：第 1 期是 `core/` 下的内核；第 2 期是网页界面；第 3 期是回路——提一条建议，页面里的 Claude 给出改动清单，逐条采纳，落地，下载，撤销。

## 网页现在能做什么

- **打开一个 skill**：把文件夹、`.zip`、`.skill` 或整包拖到页面上，或者从「换一个 skill」里选。只载入带 `SKILL.md` 的文件夹，其余文件不读。第一次打开时是一个示例 skill。
- **看结构**：一张从目的到小节再到单元的图。点一个气泡看原文和它与别处的关系，按六类引用分组。
- **提建议，和 Claude 商量**：在「对话」里用一两句话写下想怎么改，点「分析」。Claude 回答一份改动清单；可以接着说「范围小一点」「这一处不要」。需要主人定的事（比如一个数字），它会反问，不自己定。
- **逐条审阅**：「改动」里每一处显示位置、理由、改前改后、词数变化。编号是否存在、体量预算、受保护的内容、引用牵连都由代码检查，检查不过的那一处不能采纳。结构图上标出会动到哪里。
- **落地、下载、撤销**：只落地你采纳的改动。落地后下载新版（`.zip`，可以直接作为 skill 上传）；历史里最近的一次落地可以撤销，文件逐字节还原。
- **该进 memory 的内容**：关于某个人或某个项目的事实和偏好，单独列出、只供复制，工具不写入 memory。
- **只导出的 skill**：配置里声明 `landing: "export"` 的 skill，页面不改它的文件，只导出改动清单，由主人在自己的流程里落地。

### 什么时候调用 Claude，发送什么

只有点「分析」或发出一条回复时才调用，用的是打开页面的人自己的账号和用量；第一次调用时平台会询问是否允许。每次发送的是：说明、skill 的可编辑内容（记录文件只列名字）、这条建议的对话、以及当前的改动清单和代码的检查结果。一次最多 240,000 字节：装得下就发全文；装不下时只发目录，Claude 用两个查询工具按需读取（每轮最多 24 次）。对话过长时，较早的几轮会被省略。

页面需要平台的四项能力：`db` 和 `user`（保存），`sample`（调用 Claude），`downloads`（下载）。缺哪一项，对应的功能会说明自己不可用，其余照常。

### 页面保存什么，保存在哪里

保存的是：载入的 skill 文件、编号登记、配置、写下的建议、指引是否看过。每次保存写到两个地方：

1. 页面自带的数据库，每个人只读写自己名下的那一份，换设备也在。组织外的访客只能读、不能写，对他们这一处总是保存不上。
2. 这台设备的这个浏览器，按账号分开存放。

下次打开时用两份中较新的一份。页面上会写明这次的内容保存在哪里；两处都不可用时，只在本次打开期间有效。

保存的内容读不出来时，页面打开示例，并且在你打开别的 skill 或选择丢弃之前不保存任何内容，原来那份保持原样。同一个账号在两个标签页里都开着时，后保存的一方发现对方刚保存过，会暂停并让你选择。

拖入或选择文件时，只读取带 `SKILL.md` 的文件夹里的文件；`.git`、`node_modules` 这类文件夹不会被打开，压缩包里的其他文件不会被解压。总大小按文件自己声明的大小先检查，超过 8 MB 就不读。

除此之外，文件不会发送到任何地方。

## 内核能做什么

- **解析**：把一个或多个 skill 的全部文件读成一张图，四级：skill、文件、小节、单元（一条规则或一段正文）。
- **稳定编号**：每个单元有一个编号，改标题、改写、挪位置都跟着走；删掉的编号不复用。编号登记在文本之外，不往 skill 里加任何内容。
- **引用归类**：一个单元提到别的文件、小节、规则或 skill 时，按用途分成六类：要先读、数字来自、受它约束、交给、产物、提到。
- **改动清单**：一条建议的全部改动写成一份清单，操作有六种：改写、合并、新增、删除、移动、全局改名。
- **校验**：编号是否存在、体量预算前后是多少、是否碰到主人保护的内容、还有谁引用了被改的内容、清单内部是否互相冲突。这些全部由代码计算，不采信模型的说法。
- **落地和撤销**：只应用明确采纳的操作；每次落地都能撤销，文件逐字节还原。撤销按从新到旧的顺序进行。
- **过期保护**：改动清单保存时记下它针对的单元当时的样子（`stampChangeSet`）；之后单元变了，这条操作作废，不会改到别的内容上。
- **整包**：文件、编号登记、配置、改动清单和历史打成一个 JSON，在网页、对话、仓库之间交换。

内核是没有任何依赖的 JavaScript 模块，同一份代码在浏览器和 Node 里都能跑。只有 `core/node/fs.js`（读写文件夹）需要 Node。

## 目录

| 路径 | 内容 |
|---|---|
| `core/index.js` | 对外接口 |
| `core/parse.js` `markdown.js` `frontmatter.js` | 把文件读成单元 |
| `core/graph.js` `config.js` | 发现 skill、分层、体量预算 |
| `core/refs.js` | 引用的解析和归类 |
| `core/anchors.js` `workspace.js` | 稳定编号，打开工作区 |
| `core/changeset.js` `validate.js` | 改动清单和校验 |
| `core/splice.js` `apply.js` | 逐单元改文件，落地和撤销 |
| `core/bundle.js` | 整包 |
| `index.html` `app/` | 网页：`main.js` 接线，`map.js` 结构图，`panel.js` 单元抽屉，`viewmodel.js` 把工作区整理成页面要的数据，`intake.js` `files.js` 读入拖进来的内容，`storage.js` `persist.js` 保存，`composer.js` `guide.js` 建议和指引，`threads.js` `prompt.js` `analysis.js` 一轮分析（发什么、怎么读回答），`review.js` `changes.js` 改动清单，`talk.js` 对话，`pack.js` 下载和导出，`text.js` 全部界面文字 |
| `examples/reading-notes/` | 一个虚构的小 skill，做示例和测试数据 |
| `tools/make-example.mjs` | 把示例打成 `app/example.json`（`npm run example`） |
| `test/` | 内核和页面逻辑的测试；`test/page/` 是浏览器里的整页检查 |

## 运行测试

内核和页面逻辑的测试需要 Node 20 或更高版本，不用安装任何东西。

```
npm test
```

整页检查在真的浏览器里打开页面，逐项操作一遍：载入、浏览、拖入 skill、保存和各种保存失败的情况、指引和建议、窄屏和深色。需要先安装依赖，以及 Python 的 Playwright 和它的 Chromium。

```
npm install
pip install playwright && playwright install chromium
npm run test:page
```

检查时页面的所有请求都从本地文件应答，不访问网络；`test/page/mock-claude.js` 代替平台提供的数据库。

## 发布网页

网页是一个 Claude artifact，由多个文件组成。发布这些文件，路径保持和仓库里一样：`index.html`、`app/` 下的全部文件（包括 `app/fonts/` 里的两套字体，SIL Open Font License）、`core/*.js`（不含 `core/node/`）。页面只从外部加载 cdnjs 上的四个库。给页面声明四项能力：`db`、`user`、`sample`、`downloads`（已有页面新增能力时，先声明再发布）。改了 `examples/` 之后先运行 `npm run example`。

## 用起来是什么样

```js
import { readDir } from './core/node/fs.js';
import { openWorkspace, normalizeChangeSet, stampChangeSet, validate, applyChangeSet, undo } from './core/index.js';

const ws0 = openWorkspace({ files: await readDir('examples') });

const cs = normalizeChangeSet(
  { ops: [{ op: 'rewrite', target: 'reading-notes.skill/steps#2', new_text: '2. Find the one claim worth remembering.', why: '更短' }] },
  { id: 'cs1', source: 'human', suggestion: '第 2 步写短一点', created: new Date().toISOString() });

const ws1 = openWorkspace({ ...ws0, changeSets: [stampChangeSet(ws0, cs)] });
console.log(validate(ws1, ws1.changeSets[0]));                       // 每个操作的状态、预算变化、引用牵连

const ws2 = applyChangeSet(ws1, 'cs1', { decisions: { op1: 'accept' } });
const ws3 = undo(ws2, ws2.history[0].id);             // 文件和编号都回到 ws1
```

工作区是不可变的值：每个函数都返回一个新的工作区，不改传进来的那个。

## 改动清单的格式

```
ChangeSet { format: "skill-bubble/changeset@1", id, created, source: "human" | "ai",
            suggestion, understanding, ops, check, blocked, remaining, for_memory,
            confidence, handoff, status: "draft" | "landed" | "exported" | "discarded" }

Op        { id, op, target?, into?, parent?, from?, to?, new_text?, why, ... }
  rewrite      target, new_text         把一个单元换成新文本
  merge        target, into, new_text   target 并入 into，into 换成新文本
  add          parent, new_text         新单元放在 parent 之后（parent 是小节时放在小节末尾）
  retire       target                   删除，进回收站
  move         target, parent           原文挪到 parent 之后
  rename_term  from, to                 全局改名，只替换完整的词
```

- `check`：受影响、需要重读但不用改的单元编号。
- `blocked`：模型认为不该由它改的地方和原因。
- `for_memory`：属于 Claude 的 memory 而不属于 skill 的内容（关于某个人或某个项目的事实和偏好）。只携带，不落地。

## 配置

不提供配置时，每个带 `SKILL.md` 的文件夹算一个 skill，体量上限是载入时的体量加一成，没有受保护的内容。主人可以用配置声明：哪些小节受保护（工具永远不改）、哪些文件存放数字和门槛（改动要主人明确同意）、哪些文件是记录（不通过改动清单修改）、各组的体量上限、以及只导出不落地。字段见 `core/config.js`。
