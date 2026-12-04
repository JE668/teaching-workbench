# 重构与加固计划

> 依据：2026-11-16 的全项目审查（报告见对话记录）。
> 分支：`refactor/audit-fixes`。原则：**小步提交、每批跑基线**，宁可少改一个文件，不引入回归。

## 基线（改动前实测）

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 后端单测 | `cd server && npm test` | 55 文件 / 757 用例全过（~8.7s） |
| 前端单测 | `cd web && npx vitest run` | 34 文件 / 440 用例全过（~4.5s） |
| 类型检查 | `cd web && npx tsc --noEmit` | 通过 |
| 后端构建 | `cd server && npm run build` | 通过 |
| E2E | `cd web && npx playwright test` | 17 spec（需 Chrome，按需跑） |

**每批完成后必须全绿**，用例数不得减少（新增用例只加不减）。

---

## 批次 1 · 安全（P0）

- [x] 1.1 `server/src/utils/outboundUrl.ts`：出站 URL 白名单校验
  - 只允许 http/https；禁止 URL 内嵌凭据（`user:pass@`）
  - 解析主机名后拒绝回环 / 私网 / 链路本地 / 保留段 / IPv4-mapped IPv6
  - **元数据地址永远拒绝**（169.254.0.0/16、100.100.100.200、fd00:ec2::254、metadata.google.internal）
  - 生产环境默认拒绝私网与回环；确实要连内网自建网关（Ollama 等）时显式 `AI_BASEURL_ALLOW_PRIVATE=1`
  - 提供同步版（字面量 IP，供构造 SDK 客户端时兜底存量脏数据）与异步版（含 DNS 解析）
- [x] 1.2 接入点
  - `server/src/routes/settings.ts` PUT：`ai.baseUrl` / `ai.geminiProxy.baseUrl` 改为异步校验（含 DNS），错误回 400 明确文案
  - `server/src/routes/settings.ts` 的 `fetch(baseUrl + '/models')`：请求前再校验一次 + `redirect: 'manual'`（防 302 跳内网）
  - `server/src/services/ai/client.ts`：构造 OpenAI 客户端前同步校验存量值
- [x] 1.3 后端安全响应头（不引新依赖，手写中间件）：nosniff / X-Frame-Options / Referrer-Policy / 去掉 `X-Powered-By`
- [x] 1.4 nginx CSP 从 Report-Only 转强制（先核对无内联脚本、无外部 CDN，已确认）
- [x] 1.5 bcrypt 同步调用改异步（`auth.ts` 4 处），避免登录高峰阻塞事件循环
- [x] 1.6 `CORS_ORIGINS` 默认值改为空（同源），与注释一致
- [x] 1.7 新增 `server/src/tests/outbound-url.test.ts`：私网/元数据/协议/凭据/DNS 各一组用例

## 批次 2 · 性能（P1）

- [x] 2.1 `server/src/routes/reports.ts`：事务内 `db.prepare` 提到事务外（三处：插入 report_items、reorder、删除）
- [x] 2.2 听评课列表分页
  - 后端 `server/src/routes/observations.ts`：`page`/`pageSize`（默认 20、上限 100，照抄 followups.read.ts 的返回形状），返回 `total`/`totalPages`；兼容不传参数的老行为（返回首页）
  - 前端 `web/src/pages/Observations.tsx`：`加载更多` 追加、筛选切换重置、空态判断用 total
  - 补测试：server/src/tests/observations-pagination.test.ts（8 用例：边界、越界、筛选组合、用户隔离）
- [x] 2.3 `server/src/routes/catalogList.ts`：limit 上限 20000 → 5000（实测两套内置目录共约 3.5k 行，5000 足够；超过就该做真分页）；`web/src/pages/Catalog.tsx` 去掉 `?limit=20000`，改成 `rows < total` 时提示「仅加载前 N 条」；Excel 全量导出接口未动
- [x] 2.4 observations 排序索引：加 `(user_id, observed_at DESC, id DESC)` 覆盖常用排序（`date()` 函数列无法走索引，SQL 侧改为范围条件）

## 批次 3 · 体验与运维（P2）

- [x] 3.1 AI 并发闸门按用户分桶（全站上限保留），排队时给前端明确提示
- [x] 3.2 docker-compose 增加 `mem_limit`/`cpus`/`stop_grace_period`；nginx 安全头抽 snippet 去重
- [x] 3.3 前端生产 `console.*` 清理（4 处）
- [x] 3.4 README 修正：上传上限 40MB、React 19、测试用例数（用脚本核对而非手写）
- [x] 3.5 上传体积前端兜底：`web/src/lib/image.ts` 导出 MAX_UPLOAD_BYTES = 40MB（与后端 multer 上限一致），`useImageUpload` 超限文件直接跳过并提示文件名，不再等传完 40MB 才被拒；>1.5MB 自动压到长边 2000px 的既有逻辑保留

