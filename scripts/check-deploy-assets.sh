#!/bin/bash
# ============================================
# 部署资产静态守护（CI 与本地共用）
# ============================================
# 从 workflow 内联脚本提取而来：本地改了 Dockerfile / compose / 模板后，
# push 前先跑一遍，不用等 CI 红才知道。
#
# 覆盖的事故复盘：
# 1. Dockerfile 曾只 COPY dist/ 漏了 templates/ —— 测试全绿，只有线上
#    容器 ENOENT、Word 导出 500。
# 2. 容器默认时区 UTC 曾导致整库时间戳慢 8 小时。
# 3. .dockerignore 误排除模板 —— 构建照样成功，镜像里却没有文件。
# 4. shared/ 三处副本各自漂移（模板被单端改坏）。

set -euo pipefail

cd "$(dirname "$0")/.."

fail() { echo "::error::$1" >&2; exit 1; }

# ===== 1. Word 模板必须打进生产镜像 =====
# 两张表两套模板：按 observations.form_version 分流导出，缺哪个就是那条分支线上 500。
test -f server/templates/observation-template.docx \
  || fail "缺少 Word 模板文件 server/templates/observation-template.docx"
test -f server/templates/observation-template-v2.docx \
  || fail "缺少 Word 模板文件 server/templates/observation-template-v2.docx（新版听评课导出会 500）"

grep -q 'COPY --from=build /app/templates ./templates' server/Dockerfile \
  || fail "server/Dockerfile 未 COPY templates/ —— 生产镜像缺失 Word 模板，导出会 500"

for f in server/templates/*; do
  n="${f##*/}"
  case "$(cat server/.dockerignore 2>/dev/null || true)" in
    *"templates"*|*"$n"*)
      fail ".dockerignore 排除了 $n（生产镜像将缺失该文件）" ;;
  esac
done
echo "✅ 模板文件已纳入生产镜像"

# ===== 2. SQLite 时间戳必须是北京墙钟 =====
# 唯一例外是 timezone-migration.test.ts —— 它的用例就是在造 UTC 偏差数据。
BAD=$(grep -rn "datetime('now'" server/src --include='*.ts' \
      | grep -v '8 hours' \
      | grep -v 'tests/timezone-migration.test.ts' \
      | grep -vE '^[^:]+:[0-9]+:[[:space:]]*[*//]' || true)
if [ -n "$BAD" ]; then
  echo "::error::发现未带 +8 hours 的 SQLite 时间戳（容器默认 UTC，会慢 8 小时）："
  echo "$BAD"
  exit 1
fi
grep -q "TZ=Asia/Shanghai" server/Dockerfile \
  || fail "server/Dockerfile 缺 ENV TZ=Asia/Shanghai"
grep -q "TZ=Asia/Shanghai" docker-compose.yml \
  || fail "docker-compose.yml 缺 TZ=Asia/Shanghai"
echo "✅ 时区守护通过"

# ===== 3. compose 里声明的每个变量，示例 .env 必须齐全 =====
# 事故：.env.production.example 里写了三个没人消费的 GEMINI_PROXY_* 变量，
# 排查「gemini 一直 401」时被示例文件带偏。示例与实际消费面必须对得上。
MISSING=""
for v in $(grep -oE '\$\{[A-Z_]+' docker-compose.yml | cut -d'{' -f2 | sort -u); do
  grep -qE "^${v}(=|:)" .env.production.example || MISSING="$MISSING $v"
done
[ -z "$MISSING" ] || fail "docker-compose.yml 用到的变量在 .env.production.example 缺失:$MISSING"
echo "✅ .env.production.example 覆盖 compose 全部变量"

# ===== 3.5 微服务必须用预构建镜像，不能依赖部署机上的源码 =====
# 事故复盘：docker-compose.yml 里两个微服务写成 build: ./server/microservices/xxx，
# 但 NAS 上只放了 compose 文件、没有源码目录，compose 直接报
#   unable to prepare context: path ".../server/microservices/volunteer-info" not found
# 整个项目变成「构建失败，容器 0」，连本来健康的后端都被判成需要重建；
# 教学数据页从此长期 503「上游服务未运行（localhost:5931）」。
# 现在：默认文件只用 image（由 CI 推送 GHCR），源码构建走 docker-compose.build.yml 叠加。
for svc in teaching-data-service volunteer-info-service; do
  block=$(python3 - "$svc" <<'PY'
import sys, yaml
svc = sys.argv[1]
d = yaml.safe_load(open('docker-compose.yml'))['services'][svc]
print('|'.join([d.get('image', ''), 'build' if 'build' in d else 'image-only']))
PY
)
  img=${block%%|*}
  mode=${block##*|}
  case "$img" in
    ghcr.io/je668/teaching-workbench-*:*) ;;
    *) fail "docker-compose.yml 的 $svc 必须有 GHCR 镜像（部署机没有源码可 build），实际: ${img:-空}" ;;
  esac
  [ "$mode" = "image-only" ] \
    || fail "docker-compose.yml 的 $svc 仍带 build: —— 部署机会尝试从源码构建并整体失败；源码构建请用 docker-compose.build.yml"
