# 数据全量同步后 Bug 修复审计报告

## 修复的 Bug（由 2026 年分数线数据补全引发）

### 1. ❌ missing template `/enrollment`
- **症状**：首页「指标生查询」链接指向 `/enrollment`，但 `enrollment.html` 模板不存在 → 500 错误
- **修复**：将 `/enrollment` 路由改为渲染 `indicator_lookup.html`（统一的指标生分数线页面）  
- **文件**：`app.py`

### 2. ❌ ART 计划类型 alias 缺失
- **症状**：前端 search 页面「艺术类」按钮发送 `type=ART`，但 `TYPE_CN` 映射缺少 `"ART"` → 无法查询艺术生分数线  
- **原因**：`scores.json` 中艺术生数据存储为 `"艺术生"`，而 `plans.json` 为 `"艺术类"`，映射表未包含别名  
- **修复**：`TYPE_CN` 字典添加 `"ART": "艺术生"`  
- **文件**：`app.py`

### 3. ❌ engine.py 重复函数定义
- **症状**：`compute_grade_total` 函数重复定义两次（相同逻辑，无实际影响但冗余）  
- **修复**：删除第二个定义，保留第一个  
- **文件**：`src/engine.py`

### 4. ❌ engine.py 未使用的 import
- **症状**：`import src.config as config` 被导入但从未使用（已知配置项全部通过 `from ... import` 直接导入）  
- **修复**：已删除（在上轮编辑中已完成）

### 5. ❌ indicator_lookup 2026 年仅显示 1 列
- **症状**：2026 年指标生分数线已有实际数据，但前端矩阵仍硬编码为 2026 年只显示「名额」1 列（早期出于无数据时节约空间的做法）  
- **修复**：改为与其他年份一致显示 4 列（名额/指标生/A 类分数/分差）  
- **文件**：`app/templates/indicator_lookup.html`

## ✅ 已验证正常的功能

| 路由/端点 | 状态 | 说明 |
|---|---|---|
| `/` → 首页 | 200 ✅ | — |
| `/simulate` | 200 ✅ | — |
| `/search` | 200 ✅ | — |
| `/compare` | 200 ✅ | — |
| `/indicator_lookup` | 200 ✅ | 2026 矩阵正确显示 4 列 |
| `/quota` | 200 ✅ | — |
| `/volunteer` | 200 ✅ | — |
| `/plus` | 200 ✅ | — |
| `/enrollment` | 200 ✅ | 重定向到 indicator_lookup |
| `/about` | 200 ✅ | — |
| `/detailed_plan` | 200 ✅ | — |
| `/api/schools?type=ART` | 200 ✅ | 返回 30 条 2026 艺术生数据 |
| `/api/vocational_recommend?year=2026` | 200 ✅ | fallback_year=None，使用真实 2026 中职数据 |
| `/api/indicator_matrix` | 200 ✅ | 4 年数据完整 |
| `/api/detailed_enrollment?year=2026` | 200 ✅ | 199 条记录，含校区拆分 |

## 数据状态总结

- **scores.json**: 5492 行（2023-2026），2026 年 1723 行真实分数线
- **plans.json**: 715 行（9 种计划类型）
- **indicator_quotas.json**: 3549 行
- **v2_simulation.db**: 四表数据一致
- **所有 API 端点返回正确**，无 500 错误
- **2026 年真实的指标生/A类/中职数据**已在所有页面中生效
- **level_of_detail**: critical
