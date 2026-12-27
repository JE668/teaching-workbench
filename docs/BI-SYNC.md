# 实时同步（BI 续科 / 续生 + Boss 个人业绩）

续科率、续生率、个人业绩统计三张表都不再只能靠手工导 Excel / 手工粘贴：

| 数据 | 来源 | 落表 | 看板位置 |
| --- | --- | --- | --- |
| 续科率（5 分钟）科次明细 | `bi.xiaojiaoyu100.com` `rptRenewSubjectDetailRtMon` | `renewal_subject_detail` | 续科率；**科次数按 (学生 ID, 科目) 去重**，同一学生同一科被 1对1 / 1对多 拆成多行的只算 1 个科次（明细行数另存为 `rawRows` 只做展示） |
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

页头「同步 BI」右侧的状态文字点开，面板有两个 tab：**账号登录**（默认）与 **粘贴 Cookie**（退路）。

### 账号登录（推荐）

1. 填晓教育的工号/手机号 + 密码（与「教学数据提取」同一套账号）；勾了「记住账号密码」就只在第一次填；
2. 服务端**分别起两条互不相通的登录通道**（两个独立 Cookie 罐、两个待验证会话）：
   - **BI / BOSS 通道**：密码用登录页里那把 2048 位 RSA 公钥按 PKCS#1 v1.5 加密 → `POST /v2/user/signin`（next 空）→
     跟 `/index/user/info` + `/v2/user/info` → `/oauth2/bi` 换 BI token、`/oauth2/boss` 换 Boss 的 `SPRING-SESSION-ID`；
   - **教学平台通道**：同样 `signin`，但 `next: '/oauth2/teaching'` → `GET /oauth2/teaching` 拿 code →
     `GET https://teaching.xiaojiaoyu100.com/tea_api/v1/oauth2/callback?code=` 拿 `access-token`，写进当前账号的教学平台会话；
3. 两边各发各的二次验证（见下）；**两边都通过后**才返回完整结果，自动各同步一次；密码只用于这一次换会话，日志里从不出现明文（见下方「记住密码」）。

**双二次验证**：实测 BI / BOSS 与教学平台各要过一次自己的二次验证，同一个 SSO 会话只过一次码并不能让两边都通过。
所以账号密码通过后，面板会出两张卡：**BI / BOSS** 与 **教学平台**，各自选通道、各自收码、各自填码：

- 每张卡可选 **企业微信验证码**（`POST /v2/oauth2/2step/wxMs` 发码 → `POST /v2/oauth2/2step/wxMsOAuth` 校验）或
  **短信**（`POST /v2/oauth2/2step/sms {phone}` 发码 → `POST /v2/oauth2/2step {code}` 校验）；
- 默认第一张按上次的偏好（没选过就企业微信），第二张尽量走另一条路（有手机号就短信），所以常常是一张企微、一张短信；
- 两张卡各有各的 60 秒发送冷却，互不影响；切通道不会重复发已发过的码，只改提示；
- **一张卡通过只解锁它自己的系统**：BI / BOSS 通过后先拿到 BI token 与 Boss 会话，教学平台仍是待验证；
  反过来教学平台通过也只会拿到它的 `access-token`；两张卡都通过才返回完成并开始同步；
- 验证码输错只标那一张卡，可以重试，另一张的结果不受影响；双二次验证面板不支持扫码，只用短信 / 企业微信验证码。

**会话要「立住」才算登录成功**：登录页跳转落点是 `/index/user/info`，浏览器就是在那一步把 SSO 会话补全的，
所以服务端在 `signin` 之后会跟一遍 `GET /index/user/info` + `GET /v2/user/info`（200 才算会话有效），
再去兑换授权码。另外 Cookie 罐按「名字 + Path」存、按请求路径带——SSO 会在不同 Path 上下发同名会话 cookie，
只留最后一份会带错。任一环节的结果都写进面板的「过程」一行（`/v2/user/info 401` 就是会话没立住）。

旧的单二次验证 `/sso/login`、`/sso/2step/*` 与扫码 `/sso/qr/*` 端点仍在（兼容旧客户端），双二次验证面板不再走这条路。
端点与请求体都是从登录页前端包（`72f65500` chunk）核出来的：

| 用途 | 调用 |
| --- | --- |
| 取用户名/绑定手机号 | `GET /v2/user/data` → `{data:{name,phone}}` |
| 取企业微信二维码 | `GET /v2/oauth2/2step/wx` → `{data:{qr_code_url\|qr_code\|qrcode...}}`（嵌套也认） |
| 轮询扫码状态 | `POST /v2/oauth2/2step/wxMs`（无 body）→ 确认时 `{success, redirect_uri}` |
| 短信发码 | `POST /v2/oauth2/2step/sms` body `{phone}` |
| 语音发码 | `POST /v2/oauth2/2step/tts`（无 body） |
| 短信验证 | `POST /v2/oauth2/2step` body `{code}` → `{success, redirect_uri}` |
| 企业微信验证码发码 | `POST /v2/oauth2/2step/wxMs`（无 body，无需先取二维码） |
| 企业微信验证码校验 | `POST /v2/oauth2/2step/wxMsOAuth` body `{code}`（默认通道） |