## 批次 4 · 可维护性（P3）

- [x] 4.1 `shared/` 三份副本改为单一真源：新增 `scripts/sync-shared.mjs` + `scripts/sync-shared.sh`（npm run sync:shared / check:shared），CI 与 check-deploy-assets.sh 第 5 段做 diff 校验，漂移即失败；另加根 `package.json`（只放跨包脚本，无依赖，不做 workspace）
- [ ] 4.2 (延后) zod schema 下沉 `shared/`，前端 `api.get/post` 统一 parse（先覆盖设置、听评课两个模块）
- [ ] 4.3 (延后) `ReportEdit.tsx` / `FollowUp.tsx` 抽数据 hook（`useReportEditor`/`useFollowUpDraft`），视图不动
- [x] 4.4 抽 `preferenceService`，去掉 `routes/observations.ts` 反向 import `routes/auth.ts`
- [x] 4.5 事件总线改 typed command registry —— 顺带修掉真实缺陷：`App.tsx` 里 10 个「当前页」命令原本全是 window.dispatchEvent(new CustomEvent('app:xxx'))，而全仓库没有任何一处 addEventListener，也就是命令面板的保存/生成/复制/导出和 ⌘S、⌘Enter 全是静默无反应。现统一走 `web/src/lib/appEvents.ts`（命令名集中登记）+ `web/src/hooks/useAppCommand.ts`（页面订阅），`web/src/lib/appEvents.test.ts` 做静态守卫：每条命令必须有人派发且有人订阅，源码里不许再出现裸 app: 字面量
- [x] 4.6 schema 单一真源 + 版本表：核查确认已有机制 —— `server/src/migrations/runner.ts` 用 PRAGMA user_version 记序号（时间戳超 int32，故不直接存），`schema_migrations` 表在 `server/src/config/database.ts:132` 创建，4 个迁移文件齐全，无需新造表

## 批次 5 · 升级（P4）

- [x] 5.1 `.nvmrc` + `engines` 收紧（`>=22.12 <27`），CI/Docker 对齐
- [x] 5.2 覆盖率进 CI（后端 `--experimental-test-coverage`，先设软门槛）
- [x] 5.3 Dependabot（npm + GitHub Actions，weekly）
- [x] 5.4 分包与死依赖：核查发现 `framer-motion` 从未被引用（src / e2e / index.html 均 0 处），已 npm uninstall，白拿一份依赖与产物体积；`exceljs` 是 web 的 devDependency（E2E 读导出文件用）不进产物；`vite.config.ts` 保留 icons / react 两组 manualChunks
- [x] 5.5a (分支 `chore/tailwind4`) Tailwind 3.4 → 4.3 迁移实测
  - 结论：可迁。7 个文件，未改一行业务代码；前端 816 用例、后端 1045 用例、双端 typecheck 全过；5 页浅色 + 8 页深色像素回归收敛到与 v3 一致（max 通道差 36、差异 >8 的像素 < 1%，纯 oklch↔rgb 舍入）
  - **最要紧的发现：`src/styles/design-tokens.css` 在 v3 里从未生效**。它原本 `@import` 在 `@tailwind` 指令之后，CSS 规范下属于非法位置，PostCSS 直接丢弃 —— v3 产物里 `--font-family-sans` / `--bg-secondary` / `--shadow-card` / `--radius-sm` 一个都没有。v4 若"顺手修好 import 顺序"，会激活文件里 15 处自引用别名（`--bg-secondary: var(--bg-secondary)` 等），自引用解析为空 → `body` 底色与字体栈一起失效（首批截图差到 24.89%~54.60% 就是这个）。故 v4 入口继续不加载它，并在 `src/index.css` 注释里写明原因；`src/styles/tailwind-migration.test.ts` 加静态护栏
  - 三处兼容补丁：① `@layer base` 开头把裸 border 默认色兜回 gray-200（v4 preflight 改成 currentColor，项目有 12 处只写 `border`）；② `tailwind.config.js` 把 v3 的 sm/DEFAULT/md/lg/xl/2xl 阴影逐档钉回（v4 整体上移一档），并补上一直空转的 `card-hover`；③ `borderRadius.sm` 钉回 `0.125rem`（v4 走 `--radius-sm`，图例 8~12px 小方块会被磨圆）
  - 两处真回归（v4 暴露出的 v3 隐性依赖）：`components/Layout.tsx:184` 侧栏 AI 卡只有 `dark:from-slate-800` 没有 `dark:to-*`，v4 拆开渐变变量后深色下变亮板，补 `dark:to-slate-900`；`pages/Catalog.tsx:687` 的 `space-y-5` 首子节点是 `display:none` 的打印 `<style>`，v3 的 space-y 给"隐藏兄弟"也算间距所以首块有 20px，v4 失去这 20px 整页上移 —— 打印样式搬到 `index.css` 的 `@media print`，容器改 `flex flex-col gap-5 pt-5`
  - 代价：CSS raw 106,313 → 151,765（+43%）、gzip 17,449 → 23,373（+34%）。打印样式 v3/v4 计算值逐项一致
