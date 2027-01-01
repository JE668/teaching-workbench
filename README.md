# 1对1老师教学服务工作台

一个面向1对1教师的教育服务管理平台，支持学生信息管理、课后回访 AI 生成、月度课程总结与课程规划等功能。

## 功能特性

### 1. 用户认证
- 注册/登录系统，JWT Token 鉴权
- 默认管理员账号: admin / 123456

### 2. 学生管理系统
- 学生信息增删改查、按姓名/年级/学科搜索
- 字段：姓名、年级、学科、联系电话、备注

### 3. 课后回访模块（核心）
- 课堂信息录入：学生姓名、年级、学科、课程主题、课堂表现、掌握程度
- **课次选择**：一次回访可涵盖 1 / 2 / 3 次课；选择多次课时 AI 会把这几次课
  作为一个阶段整体反馈（体现知识递进与学生进步轨迹），而非逐次罗列流水账
- **课程类型**：1对1 或 **小组课**
  - 1对1：面向单个学生，文案使用亲切称呼
  - 小组课：可多选学生，**文案不含任何学生姓名**（便于私发给多位家长），
    保存时一次为每位学生各归档一条相同内容
- **亲切称呼**：自动由姓名推导（李一一 → 一一，欧阳娜娜 → 娜娜），可手动覆盖
- **学生自动匹配**：手输姓名时先查学生库；没有则自动建档，
  并把此前同名且未关联的历史回访**一并归位**到该档案
- 图片上传：支持 Ctrl+V 粘贴截图 / 文件选择上传 / 拖拽上传
- AI 智能生成：接入商汤 SenseNova 多模态大模型
- 输出规范：课堂内容、学生收获、课后任务 三段，150-500字
- **流式输出**：文字实时逐字出现，生成过程可见，可随时取消
- 生成过程显示实时耗时，避免误以为卡死
- 生成失败按原因给出明确提示（Key 无效 / 超时 / 限流 / 网络）
- 已保存的回访支持**再次编辑**（主题、表现、掌握程度、内容）
- 一键复制回访内容，可直接粘贴到微信发给家长
- 历史记录按学科/年级筛选，**服务端分页**（每页 20 条）
- **档案导出**：按学生导出 Markdown（可读可粘贴）或 CSV（Excel/WPS 可打开），支持日期区间

### 4. 工作台仪表盘
- 学生总数、回访总数、覆盖学科、归档图片统计
- 近期回访动态、学生概览

### 5. 界面设计
- shadcn/ui 风格的设计令牌体系（颜色 / 阴影 / 圆角 / 动效）
- lucide-react 图标 + framer-motion 微动效
- 完整组件原语：Button / Card / Badge / Modal / Toast / Skeleton / EmptyState
- 骨架屏、空状态、轻量通知，替换原生 alert

### 6. 月度课程总结与规划（核心）
按学生 / 年月维护一块「总结 + 规划」报告，含课程明细表、AI 编写、家长长图 / Excel 导出。
这次围绕「写总结更快、更准、更能看出学生长期变化」做了一轮智能化：

**AI 编写更准**
- 课次数、出勤分解（正常 / 请假 / 补课）由代码按课程明细**先算好**再喂给模型，
  AI 只负责组织成温暖的话，不再自己数（以前「本月计划 x 次课」常写错）
- 笔记 / 错题 / 作业**不做**完成率统计：前端这三项只有 ✅️ 和 / 两种取值，
  ✅️ 又是加课时的默认值，区分不了「没做」和「本来不适用」，硬算会是伪信号

**漏上的课一键顺延**
- 自动比对「上月规划」和「本月已上」，把漏上的课在报告页顶部提示出来
- 一键顺延到本月总结，**保留原课程类型 / 难度**，并加「〔上月漏上〕」标记
  （随内容持久化，明细表 / Excel / 长图 / AI 编写里都能看到，提醒补上；补完可删标记）

**纵向趋势**
- 聚合近 6 个月总结，让 AI 识别「反复出现的不足」和「持续进步的点」
- **总结侧**：在不足 / 进步段落点出跨月趋势（只归纳不臆造）
- **规划侧**：也吃趋势，针对反复出现的不足给具体的改进安排
  （如独立性连续三月不足 → 下月安排独立性专项训练）

**目录智能排课**
- 规划区「推荐下一门」：按课程体系轨道顺序推荐每条 track 下一门该上的课
- 每条轨道显示进度（如 3/5）和推荐课，点「加入规划」即加，已上过的不重复推

**班级批量复用**
- 「套用到同班」：把一份报告的总结 / 规划描述批量套用到同班同学（同年级·学科·学期·月份）
- 只覆盖公共描述文字，**不碰课程明细**（每个学生出勤不同）；空内容不套用，避免清空别人的

## 界面预览

| 登录页 | 工作台 |
|:---:|:---:|
| ![登录页](docs/screenshots/login.png) | ![工作台](docs/screenshots/dashboard.png) |

