# skill-manager

把一个 Claude skill 看成一张结构图：用一两句话提建议，由 Claude 分析会动到哪些部分，商量之后逐个单元落地，并且每一次都能撤销。

项目分期进行。现在完成的是第 1 期：`core/` 下的内核。网页界面从第 2 期开始。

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
| `examples/reading-notes/` | 一个虚构的小 skill，做示例和测试数据 |
| `test/` | 测试 |

## 运行测试

需要 Node 20 或更高版本，不用安装任何东西。

```
npm test
```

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
