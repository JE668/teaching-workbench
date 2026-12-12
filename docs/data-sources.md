# 数据来源：BI / BOSS / teaching

> 2026-12 起 Excel 退场。续费看板与经营看板的每个数字都必须能追到这三个系统之一；
> 旧 Excel 只保留「兼容导入」入口，用来补历史或对不上的月份。

## 一、三源分工

| 来源 | 供什么 | 落地表 | 同步入口 | 失效表现 |
| --- | --- | --- | --- | --- |
| BI | 续科率(5分钟) 科次明细、续生率 学生明细、月课消 | `renewal_subject_detail` / `renewal_student_detail` / `renewal_metric_fact`(bi.consume.*) | `POST /renewal/bi/sync` `{sumMonth:202612}` | `renewal_bi_sync.status = auth_expired`，页面「BI 会话已过期」 |
| BOSS | 个人业绩统计（合同级，含新签/续费/退费/收款） | `renewal_live_perf`（按 report_id） | `POST /renewal/boss/sync` `{statMonth:'2026-12'}` | 同上，`renewal_boss_sync.status` |
| teaching | 3S 四块：课堂反馈 / 个辅方案 / 课前备课 / 阶段评估 | `renewal_metric_fact`(`teaching.*`) + `renewal_metric_raw` | `POST /operations/teaching/sync` `{month,token?}` | `code=10000010` → 409 `auth_expired` |

三源都不可能一次拉全历史：BI 需要分公司会话，BOSS 需要业绩账号，teaching 需要 `access-token`（36 位，存在 `$DATA_DIR/teaching-access-token.json`，0600）。

## 二、月份是主键，报表只是容器

`renewal_report` 一行 = 一个统计月的容器，`file_hash` 前缀标明来源：

- `bi:202612` —— BI 同步自动建的空容器；
- `bi:consume:202611` —— BI 月课消；
- `boss:*` 复用同月容器；
- 其余（`h0.9974…`）是 Excel 兼容导入的旧批次。

`resolveMonthReport(userId, statMonth, …)` 的规则：同月已有 Excel 报表 → 用 Excel；否则复用 `bi:` / `boss:` 容器；都没有才新建。
所以「某月没有数据」不是没有报表，而是容器里那几张子表是空的。

## 三、关联键

| 关系 | 键 | 说明 |
| --- | --- | --- |
| 续科率 ↔ 续生率 | `学生ID` | 同源系统导出，ID 空间一致；**不要用姓名桥接**，同名会串行 |
| 续生率 ↔ BOSS 业绩 | `姓名 + 合同年级` | BOSS 无学生 ID，重名（如卢俊澎 3 行）必须进人工确认，不合并 |
| 三源 ↔ 月份 | `stat_month`（`YYYY-MM`） | BI 的 `sumMonth` 是 `YYYYMM`，入口处转换 |

## 四、着色口径（续科率表）

按人算一次，再贴到每一行；紫压绿：

```
nameColor = 该生任一科次「本月是否续科=是」 ? purple
          : 该生「本月是否续费=是」        ? green
          : none
```

- 紫 `#8b5cf6`、绿 `#16a34a`，另加圆点，色盲也能读；
- 行尾的「本科次」圆点是这一科自己的结论，可以和姓名颜色不同（例：数学续了、英语没续 → 名字紫，英语行仍标未续）；
- `subjectRenewed = null`（未知）不进分母，也不染色。

## 五、失效与降级

| 情况 | 页面行为 |
| --- | --- |
| BI 401 | 后端 409 `auth_expired`（绝不透传 401，否则前端会清掉工作台登录态）；页面提示重新授权 |
| BOSS 401 | 同上，独立提示，不与 BI 混用 |
| teaching `code=10000010` | 409 `auth_expired`，提示重贴 `access-token` |
| 教学平台翻页异常 | `totalPage` 会少报，超页会把最后一页原样再返；按页签名止步，不做行级去重 |
| 某月只有 Excel | 页面照常展示，来源条显示该月 BI/BOSS/teaching 为空 |

## 六、看板映射

| 看板块 | 数据源 |
| --- | --- |
| 续生率（漏斗 / 风险 / 产能） | BI 学生明细 |
| 续科率（科组 / 老师 / 科次明细） | BI 科次明细 |
| 现金流三卡（按产品 / 合同 / 部门） | BOSS 个人业绩 `total_amount` |
| 教学服务 3S 四块 | teaching 四块 fact |
| 课时消耗按月 | BI 月课消 + 排课快照 |
| 现金流目标额 | 无导出，人工在「现金流 → 设目标」按学管录入（万元） |

## 七、已知缺口（2026-12-13）

1. BI 会话 2026-12-12 18:45 过期，需重新授权后才能继续按月回填；目前只有 2026-12 有续科/续生明细。
2. teaching 只拉了 2026-11 / 2026-12；更早月份需要逐月补。
3. BOSS 的 `basicOperationQueryLevelType`：`USER` 与 `CAMPUS` 金额合计一致但行数差 10 倍（2026-12：216 行 vs 22 行，同为 ¥3,580,351.5），**已确认按 `USER`（合同明细）入库**；该表规模远大于 BI 营业收入，属于「业绩」而非「回款」。
4. ~~`normalizeBonusRow` 把校区名当业绩人员~~ 已修（f11878f）：`ORG…_小榄龙山学习中心` 这类只剩组织名的行留空进「未归属业绩」；历史 33 行已就地修正，金额合计不变。
5. 三源状态目前只在接口层（`GET /renewal/sources`），经营看板的 3S 仍靠 `teaching.*` fact 是否存在判断，未统一读这个接口。
6. 目标额没有任何导出，**业务已确认按每月手工录入**（用户在「现金流 → 设目标」填万元）：Excel 退役后 `manager_perf` 为空，原「学管不属于该报表」校验会挡住所有保存，已放宽为「BI 续生明细里的学管也算合法归属人」。
7. BOSS 的 `basicOperationQueryLevelType` 口径**已确认用 `USER`**（合同明细），`CAMPUS` 只作核对用，不入库。