| 课后回访 | 学生档案 |
|:---:|:---:|
| ![课后回访](docs/screenshots/followup.png) | ![学生档案](docs/screenshots/student-profile.png) |

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | React 19 + Vite + TypeScript + TailwindCSS |
| 后端 | Node.js + Express + TypeScript |
| 数据库 | SQLite (better-sqlite3) |
| AI | SenseNova sensenova-6.8-flash-lite (OpenAI兼容) |
| 部署 | Docker + Docker Compose + Lucky (反代/证书) |
| UI | TailwindCSS + lucide-react + framer-motion |
| CI/CD | GitHub Actions + GHCR |

## 项目结构

```
teaching-workbench/
├── server/                        # 后端服务
│   ├── Dockerfile                 # 后端 Docker 配置（多阶段构建）
│   ├── .dockerignore
│   ├── src/
│   │   ├── config/                # 数据库、环境配置
│   │   ├── middleware/            # 认证、错误处理
│   │   ├── routes/                # 认证、学生、回访、上传、月度总结与规划
│   │   ├── services/              # SenseNova AI 集成（回访 + 总结/规划报告）
│   │   ├── utils/                 # 规划衔接、课程排课推荐等
│   │   └── index.ts               # 主入口（含 /health 端点）
│   └── .env                       # 环境配置
├── web/                           # 前端应用
│   ├── Dockerfile                 # 前端 Docker 配置（多阶段构建+nginx）
│   ├── nginx.conf                 # nginx 配置（反向代理API）
│   ├── .dockerignore
│   └── src/
│       ├── api/                   # API 客户端
│       ├── components/            # 公共组件
│       ├── context/               # 认证上下文
│       ├── pages/                   # 登录、工作台、学生、回访、月度报告
│       └── types/                 # 类型定义
├── .github/workflows/
│   └── docker-publish.yml         # GitHub Actions CI/CD
├── docker-compose.yml             # Docker 编排
├── deploy.sh                      # NAS 一键部署脚本
├── backup.sh                      # 数据备份脚本
├── scripts/check-deploy-assets.sh # 部署资产静态守护（CI 与本地共用）
├── .env.production.example        # 生产环境变量模板
└── README.md
```

## 本地开发

### 环境要求
- Node.js 22.12+（生产与 CI 使用 Node 26）

> Node 20 已于 2026-04-30 停止维护。升级原因：
> - `better-sqlite3@13`（原生模块）要求 Node ≥ 22，且已适配最新 V8 API
> - `vitest@5` 的 engines 为 `^22.12.0 || ^24.0.0 || >=26.0.0`
> - Node 26 原生提供了 `localStorage` 全局变量，会遮蔽 jsdom 的同名实现 ——
>   vitest 2.x/4.x 的 jsdom 环境未把它列入拷贝白名单，测试会整体报错；
>   vitest 5.x 已修复

### 配置 AI API Key

```bash
cd server
cp .env .env
# 编辑 .env，填入 SENSENOVA_API_KEY
```

### 启动服务

```bash
# 后端
> 仓库根目录也有一套便捷脚本（无依赖，纯转发）：
> `npm run sync:shared` 把根 `shared/` 同步到两个包的 `src/shared`（`check:shared` 只校验，漂移即失败）；
> `npm run check:assets` 跑部署资产自检；`npm test` 依次跑前后端单测。
cd server && npm install && npm run dev
# 前端
cd web && npm install && npm run dev
```

访问 http://localhost:5173 ，默认账号 admin / 123456

> 数据落在 `~/.teaching-workbench/data/`（库、上传的 Excel、`.jwt_secret` 都在这里），不在仓库里。
> 想换位置就设 `DATA_DIR`；容器部署不受影响，仍是 compose 挂进去的 `/app/data`。

### 本地微服务（志愿填报 / 教学数据）

「志愿填报模拟」和「教学数据提取」两个页面由两个独立的 Flask 微服务支撑：

| 微服务 | 端口 | 说明 |
|--------|------|------|
| `server/microservices/volunteer-info` | 5932 | 志愿填报（分数线/计划/指标/模拟匹配），数据为静态 JSON（2023-2026 中山） |
| `server/microservices/teaching-data-tool` | 5931 | 教学平台数据抓取（需 pandas 等依赖） |

主后端（3111）只是它们的代理。本地不启动微服务时，对应页面会明确提示
「上游服务未运行（…）本地开发请先运行 npm run dev:services」，而不是静默空表：

```bash
npm run dev:services          # 首次自动建 venv + 装依赖（约 1-3 分钟），之后秒起
npm run dev:services:status   # 查看 5931/5932 状态
npm run dev:services:stop     # 停止
```