- [x] 5.5c (分支 `chore/design-tokens`) 补回 v3 从未落地产物的运行时令牌
  - 问题：`index.css` 里有 20 多条活规则在引用那批变量，变量缺失 → 整条声明失效：入场动画 `.animate-slide-up/-down/-slide-in-left` 根本不执行、`.card-gradient-brand` 渲染成白底、`.input/.table/.modal/.tab` 的尺寸与文字色全丢。这不是新设计，是修失效样式
  - 做法：在 `@layer base` 里新增 `:root` 令牌块（70 个声明），语义与 `src/styles/design-tokens.css` 逐项对齐；不删任何组件规则（删 124 个未用 class 只省 5.2% 字节，却丢掉设计系统词表）
  - 三处刻意留白：① 不声明 `--radius-sm/md/lg/xl`（与 Tailwind theme 同名，会盖掉 config 里钉回的 `rounded-sm = 2px`）；② 不声明任何 `--color-*`（由 `tailwind.config.js` 的 colors 提供）；③ 不声明 `--line-height-normal/relaxed`（补 1.5 会让全站基线整体下移 2px，属独立排版评审）
  - 两处踩过的坑：`--font-family-sans: var(--font-sans)` 会静默失效（v4 只出 `--default-font-family`，没有 `--font-sans`）→ 必须直写完整字体栈；补上背景令牌后 `.dark .card` 那批遗留白底规则突然生效、把 `#f8fafc` 刷到深色页 → 必须同时新增 `.dark` 作用域的同名深色值
  - 验证：前端 822 用例、`tsc --noEmit`、`check-dead-code.sh` 全过；浅色 5 页 + 深色 5 页像素回归：浅色 max 42 / >8 像素 ≤0.12%、深色 0.02%~0.14%（差异集中在「深色下原本是纯黑的文字现在变 slate-100」，属预期修正）；引用未定义变量的顶规则 10 → 3
  - 代价：CSS raw 151,765 → 154,650（+1.9%）、gzip 23,373 → 24,290（+3.9%），换来约 20 条样式恢复生效
- [ ] 5.5b Express 5 / React Router 7 data API（仍待评估，本次未动）

## 不做（明确记录理由）

- **better-sqlite3 → node:sqlite**：会丢 `db.transaction` 与同步 API 的简洁性，性能还更差；维持。
- **JWT 从 localStorage 迁 httpOnly cookie**：改动面覆盖前后端与全部 E2E，收益被「CSP 强制 + XSS 面收窄」覆盖大半；单列后续专项。
- **multer 2.x**：无在用的 CVE，升级收益低，等 2.x 稳定版随 Dependabot 一起走。

---

## 验证记录（每批跑完基线）

| 批次 | 后端 | 前端 | 其他 |
| --- | --- | --- | --- |
| 基线 | 757 全过 | 440 全过 | 双端 tsc 通过 |
| 1 安全 | 770 全过 | 441 全过 | check-deploy-assets.sh 7 项通过 |
| 2 性能 | 778 全过 | 441 全过 | 分页 8 用例 + 排序索引 |
| 3 体验运维 | 784 全过 | 447 全过 | compose 资源上限、README 对齐 |
| 4 可维护 | 784 全过 | 447 全过 | 命令总线 6 用例 + 静态守卫 |
| 5 升级 | 覆盖率门槛 88/75/88 | 覆盖率门槛 64/62/52/53 | .nvmrc=26、Dependabot |
| 6 AI 装配层 | 1040 全过，行 90.00 / 分支 79.78 | 597 全过 | 修并发槽位泄漏；promptBuilder 9.76%→97.56% |
| 7 前端覆盖 | 1040 全过 | 786 全过，行 72.32 / 分支 61.77 | 21 个测试文件；0% 文件清零；修 5 处渲染缺陷 |
| 5.5a Tailwind 4 | 1045 全过 | 816 全过 | 双端 tsc 通过；像素回归 max=36 |
| 5.5c 设计令牌 | 1045 全过（未动后端） | 822 全过 | tsc + check-dead-code 通过；像素回归浅色 max=42 / 深色 ≤0.14% |

## 批次 6 · AI 装配层（P1，2026-12 追加）

