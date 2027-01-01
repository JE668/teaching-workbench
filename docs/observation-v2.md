# 听评课表 v2（8 板块打分制）

> 与旧版听评课并存，互不影响。旧版路由 `/observations`、旧表 10 行 3 列；
> 新版路由 `/observations-v2`、A4 横向 13 行，`observations.form_version = 'v2'` 区分。

## 一、为什么另起一套而不是改造旧表

两套表的数据结构不同，不是同一张表的字段增减：

| | 旧表 v1 | 新表 v2 |
|---|---|---|
| 评价方式 | 8 个维度各写一段评语（无分数） | 8 个板块各打一个分 + 一条得分依据 |
| 版面 | 竖向 A4，10 行 3 列 | 横向 A4，13 行 5 列（含两个跨 R4–R12 的纵向合并格）|
| 总分 | 无 | 8 板块相加，满分 100 |
| 打印件 | 项目/评价内容/听课人评价 | 评分板块/分值/得分/亮点记录/待优化点 |

合并成一张表的结果是：旧记录多出 8 个空分数列，新记录多出一列空评语，两边都难看。
因此：新表新页面、新路由、新模板，旧表一行代码没动（`git diff` 可核）。

## 二、数据流（唯一事实源）

```
UI 打分表 items[8] + highlight + optimize
        │
        ├─ formatObservationReportV2()  ──→ 报告正文（存 report 列，页面/复制/预览都显示它）
        │
        └─ scoreItems                       ──→ score_json 列 + total_score 列
                                                │
                        导出 Word ← buildObservationDocxV2()
```

关键约定：

1. **report 列不是手写的**，它由 `formatObservationReportV2(items, highlight, optimize)` 派生。
   页面上没有第二份 `report` state，所以「屏幕上的分」和「正文里的分」不可能不一致。
2. **未打分是 null，不是 0**。`0 分` 表示真的给了 0 分，`null` 表示还没评；两者在 Word 里的表现也不同
   （null 留空格，0 写 `0`）。
3. **总分一律重算**。`parseObservationReportV2()` 不信正文末尾那个数字 —— 手改了某个板块得分却没改
   总分时，纸上不能出现「加起来不等于总分」的表。
4. **得分依据只存系统**。它进报告正文（`得分依据：……` 行），但不印进 Word —— 老师拿到的那张纸上
   「得分」列只有分数，依据留在系统里给自己复盘用。

## 三、库结构

`observations` 表新增 5 列（`server/src/config/database.ts` 的 `ensureColumn` 段）：

| 列 | 类型 | 用途 |
|---|---|---|
| `form_version` | `TEXT NOT NULL DEFAULT 'v1'` | 表版本。默认 `'v1'`，存量记录不会跑进新版列表 |
| `campus` | `TEXT` | 校区，UI 默认取 CAMPUS_NAME 环境变量（未配置时为占位值） |
| `subject_group` | `TEXT` | 科组 |
| `score_json` | `TEXT NOT NULL DEFAULT '[]'` | 8 项 `{score, comment}` 的 JSON |
| `total_score` | `INTEGER` | 8 项相加。**一个分都没打时为 NULL** |

`total_score` 为 NULL 而不是 0 是刻意的：0 分是有效成绩，会让「未评分」在统计里伪装成「评了 0 分」。

## 四、接口

全部复用 `/api/observations`，靠 `formVersion` 分流，没有新增路由前缀。

| 方法 | 路径 | v2 相关行为 |
|---|---|---|
| GET | `/api/observations?formVersion=v2` | 只返回 v2 记录（`COALESCE(form_version,'v1') = ?`，旧行也能被正确归为 v1）|
| POST | `/api/observations` | 收 `formVersion` / `campus` / `subjectGroup` / `scoreItems` |
| PUT | `/api/observations/:id` | 未提交的字段保留原值（分数格单独保存时不会把校区冲成 null）|
| POST | `/api/observations/:id/report` | v2 记录生成后，正文里的分数同时解析进 `score_json` |
| POST | `/api/observations/:id/report/stream` | 同上；`done` 事件额外带 `scoreItems` 与 `totalScore` |
| GET | `/api/observations/:id/docx` | `form_version='v2'` 走 v2 模板，其余走旧模板 |