> **JWT_SECRET 必须与主后端一致。** 教学数据的 `/fetch`、`/download` 会用同一把密钥校验主后端签发的令牌；
> 不一致时页面只显示「服务配置错误：JWT_SECRET 未设置」这类 500。`dev-services.sh` 会按
> `$JWT_SECRET` → `.env` → `${DATA_DIR:-~/.teaching-workbench/data}/.jwt_secret` 的顺序自动取，无需手工导出；
> 但**密钥在服务启动时才读入进程**，如果主后端换了 `DATA_DIR`（例如 `DATA_DIR=server/.e2e-data`），
> 记得 `npm run dev:services:stop` 再 start 一次，否则表现为「一直提示登录已失效」。
>
> Docker 部署（`docker-compose`）里两个微服务是独立容器，不需要本脚本。
> E2E 则由 Playwright `webServer` 自动拉起（见下节），同样无需手动启动。

## NAS Docker 部署

### 前置条件
- NAS 上已安装 Docker + Docker Compose
- NAS 已配置域名并解析到公网IP
- GitHub 仓库已配置（代码已推送）

### 部署步骤

#### 1. 准备部署目录（只需要编排文件，不需要源码）

四个服务全部使用 GHCR 上发布好的镜像，**部署机上不需要 `git clone` 整个仓库**：

```bash
mkdir -p /vol1/1000/Docker/teaching-workbench && cd /vol1/1000/Docker/teaching-workbench
# 只需要这两个文件（从仓库下载或手写）
#   docker-compose.yml
#   .env           ← 从 .env.production.example 复制（见下一步）
```

> **为什么不能留 `build:`。** 早期 compose 里两个微服务写的是
> `build: context: ./server/microservices/xxx`。飞牛 NAS 的 Docker 界面只放 compose 文件、
> 不放源码，于是每次部署都在构建阶段失败：
>
> ```
> unable to prepare context: path ".../server/microservices/volunteer-info" not found
> ```
>
> compose 项目的状态变成「构建失败，容器 0」，up 整体失败、旧容器继续跑，
> 后端也就一直拿不到 `TEACHING_DATA_SERVICE_URL`，教学数据页长期 503
> 「上游服务未运行（localhost:5931）」。现在两个微服务也走 GHCR 镜像，这条路径彻底消失。

想在开发机从源码构建镜像时，叠加 `docker-compose.build.yml`：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml build
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d
```

#### 2. 配置环境变量（API Key 写这里）

> **重要：API Key 写进 `.env`，不要写进 `docker-compose.yml`。**
> `docker-compose.yml` 会提交到 GitHub，而 `.env` 已在 `.gitignore` 中排除，密钥不会泄露。
> `docker-compose.yml` 里的 `${SENSENOVA_API_KEY}` 会自动从同目录的 `.env` 读取。

```bash
cp .env.production.example .env

# 编辑 .env 文件：
# - JWT_SECRET: 可留空（自动生成并持久化）；如需自管则 openssl rand -hex 32
# - SENSENOVA_API_KEY: 填入你的 SenseNova API Key（sk- 开头）
# - CORS_ORIGINS: 可留空（同源访问无需 CORS）；仅分域部署时才填
# - FRONTEND_PORT: 默认 80，不想占用 80 就改成如 10880
# - DEFAULT_ADMIN_PASS: 修改默认密码
# - ALLOW_REGISTRATION: 公开注册默认关闭；需要开放时设为 1
# - 教学数据平台（可选，不填则用中性占位值）:
#     SSO_BASE_URL / BI_BASE_URL / BOSS_BASE_URL / TEACHING_BASE_URL
#     BRANCH_ID / BRANCH_NAME / CAMPUS_ID / CAMPUS_NAME
#     DEPT_MATH_ID / DEPT_SCIENCE_ID / DEPT_ARTS_ID
# - 金山文档课表（NAS 同步用）:
#     KINGSOFT_DOCS_TOKEN（金山文档 Skill 的 Token，容器里没有系统钥匙串）
#     WINTER_FILE_ID / WINTER_DOC_URL（寒假课表文档 ID 与链接，可留空后在页面保存配置）
# - 群晖网盘入口（可选）:
#     NAS_URL（左侧导航「群晖网盘」的外链地址；留空则入口置灰，勿写入仓库）
```

公开注册默认关闭：不设置 `ALLOW_REGISTRATION` 时，`POST /api/auth/register` 返回 403，账号由管理员登录后在「系统设置 → 账号管理」中创建。需要开放时显式设为 `1`（也接受 `true` / `yes` / `on`）。
升级后首次启动会执行一次角色回填：把 `DEFAULT_ADMIN_USER` 对应账号和自动创建的默认管理员设为 `admin`，其余存量账号为普通用户（之后不再自动提权，避免把管理员主动降级的操作改回去）。管理员可在「账号管理」中调整角色、重置密码或停用账号（不删除，保留历史数据归属）。升级前已登录的浏览器本地缓存的用户信息没有角色字段，需退出后重新登录一次才会显示「账号管理」入口。

**飞牛 NAS 用户**：飞牛的 Docker Compose 界面支持直接粘贴 `docker-compose.yml`。有两种方式放密钥：

- **方式 A（推荐）**：在 compose 文件同目录新建 `.env` 文件，内容同上，Compose 会自动加载。
- **方式 B**：用飞牛界面的「环境变量」配置项，逐个添加 `JWT_SECRET`、`SENSENOVA_API_KEY` 等键值对，效果等同。

#### 3. 首次部署

```bash
# 拉取镜像并启动
./deploy.sh