- [x] 6.1 修 `server/src/services/ai/multimodal.ts` 并发槽位泄漏
  - 现象：`acquireAiSlot` 之后、`try` 之外调 `getClient`；未配 KEY 或 baseUrl 非法时它抛错，`releaseAiSlot` 永不执行
  - 后果：单用户 interactive 上限 2，两次配置错误后该账号所有生成都卡在排队，2 分钟后统一报「AI 排队等待超过 2 分钟」，真实原因（未配 KEY）完全看不到
  - 修法：把 `getClient` 包进 try/catch，catch 里先 `releaseAiSlot(userId, 'interactive')` 再原样抛出
- [x] 6.2 补 `server/src/tests/prompt-builder.test.ts`（13 用例）
  - `buildUserContent`：内容块顺序（提示词 → OCR → 图片 → 看图要求）、空 OCR 不产生空壳段落、坏图走原字节兜底且不中断、文件缺失只跳过该张、越权路径被拒
  - `buildRequest`：默认 max_tokens 2000 / temperature 0.7、stream、structured 换 system 并挂 json_schema、correction 进入 user 内容
  - `buildChatRequest`：缺省 1600 / 0.7，`temperature: 0` 这类 0 值不能被默认值吞掉
- [x] 6.3 补 `server/src/tests/multimodal-observations.test.ts`（5 用例）
  - 未配 SENSENOVA / GEMINI_PROXY 的报错文案
  - 「连续 4 次失败后仍能立刻进入下一轮」——6.1 的回归护栏（泄漏时第 3 次会挂在 120s 排队上）
  - `parseMultimodalObservations` 对坏 JSON 返 null 而不是抛错

## 批次 7 · 前端覆盖率与零覆盖组件（P1，2026-12 追加）

- [x] 7.1 修五处「从未被用例覆盖所以从未被发现」的真实缺陷
  - `web/src/components/renewal/MatrixHeatmap.tsx`、`web/src/components/renewal/CellDetailModal.tsx`：JSX 文本里写了模板字符串字面量，界面直接显示美元花括号；全部换成 `{expr}` 表达式，搜索无结果提示改中文引号
  - `web/src/components/renewal/FunnelChart.tsx`：小标题被截断成「学管分组漏斗（仅显示学员数 &gt;」，改为「学管分组漏斗（仅显示有学员的学管）」
  - `web/src/components/renewal/StatusDonut.tsx`：`useState` 写在 `if (total === 0) return` 之后，违反 Hooks 顺序（空数据切回有数据直接崩）；已提到组件顶部，另修两处永不生效的动态 Tailwind 类名
  - `web/src/components/renewal/RiskScoring.tsx`：拼接式类名 `bg-${...}` Tailwind 扫不到，改为 `chipBg` 直接携带实色值
  - `web/src/lib/design-tokens.ts`：brand400 `#819bfb` → `#819bfd`（与 CSS 对齐）、`transitions.bounce` 400ms → 500ms（400ms 不在 duration 档位内）
- [x] 7.2 新增 21 个测试文件，web 用例 597 → 786，**0% 覆盖文件清零**
  - renewal 域：MatrixHeatmap / CellDetailModal / charts（FunnelChart + StatusDonut）/ RiskScoring / MultiPeriodComparison / FunnelViewEnhanced / TeacherView / views / legacy-views
  - 全局：Layout / App / PageSkeleton / ObservationReplyBoard / VolunteerInfo（含 recommend、id 两个分支文件）
  - lib 与 ui：dropFiles / design-tokens（TS 与 CSS 逐色对齐）/ primitives / ui-overlays / theme / AIInlineActions
- [x] 7.3 覆盖率门槛上调：行 59→70、语句 57→68、函数 49→60、分支 47→59（实测 72.32 / 69.68 / 62.22 / 61.77，留约 2 点余量防误红）
- 踩坑记录（留给下一个人）：jsdom 没有 `Blob.text()`、没有 `DataTransfer`；`fireEvent.click` 同步返回，异步渲染必须 `await act(async () => {})` 或 `waitFor`；用 console 探针会改变时序让用例假通过；`vi.mock` 工厂里用未 import 的组件会 `ReferenceError: X is not defined`。

## 延后项说明（不是漏做）

- **4.2 zod schema 下沉 shared**：后端校验点分散且各有业务文案，前端 api 层还没有统一 parse 入口；一次下沉会牵动大量文件与提示文案，适合单独一批，先做「设置 + 听评课」验证形状。
- **4.3 ReportEdit / FollowUp 抽数据 hook**：两个文件都在 2000 行量级，抽取必须配足前端用例当护栏（覆盖率刚进门禁，这两页用例还薄）。建议先补 10-15 个交互用例再抽。
- **5.5 Tailwind 4 / Express 5 / React Router 7 data API**：都是破坏性升级（视觉 / 路由行为），按计划另开分支，配合视觉回归推进。
- **JWT 从 localStorage 迁 httpOnly cookie**：见上文「不做」一节，单列专项。
