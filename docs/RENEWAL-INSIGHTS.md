# 续费看板 · 洞察页（流失预警 / 产能预测）

两块新板的数据全部来自已有的库表，不新增同步通道：

| 板块 | 数据源 | 口径 |
| --- | --- | --- |
| 流失预警 | `renewal_student_detail` + `renewal_subject_detail` + `renewal_deposit_coupon` | 续生率里 `renewed = 0` 的学生，剩余课时由科次明细求和；`≥ 24h` 或有科次停课记为「厚课时」优先；已支付定金券标记「已预存」 |
| 退费责任 | `renewal_live_perf`（无快照时回落 `renewal_actual_perf`） | 合同级 `refund_amount`，退费率 = |退费| / 续费金额；Excel 回落源没有退费列，记 0 |
| 教师产能 | `renewal_subject_detail` + `renewal_consumption_monthly` | 按 `COALESCE(teacher_no, teacher)` 聚合；课耗按教师姓名关联月度课耗表；带生是去重学生数，汇总里标注「人次」 |
| 目标达成 | `getBiOverview().cashflow` + `renewal_live_perf.stat_month` | 业绩进度对时间进度，**不外推**（演示批次整月合同提前录满时外推会虚高到 395%）；缺口 = 任务 − 已入账 |
| 预存账龄 | `renewal_deposit_coupon` | 未支付 / 已付未用分开统计，账龄按建券时间分 0-7 / 8-30 / 31-60 / 60+ 天 |

接口：`GET /api/renewal/analytics/insights?reportId=…` → `{ insights: { risk, refund, teacher, forecast, deposit } }`，
两个页面共用一次请求；没有报表时返回 404 `还没有上传任何续费统计表`。

## 口径注意

- 续科明细里 `subject_renewed` 为 `NULL` 表示「未知」，不是「否」，因此流失预警的待挽回科次只统计明确 `= 0` 的行。
- 退费条只画有续费金额的学管：纯退费学管 `rate` 为 null，画成条形会被读成「退费率极高」，这些学管只出现在退费明细里。
- 学管缺口表只收 `task > 0` 的行，避免 0 任务人员占满版面。