# 或手动执行:
docker compose pull
docker compose up -d
```

#### 4. Lucky 反向代理配置

在 NAS 的 Lucky 中创建反向代理规则：

| 配置项 | 值 |
|--------|-----|
| 名称 | 教学工作台 |
| 域名 | your-domain.com |
| 上游地址 | 见下方说明 |
| 证书 | 自动申请 Let's Encrypt |
| 传输 | HTTPS |

**上游地址取决于 Lucky 的部署方式：**

| Lucky 部署方式 | 上游地址 |
|---|---|
| Lucky 装在宿主机（非容器） | `http://127.0.0.1:10880` （= 你在 .env 里设的 FRONTEND_PORT） |
| Lucky 也在 Docker 且与本项目同一网络 | `http://teaching-workbench-frontend:80` |

> 容器内 nginx 固定监听 80，只改宿主机映射端口。

> Lucky 负责 SSL 证书申请和续期，前端 nginx 接收 80 端口请求后自动代理 /api 到后端。

#### 5. 日常更新

```bash
# 拉取最新镜像并重启
./deploy.sh

# 部署前自动备份
./deploy.sh --backup

# 回滚到上一个版本（自动记录的上次运行版本，基于镜像 BUILD_SHA/git SHA 标签）
./deploy.sh --rollback

# 回滚到指定版本（CI 给每个镜像同时打 git SHA 标签，后端 /health 的 build 字段可查当前版本）
TAG=<git-sha> docker compose up -d
```

#### 6. 数据备份与恢复

```bash
# 手动备份（deploy.sh 部署前默认自动执行一次）
./backup.sh

# 安装每日自动备份 cron（默认 03:30，幂等可重复执行）
bash scripts/install-backup-cron.sh            # 或指定时间: ... 04:00
bash scripts/install-backup-cron.sh --remove   # 卸载

# 恢复：先看有哪些备份，再选时间戳（不带参数则用最新一份）
bash scripts/restore.sh --list
bash scripts/restore.sh 20261101-033000
```

恢复流程自带保险：先把现状另存为 `pre-restore-*` 备份，停服写库后跑
`integrity_check` 校验通过才重启；旧 uploads 留在 `uploads.bak` 里可回退。

### GitHub Actions 自动构建

代码推送到 main 分支后，GitHub Actions 会自动：
1. 构建后端 Docker 镜像 → 推送到 GHCR
2. 构建前端 Docker 镜像 → 推送到 GHCR
3. 使用 git SHA 和 latest 双标签，支持精确回滚

镜像地址（四个服务都是预构建镜像，部署机上不需要源码）:
- 后端: ghcr.io/je668/teaching-workbench-backend:latest
- 前端: ghcr.io/je668/teaching-workbench-frontend:latest
- 教学数据微服务: ghcr.io/je668/teaching-workbench-teaching-data:latest
- 志愿填报微服务: ghcr.io/je668/teaching-workbench-volunteer-info:latest

微服务镜像在推送前会真起容器验收（`scripts/verify/microservice-container-smoke.sh`）：
非 root 运行、用 compose 同一条 python 探针等 healthy、再逐个断言 `/health`、
教学数据 `/config` 与调试页模板/静态资源、志愿填报 schools/plans/scores 返回体。
任一失败就不推镜像 —— 否则部署机上只会看到「上游服务未运行」这类无从排查的症状。

> **⚠️ 自己手动构建后端镜像时注意（Node 26 + better-sqlite3@13）**
>
> `better-sqlite3@13` 已经移除 `prebuild-install`，**不再有预编译二进制**，任何环境下都只能走
> `node-gyp rebuild` 从源码编译。这带来一个坑：
>
> - 构建阶段（`node:26-bookworm-slim` + `npm ci` + `npm run build`）没问题，镜像里带了
>   `python3` / `make` / `g++`，能编过，产物是 `node_modules/better-sqlite3/build/Release/better_sqlite3.node`
> - 但如果你在生产阶段再执行 `npm ci --omit=dev`，`npm` 会把刚编译好的 `.node` 当依赖**重新装一遍**，
>   而生产阶段是精简镜像、没有编译工具链 → 直接失败
>
> 正确做法（本仓库 `server/Dockerfile` 已这么写）：
> 1. 构建阶段装完整依赖、编译、`tsc`，然后 `npm prune --omit=dev` **只删 dev 依赖，保留已编译的 `.node`**
> 2. 生产阶段用 `COPY --from=build /app/node_modules` 直接复用，**不要在生产阶段再跑 `npm ci`**
>
> 前端 `node:26-alpine` 没有这个问题（纯前端产物，无原生模块）。

### 生产架构