done

# build 覆盖文件必须真的能提供两个上下文，且指向真实存在的目录
for ctx in server/microservices/teaching-data-tool server/microservices/volunteer-info; do
  [ -f "$ctx/Dockerfile" ] || fail "源码构建上下文缺 Dockerfile: $ctx/Dockerfile"
  grep -q "context: ./$ctx" docker-compose.build.yml \
    || fail "docker-compose.build.yml 未声明 build context ./$ctx"
done
echo "✅ 微服务走 GHCR 预构建镜像（部署机无需源码），源码构建由 build 覆盖文件提供"

# ===== 3.6 微服务健康探针必须能在 python:3.12-slim 里执行 =====
# python:3.12-slim 只有 ca-certificates/netbase/tzdata，没有 wget 也没有 curl。
# 用 wget 写探针 → 容器永远 unhealthy → backend 的 depends_on service_healthy
# 永远不满足 → 整个栈起不来，日志里只有一句 "wget: not found"。
if python3 - <<'PY'
import sys, yaml
# 主 compose 与两份独立片段都要查：片段被人单独拿去 up 时同样是坏的
files = [
    'docker-compose.yml',
    'server/microservices/teaching-data-tool/docker-compose.yml',
    'server/microservices/volunteer-info/docker-compose.yml',
]
bad = []
for f in files:
    for name, svc in (yaml.safe_load(open(f)) or {}).get('services', {}).items():
        if not name.endswith('-service'):
            continue
        test = (svc.get('healthcheck') or {}).get('test') or []
        joined = ' '.join(str(t) for t in test)
        if 'wget' in joined or 'curl' in joined:
            bad.append(f + ':' + name)
        if 'urllib' not in joined:
            bad.append(f + ':' + name + '(未用 python 探针)')
print(' '.join(bad))
sys.exit(1 if bad else 0)
PY
then :; else fail "微服务 healthcheck 用了镜像里不存在的 wget/curl，或没走 python urllib 探针"; fi
echo "✅ 微服务健康探针可在 slim 镜像内执行"

