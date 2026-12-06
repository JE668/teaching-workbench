# BI 实时同步

续科率 / 续生率的两张明细不再只能靠手工导 Excel：看板会从 BI 直接拉当月明细写进本地库，
Excel 上传退化成「业绩与现金流」的入口。

## 为什么不是定时任务

BI 的会话是浏览器 SSO Cookie，过期时间不受我们控制。定时任务在 Cookie 过期后只会每天静默
失败一次，人还以为数据是新的。所以改成两个触发点：

1. **登录工作台后自动同步一次**（`routes/auth.ts` → `triggerSyncOnLogin`）：
   距上次成功超过 30 分钟才跑，fire-and-forget，不阻塞登录。
2. **页头「同步 BI」按钮**：手动补一次，同步完自动刷新看板。

看板本身**从不直连 BI**，只读本地 SQLite。Cookie 过期只影响下一次同步，不影响任何页面。

## 授权

页头「同步 BI」右侧的状态文字点开即可粘贴 Cookie：

1. 浏览器登录 `bi.xiaojiaoyu100.com`；
2. DevTools → Network → 任意一条 `/api/v2.0` 请求 → Request Headers → 复制整行 `Cookie` 的值；
3. 粘贴保存，服务端立刻探活（`/vodka/count`），返回当月科次数。

存储位置：`$DATA_DIR/bi-session.json`，权限 0600，不写日志、不进版本库。
`DELETE /api/renewal/bi/session` 清除。

## 写库规则

- **快照不覆盖旧成功数据**：整个写入在一个事务里，失败回滚，库里仍是上一版好数据。
- **行数波动保护**：相对上次成功行数波动超过 35%（或本次 0 行）直接拒绝覆盖，
  避免上游口径变动或权限收缩时把好数据冲掉。
- **幂等**：同一 (用户, 月份) 复用同一条 `renewal_report`，明细先删后插，
  所以 reportId 稳定、看板不需要换 URL。
- **合并策略**：该月已有 Excel 批次时复用那一条（`mergedIntoExcel`），
  业绩 / 现金流保留 Excel 原值，只替换续科率与续生率两张明细。
- **时刻统一 UTC+8**：`renewal_bi_sync.fetched_at` 与 `renewal_report.note` 都用本地时间。

## 取数优先级

`analytics.ts` 的 `prefersStudentDetail(reportId)` 决定学生粒度事实读哪张表：

| 报告有 `renewal_student_detail` 行 | 读 | 场景 |
| --- | --- | --- |
| 有 | `renewal_student_detail` | BI 同步过的批次（更接近实时真值） |
| 无 | `student_funnel` | 只有 Excel 人工总表的老批次 |

受影响：`getFunnel` / `getRateStudents` / `getRiskStudentsPage`（续生率漏斗、名单、风险名单）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/renewal/bi/sync` | 同步一次；`auth_expired` 返回 **409**（不能透成 401，否则前端会把人踢下线） |
| GET | `/api/renewal/bi/status` | 上次状态、老化分钟数、是否有会话、最近 reportId |
| POST | `/api/renewal/bi/session` | 存 Cookie（字符串或数组），存完立即探活 |
| DELETE | `/api/renewal/bi/session` | 清除授权 |

## 排查

- 状态显示「BI 授权已过期」→ 重新粘贴 Cookie。
- 状态是「上次同步失败」且 message 提到行数波动 → 先看 BI 那边该月数据是否被权限收缩，
  确认无误后用 `runBiSync(userId, { force: true })` 覆盖。
- 同步成功但看板数字不动 → 检查该批次是否有 `renewal_student_detail` 行；
  没有就说明仍在读人工总表（见上表）。