```
Internet → 域名 → Lucky (反代+SSL)
                    ↓
              frontend:80 (nginx)
                    ↓
              ┌─────┴─────┐
              │ 静态文件    │ /api/* → backend:3000
              │ React Build│
              └───────────┘
                    
              backend:3000 (Express)
              ├─ /health (健康检查)
              ├─ /api/* (API)
              └─ /uploads/* (图片)
                    
              Volume: db_data
              ├─ teaching.db (SQLite)
              └─ uploads/ (图片)
```

### 备份说明

- 数据库: 每日备份 teaching.db
- 上传文件: 每日备份 uploads/ 目录
- 保留策略: 自动保留最近 7 天备份
- 备份位置: ~/backups/teaching-workbench/

## 测试

三层测试，全部接入 CI：

| 层级 | 技术 | 用例数 | 命令 |
|------|------|--------|------|
| 后端 | Node 内置 test runner + 原生 fetch（零额外依赖） | 1525 | `cd server && npm test` |
| 前端 | Vitest + Testing Library + jsdom | 1284 | `cd web && npm test` |
| 端到端 | Playwright（复用系统 Chrome，串行执行） | 91 | `cd web && npm run e2e:full` |

> CI 顺序：后端测试 + 前端测试 → E2E → 构建镜像。
> **任一环节失败都不会发布镜像。**
> push 前可本地跑齐 CI 的静态守护（模板入镜像 / 时区 / engines /
> shared 副本一致性 / compose 与示例 .env 对齐）：`bash scripts/check-deploy-assets.sh`

### E2E 本地一键跑法

```bash
# 一键：清空 e2e 专用库 → typecheck → 构建前后端 → 跑全部 E2E 用例
cd web && npm run test:e2e:local   # 即 e2e:full 的别名
```

前置条件只有两个：系统装了 Chrome（用例走 `channel: 'chrome'`，不下载 Playwright 浏览器），
且 3111 / 3999 / 4173 / 5931 / 5932 五个端口没被占用（`e2e:full` 会先自动杀掉残留进程）。

跑完报告在 `web/playwright-report/index.html`，浏览器打开即可看每步截图与 trace。

```bash
# 只跑某个场景（文件名匹配）
cd web && npx playwright test specs/reports.spec.ts

# 跳过重建，直接用上次的构建产物（改完用例快速迭代时用）
cd web && npm run e2e

# 有头模式，肉眼看浏览器操作
cd web && npx playwright test --headed specs/auth.spec.ts
```

E2E 用独立的 `server/.e2e-data` 数据库（`E2E_FRESH_DB=1` 每轮全量重建），
AI 走 `e2e/mock-sensenova.cjs` 模拟流式协议——**不碰开发数据、不耗真实额度**。
五个服务（模拟 AI :3999 → 后端 :3111 → 前端 preview :4173 + 志愿 :5932 + 教学数据 :5931）
由 Playwright `webServer` 自动拉起、跑完自动回收，不需要手动起任何进程。
微服务依赖 `server/microservices/.venv`，venv 缺失时 webServer 会自动创建并装依赖
（全新 checkout 首轮会因此多花一两分钟）。

### 后端测试覆盖

| 领域 | 用例要点 |
|------|----------|
| 认证 | 注册/登录/鉴权/伪造 token/重复用户名 |
| 限流 | 超阈值返回 429 与 Retry-After |
| 学生 | CRUD、搜索、档案统计、跨用户数据隔离 |
| 回访 | CRUD、字数计算、关联越权防护、筛选、分页 |
| **分页稳定性** | 同秒批量写入后翻页不重复、不漏项 |
| CORS | 未知来源不报错且不下发 CORS 头 |
| 上传 | 类型校验、路径前缀、可访问性、路径穿越防护 |
| AI 生成 | 缺参校验、成功路径、错误分类映射（注入桩，不打真实 API） |
| 流式 | SSE 事件序列、字数重试、错误事件、缓冲头 |
| **课次数** | 存储与归一化（非法值收敛到 1-3）、更新保持原值、Prompt 单次/多次措辞自适应、导出标注 |

> 测试通过 `DATA_DIR` 使用独立临时目录与数据库，不会污染开发数据。

### 前端测试覆盖

| 模块 | 用例要点 |
|------|----------|
| `lib/utils` | 字数口径、日期格式化、相对时间、剪贴板回退 |
| `context/AuthContext` | **首帧即恢复登录态**（深链接回归）、脏数据容错、登出清理 |
| `api/client` | SSE 解析：分片边界、分隔符被切开、多事件同片、坏 JSON 容错、中断检测、AbortSignal |
| UI 组件 | Button / Badge / Field / Modal / ConfirmDialog / EmptyState / Toast |
| **登录页** | 登录调用、失败提示、注册两次密码不一致 / 密码过短拦截、切换模式清空错误 |
| **工作台** | 统计取自 `/followups/stats`（非列表长度）、学科去重、空状态、接口异常不白屏 |
| **学生管理** | 骨架屏、列表渲染、防抖搜索、新增/编辑弹窗预填、删除二次确认、失败 Toast |
| **回访历史** | 列表与字数着色、筛选带参并重置页码、分页边界禁用、详情、编辑校验、删除确认、复制 |
| **学生档案** | 时间线渲染、展开/收起、档案不存在兜底、导出弹窗（格式切换 + 日期区间 + 失败提示） |
| **课后回访** | 课次选择器（默认值、提示文案随次数变化、切回隐藏）、生成与保存均带 sessionCount |