二维码过期/被拒时面板给「刷新二维码」，不用重输密码；取码被 401 打回说明 SSO 会话已失效，
服务端会顺手丢掉这次待验证会话，提示重新登录。

SSO 若要求过滑块（`should_pass_captcha`），账号直登这条路当时走不通，同样退到 Cookie。

### 记住密码

勾「记住账号密码」后，密码用 AES-256-GCM 加密存在本机 `sso_credential` 表里（`v1:iv:tag:data`），
密钥取 `SSO_VAULT_KEY`（64 位 hex 或 base64 的 32 字节），没配就在 `DATA_DIR/sso-vault.key` 生成一份 0600 的文件；
换机器或删了密钥就解不开，重新输一次即可。前端任何接口都只拿得到 `{account, hasPassword}`，密码本身不回传。

**存密码不等于免验证**：每次登录 BI / BOSS 与教学平台都要各过一次二次验证（企业微信验证码 / 短信），会话也会因为长时间不操作被强制退出；
存密码省掉的只是打字——会话过期后点「登录并同步」直接用存好的密码发 signin，两张卡的验证码随即发出（默认一张企微、一张短信）。
密码错到被滑块挡住时，服务端会把这个用户存的那份密码清掉（已经没用了，留着只会一直撞）。

### 粘贴 Cookie（退路）

**只贴 SSO 一条**：在 `login.xiaojiaoyu100.com` 任一请求头复制整行 Cookie，
服务端用同一套兑换链换出 BI + Boss 两边会话（`POST /api/renewal/sso/adopt`）。

**分别贴两边**（最老的路径，仍然保留）：

1. BI：登录 `bi.xiaojiaoyu100.com`，DevTools → Network → 任意 `/api/v2.0` 请求 → 复制整行 `Cookie`，
   保存后立刻探活（`/vodka/count`），返回当月科次数；
2. Boss：登录 `xhboss.xiaojiaoyu100.com`，打开「个人业绩统计」，复制任意 `/eduboss/*.do` 的
   `Cookie`；**必须含 `SPRING-SESSION-ID`**，否则只拿到 60 字节空壳 HTML。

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

**个性化现金流**：`cashflow.personalized` = 1对1 + 1对多，小班和其他不并进来。
它跟 `cashflow.total` 故意不等——在职老师（1对1 / 1对多）看到的是自己的钱，
班课那一小块归教学部口径。当前批次实测 319.21 万总额里 317.80 万是个性化（99.6%）。

**课时档**：`年级 × 剩余课时` 热力图固定五档——0-24 / 24-40 / 40-60 / 60-80 / 80 小时以上。
BI 的 `consume_stage_name` 是六档（0-12、12-24 分开），0-24 这档在展示层合并；
80 以上单独留一档，不并进 40+，那批是囤课最该先谈的人。
分桶一律按 `remaining_hours` 现算，不读导出的分段标签——合并同科多产品后标签会过期。
结论句只比 0-24 与 60 小时以上两端，中间两档不单独下结论（样本常常不到 5）。

**金额展示**：全站金额一个口径——`web/src/lib/money.ts` 的 `wan2()`，单位万元、保留 2 位小数；
一万以下回落成元（`yuanSmall()`），免得几百块的代签单印成 −0.03 万。
续费看板的 `money()` / `money2()` 都是它的别名，经营看板的营业收入、课消金额、签单人榜也用它。
业务按「分」记账，1 位小数会把千元级差额抹平，对账时看不出 0.68 万这种差，
同一笔钱在两个看板还会印成不同的数字（326 万 / 325.98 万）。百分比仍 1 位小数。

改精度只改 `lib/money.ts` 一处，不要在页面里另写 `(value / 10000).toFixed(1)`——
那样两页很快又会对不上。

**排课 / 课时 / 学校 / 本月辅导**：`biPlan.ts` 的 `runPlanSync` 用同一个 BI 会话一次拉四块：

