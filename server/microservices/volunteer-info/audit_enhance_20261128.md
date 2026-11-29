# 代码审查 + Bug 修复 + 功能增强报告

> 日期：2026-11-28
> 范围：静态代码审查、运行时健康检查、Bug 修复、3 项功能增强
> 状态：全部完成，17/17 回归测试通过

---

## 一、代码审查发现

### 审查方法
- 通读核心后端：`app.py`、`src/engine.py`、`src/repository.py`、`src/config.py`、`src/db.py`
- 通读关键前端：`base.html`、`simulate.html`、`plus.html`、`search.html`、`compare.html`
- 数据完整性验证：`schools.json`（40所）、`scores.json`（5492条）、`plans.json`（715条）、`indicator_quotas.json`（3549条）
- 引擎逻辑单元测试：等级校验、概率估算、`simulate_match`、`recommend_vocational` 边界情况
- 运行时健康检查：Flask test client 访问全部 13 个页面 + 18 个 API 端点

### 审查结论（总体健康）
| 检查项 | 结果 |
|---|---|
| Python 语法（全部 .py） | ✅ 通过 |
| 外键完整性（scores/plans/quotas → schools） | ✅ 0 缺失 |
| 引擎核心逻辑（等级/概率/区间） | ✅ 符合预期 |
| 边界输入（0分/负分/无参数/非法年份/非法ID） | ✅ 无 500 |
| 页面 + API 全量访问 | ✅ 全部 200 |

### 发现的问题
| # | 严重度 | 问题 | 状态 |
|---|---|---|---|
| 1 | 🔴 高 | `app.py` `/analysis` 路由用相对路径 `open("data/xxx.json")`，依赖 cwd，Vercel/非项目根启动会 500 | ✅ 已修复 |
| 2 | 🟡 中 | `_compute_plus_results` 只检查 `min_score is None`，与 `simulate_match` 的 `<= 0` 不一致（防御性不足） | ✅ 已修复 |
| 3 | 🟡 中 | `plus.html` 中职推荐用 `item.major`，后端返回 `major_name` → 专业名永不显示 | ✅ 已修复 |
| 4 | 🟢 低 | `optimistic`/`conservative` 策略可返回上千条结果，前端全量渲染会卡顿 | ✅ 已修复（性能优化） |

---

## 二、修复的 Bug

### Bug #1：`/analysis` 相对路径（高）
- **症状**：`json.load(open("data/scores.json"))` 等 3 处依赖当前工作目录。从 Vercel 或非项目根目录启动时抛 `FileNotFoundError` → 500。
- **修复**：改用 `os.path.join(PROJECT_ROOT, "data", ...)` 绝对路径，与项目其他模块（repository.py）保持一致。
- **验证**：从 `/tmp` 启动成功加载全部数据（修复前失败）。

### Bug #3：`plus.html` 专业名不显示（中）
- **症状**：中职推荐卡片用 `item.major`，但后端 `recommend_vocational` 返回字段为 `major_name`，导致专业名恒为空。
- **修复**：`item.major` → `item.major_name`。
- **验证**：API 确认返回含 `major_name`，前端字段对齐。

### Bug #2：`min_score` 检查不一致（中，防御性）
- **修复**：`_compute_plus_results` 的 `if s.get("min_score") is None` → `if _safe_float(s.get("min_score")) <= 0`，与 `simulate_match` 统一。

---

## 三、功能增强（3 项）

### 增强 1：大结果集性能优化
- **问题**：`optimistic` 策略可返回 1441 条，`conservative` 380 条，前端全量 `innerHTML` 会卡顿。
- **方案**：
  - 后端：`api_plus_strategy` 支持 `max_results` 参数，按概率降序截断。
  - 前端：每列初始渲染 30 条 +「加载更多」按钮（每次 +60），新分析时重置。
- **验证**：`max_results=150` 正确截断且保持概率降序。

### 增强 2：学校对比收藏（`search.html`）
- **功能**：分数线表格加复选框列，可勾选最多 4 所学校，点击浮动「对比」按钮，弹出多校历年分数线横向对比面板（按计划类型分组）。
- **数据源**：复用 `/api/school_scores`，取每校各年最低分。
- **验证**：模板渲染正常，全部 API 通过。

