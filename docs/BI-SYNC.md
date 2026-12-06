# 实时同步（BI 续科 / 续生 + Boss 个人业绩）

续科率、续生率、个人业绩统计三张表都不再只能靠手工导 Excel / 手工粘贴：

| 数据 | 来源 | 落表 | 看板位置 |
| --- | --- | --- | --- |
| 续科率（5 分钟）科次明细 | `bi.xiaojiaoyu100.com` `rptRenewSubjectDetailRtMon` | `renewal_subject_detail` | 续科率 |
| 续生率学生明细（实时） | `bi.xiaojiaoyu100.com` `oooRenewStudentDetailRtMon` | `renewal_student_detail` | 续生率 |
| 个人业绩统计 | `xhboss.xiaojiaoyu100.com` `ReportAction/getContractBonusStaff.do` | `renewal_live_perf` | 现金流 |

Excel 上传仍然保留：它是「业绩与现金流」的入口，也是任务额、学管带生量的唯一来源。

## 为什么不是定时任务

两边的会话都是浏览器 SSO Cookie，过期时间不受我们控制。定时任务在 Cookie 过期后只会每天静默
失败一次，人还以为数据是新的。所以改成两个触发点：

1. **登录工作台后自动同步一次**（`routes/auth.ts`）：BI 与业绩各自判断，距上次成功超过 30 分钟
   才跑，fire-and-forget，不阻塞登录。
2. **页头「同步 BI」/「同步业绩」按钮**：手动补一次，同步完自动刷新看板。

两个数据源互不影响：BI 过期时业绩照常同步，反之亦然。看板本身**从不直连任何一个站点**，
只读本地 SQLite；Cookie 过期只影响下一次同步。

## 授权

页头「同步 BI」右侧的状态文字点开，面板里有两条 Cookie 输入：

**BI（续科 / 续生）**

1. 浏览器登录 `bi.xiaojiaoyu100.com`；
2. DevTools → Network → 任意一条 `/api/v2.0` 请求 → Request Headers → 复制整行 `Cookie` 的值；
3. 粘贴保存，服务端立刻探活（`/vodka/count`），返回当月科次数。

**Boss（个人业绩）**

1. 浏览器登录 `xhboss.xiaojiaoyu100.com`（与 BI 同一套员工账号，登录其一另一边也能进）；
2. 打开「个人业绩统计」页面，Network 里找任意 `/eduboss/*.do` 请求，复制整行 `Cookie`；
3. **必须包含 `SPRING-SESSION-ID`** —— Boss 的会话键在这个 cookie 里，
   只复制浏览器 cookie 面板里那三个（`session_ac_ex_prd` 等）会拿到 60 字节的空壳 HTML；
4. 粘贴保存，服务端立刻探活，返回当月记录数（如 188）。

存储位置：`$DATA_DIR/bi-session.json` 与 `$DATA_DIR/boss-session.json`，权限 0600，
不写日志、不进版本库。`DELETE /api/renewal/bi/session` / `/api/renewal/boss/session` 分别清除。

## 写库规则

- **快照不覆盖旧成功数据**：整个写入在一个事务里，失败回滚，库里仍是上一版好数据。
- **行数波动保护**：相对上次成功行数波动超过 35%（或本次 0 行）直接拒绝覆盖，
  避免上游口径变动或权限收缩时把好数据冲掉。
- **幂等**：同一 (用户, 月份) 复用同一条 `renewal_report`，明细先删后插，
  所以 reportId 稳定、看板不需要换 URL。
- **合并策略**：该月已有 Excel 批次时复用那一条（`mergedIntoExcel`），
  `row_count` 与 `uploaded_at` 保持 Excel 原值，只在 note 里追加同步说明。
- **业绩不写 `renewal_actual_perf`**：Excel 粘贴的那一刻是真值，实时快照另存
  `renewal_live_perf`，由分析层决定用哪一份。
- **时刻统一 UTC+8**：`renewal_bi_sync.fetched_at` / `renewal_boss_sync.fetched_at` 与
  `renewal_report.note` 都用本地时间。

## 取数优先级

**续生率 / 续科率**：`analytics.ts` 的 `prefersStudentDetail(reportId)` 决定学生粒度事实读哪张表：

| 报告有 `renewal_student_detail` 行 | 读 | 场景 |
| --- | --- | --- |
| 有 | `renewal_student_detail` | BI 同步过的批次（更接近实时真值） |
| 无 | `student_funnel` | 只有 Excel 人工总表的老批次 |

受影响：`getFunnel` / `getRateStudents` / `getRiskStudentsPage`（续生率漏斗、名单、风险名单）。

**个人业绩 / 现金流**：`livePerfAgg(reportId)` 有行就用实时，否则回落 Excel：

| 报告有 `renewal_live_perf` 行 | 现金流总额 / 合同数 / 产品结构 | 任务额 / 带生量 |
| --- | --- | --- |
| 有 | 实时快照 | 仍来自 `manager_perf`（Excel 或手工目标） |
| 无 | `manager_perf` | 同左 |

`cashflow.perfSource`（`live` / `excel`）与 `perfSyncedAt` 会透给前端，现金流板据此显示口径行。
实时里存在、但 `manager_perf` 没有的人（签单但不是学管）补成独立行，task 记 0，
保证「学管明细加总 = 总额」。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/renewal/bi/sync` | 同步续科 / 续生；`auth_expired` 返回 **409**（不能透成 401，否则前端会把人踢下线） |
| GET | `/api/renewal/bi/status` | 上次状态、老化分钟数、是否有会话、最近 reportId |
| POST | `/api/renewal/bi/session` | 存 BI Cookie（字符串或数组），存完立即探活 |
| DELETE | `/api/renewal/bi/session` | 清除 BI 授权 |
| POST | `/api/renewal/boss/sync` | 同步个人业绩；同样 409 / 502 |
| GET | `/api/renewal/boss/status` | 业绩同步状态与最近同步时刻 |
| POST | `/api/renewal/boss/session` | 存 Boss Cookie，存完立即探活（返回记录数） |
| DELETE | `/api/renewal/boss/session` | 清除业绩授权 |

同步接口统一限流：10 分钟 12 次。

## 排查

- 状态显示「BI 授权已过期」/「业绩授权已过期」→ 重新粘贴对应 Cookie。
- 业绩探活只有 0 条 → 检查 Cookie 里有没有 `SPRING-SESSION-ID`。
- 状态是「上次同步失败」且 message 提到行数波动 → 先看上游该月数据是否被权限收缩，
  确认无误后用 `runBiSync(userId, { force: true })` / `runBossSync(userId, { statMonth, force: true })` 覆盖。
- 同步成功但续生率数字不动 → 检查该批次是否有 `renewal_student_detail` 行；
  没有就说明仍在读人工总表（见上表）。
- 同步成功但现金流数字不动 → 检查 `renewal_live_perf` 是否有该 report 的行；
  若同月既有 Excel 又有实时，注意实时口径通常比粘贴时刻更新（新签合同会进来）。