| 数据 | 报表 | 落表 | 说明 |
| --- | --- | --- | --- |
| 三周排课 | `rptXhPlanCourseStudent` | `renewal_plan_course` | 上周 / 本周 / 下周，自然周（周一起，含已上完与未上），整窗覆盖写。产品列只返回「汇总」，拆不出 1对1/1对多，页面改按学管师分组 |
| 学生科目余额 | `rptOooStudentSubjectStatusDetail` | `renewal_plan_balance` | 只留 在读 / 停课 / 待开课 / 空 的科次，取当日余额（月初列按已过周数折算），快照日存 `YYYY-MM-DD` |
| 学生学校 | `rptXhOneRegisterStudent`（1对1&1对多学生数 → 在册学生数） | `renewal_student_register` | 取最新快照，只做展示 |
| 本月已辅导 | `rptXhPersonConsumeSubjectDetailMon`（个性化辅导科次） | `renewal_month_consume` | 已发生的课，逐行保留学生×科目×老师（老师是真值），页面按 老师/学管/科目 三分拆并可下钻 |

余额返回 0 行时**只保留上一版、不删**（BI 那个「HTTP 200 + 空 data」的坑不能把余额洗干净）；
排课三周合计 0 行才判同步失败。`fetchAll` 现在按多页循环：`rptOooStudentSubjectStatusDetail` 的
`total` 恒返回 0，只能靠「短页（< 5000 行）即到底」判结束，旧逻辑只拿第一页会丢掉后 3000 行。
`GET /api/operations/plan` 的 `remaining.source` 标出这次读到的是 `bi`（带 `snapshot` 快照日）/
`excel`（退回导出那版，数字停在导出日）/ `none`，页面角标据此显示，不让两份时点不同的数字长得一样。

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
| POST | `/api/renewal/sso/dual/login` | 账号密码登录，起 BI / BOSS 与教学平台两条独立二次验证（返回 `ticketId` + 两条 `lanes`） |
| POST | `/api/renewal/sso/dual/send` | 给某一条通道发码（`ticketId`、`system` = `bi_boss` / `teaching`、`method` = `sms` / `wx`） |
| POST | `/api/renewal/sso/dual/verify` | 校验某一条通道的验证码；一张通过只标那张卡，两边都通过才返回三侧会话 |
| POST | `/api/renewal/sso/login` | （旧）账号密码登录 + 单次二次验证，一次换出 BI + Boss + 教学平台会话 |
| POST | `/api/renewal/sso/2step/send` | （旧）发二次验证码（sms / wx） |
| POST | `/api/renewal/sso/2step/verify` | （旧）校验验证码，通过后继续换会话 |
| POST | `/api/renewal/sso/qr/start` | 取企业微信二维码内容（body `{twoStepId}`） |
| POST | `/api/renewal/sso/qr/poll` | 轮询扫码结果，确认时顺带换出两边会话 |
| GET | `/api/renewal/sso/credential` | 读已保存的账号（只回 account / hasPassword） |
| PUT | `/api/renewal/sso/credential` | 保存账号密码（加密存本机） |
| DELETE | `/api/renewal/sso/credential` | 清掉保存的账号密码 |
| POST | `/api/renewal/sso/adopt` | 用一条 SSO Cookie 换两边会话（免账号密码的退路） |

同步接口统一限流：10 分钟 12 次。

## 排查

- 页面上的同步入口只有一个「同步数据」：BI 与 Boss 共用同一套 SSO 登录，一次授权两边都换会话，
  所以状态条合并成 `同步于 12 分钟前 · 业绩 3 分钟前`。
- 状态显示「BI 授权已过期」/「业绩授权已过期」→ 重新用账号登录（或贴一条 SSO Cookie）。
- 账号登录报「用户不存在或密码不正确」→ 密码本身错，不是链路错：SSO 已正常收下加密后的口令。
- 账号登录报「SSO 没有下发 BI 授权码（/index/user/info/authenticate）」→ 这是半登录态被误判成失败，
  旧版本才有；现在会转成二次验证，照面板提示填验证码即可。
- 账号密码通过后看到两张验证码卡（BI / BOSS 与教学平台）→ 正常：两个系统是两套独立的二次验证，
  各自收码、各自填码，一张通过只标它「已通过」，两张都通过后才会自动换会话并同步。
- 账号登录报「服务端这次要求滑块验证」→ 该次登录被风控要求过滑块，走 Cookie 退路。
- 登录后报「两个系统的会话都没换出来」→ 面板现在会把现场一起打出来：
  `BI HTTP 302 → 目标地址`、`Boss HTTP …`、`SSO Cookie 名单`。常见三种：
  ①目标地址回到 `/index/user/` → SSO 那边的会话没立住（口令过但被风控降级）；
  ②目标地址回到 `/index/user/info/authenticate` → 还差二次验证；
  ③目标地址是 bi/boss 域但没带 `code=` → 授权关系没批下来，找管理员看应用授权。
  也可以直接 `GET /api/renewal/sso/trace` 看到同样一段（不需要重试一次登录）。
- Boss 换会话走两条回调（`/oauth2Callback?code=` 优先，旧 `/eduboss/UserController/loginCallBackNew.do` 兜底），
  两条都没下发 `SPRING-SESSION-ID` 才会判失败。
