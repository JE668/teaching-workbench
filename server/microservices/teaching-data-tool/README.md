# teaching-data-downloader

教学监控明细提取工具：登录晓教育平台后，按模块分页抓取明细 → 预览 → 导出 Excel / CSV。

## 功能

| 模块 | 说明 |
| --- | --- |
| 课堂反馈 | 按科组 / 日期 / 课程标签抓取反馈明细 |
| 个辅方案 | 个辅计划明细 |
| 阶段评估 | 支持 **考核率统计**（按教师×科目，5 列）与 **覆盖率统计**（按科次，5 列）；可选"两种都要"一次导双 sheet |
| 课前备课 | 支持"全部教师"（course_num）与"新学生"（new_stu_course_num）两种口径 |

导出的 Excel / CSV 表头已全部中文化：先查显式字典，未收录字段用**词级兜底翻译**（跨词词组贪心匹配，避免"签到入时间"这类怪列名），完全未知的字段保留原名排在最后，不丢列。

## 界面（V6）

- 现代化配色 / 圆角 / 阴影，**支持暗色模式**（右上角 🌙 切换，跟随系统 + 记住偏好）
- **Toast 通知**替代原生 alert，成功 / 失败 / 警告分色，不打断操作
- 预览表**表头吸顶**，数据多时滚动不丢列名
- 预览表**点击表头排序**（数字 / 中文拼音），完整数据请下载
- 统计信息做成**徽章卡片**：条数 / 成功页 / 耗时 / 失败页 / 无数据科组 一目了然
- 加载态用**细进度条动画**，比转圈更轻量

## 登录方式

1. **账号密码自动登录（推荐）**：工具内部走统一登录（login.xiaojiaoyu100.com），自动 RSA 加密密码 → 取授权码 → 换 access-token。
2. **二次验证（2FA）**：账号开启二次验证时，账密正确后工具会弹出验证面板：
   - **短信验证码**：输入账号绑定手机号 → 发送 → 填 6 位码；
   - **企业微信验证码**：点"发送验证码"，代码会推送到你的企业微信 app，填 6 位码；
   - 也可点"在新窗口打开平台页面"，用企业微信扫码完成（扫码需在平台页面内进行，完成后走手动填 token 路径）。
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

跑测试（冒烟，不依赖网络）：

```bash
pip install -r requirements-dev.txt
python -m pytest tests/ -v
```

## 校区设置

页面「⚙️ 校区设置」里可改 **分公司 / 学习中心** 的名称与 ID，四项都会随查询一起提交，改完自动记住（localStorage），下次打开还是上次的选择。

默认值来自环境变量，不填则用内置的「中山分公司 / 小榄龙山学习中心」。

> **校区填错的典型表现是"查询成功但 0 条数据"**。工具在查不到数据时会把本次的筛选条件原样回显，方便核对是哪一项不对。

## 在 teaching-workbench 内运行（集成层差异）

本副本被 workbench 主服务以反向代理方式调用，与上游独立部署有四处差异，改动集中在
data_tool.py 顶部的「workbench 集成层」段与 api_route()：

1. 路由前缀：业务接口同时挂 /api/teaching-data/<name>（给主服务代理）和裸 /<name>
   （给自带调试页）。裸路由只接受回环来源，非 127.0.0.1/::1 一律 404，
   避免端口映射出去后绕过鉴权。
2. 鉴权：/fetch、/download 用主服务签发的 JWT（Authorization: Bearer ...）校验，
   不再使用上游的 TOOL_PASSCODE（该变量在本副本内固定为空）。JWT_SECRET 必须与
   server/.env 或 server/data/.jwt_secret 一致，否则这两个接口回 500。