### 端到端测试覆盖

| 场景 | 说明 |
|------|------|
| 登录/登出 | 正确凭据、错误提示、未登录跳转、登出清理 |
| **深链接回归** | 已登录时直接访问子页面不被重定向；刷新保持当前页 |
| **真流式生成** | 采样文本长度，断言分多段逐步出现（非一次性） |
| 复制 | 校验剪贴板内容与 Toast 反馈 |
| 保存归档 | 生成 → 保存 → 自动跳转学生档案并可见 |
| 编辑 | 历史页编辑弹窗改内容并生效 |
| 分页 | 造 25 条记录后翻页 |
| 导出 | 下载 Markdown / CSV 并校验文件内容 |

> E2E 通过 `e2e/mock-sensenova.cjs` 模拟 SenseNova（实现 OpenAI 流式协议），
> 在不消耗额度、不依赖外网的前提下跑通
> **SDK 解析 → 后端 SSE → 代理 → 浏览器渲染** 完整链路。
>
> 浏览器复用系统 Chrome（`channel: 'chrome'`），无需下载 Playwright 自带浏览器。

### 文案风格约束

除三段式结构与字数区间外，提示词还约束了：

| 约束 | 原因 |
|------|------|
| 适度使用 emoji（2-4 个） | 老师直接转发给家长，语气更温暖 |
| **禁止「图中」「如图所示」等指代图片的字眼** | 照片是给老师看的，**家长看不到**；需要传达的信息必须直接写成文字（"第 3 题漏乘了分子"而非"图中第 3 题"） |
| 使用亲切称呼而非全名 | 李一一 → 一一，更自然 |
| 小组课禁止出现任何学生姓名/昵称 | 一份文案要分别私发给多位家长 |

## 数据持久化

数据（数据库 + 上传图片 + JWT 密钥）挂在 **compose 同级的 `./data` 目录**，
方便查看与备份：

```
/vol1/1000/Docker/teaching-workbench/
├── docker-compose.yml
├── .env
└── data/                      ← 数据都在这里
    ├── teaching.db            ← SQLite（学生/回访/用户/分组/设置）
    ├── uploads/<uid>/*.jpg    ← 上传的图片
    └── .jwt_secret            ← 自动生成的 JWT 密钥
```

### ⚠️ 权限（最容易踩的坑）

后端镜像默认以 **UID 1001** 运行，而 NAS 上的目录通常属于 **1000**。
不匹配会因权限问题**无法写入数据**。两种解法（推荐第一种）：

```bash
# 方法一：在 .env 里把运行身份改成目录属主
ls -nd ./data            # 看第三列的数字 UID
# .env:
PUID=1000
PGID=1000

# 方法二：把目录属主改成 1001
sudo chown -R 1001:1001 ./data
```

### 备份与恢复

> ⚠️ SQLite 使用 **WAL 模式**，运行中直接打包可能出现
> `teaching.db` 与 `-wal` 不一致。**备份前先停掉后端**。

```bash
cd /vol1/1000/Docker/teaching-workbench

# 备份：先停后端让 WAL 落盘，再打包
docker compose stop backend
tar czf /vol1/1000/backup/workbench-$(date +%F).tar.gz -C ./data .
docker compose start backend

# 恢复
docker compose down
tar xzf /vol1/1000/backup/workbench-2026-10-09.tar.gz -C ./data
docker compose up -d
```

> 只停后端即可，前端不必停。恢复时会覆盖整个 `data/` 目录。

> 从旧版本升级：`deploy.sh` 会自动把旧的命名卷
> `teaching_workbench_db` 迁移到 `./data`，不会丢数据。

## 数据库迁移

项目使用 SQLite，通过 `CREATE TABLE IF NOT EXISTS` + **增量列检查**处理升级：

```
[DB] 迁移: followups.session_count 已添加 (默认 INTEGER NOT NULL DEFAULT 1)
```

新增列一律带 `DEFAULT`，因此**老数据无需手工干预**，已有记录会取默认值。
实测：用旧版表结构建立数据库并写入数据后启动新版，
列被自动补齐，老记录 `session_count` 为 1、`course_type` 为 `one_on_one`。

### 版本化迁移（`server/src/migrations/`）

跨版本的结构性变更（时区订正、表拆分、数据清洗）走版本化迁移，由 `runner.ts`
在 `initDatabase()` 里自动执行：

