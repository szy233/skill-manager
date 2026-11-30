# skill-manager

把一个 Claude skill 看成一张结构图：用一两句话提建议，由 Claude 分析会动到哪些部分，商量之后逐个单元落地，并且每一次都能撤销。

当前版本 0.1.1，改动记录见 [CHANGELOG.md](CHANGELOG.md)。

**怎么开始**
1. 打开网页：页面放在 claude.ai 上，由作者分享链接。第一次打开时是一个示例 skill，可以直接试。
2. 把自己的 skill 文件夹（或 `.zip`、`.skill`）拖进页面，用一两句话提建议。
3. 想在任何 Claude 对话里分析，就在页面里下载配套 skill（「交给对话」面板里，或者本仓库 Releases 里的 `skill-manager.zip`），在 Claude 的「技能」里上传。
4. 在 Claude 桌面应用里，可以把页面装成应用，直接打开和写回电脑上的 skill 文件夹（见「装成 Mac 应用」）。

## 网页现在能做什么

- **打开一个 skill**：把文件夹、`.zip`、`.skill` 或整包拖到页面上，或者从「换一个 skill」里选。只载入带 `SKILL.md` 的文件夹，其余文件不读。第一次打开时是一个示例 skill。「换一个 skill」里还有第二个示例：一个故意写得重复的 skill，用来试「整理」。
- **看结构**：一张从目的到小节再到单元的图。点一个气泡看原文和它与别处的关系，按六类引用分组。
- **提建议，和 Claude 商量**：在「对话」里用一两句话写下想怎么改，点「分析」。Claude 回答一份改动清单；可以接着说「范围小一点」「这一处不要」。需要主人定的事（比如一个数字），它会反问，不自己定。
- **逐条审阅**：「改动」里每一处显示位置、理由、改前改后、词数变化。编号是否存在、体量预算、受保护的内容、引用牵连都由代码检查，检查不过的那一处不能采纳。结构图上标出会动到哪里。
- **落地、下载、撤销**：只落地你采纳的改动。落地后下载新版（`.zip`，可以直接作为 skill 上传）；历史里最近的一次落地可以撤销，文件逐字节还原。
- **整理**：顶栏的「整理」让 Claude 找出重复、被取代、可以合并的内容。它自己提的清单受更严的检查：不能新增，不能碰受保护的内容，不能改 skill 的描述，不能放宽规则，每一处都要有依据；删除或合并只在内容重复、被取代（并且指出留下来的那一条）或引用失效时成立；任何一组体量、任何一个不计入体量的文件都不能变大。
- **AI 候选**：代码在页面打开时找重复（八成以上相同；skill 特别大时只比对最像的那一部分，并在页面上说明）、失效的引用、过长的单元和接近上限的体量，不调用 Claude；Claude 分析你的建议时顺带看到的问题也进这里。最多显示三条，三十天过期；点「不要再提」后，同样的内容不再出现。点「看看怎么改」才调用一次 Claude。历史里写明落地的改动有几处是你提的、几处是 AI 提的。
- **两条防止越改越大的规则**（对你提的建议同样生效）：新增一条内容，要说明为什么现有内容都装不下它；合并两条内容，要列出原来每一点现在在哪一句，或者明说哪一点丢掉了、为什么。缺了的那一处作废。
- **体量上限**：点顶栏的体量可以改上限。超过上限时，会让这一组变大的清单不能落地，除非同一份清单里的删减把它抵掉。只导出的 skill 上限由主人定，页面只显示。
- **回收站**：落地时删掉或合并掉的内容列在历史下面，可以恢复：恢复是一份只有一处新增的清单，照常审阅和落地，不调用 Claude。
- **交给对话**：每条你自己提的建议都可以导出成一个交接文件，拿到任何一个 Claude 对话里分析，再把回答导入回来。导出和导入都不调用页面里的 Claude。回答走和页面内回复同一条路径：页面自己决定它是谁提的、自己校验，逐条审阅后才落地；写回答之后才改过的内容会被标成过时。回答永远不会换掉页面里的 skill。详见下面「对话入口」。
- **skill 之间**：工作区里有几个 skill 时，「结构」上方的「skill 之间」画出谁依赖谁（从引用算出来：只有 A 引用 B，B 就是 A 的基础；互相引用是搭档），点一条线看具体是哪些单元。代码还会指出两种情况：基础 skill 反过来引用上层 skill；一个 skill 对另一个 skill 的引用大多落在同一个文件上（这个文件也许适合单独成为基础 skill）。
- **上提和新建 skill**：两个 skill 说了同一件事，可以把它挪进基础 skill、原处改成引用；「整理」也会这样提议，但它的清单不能让整个工作区变大，也不能新建 skill。想要一个新 skill 时直接说，Claude 先在现有 skill 里找，新文件（`add_file`）里只有引用和新写的部分；新文件逐条显示，和现有单元重复的每一条都要你决定：保留、不要，或请 Claude 改成引用。新 skill 落地时自带体量上限（落地时的体量加一成）。
- **成套下载**：一个 skill 引用了别的 skill，可以连同它们一起下载，每个 skill 一个 zip。
- **该进 memory 的内容**：关于某个人或某个项目的事实和偏好，单独列出、只供复制，工具不写入 memory。
- **装成应用**：在 Claude 桌面应用里装成单独的应用，直接打开电脑上的 skill 文件夹，落地时写回，写之前留备份。
- **只导出的 skill**：配置里声明 `landing: "export"` 的 skill，页面不改它的文件，只导出改动清单，由主人在自己的流程里落地。