导出的 Word 里：

- 「听课人和听课时间:」= 设置里的签名 + `26.12.05` 格式日期（同旧表口径）
- 「被听课老师签名」= 被听课老师姓名（用户指定；需要手签就把这格清掉再打印）
- 校区为空时填 CAMPUS_NAME（未配置时为占位值）

## 五、文件清单

```
shared/observationV2.ts                      8 板块定义 / 夹取 / 总分 / 编解码 / 归一（前后端唯一事实源）
server/src/utils/observationDocxV2.ts         v2 模板填充（只替换文本，不动字号与段落）
server/templates/observation-template-v2.docx  由 scripts/build-observation-template-v2.py 生成
web/src/pages/ObservationV2List.tsx            列表（只列 v2）
web/src/pages/ObservationV2Edit.tsx            编辑页（打分表 + 两块长文本 + 实时总分）
server/src/tests/observation-docx-v2.test.ts   模板资产 / 编解码 / Word 结构（17 例）
server/src/tests/observation-v2-api.test.ts    接口层（分流 / 部分更新 / 导出 / 隔离，7 例）
web/src/pages/ObservationV2List.test.tsx       列表（5 例）
web/src/pages/ObservationV2Edit.test.tsx       编辑页（7 例）
```

## 六、Word 模板的几个硬约束

模板由 `scripts/build-observation-template-v2.py` 从用户给的 docx 生成，只做一件事：把 20 个
`{{占位符}}` 作为独立 run 追加进对应单元格的最后一个段落，不动其余 XML。因此：

1. **填充只能替换文本，不能新增段落**。R4–R12 的「亮点记录」「待优化点」两列各是一个跨 9 行的
   纵向合并格；在里面多塞一个段落，整组行高一起长，表会从一页顶到两页。
   `observation-docx-v2.test.ts` 里用「填充前后段落数必须相等」守住这条。
2. **不能沿用 v1 的 `injectInline`**。它内部会把字号强制改成小五（9pt），而 v2 模板正文是 10pt，
   套上会让整表字号忽大忽小。v2 自写 `injectInlineKeepStyle`，只换文本。
3. **不能调用 `dropAdjacentEmptyParagraphs` / `collapseEmptyRuns`**。它们是为 v1 模板残留空段写的，
   在 v2 上会删掉 vMerge continue 的合法空段，表结构直接错乱。
4. **得分格只有约 1.47×1.55 cm**。写整数可以，写「32 分」会换行撑高；所以得分格只写数字。

## 七、AI 生成（v2 版 prompt）

`server/src/services/observation.ts` 的 `buildObservationPromptV2()`，按 `formVersion` 由 `promptFor()` 选择。
在 v1 的 9 条硬约束（1对1 禁集体口径、不写学生姓名、禁「记录中未体现」、禁回访口径、纯文本无 Markdown…）
之上补了三条：

- 每板块给整数得分，不超满分、不给 0（0 分留给人工判定）
- 每板块一行「得分依据：」，写 1-2 句具体做法（这条不印进 Word，但用户复盘要看）
- 亮点记录 / 待优化点各 3-5 句连续文字，不编号不分行（合并格里多段会撑高表格）

输出格式固定为 `【板块评分】` → 8 行板块得分 → `【亮点记录】` → `【待优化点 / 建议】` → `【总分】`，
后端正则解析成结构，页面直接回填打分表 —— 用户拿到的是可逐项修改的分数，不是一段要自己抄的文字。

## 八、测试

```bash
cd server && node --import tsx --import ./src/tests/setup.ts --test src/tests/observation-docx-v2.test.ts
cd server && node --import tsx --import ./src/tests/setup.ts --test src/tests/observation-v2-api.test.ts
cd web && npx vitest run src/pages/ObservationV2List.test.tsx src/pages/ObservationV2Edit.test.tsx
bash scripts/check-deploy-assets.sh   # 断言两个模板都在且没被 .dockerignore 排除
```

部署守护：`scripts/check-deploy-assets.sh` 现在逐个断言 `observation-template.docx` 与
`observation-template-v2.docx` 都在仓库里 —— v2 模板漏了，就是 v2 那条分支线上 500。
