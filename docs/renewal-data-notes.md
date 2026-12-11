# 续费看板数据口径与解析规则

这份文档记录「为什么这些数字长这样」，改动统计口径或列定位前先读一遍。
回归用例见 `server/src/tests/renewalDataFixes.test.ts` 与 `renewalAnalyticsFixes.test.ts`。

## 一、三种粒度，不能相加

| 来源 | 一行代表 | 已用于 |
| --- | --- | --- |
| `teacher_stats` | 教师 × 科次 | 教师统计表、顶栏 KPI（人次口径） |
| `grid_students` | 教师网格里的一个学生格子 | 续存概览、矩阵、学生状态分布 |
| `student_funnel` | 一个学生 | 续生率、漏斗、风险清单 |

同一学生在两位老师处各报一科，教师明细里是两行；网格里是两个格子；续生率里是一行。
所以「基数十人次 330」与「去重学生 241」可以同时为真，页面必须标清是哪一种。
顶栏 `teacherBaseCount / teacherPrepaidCount / teacherRenewedCount` 就是人次口径，
`total / prepaidCount / renewedCount` 与 `byManager / byGroup` 是学生格子口径，两者不混算。

## 二、状态字典

`server/src/shared/statusDictionary.ts` 只认 `prepaid / expired / renewed / lost` 四类词，
网格里的 `normal / closed / stopped / grade3` 不在表里，归一时会落到 `expired`。
学生状态分布接口因此直接返回网格原值（并按学生身份跨 tab 去重），不再经字典归一。

## 三、列定位

- 续科率：`resolveXukeColumns` 按「本月是否续科」列的有效取值数量挑块（平局取最右）。
  汇总表里左右两块 27 列并存，教师统计表的 COUNTIFS 读右块（AL/BB），只读左块会拿到旧快照。
- 续生率：13 列全部按表头定位，导出表比旧版多一列「续生来源」，固定列号会整体错位一列。
- 定金券：sheet 里可能有两段表头，列序一致但第一段后面跟着没有员工/时间的空壳行，
  按「金额 > 0」判有效会把空券算进去，所以取最后一段表头，且跳过其之前的空壳行。
- 统计月份：优先读数据行的「统计月份 / 月份」（如 `2026-12月`），标题串只兜底。
  标题里的 `(26/11/27 10:00)` 是导出时间戳，读它会把整个看板错一个月。

## 四、占位符

`-`、`—`、`/`、`未知`、`空`、`无`、`N/A` 都是「没填」。原样入库会让「未知」变成一位学管、
`-` 变成一次续费时间。定金券的「一行多学生」（逗号拼接）解析时会拆开、去重，并丢掉线索记录。

## 五、个人业绩统计的两条入口

同一张表有两个来源，落的是同一张 `renewal_actual_perf`：

| 入口 | 怎么进来 | 服务端 |
| --- | --- | --- |
| 整本 Excel | 上传页拖 xlsx，走 `parseActualPerf`（sheet 名 + 第 4 行表头） | `importRenewalFile` |
| 网页复制 | 上传页「粘贴个人业绩统计」，走 `parseActualPerfGrid` | `POST /renewal/reports/:id/actual-perf/paste` |

网页复制不能按固定第 4 行取表头：剪贴板里带着标题行、分组行（个人业绩 / 直播合作业绩 / 总业绩）
和分页脚注，行号会漂。规则是「第一个含『业绩人员』的行就是表头行」，只在该行往下看两行，
同一标签取最左列 —— 个人业绩组有一个「总业绩」、全表组还有一个「总业绩」，
取右列会把全表总计当成某个人的业绩。
小计 / 合计 / 汇总 与「共 N 条」「第 N 页」都跳过；工资号兼容全角括号。

粘贴是**整块替换**这一批的业绩行（先 DELETE 再 INSERT），不是追加：
网页那份表就是这一批的全量，粘两次不该翻倍。合同数仍走 `perfContractKey`
（业绩人员 + 学生 + 年级 + 合同类型），与续费看板、经营看板同一把尺。

回归用例：`server/src/tests/renewalActualPerfPaste.test.ts`、
`web/src/components/renewal/ActualPerfPaste.test.tsx`。

