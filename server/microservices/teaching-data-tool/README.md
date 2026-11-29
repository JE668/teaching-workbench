# teaching-data-downloader

教学监控明细提取工具：登录晓教育平台后，按模块分页抓取明细 → 预览 → 导出 Excel。

## 功能

| 模块 | 说明 |
| --- | --- |
| 课堂反馈 | 按科组 / 日期 / 课程标签抓取反馈明细 |
| 个辅方案 | 个辅计划明细 |
| 阶段评估 | 支持 **考核率统计**（按教师×科目，5 列）与 **覆盖率统计**（按科次，5 列）；可选“两种都要”一次导双 sheet |
| 课前备课 | 支持“全部教师”（course_num）与“新学生”（new_stu_course_num）两种口径 |

导出的 Excel 表头已全部中文化（未收录的新字段保留原名并排在最后），列顺序按「科组 → 教师 → 科目 → 学生 → 日期 → 状态 → 各项计数」排好。

## 登录方式

1. **账号密码自动登录（推荐）**：工具内部走统一登录（login.xiaojiaoyu100.com），自动 RSA 加密密码 → 取授权码 → 换 access-token。
2. **二次验证（2FA）**：账号开启二次验证时，账密正确后工具会弹出验证面板：
   - **短信验证码**：输入账号绑定手机号 → 发送 → 填 6 位码；
   - **企业微信验证码**：点“发送验证码”，代码会推送到你的企业微信 app，填 6 位码；
   - 也可点“在新窗口打开平台页面”，用企业微信扫码完成（扫码需在平台页面内进行，完成后走手动填 token 路径）。
3. **手动填 Token**：浏览器 F12 → Network → 任一 `tea_api` 请求的 `access-token` 请求头。

## 运行

```bash
pip install -r requirements.txt
python data_tool.py          # 打开 http://127.0.0.1:5930（内置 waitress，多线程 WSGI）
```

Docker：

```bash
docker build -t teaching-data-tool .
docker run -p 5930:5930 -e TOOL_PASSCODE=你的口令 teaching-data-tool
```

## 校区设置

页面「⚙️ 校区设置」里可改 **分公司 / 学习中心** 的名称与 ID，四项都会随查询一起提交，改完自动记住（localStorage），下次打开还是上次的选择。

默认值来自环境变量，不填则用内置的「中山分公司 / 小榄龙山学习中心」。

> **校区填错的典型表现是“查询成功但 0 条数据”**。工具在查不到数据时会把本次的筛选条件原样回显，方便核对是哪一项不对。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TOOL_PASSCODE` | 空 | 设置后 `/fetch` 需在请求头 `X-Tool-Passcode` 或请求体 `passcode` 携带同一口令；留空不校验 |
| `BRANCH_ID` / `BRANCH_NAME` | 中山分公司 | 默认分公司 |
| `CAMPUS_ID` / `CAMPUS_NAME` | 小榄龙山学习中心 | 默认学习中心 |
| `PAGE_SIZE` | 50 | 每页条数 |
| `MAX_PAGES` | 200 | 单科组分页上限，超出即停止并在结果里标注“可能不完整” |
| `MAX_WORKERS` | 3 | 同时抓几个科组（并行度） |
| `PORT` / `HOST` | 5930 / 0.0.0.0 | 监听端口与地址 |
| `THREADS` | 8 | waitress 工作线程数 |
| `LOG_LEVEL` | INFO | 日志级别 |

## 接口

| 路由 | 说明 |
| --- | --- |
| `GET /config` | 返回默认校区与抓取参数（`campus` / `pageSize` / `maxPages` / `retryTimes` / `passcodeRequired`），供前端初始化 |
| `POST /login` | `{username, password}` → `{token}`，或 `{need_2step, twoStepId, methods}` |
| `POST /2step/send` | `{twoStepId, method: sms\|wx, phone?}` → `{sent, msg}` |
| `POST /2step/verify` | `{twoStepId, method: sms\|wx, code}` → `{token}` |
| `POST /fetch` | `{token, modelType, dept, startDate, endDate, schoolYear, term, examType, colType?, courseTags?, branchId?, campusId?…}` → `{data, total, fetchId, warnings, stats}` |
| `GET /download?fetch_id=` | 下载 Excel（双口径时导出双 sheet） |

`stats` 形如 `{ok_pages, failed_pages, empty_depts, truncated, elapsed}`，前端显示为“成功 N 页 · 耗时 X s”，有失败页时标红。

## 稳定性设计

- **单页失败不中断整个科组**：失败页重试 3 次（0.5s / 1s / 2s 退避），仍失败则记录跳过，继续抓下一页；总页数未知时才放弃该科组。
- **Token 失效单独识别**：401/403 直接返回 `{code: token_invalid}`，不再混进“无数据”。
- **科组并行**：多个科组同时抓，每个科组独立线程 + 独立 `requests.Session`（Session 非线程安全），全部科组抓 3 页从约 0.3s 降到 0.18s；结果按任务序号还原顺序，不乱。
- **连接复用**：每个科组一个 `requests.Session`，省掉每页一次 TLS 握手。
- **结果隔离**：查询结果按 `fetchId` 存放（内存保留最近 20 次，加锁），多人同时使用不会互相覆盖。
- **参数校验**：缺 token / 模块 / 科组 / 日期时返回 400 并点名缺哪个字段。

## 项目结构

```
data_tool.py        # 后端：登录 / 二次验证 / 抓取 / 导出 / 配置接口
templates/index.html# 页面结构（Jinja 模板，无变量）
static/app.js       # 前端逻辑：表单、登录、二次验证、预览、下载
requirements.txt    # 依赖已锁版本
Dockerfile          # python:3.12-slim + waitress
```

## 备注

- 平台分页参数为 `pageNum` / `pageSize`，明细接口均为 POST，响应数据在 `data.criteria.result`，总页数在 `data.criteria.totalPage`；
- 阶段评估的“考核率”与“覆盖率”用的是同一个接口，只是 `columnType` 不同（`must_upload_num` vs `total_must_upload_num`）；
- 内置服务为 Flask 开发服务器，多人长期使用建议前面挂 gunicorn / waitress。