- **文件即迁移**：`YYYYMMDDHHMMSS_描述.ts`，按文件名升序应用，新迁移放进目录即生效；
- **版本记录**：`PRAGMA user_version` 存当前进度（注意它是 32 位整数，存的是**序号**而非时间戳——时间戳超 int32 会静默归零，这是踩过的坑）；
- **幂等**：每次启动只应用未执行的迁移，已应用的全部 skipped；
- **事务**：每个迁移的 `up()` + 版本写入在同一个事务里，失败即回滚；
- **回滚**：迁移可定义 `down()`，`migrateDown(序号)` 逆序回滚；数据清洗类迁移标记 `irreversible` 拒绝回滚。

迁移与 `schema_migrations` 留痕表并存：一次性数据订正（时区、目录去重）用留痕表
标记只跑一次，结构性变更用版本号管理。

## 移动端与效率优化

面向"下课立刻发微信给家长"这个核心场景做了几处针对性优化：

| 优化 | 解决的问题 |
|------|-----------|
| **草稿本地持久化** | 生成后要切到微信发送，手机浏览器可能丢弃标签页；回来时表单与未保存文案原样恢复（7 天过期） |
| **课堂表现快捷短语** | 手机上敲中文慢，常见描述一键插入（自动补顿号、去重、激活态高亮） |
| **系统分享** | 手机上直接拉起分享面板 → 微信，省掉"复制→切微信→找会话"，也避免贴错人 |
| **拍照直传** | `capture="environment"` 调起后置摄像头，不用"先拍照再选图"；触屏设备隐藏不适用的"拖拽/粘贴"提示 |
| **PWA** | 可添加到主屏幕，独立图标与窗口，切换 App 时更不容易被回收 |
| **跨设备实时同步** | 电脑写文字、手机传图，同一账号两端无需刷新即可联动（SSE） |
| **待回访视图** | 工作台列出「超过 N 天没回访」的学生（含从未回访），防止漏掉某个孩子 |
| **历史联想** | 课程主题从历史里联想；课堂表现短语从**自己的历史记录**里自动学习高频片段 |
| **保存后继续** | 一天补写多份时勾选「继续填下一个」，省掉跳转往返 |

## 图片上传与格式校验

图片类型**按文件内容（magic bytes）判定**，不信任客户端提供的 MIME：

- macOS 微信拖拽出的文件 `mimetype` 为空字符串 —— 按 MIME 白名单会被全部拒绝
- 反过来，伪造 `mimetype` 也很容易，只有文件内容骗不了人

因此流程是：先落临时文件 → 读文件头判定真实类型 → 按真实类型改名 → 非图片则删除并报错。
支持 JPG / PNG / WebP，单张上限 40MB。
### 暂存 → 提交：只保留已保存回访的图片

图片**不是传上去就永久落盘**的。AI 生成发生在保存之前、模型需要能读到图，所以采用两段式：

    上传      → uploads/_staging/<账户名>/xxx.png   ← 暂存区（供预览与 AI 读取）
    保存回访  → uploads/<账户名>/xxx.png           ← 提交到正式归档，记录存最终路径
    没保存    → 7 天后自动清理（与草稿保留期一致）
    表单点 X  → 立即删除该暂存文件

- 没保存的回访不会在正式归档留下任何文件
- 历史遗留的「孤儿文件」（无任何回访/草稿引用）也会被自动回收
- 启动时自动把旧版的 uploads/<数字ID>/ 目录迁移为账户名目录，
  并同步改写数据库里的引用路径（幂等）

### 目录命名：按账户名

    data/uploads/
    ├── je/                    ← 按登录账户名分目录，便于辨认与备份
    │   ├── 1791501663524-417599777.png
    │   └── ...
    └── _staging/              ← 暂存区（未保存的图，7 天自动清理）
        └── je/

> 图片鉴权同时校验数字 ID（历史路径）与账户名（新路径），归属不匹配一律 403；
> 注册时校验用户名字符集，防止路径穿越。

### 上传前压缩（重要）

手机照片（尤其 5000 万像素）动辄 20-40MB。**上传前会在浏览器里压缩**：

```
8000×6000 / 30MB  →  长边缩到 2048 / JPEG 0.85  →  约 500KB
```

为什么不直接传原图：

| 问题 | 说明 |
|------|------|
| 传得慢 | 手机弱网下 30MB 要几十秒 |
| 易失败 | 撞反向代理与模型平台的体积限制 |
| **毫无收益** | 服务端会把图转 Base64（再涨 33%）发给多模态模型，而**模型最终会缩到 1024-2048px 再理解** —— 传 30MB 与传 500KB，模型看到的一样 |

压缩失败（如 Chrome 解不开 HEIC、canvas 不可用、解码超时）一律**退回原文件**，
压缩只是优化，不该成为上传的阻碍。40MB 的上限是兜底，不鼓励依赖。

### 图片访问鉴权（多用户隔离）