### 什么时候调用 Claude，发送什么

只有点「分析」、发出一条回复、或在一条 AI 候选上点「看看怎么改」时才调用，用的是打开页面的人自己的账号和用量；第一次调用时平台会询问是否允许。每次发送的是：说明、skill 的可编辑内容（记录文件只列名字）、这条建议的对话、以及当前的改动清单和代码的检查结果。一次最多 240,000 字节：装得下就发全文；装不下时只发目录，Claude 用两个查询工具按需读取（每轮最多 24 次）。对话过长时，较早的几轮会被省略。

「交给对话」不经过这里：页面把一个文件存到你的设备上，它去哪里由你决定。文件里有这个 skill 的全部文件、编号登记、配置和这条建议的对话，没有别的建议、历史和回收站。

页面需要平台的四项能力：`db` 和 `user`（保存），`sample`（调用 Claude），`downloads`（下载）。缺哪一项，对应的功能会说明自己不可用，其余照常。

### 页面保存什么，保存在哪里

保存的是：载入的 skill 文件、编号登记、配置（包括你改过的体量上限）、写下的建议和对话、改动清单、历史和回收站、AI 候选和你不要再提的那些、指引是否看过。每次保存写到两个地方：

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
| `core/signals.js` `similarity.js` | 只靠代码找到的线索：重复、失效的引用、过长的单元、体量压力 |
| `core/splice.js` `apply.js` | 逐单元改文件，落地和撤销 |
| `core/bundle.js` | 整包 |
| `core/handoff.js` | 交接文件和回答 |
| `skill/` | 配套 skill：`SKILL.md` 和命令行工具 `scripts/sm.mjs` |
| `tools/build-skill.mjs` | 把配套 skill 连同内核打成 `dist/skill-manager.zip`，并把同样的文件写成 `app/skill-manager.json`，页面下载时自己打成 zip（`npm run skill`） |
| `index.html` `app/` | 网页：`main.js` 接线，`map.js` 结构图，`panel.js` 单元抽屉，`viewmodel.js` 把工作区整理成页面要的数据，`intake.js` `files.js` 读入拖进来的内容，`storage.js` `persist.js` 保存，`composer.js` `guide.js` 建议和指引，`threads.js` `prompt.js` `analysis.js` 一轮分析（发什么、怎么读回答），`review.js` `changes.js` 改动清单，`talk.js` 对话，`pack.js` 下载和导出，`handoff.js` 交给对话和导入回答，`candidates.js` `shape.js` AI 候选，`budget.js` 体量上限，`trash.js` 回收站，`text.js` 全部界面文字 |
| `examples/reading-notes/` | 一个虚构的小 skill，做示例和测试数据 |
| `examples/meeting-notes/` | 第二个示例：故意写得重复，用来试「整理」 |
| `tools/release-plan.mjs` | 算出还缺哪些 GitHub Release，给 `.github/workflows/release.yml` 用 |
| `tools/make-example.mjs` | 把两个示例打成 `app/example.json` 和 `app/example-repetitive.json`（`npm run example`） |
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