### 增强 3：分数换算工具（新增 `/convert` 页面）
- **功能**：跨年份体育分制换算（2025 及以前满分 50 / 2026 起满分 80），按比例折算体育分，展示换算后总分。
- **实现**：新增 `app/templates/convert.html` + `/convert` 路由 + 桌面/移动端导航链接。
- **验证**：换算数学验证正确（如 2025 体育 48 → 2026 等效 76.8）。

---

## 四、改动文件清单

| 文件 | 改动 |
|---|---|
| `app.py` | 修复 /analysis 相对路径、修复 min_score 检查、加 max_results、加 /convert 路由 |
| `app/templates/base.html` | 加「分数换算」导航（桌面 + 移动） |
| `app/templates/plus.html` | 修复 major_name 字段、性能优化（限流+加载更多） |
| `app/templates/search.html` | 加学校对比收藏功能 |
| `app/templates/convert.html` | 新增分数换算页面 |

---

## 五、回归验证

- **页面路由**：13/13 全部 200 ✅
- **API 端点**：18/18 全部 200 ✅
- **数据一致性**：纪中数据完整 ✅
- **max_results 截断**：✅
- **school_detail 缺参数**：返回 400（正确）✅
- **vocational major_name**：✅
- **Python 语法**：全部通过 ✅
- **换算数学**：5 组样例全部正确 ✅

---

# 第二轮：多收费线等级校验改造

> 补充日期：2026-11-28（同日）
> 触发：用户指出「一所学校有多条分数线，民办校要分公费/折价/自费」
> 状态：完成，23/23 回归通过

## 一、数据核实（关键）

A 类计划下，同一所学校的每条收费条线是**独立志愿、独立录取线**：

| 收费条线 | 使用学校 | 等级要求 | 分数特征 |
|---|---|---|---|
| **公费** | 15所公办 | 单科B或以上 + 总分9或12 | 最高 |
| **参公** | 6所民办（西湾/光正/弘科/黄中/华辰/迪茵） | 单科B或以上 + 总分9或12 | 高 |
| **折价自费** | 6所民办（三鑫/卓雅/光正/德恒等） | 无（字段为 `/`） | 中 |
| **自费** | 13所民办 | 无（多为最低控制线352） | 最低 |

同一民办校不同条线可差几十分：三鑫折价542 vs 自费352；华辰参公578 vs 自费532。

**核心业务规则（用户明确）**：一校多线 = 多校，**绝不合并去重**，等级校验必须读每条线自带的等级要求字段。

## 二、修复的严重漏洞

### 漏洞 A：等级校验用硬编码校ID，忽略数据里的等级要求（严重）
- **症状**：`check_grade_pass` 只按 4 条硬编码规则（TOP4单科B、TOP4总分<12、华辰参公<12、公办<9）。数据里西湾/光正/弘科/黄中的**参公线各自带 `total_grade_req=9`**，被完全忽略。实测：用户等级总分8报西湾参公线（要求9），系统错误返回「通过」。
- **修复**：`check_grade_pass` 优先读该条线自带的 `subject_grade_req` / `total_grade_req`；硬编码规则降级为**数据缺失时的兜底**。参公/公费线有门槛、折价/自费线无门槛，自动正确。
- **验证**：总分8报西湾参公线 → 正确拦截「等级总分8未达9」；折价/自费线 → 放行；公办<9 政策兜底仍生效。

### 漏洞 B：Plus 页 C 等级漏判（严重）
- **症状**：`_compute_plus_results` 传给 `check_c_grade_block` 的是**学校级 `fee_type`**（民办全是"自费"），而实际这条线是"参公"。导致 C 等级用户报华辰参公线被错误放行。
- **修复**：Plus 页统一改用线级 `score_fee_type`（与 simulate_match 一致），卡片 `fee` 字段也用线级值。
- **验证**：C 等级用户报华辰 → 参公线判「等级不符」（生物未达B），自费线放行。

## 三、前端呈现增强