3. 端口：默认 PORT=5931、HOST=127.0.0.1；容器里由 compose 显式给 HOST=0.0.0.0。
4. 字段双写：/fetch 的 stats 同时给 ok_pages/failed_pages/empty_depts/truncated/elapsed
   与 okPages/failedPages/emptyDepartments/truncated/elapsedSeconds；/login、/2step/*
   同时给 need_2step/needTwoStep、msg/message。前端读 camelCase，上游调试页读 snake_case。

启动顺序：先起主后端（生成 server/data/.jwt_secret），再 npm run dev:services。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TOOL_PASSCODE` | 空 | 设置后 `/fetch` 需在请求头 `X-Tool-Passcode` 或请求体 `passcode` 携带同一口令；留空不校验 |
| `BRANCH_ID` / `BRANCH_NAME` | 中山分公司 | 默认分公司 |
| `CAMPUS_ID` / `CAMPUS_NAME` | 小榄龙山学习中心 | 默认学习中心 |
| `PAGE_SIZE` | 50 | 每页条数 |
| `MAX_PAGES` | 200 | 单科组分页上限，超出即停止并在结果里标注"可能不完整" |
| `MAX_WORKERS` | 3 | 同时抓几个科组（并行度） |
| `PAGE_WORKERS` | 1 | 科组内分页并发数；1=串行（稳），调大加速但更易触发平台限流 |
| `SCRAPE_DEADLINE` | 120 | 整轮抓取总时限（秒），超时提前收尾，避免前端无限等待 |
| `PORT` / `HOST` | 5930 / 0.0.0.0 | 监听端口与地址 |
| `THREADS` | 8 | waitress 工作线程数 |
| `LOG_LEVEL` | INFO | 日志级别 |

## 接口

| 路由 | 说明 |
| --- | --- |
| `GET /config` | 返回默认校区与抓取参数（`campus` / `pageSize` / `maxPages` / `retryTimes` / `deadline` / `passcodeRequired`），供前端初始化 |
| `POST /login` | `{username, password}` → `{token}`，或 `{need_2step, twoStepId, methods}` |
| `POST /2step/send` | `{twoStepId, method: sms\|wx, phone?}` → `{sent, msg}` |
| `POST /2step/verify` | `{twoStepId, method: sms\|wx, code}` → `{token}` |
| `POST /fetch` | `{token, modelType, dept, startDate, endDate, schoolYear, term, examType, colType?, courseTags?, branchId?, campusId?…}` → `{data, total, fetchId, warnings, stats}` |
| `GET /download?fetch_id=&format=xlsx\|csv` | 下载 Excel（双口径导双 sheet）或 CSV（UTF-8 BOM，Excel 直接打开不乱码） |

`stats` 形如 `{ok_pages, failed_pages, empty_depts, truncated, elapsed}`，前端渲染成徽章卡片。

## 稳定性设计

- **单页失败不中断整个科组**：失败页重试 3 次（0.5s / 1s / 2s 退避），仍失败则记录跳过，继续抓下一页。
- **Token 失效单独识别**：401/403 直接返回 `{code: token_invalid}`，不再混进"无数据"。
- **科组并行 + 分页可选并发**：科组间始终并行（每科组独立线程 + 独立 `requests.Session`）；科组内分页默认串行，`PAGE_WORKERS>1` 时先抓第 1 页拿总页数、再并发抓剩余页，结果按页序还原不乱。
- **整体超时保护**：`SCRAPE_DEADLINE` 给整轮抓取设上限，超时提前收尾并标注数据可能不完整。
- **连接复用**：每科组一个 `requests.Session`，省掉每页一次 TLS 握手。
- **结果隔离**：查询结果按 `fetchId` 存放（内存保留最近 20 次，加锁），多人同时使用不会互相覆盖。
- **参数校验**：缺 token / 模块 / 科组 / 日期时返回 400 并点名缺哪个字段。
- **日志**：抓取进度、失败原因、耗时全量记日志，`LOG_LEVEL` 可调。

## 项目结构

```
data_tool.py            # 后端：登录 / 二次验证 / 抓取 / 导出 / 配置接口
templates/index.html    # 页面结构（Jinja 模板，无变量）
static/app.js           # 前端逻辑：Toast、排序、暗色模式、登录、预览、下载
requirements.txt        # 生产依赖已锁版本
requirements-dev.txt    # 测试依赖（pytest）
tests/test_smoke.py     # 冒烟测试（汉化 / 参数校验 / 配置）
Dockerfile              # 多阶段构建，python:3.12-slim + waitress
```

## 备注

- 平台分页参数为 `pageNum` / `pageSize`，明细接口均为 POST，响应数据在 `data.criteria.result`，总页数在 `data.criteria.totalPage`；
- 阶段评估的"考核率"与"覆盖率"用的是同一个接口，只是 `columnType` 不同（`must_upload_num` vs `total_must_upload_num`）；
- 生产部署建议用 Docker（内置 waitress 多线程 WSGI）。