发布前先跑 `npm run example` 和 `npm run skill`，让 `app/` 里的两个示例整包和 `app/skill-manager.json` 与代码一致。

## 发布版本

在 `CHANGELOG.md` 里写好新版本的一节，把 `package.json` 的 `version` 改成它，合到 `main`。`.github/workflows/release.yml` 会在 GitHub 上打 `v<版本>` 标签，在第一个带这个版本号的提交上建 Release，附上在那个提交上构建的 `skill-manager.zip`，说明就是改动记录里的那一节。已经有 Release 的版本不会重复发；没写改动记录的版本号不发。在 Actions 里手动运行它，会补上缺的 Release。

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
  merge        target, into, new_text,  target 并入 into，into 换成新文本；coverage 是 { from, said, now } 的列表，
               coverage, dropped?       now 必须逐字出现在 new_text 里；dropped 是 { from, said, why }，两个单元都要交代到
  add          parent, new_text,        新单元放在 parent 之后（parent 是小节时放在小节末尾）；
               why_new                  why_new 说明为什么现有内容都装不下它
  retire       target                   删除，进回收站
  move         target, parent           原文挪到 parent 之后
  rename_term  from, to                 全局改名，只替换完整的词
  add_file     path, new_text, routes?  新建一个文件：新 skill 的 SKILL.md（name 要和文件夹同名，要有 description），
                                        或某个 skill 里的新文件；routes 是 { what, way, unit?, op? } 的列表，
                                        way 是 reference（引用现有单元）、adapt（小改现有单元）或 new（新写）。
                                        keep 和 dropped_units 只由人设置：保留的重复单元、去掉的单元
