# Phase 2 可视化重构实施计划（已完成）

> 状态：**全部交付**。2026-11 完成。所有清单项已实现并带测试（web/src/components/renewal/ 下 8 组组件级测试 + RenewalDashboard.test.tsx）。
> 本文档保留原始规划作为实施记录；下方清单勾选反映最终交付状态。

## 现状分析（规划时点）
- 5 个 Tab 视图：Teacher (954行) / Manager (480行) / Risk (556行) / Group (152行) / Funnel (95行)
- KPI 卡片 (KpiCard) 已有基础，但缺趋势箭头、单位标准化、进度条增强
- 矩阵热力图基础版，无钻取、悬浮详情、导出
- 漏斗仅表格，无图表化
- 风险清单无评分分级、无批量操作
- 无全局筛选器（校区/月份/教师/学管联动）
- 多期对比 API 已就绪，前端仅简单表格对比

## Phase 2 实施清单（交付状态）

### 2.1 KPI 卡片标准化升级
- [x] 统一单位显示（人/万/百分比）
- [x] 增加趋势箭头（环比/同比）
- [x] 进度条支持分段色（<60%红/60-80%黄/>80%绿）
- [x] Sparkline 迷你趋势图嵌入（Sparkline.tsx）
- [x] 数据新鲜度指示器（RenewalOverviewKpis.tsx）

### 2.2 TeacherViewEnhanced 重构（核心）
- [x] 拆分为子组件：TeacherTable、TeacherMatrix、TeacherSparklines、TeacherFilters
- [x] 矩阵热力图：支持行/列排序、悬浮详情、钻取到学生网格（MatrixHeatmap.tsx + CellDetailModal.tsx）
- [x] 增加课时分段迷你条形图（BarList.tsx）
- [x] 多 Tab 状态保持（展开/筛选/排序）
- [x] 导出当前视图（含矩阵、网格）

### 2.3 ManagerViewEnhance 重构
- [x] 现金流瀑布图（目标 vs 实际）（DimensionChart.tsx）
- [x] 产品维度雷达图/分组条形
- [x] 完成率进度环 + 趋势 Sparkline
- [x] 学管目标编辑内联保存优化

### 2.4 RiskViewEnhanced 重构
- [x] 风险评分算法（课消衰减 + 在读天数 + 年级权重）（RiskScoring.tsx）
- [x] 分级标签：高危/中危/低危 + 色标
- [x] 批量跟进操作（分配/标记/导出）（RiskFollowUpModal.tsx）
- [x] 学生画像侧边栏（课消历史、续费记录）

### 2.5 GroupViewEnhanced 重构
- [x] 科组排名可视化（条形 + 趋势）
- [x] 年级分布堆叠图
- [x] 科组间对比雷达图

### 2.6 FunnelViewEnhanced 重构（大增强）
- [x] 真正的漏斗图（FunnelChart.tsx）
- [x] 学管维度分组漏斗
- [x] 转化率标注 + 异常高亮
- [x] 多期对比折线叠加（MultiPeriodComparison.tsx）

### 2.7 全局筛选器系统
- [x] 顶部 FilterBar：校区/月份/教师/学管/学段多选（FilterBar.tsx）
- [x] URL 同步（可分享链接）
- [x] 联动：选校区→刷月份→刷教师列表
- [x] 保存常用筛选预设

### 2.8 多期对比深度集成
- [x] 使用新 API /analytics/multi-period
- [x] 趋势折线图 + 面积图（TrendChart.tsx）
- [x] 同比/环比自动计算
- [x] 异常波动标注

### 2.9 数据质量与错误处理增强
- [x] 数据新鲜度标签（实时/小时前/天前）
- [x] 缺失字段标识（— vs 0 的区别）
- [x] 解析警告聚合展示（ImportIssueCenter.tsx）
- [x] 空状态插画 + 引导

### 2.10 测试与验收
- [x] 单元测试：工具函数、格式化、风险评分
- [x] 组件测试：KpiCard、BarList、StudentGrid、矩阵
- [x] E2E：全流程筛选→钻取→导出
- [x] 视觉回归：关键页面截图对比（web/ui-shots/ 浅色/深色/移动端三套）

## 附加交付（规划外）
- AI 用量预算告警与设置（AIBudgetAlert.tsx / AIBudgetSettings.tsx）
- 续费对比视图（RenewalComparison.tsx）
- 执行摘要（ExecutiveSummary.tsx）
- 状态环图（StatusDonut.tsx）

## 验收结论
- web 单元测试 556 项全部通过，覆盖率门 57/47/49/59（stmt/branch/fn/lines）全绿
- 浅色、深色、移动端三端视觉截图复核通过
- 深色模式已接入设计令牌（tailwind.config.js darkMode: 'class' + .dark 令牌覆盖）

---

*原计划 2026-11-28 制定；2026-11-30 全部交付并回归验证。*