# 片段文件不能残留上游未集成版镜像（5930 + TOOL_PASSCODE，网络与鉴权都对不上）
# 只看 image: 行，注释里提到旧镜像名是允许的（文档要解释为什么不能用它）
if grep -hE '^\s*image:.*ghcr\.io/je668/teaching-data-tool' server/microservices/*/docker-compose.yml docker-compose.yml 2>/dev/null | grep -q .; then
  fail "compose 仍引用上游未集成镜像 ghcr.io/je668/teaching-data-tool（5930 + TOOL_PASSCODE），应为 teaching-workbench-teaching-data"
fi
echo "✅ compose 片段只引用 workbench 集成版镜像"

# ===== 3.7 微服务镜像必须由 CI 构建并推送 =====
# 发布链缺这一步时，compose 里写好的 image 在 GHCR 上根本不存在，
# 部署机 pull 直接 404 —— 症状与「微服务没启动」完全一样。
for svc in teaching-data volunteer-info; do
  grep -q "ghcr.io/je668/teaching-workbench-$svc:latest" .github/workflows/docker-publish.yml \
    || fail "docker-publish.yml 未构建/推送 workbench-$svc 镜像（compose 引用的镜像将不存在）"
done
grep -q 'microservice-container-smoke.sh' .github/workflows/docker-publish.yml \
  || fail "微服务镜像推送前未接入真实容器验收"
[ -x scripts/verify/microservice-container-smoke.sh ] \
  || fail "缺少可执行的 scripts/verify/microservice-container-smoke.sh"
grep -q 'teaching-data-service volunteer-info-service' deploy.sh \
  || fail "deploy.sh 的 pull 漏了两个微服务镜像（部署机拉不到新版，页面会 503）"
echo "✅ 微服务镜像发布链与部署拉取路径完整"

# ===== 4. package.json 必须声明 Node 版本下限，且与实际要求一致 =====
# 历史事故：engines 写 >=20，但 better-sqlite3@13 要求 >=22.12 —— Node 20 用户
# npm install 能装完，到 node-gyp 编译时才崩，报错与版本无关，极难排查。
# engines 没有 engine-strict 时只是警告，所以这里把下限本身也校验掉。
for f in server/package.json web/package.json; do
  grep -q '"engines"' "$f" || fail "$f 缺 engines 字段"
  grep -q '"node":' "$f" || fail "$f 的 engines 缺 node"
  # .nvmrc 与 engines 下限必须一致，避免「本地 nvm use 的版本跑不了」
  grep -qE '"node": *">=22\.12\.0 <27"' "$f" || fail "$f 的 node engines 应为 >=22.12.0 <27（下限是 better-sqlite3@13 / vitest@5 的实际要求，上限防 Node 27 未知变更）"
done
test -f .nvmrc || fail "缺 .nvmrc（nvm/fnm 用户应能一键切到受支持版本）"
echo "✅ engines 声明齐全（node >=22.12.0 <27）"

# ===== 5. shared 三处副本必须一致 =====
# 根目录 shared/ 是唯一事实源；CI 的 cp -r shared 会盖副本，本地副本漂移
# 意味着「本地测的和 CI 跑的不是同一份模板」。
# 遍历根目录全部文件（含 tsconfig.json），不再逐个点名——新增共享文件时门禁自动覆盖。
SHARED_COUNT=0
for f in shared/*; do
  [ -f "$f" ] || continue
  SHARED_COUNT=$((SHARED_COUNT + 1))
  rel=${f#shared/}
  diff -q "$f" "server/src/shared/$rel" \
    || fail "server/src/shared/$rel 与根目录 $f 不一致（根目录才是事实源，请同步后提交）"
  diff -q "$f" "web/src/shared/$rel" \
    || fail "web/src/shared/$rel 与根目录 $f 不一致（根目录才是事实源，请同步后提交）"
done
[ "$SHARED_COUNT" -ge 4 ] || fail "shared/ 下只有 $SHARED_COUNT 个文件，疑似误删共享文件"
echo "✅ shared 副本一致（$SHARED_COUNT 个文件）"

# ===== 6. nginx 静态校验 + 真实容器验收入口 =====
# 本脚本只做静态防回退；镜像发布前由 frontend-container-smoke.sh 真正启动容器验收。
BRACE_STATE=$(grep -vE '^\s*#' web/nginx.conf | awk '
  { for (i = 1; i <= length($0); i++) {
      c = substr($0, i, 1)
      if (c == "{") n++
      else if (c == "}") n--
      if (n < 0) { print "unbalanced"; exit }
    } }
  END { if (!done && n != 0) print "unbalanced"; else if (n == 0) print "balanced" }' | sort -u | tr '\n' ' ')
[ "$BRACE_STATE" = "balanced " ] || fail "web/nginx.conf 大括号不配对"
SEC_HEADERS_FILE=web/security-headers.conf
[ -f "$SEC_HEADERS_FILE" ] || fail "缺少 $SEC_HEADERS_FILE（nginx 安全头的唯一真源）"
grep -q 'include /etc/nginx/security-headers.conf;' web/nginx.conf \
  || fail "web/nginx.conf 未 include 安全头 snippet"
for h in X-Frame-Options X-Content-Type-Options Referrer-Policy Permissions-Policy Content-Security-Policy; do
  grep -q "add_header $h" "$SEC_HEADERS_FILE" || fail "安全头 $h 从 $SEC_HEADERS_FILE 丢失"
done
# CSP 必须是强制模式：Report-Only 只是观察，不拦截任何内联脚本执行
grep -q 'Content-Security-Policy-Report-Only' "$SEC_HEADERS_FILE" \
  && fail "CSP 退回了 Report-Only 模式"
# 安全头 snippet 必须被拷进前端镜像，否则 include 会在 nginx 启动时报 ENOENT
grep -q 'COPY security-headers.conf /etc/nginx/security-headers.conf' web/Dockerfile \
  || fail "web/Dockerfile 未把 security-headers.conf 拷进镜像"
grep -q 'listen 80 default_server;' web/nginx.conf   || fail "web/nginx.conf 未显式监听容器 80 端口"
grep -q 'location = /healthz' web/nginx.conf   || fail "web/nginx.conf 缺少独立前端健康端点 /healthz"
grep -q 'http://127.0.0.1:80/healthz' web/Dockerfile   || fail "web/Dockerfile 健康检查未使用容器内 IPv4 静态端点"
[ -x scripts/verify/frontend-container-smoke.sh ]   || fail "缺少可执行的 frontend-container-smoke.sh 运行时验收脚本"
grep -q 'frontend-container-smoke.sh' .github/workflows/docker-publish.yml   || fail "前端镜像推送前未接入真实容器运行时验收"
grep -q 'load: true' .github/workflows/docker-publish.yml   || fail "前端镜像未加载到本地做运行时验收"
echo "✅ nginx 静态配置与运行时验收入口检查通过"

echo "✅ 部署资产守护全部通过"