```

- `source: "ai"` 的清单（整理、AI 候选）另有五条：不能有 add；每个操作带 `evidence { type, units }`，类型是 similar、same_meaning、superseded、broken_ref、long、over_budget 之一，并且点到它动的每个单元；不能碰受保护或要主人同意的内容，也不能改描述；不能带 `loosens`；retire 和 merge 的依据只能是 similar、same_meaning、superseded（还要点到一条留下来的单元）或 broken_ref；rename_term 的依据要点到一条它会改的单元；任何一组体量、任何一个不计入体量的文件都不能变大。
- `loosens`：模型认为这一处放宽了一条规则时写下的说明，页面会标出来。
- `check`：受影响、需要重读但不用改的单元编号。
- `blocked`：模型认为不该由它改的地方和原因。
- `for_memory`：属于 Claude 的 memory 而不属于 skill 的内容（关于某个人或某个项目的事实和偏好）。只携带，不落地。

## 对话入口

**交接文件**（`<skill>-<四位>.handoff.json`）是一个整包，多一个 `handoff` 字段：

```
handoff  { format: "skill-bubble/handoff@1", id, made, tool, suggestion: { id, text }, turns: [{ role, text }], draft }
```

整包里只带这条建议当前的草稿清单（如果有），不带历史和回收站。

**回答**是同一个文件再多一个 `answer` 字段，或者单独一个 JSON：

```
answer   { format: "skill-bubble/answer@1", handoff: <交接的 id>, made, tool, reply: <Claude 写的回复对象，原样> }
```

页面只收自己交出去的、还开着的建议的回答；一条建议再交一次之后，只收最近那次的回答。页面只取 `handoff` 和 `reply` 两项，其余一概不看：回答说自己是谁提的、是什么状态、编号是多少，都不作数。`reply` 的格式和页面内的回复相同（见上一节）。页面只接受它自己交出去的建议的回答；贴进来的一段 JSON 回复，算作当前这条建议最近一次交接的回答。

**配套 skill**（`npm run skill` 生成 `dist/skill-manager.zip`，页面上也能下载）：在 Claude 的 Customize → Skills 里上传这个 zip，需要先开启代码执行（[官方说明](https://support.claude.com/en/articles/12512180-use-skills-in-claude)）。它教对话里的 Claude 用下面的命令行工具查单元、核对回答。没装也可以：页面给的那段话里带着整个 skill、格式和规则；skill 太大放不进一段话时，只能用配套 skill。

**命令行工具**（Node 20 以上，无依赖；在仓库里是 `skill/scripts/sm.mjs`）：

```
node sm.mjs show   <handoff.json>                  建议、对话、各组体量和上限
node sm.mjs rules  <handoff.json>                  回复格式和规则（和页面发给 Claude 的相同）
node sm.mjs list   <handoff.json> [--skill 名字]    每个单元：编号 · 位置 · 词数 · 标记 · 第一行
node sm.mjs read   <handoff.json> <编号>...         单元或小节的全文
node sm.mjs search <handoff.json> <词>
node sm.mjs check  <handoff.json> <reply.json>     逐条结论、体量前后、牵连到的单元
node sm.mjs answer <handoff.json> <reply.json> [-o 文件]   核对后写出回答文件
```

退出码：0 完成，1 回复有问题，2 用法不对或文件读不了。它只读命令行上写明的文件，只写回答文件，不执行文件里的任何内容；从文件里打印出来的文字都包在 `<<<QUOTED … QUOTED>>>` 里，标明是材料不是指令。

别人给的整包和交接文件按不可信处理：超过 20 MB 的不读；配置里的正则限 200 个字符、每类 50 条，并拒绝三种会让匹配卡死的写法（重复的分组里再套重复；重复的分组里有会匹配同一段文字的分支；一条正则里超过 6 个不限次数的重复）；形状不对的历史和回收站条目丢弃；对话回答里的说明文字超长的截断。这个检查只看正则的写法，不是证明：它会拒绝少数其实无害的写法，也可能漏掉别的慢写法。命令行工具 `sm.mjs` 另有时间上限（默认 60 秒，`SM_TIMEOUT_MS` 可改），超时就停下并说明；页面没有这个上限，所以来路不明的整包如果让页面卡住，关掉这个标签页，不要再打开那个文件。

## 装成 Mac 应用

页面可以在 Claude 桌面应用里装成一个单独的应用。Windows 上也能装，路径按 `C:/…` 处理，但打开和写回文件夹只在模拟环境里测过，没有在真的 Windows 上试过：

1. 在 Claude 桌面应用里打开这个页面，点顶栏的「安装成应用」，或者用页面菜单里的 Install as app。
2. 装好的应用有自己的窗口和图标。「换一个 skill」的最上面列出应用自己找到的 skill，按位置分组：`~/.claude/skills`（你的 skill）、它下面的 `synced/`（从 claude.ai 同步，只读）、`~/.claude/plugins` 里各插件的 skill（只读，插件更新时会被替换），以及你在应用里打开过的文件夹（最多记 10 个，往下找三层，跳过 `.git` 和 `node_modules`）。每个 skill 写出名字、描述的第一句和字数。点名字只打开这一个 skill；在同一位置勾上几个，按「一起打开」，它们作为一个工作区打开，skill 之间的关系图照常可用，落地也只写回这几个 skill 的文件夹（同一位置新建的 skill 除外）。下面仍然可以用系统的对话框选文件夹（一个 skill，或者 `~/.claude/skills` 这样放了几个 skill 的文件夹），或者直接输入路径。
3. 这样打开的工作区是这个文件夹的副本，顶栏会写出文件夹的路径。落地和撤销都直接写回文件夹，只写这次改到的文件。
4. 写之前，要被替换的文件先复制一份到 `~/.skill-manager/backups/<文件夹名>-<6 位编号>/<时间>/`，不放在 skill 文件夹里。撤销新建的文件时，文件移到废纸篓，不直接删除。页面不会删除备份。
5. 如果文件在别的编辑器里改过，和页面读到的不一样，就什么都不写，并说明是哪个文件。点「从文件夹重新读取」，再落地。
6. 打开的如果是一个 skill 自己的文件夹，新建的 skill 不会写到它旁边：页面会请你改为打开上一层文件夹。
7. 一个由自己的流程管理的文件夹（同一层或上面两层有 `skill-bubble.config.json`，其中 `landing` 是 `export`）只当作导出用：可以提建议、导出改动清单，不会写回。 这样的配置里还可以写明怎样导出整包：
   ```json
   "bundle": { "command": "node tools/export_bundle.mjs", "file": "dist/skills.bundle.json" }
   ```
   这时打开这个文件夹，应用先给你看这条命令和它运行的文件夹，按「运行并打开整包」才会运行（Mac 上通过你的登录 shell，所以终端里找得到的 `node` 这里也找得到），然后打开它写出的整包。整包里有仓库自己的单元编号，导出的改动清单才能被仓库收下。之后顶栏有「重新导出整包」，下一轮按一下即可。
8. 在浏览器里、或者应用失去了读写权限时，连着文件夹的工作区可以「断开文件夹，改为下载」，之后照常落地和下载。
9. 打开 `~/.claude/skills` 时，`synced/` 里的 skill 是 Claude Code 从你的 claude.ai 账号同步下来的（只下不上，下次同步会覆盖本地改动）。它们照样显示、参与关系和查重，但落地一碰到它们就什么都不写：要改它们，断开文件夹改为下载，再把 zip 上传到 claude.ai。其余的 skill（你自己放在 `~/.claude/skills` 或项目 `.claude/skills` 里的）写回后，Claude Code 在当前会话里就能用上新版。

读写本机文件要用平台的 `full-access` 权限，第一次用时会问你。**这个权限只开放给页面所在组织的成员**：同学如果不在你的组织里，装了应用也打不开本机文件夹，页面会这样说明，其余功能照常（拖文件夹进来、落地后下载新版）。需要的话，可以各自把页面发布到自己的账号下再安装。

验收（在你自己的 Mac 上做）：装成应用，打开本机的一个 skill 文件夹，落地一处改动，看文件夹里的文件已经更新、备份文件夹里有原来的版本。

## 验收：新 skill 真的会去读它的基础 skill 吗

这一条只能在 Claude 里测，工具测不了：

1. 在示例「三个相关的 skill」里提一条「我想要一个写菜谱笔记的 skill」，落地，用「连同 note-basics 一起下载」拿到两个 zip。
2. 在 Claude 的「技能」里分别上传这两个 zip。
3. 新开一个对话，说「帮我把今天做的番茄炖牛肉记成一篇菜谱笔记」。
4. 看 Claude 是否打开了 note-basics（对话里会显示它读了哪个 skill），笔记的第一行是不是日期。

如果它不去读基础 skill，退路是把必须用到的少量内容留在上层 skill 里（设计文档第 8 节）。

## 配置

不提供配置时，每个带 `SKILL.md` 的文件夹算一个 skill，体量上限是载入时的体量加一成，没有受保护的内容。主人可以用配置声明：哪些小节受保护（工具永远不改）、哪些文件存放数字和门槛（改动要主人明确同意）、哪些文件是记录（不通过改动清单修改）、各组的体量上限、以及只导出不落地。字段见 `core/config.js`。