- **卡片标注收费条线**：simulate/plus 卡片显示线级收费类型（公费绿/参公紫/折价黄/自费红）+ 住宿走读。
- **一校多线提示**：simulate 卡片显示「该校另有其它收费线：参公578 · 自费532」，帮助家长识别同一学校的多个门槛入口。
- **不去重**：西湾三条线（参公529/折价503/自费352）各自独立成行。

## 四、本轮改动文件

| 文件 | 改动 |
|---|---|
| `src/engine.py` | `check_grade_pass` 优先读线级等级要求，硬编码降为兜底 |
| `app.py` | `_compute_plus_results` 改用线级 `score_fee_type` |

---

# 第三轮：全站 UI 重设计

> 补充日期：2026-11-28（同日）
> 触发：用户要求重新设计所有页面 UI
> 状态：完成，23/23 回归通过

## 一、设计系统

从「中考分数线」题材提炼视觉语言，强调色用**朱红 `#C8382E`**（呼应划定录取线的"红线"，有领域含义）：

| Token | 值 | 用途 |
|---|---|---|
| ink | `#1A2B4A` | 标题、主文字（墨蓝，比纯黑温润） |
| canvas | `#EDF0F7` | 页面底色（冷灰蓝，非暖奶油） |
| paper | `#FFFFFF` | 卡片 |
| cinnabar | `#C8382E` | 强调、主 CTA、分数线 |
| rush/stable/safe | `#C8382E`/`#B7791F`/`#1B7A4B` | 冲/稳/保三级风险语义色 |
| 字体 | Noto Serif SC（标题）+ Noto Sans SC（正文数据） | 衬线标题有学府感，无衬线数字清晰 |

## 二、页面改造

- **全局**（`base.html`）：新导航（按"决策工具/数据查询/指标生"分组）、衬线 Logo、朱红强调、页脚免责声明、`tailwind.config` 自定义色板、`prefers-reduced-motion` 尊重。
- **首页**（`index.html`）：重设计为 hero 区（2026 A类前七真实分数线可视化）+ 三组功能分层（决策工具/数据查询/指标生专题），补齐了原先缺失的 Plus/趋势分析/分数换算入口。
- **关于页**（`about.html`）：重写，加数据跨度/覆盖学校/计划类型三个数字卡、「一校多线」图解、使用建议步骤。
- **分数换算**（`convert.html`）：新设计系统重排。
- **工具页**（search/compare/quota/indicator_lookup/detailed_plan/volunteer/analysis）：统一标题区（衬线黑标题 + 朱红分组引导），批量更新配色类到新语义色。

## 三、本轮改动文件

| 文件 | 改动 |
|---|---|
| `base.html` | 全新导航 + 设计系统 + tailwind config |
| `index.html` | 全新首页（hero + 三组功能） |
| `about.html` | 重写（数字卡 + 一校多线图解 + 使用建议） |
| `convert.html` | 新设计重排 |
| `simulate.html` | 一校多线提示新样式 + 语义色 |
| search/compare/quota/indicator_lookup/detailed_plan/volunteer/analysis.html | 统一标题区 + 配色升级 |

## 四、回归验证（最终）

- **页面路由**：13/13 全部 200 ✅
- **核心 API**：10/10 全部 200 ✅
- **多收费线专项**：西湾多线独立展示、华辰参公/自费分列、Plus 页 C 等级参公拦截 ✅
- **综合**：23/23 通过 ✅

## 五、改动文件总览（三轮累计）

```
app.py                      | 后端逻辑 + 路由 + Plus 线级 fee 修复
src/engine.py               | 等级校验改造（读线级数据）
app/templates/base.html     | 全新导航 + 设计系统
app/templates/index.html    | 全新首页
app/templates/about.html    | 重写
app/templates/convert.html  | 新增 + 重设计
app/templates/simulate.html | 一校多线提示 + 收费线标注
app/templates/plus.html     | 修复 + 性能优化
app/templates/search.html   | 对比收藏 + 配色升级
app/templates/compare.html  | 配色升级
app/templates/quota.html    | 配色升级
app/templates/indicator_lookup.html | 配色升级
app/templates/detailed_plan.html    | 配色升级
app/templates/volunteer.html        | 标题区统一
app/templates/analysis.html         | 标题区统一
```