`<img src>` 无法携带 `Authorization` 头，所以图片不能用 JWT 头鉴权。
若直接交给 `express.static`，任何拿到 URL 的人都能访问，而路径中的 `userId` 是可枚举的
—— **多用户部署下会互相看到对方的照片**。

因此改为：登录时下发 `httpOnly` 签名 cookie，图片路由同时校验
「签名有效」与「路径归属 == 令牌归属」，两者缺一不可；登出时收回 cookie。
签名与过期时间由 HMAC 保证，无需查库。

## 安全说明

| 措施 | 说明 |
|------|------|
| 密码哈希 | bcrypt (cost 10) 加盐存储 |
| 鉴权 | JWT Token，默认 7 天有效期 |
| 登录限流 | 同 IP 15 分钟内最多 20 次尝试，防暴力破解 |
| 越权防护 | 所有查询按 user_id 隔离；关联学生时校验归属 |
| 路径穿越防护 | 图片读取限定在上传目录内 |
| 上传校验 | 仅允许 JPG/PNG/WebP，单张最大 40MB（前端超过上限直接跳过并提示，不发起注定 413 的请求） |
| 密钥隔离 | API Key 只存在 `.env`，不进入镜像与仓库 |
| 生产提示 | 默认账号提示仅在开发环境显示 |

### JWT 密钥说明

`JWT_SECRET` 用于签发登录令牌。**一旦泄露，任何人都能伪造登录身份。**

本项目做了三层保护，不会退回源码中公开的默认值：

1. 后端启动时若未检测到 `JWT_SECRET`，会**自动生成 64 位强随机密钥**并持久化到 `data/.jwt_secret`（权限 600），重启与镜像更新后自动复用；
2. `deploy.sh` 会在部署前检查 `.env`，为空时自动生成并写入；
3. 若显式配置了 `JWT_SECRET`，则优先使用你的配置（便于备份迁移）。

> **所以：留空也能安全运行。** 若希望自行管理，执行 `openssl rand -hex 32` 生成后填入 `.env`。
>
> ⚠️ 无论哪种方式，首次部署后请立即修改 `DEFAULT_ADMIN_PASS`。
#### 令牌失效了怎么办

浏览器里出现 **「登录已过期，请重新登录」** 或 **「登录状态已失效，请重新登录」** 时：

| 提示 | 原因 | 处理 |
|---|---|---|
| 登录已过期 | 令牌超过有效期（`JWT_EXPIRES_IN`，默认 7 天） | 重新登录即可 |
| 登录状态已失效 | 签名校验不通过 —— 通常是 **`JWT_SECRET` 变了** | 重新登录；若反复发生，检查 `.env` 里的 `JWT_SECRET` 是否每次部署都被重新生成 |

前端收到 401 时会**自动清理本地登录态并跳回登录页**，不会让你停在原页面
反复看到「保存失败：认证令牌无效或已过期」这类无从下手的提示。

> ⚠️ 若你手动清空过 `.env`、或删过 `data/.jwt_secret`，所有已登录的设备
> 都会需要重新登录一次 —— 这是预期行为，不是故障。
> 想避免，就把 `JWT_SECRET`（`openssl rand -hex 32`）固定写进 `.env` 并妥善备份。

## AI 生成说明

### 输出格式

模型被要求严格输出三段，段标题使用中文方括号（**不用 Markdown 的 # 号**），
因为老师会直接复制这段内容发到微信给家长：

```
【课堂内容】
本节课围绕异分母分数加减法展开……

【学生收获】
小明本节课专注度较高……

【课后任务】
完成练习册第12页第1-8题……
```

prompt 中明确写入了"使用场景"——告知模型内容将被直接发给家长，
因此禁止 Markdown 标记、代码块、前后缀说明。

### 字数控制

要求总字数 150–500 字（不含标点与空格）。
若首轮不达标，会自动追加纠偏指令**重试一次**；仍不达标则返回更接近区间的一版，
前端给出提示并允许保存。

### 思考强度

通过 `SENSENOVA_REASONING_EFFORT` 调节（`none` / `low` / `medium` / `high` / `max`），默认 `low`：

| 取值 | 特点 |
|------|------|
| `none` | 最快最省，但对"三段结构 + 字数区间"的遵循度偏弱，易触发重试 |
| `low` | **默认**，速度与遵循度较平衡 |
| `medium` / `high` | 更稳，但更慢、更耗 token |

### 图片理解

图片以 Base64 Data URL 传入，prompt 要求模型**先观察再写**：
识别题目类型、作答情况、出错位置、书写规范程度、批改痕迹，
并在反馈中体现具体细节（如"第3题通分时漏乘分子"），而非笼统描述。

同时加入防幻觉约束：若图片与课程主题无关或无法辨识，以文字信息为准，不得编造。

## SenseNova API 说明

- Base URL: https://token.sensenova.cn/v1
- Model: sensenova-6.8-flash-lite
- 图片输入: 支持 Base64 Data URL
- 图片格式: JPG、PNG、WebP
- API Key 获取: https://platform.sensenova.cn