- 业绩探活只有 0 条 → 检查 Cookie 里有没有 `SPRING-SESSION-ID`。
- 状态是「上次同步失败」且 message 提到行数波动 → 先看上游该月数据是否被权限收缩，
  确认无误后用 `runBiSync(userId, { force: true })` / `runBossSync(userId, { statMonth, force: true })` 覆盖。
- 同步成功但续生率数字不动 → 检查该批次是否有 `renewal_student_detail` 行；
  没有就说明仍在读人工总表（见上表）。
- 同步成功但现金流数字不动 → 检查 `renewal_live_perf` 是否有该 report 的行；
  若同月既有 Excel 又有实时，注意实时口径通常比粘贴时刻更新（新签合同会进来）。

## 页头的三个时刻

页头并排三个胶囊，分别回答三件不同的事，不要再合成一句「更新于」：

| 胶囊 | 来源 | 含义 |
| --- | --- | --- |
| `Excel 批次 MM-DD HH:MM`（灰） | `renewal_report.uploaded_at` | 这批 Excel 的上传时刻；表里带的业绩与课时只到那一刻 |
| `更新于 MM-DD HH:MM`（绿） | 同上 | 没有任何实时同步比批次更新时用它，语义即「这就是最新」 |
| `BI 同步 MM-DD HH:MM`（蓝） | `renewal_bi_sync.fetched_at`（`status='succeeded'`） | 续生率 / 续科率明细最近一次实时拉取 |
| `业绩同步 MM-DD HH:MM`（紫） | `renewal_boss_sync.fetched_at`（`status='succeeded'`） | 现金流页的金额最近一次从 Boss 拉取 |

规则：Excel 胶囊只在**有实时来源比它新**时降级成灰底「Excel 批次」，否则仍是绿底「更新于」；
两条实时胶囊各自与批次时刻比较，比批次旧就降为灰底；只有 `status='succeeded'` 的行参与比较——
`auth_expired` 之类失败记录只用于同步面板提示，不冒充数据时刻。

## 看板骨架：视图、取数、导出

- **视图写进 URL**：`/renewal?view=funnel|subject|manager|followup|capacity`、`/operations?view=business|consumption|revenue`。
  分享链接与刷新都回到同一个 tab；参数写错或缺失时落回默认（续费 = 续生率、经营 = 经营总览）。
- **一个视图只拉自己需要的数**：续费的三个 BI tab（续生率 / 续科率 / 现金流）都在 `BiBoard` 里，
  共用一次 `analytics/bi` + `rate-students` + `subject-renewal` 三件套，切 tab 不重拉；
  旧 tab 的 `teacher-stats` / `group-compare` / `manager-perf` / `funnel` / `student-status` 五段只在真的要看那两块时才请求
  （`RenewalDashboard.tsx` 的 `sectionsForView()`），BI 三 tab 一律不拉，省掉每次约 54KB 的无用请求。
- **导出跟屏幕同源**：BI 三 tab 的「导出本页明细」在 `BiBoard` 里，行取的就是页面上那三个数组
  （学管明细 / 科次明细 / 学生明细）；页头的「导出当前视图」只在旧视图出现，避免拿 Excel 的 `manager-perf` 去导 BI 屏幕上的数。
- **失败给重试**：`BiBoard` 取数失败时写明原因并给「重试」，不用再去点页头刷新。
- **环比跟上一批比**：`analytics/bi` 顺带返回 `compare` —— 上一批（同用户、更早的 `stat_month`、优先同校区）用同一个
  `getBiOverview()` 重算一遍，三块 tab 各比自己的两三个数：续生率 / 续科率 / 达成率说**百分点**（+1.4 pt），
  人数 / 科次 / 合同 / 金额说**百分比**（+17.6%），上月为 0 时只写上月值不硬算增长率。
  没有更早的批次、当批没写统计月份、上一批是空批次时 `compare` 为 `null`，环比条整块不出现（不留「暂无环比」占位）。
  不复用 `/analytics/multi-period`：那条读的是 legacy grid 快照，和 BI 屏幕不是同一批表，两处各算一套就又对不上账了。
- **经营页切 tab 不再重复取数**：同一个批次的 `overview` 命中内存缓存；换批次时先显示
  「正在读取 YYYY-MM 的课时与业绩数据…」，旧批次的数据不会顶着新批次的标题出现。
- **两页互链**：页头各有一个入口跳对方（经营 ↔ 续费），省得回侧栏找。
- **图表口径**：
  - 产品结构环形图的图例与全站同精度（万元两位小数），不再直接印元；
  - 月度课时柱图里当月只有几天数据时，柱顶标「进行中」而不是 100.0% 执行率
    （未结算课时没进来，执行率会虚高）。
