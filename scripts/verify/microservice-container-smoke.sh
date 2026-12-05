#!/usr/bin/env bash
# 构建后、推送前运行两个微服务的真实容器验收。
#
# 背景：docker-compose.yml 里微服务改成预构建镜像后，镜像一旦缺文件
# （templates/static/data、依赖装错），部署机上只会表现为教学数据页 503 或志愿页空表，
# 与「服务没启动」长得一模一样。这里在推送前先真起容器，用与 compose healthcheck
# 完全相同的探针命令等就绪，再逐个打关键接口验证返回体。
#
# 用法: bash scripts/verify/microservice-container-smoke.sh <teaching-data-image> <volunteer-image>
set -euo pipefail

TD_IMAGE="${1:-}"
VI_IMAGE="${2:-}"
if [ -z "$TD_IMAGE" ] || [ -z "$VI_IMAGE" ]; then
  echo "用法: bash scripts/verify/microservice-container-smoke.sh <teaching-data-image> <volunteer-image>" >&2
  exit 64
fi
command -v docker >/dev/null 2>&1 || { echo "需要 Docker 才能执行容器运行时验收" >&2; exit 69; }

TD_NAME="${TD_SMOKE_NAME:-tw-td-smoke-$$}"
VI_NAME="${VI_SMOKE_NAME:-tw-vi-smoke-$$}"
TD_ID=""
VI_ID=""
DATA_DIR="$(mktemp -d)"
TD_CREATED=false
VI_CREATED=false

cleanup() {
  status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    echo "微服务容器验收失败，保留诊断信息后清理本次容器" >&2
    for id in "$TD_ID" "$VI_ID"; do
      [ -n "$id" ] || continue
      if docker inspect "$id" >/dev/null 2>&1; then
        docker inspect "$id" --format \
          'image={{.Config.Image}} cmd={{json .Config.Cmd}} env={{json .Config.Env}} health={{json .State.Health}}' >&2 || true
        docker logs --tail=100 "$id" >&2 || true
      fi
    done
  fi
  if [ "$TD_CREATED" = true ]; then docker rm -f "$TD_ID" >/dev/null 2>&1 || true; fi
  if [ "$VI_CREATED" = true ]; then docker rm -f "$VI_ID" >/dev/null 2>&1 || true; fi
  rm -rf "$DATA_DIR"
  exit "$status"
}
trap cleanup EXIT

for name in "$TD_NAME" "$VI_NAME"; do
  if docker inspect "$name" >/dev/null 2>&1; then
    echo "Smoke 容器名已存在，拒绝覆盖或清理已有容器: $name" >&2
    exit 73
  fi
done

# 与 docker-compose.yml 里 healthcheck 完全同源的探针：python:3.12-slim 没有 wget/curl，
# 只能用镜像自带的解释器。这条命令一旦和 compose 漂移，部署机就会一直 unhealthy。
TD_PROBE="import urllib.request;urllib.request.urlopen('http://127.0.0.1:5931/api/teaching-data/health', timeout=3)"
VI_PROBE="import urllib.request;urllib.request.urlopen('http://127.0.0.1:5932/api/volunteer/health', timeout=3)"

# 与 compose 一致的运行参数：非 root、时区、HOME 可写（pandas/openpyxl 需要临时目录）
# 与 compose 一致：不挂 /app/data（抓取结果只在进程内存里，挂宿主目录没有收益）
TD_ID="$(docker run --detach --name "$TD_NAME" \
  --user 1001:1001 \
  --env TZ=Asia/Shanghai \
  --env HOME=/tmp \
  --env PORT=5931 \
  --env HOST=0.0.0.0 \
  --env JWT_SECRET=smoke-secret \
  "$TD_IMAGE")"
TD_CREATED=true

# 志愿填报不挂 /app/data：它的 JSON 就在镜像 /app/data 下（src/repository.py 读
# dirname(__file__)/../data）。宿主目录一盖上来，schools/plans/scores 全变空数组，
# health 却依旧 healthy —— 页面空白还查不出原因。
VI_ID="$(docker run --detach --name "$VI_NAME" \
  --user 1001:1001 \
  --env TZ=Asia/Shanghai \
  --env HOME=/tmp \
  --env PORT=5932 \
  --env HOST=0.0.0.0 \
  "$VI_IMAGE")"
VI_CREATED=true

# 用 compose 的同一条探针命令轮询，等价于 Docker healthcheck 的判定
wait_probe() { # id probe label
  local id="$1" probe="$2" label="$3"
  for _ in {1..30}; do
    if [ "$(docker inspect "$id" --format '{{.State.Running}}')" != "true" ]; then
      echo "${label} 容器已退出" >&2
      return 1
    fi
    if docker exec "$id" python -c "$probe" >/dev/null 2>&1; then
      echo "  ✓ ${label} 探针就绪（compose 同款命令）"
      return 0
    fi
    sleep 2
  done
  echo "${label} 探针 60 秒内未就绪" >&2
  return 1
}

# 容器内探一个 URL 并要求返回体包含期望子串（用 python，镜像里没有 curl）
assert_body() { # id url expect label
  local id="$1" url="$2" expect="$3" label="$4" body
  body="$(docker exec "$id" python -c "import urllib.request;print(urllib.request.urlopen('$url', timeout=5).read().decode('utf-8','replace'))")"
  case "$body" in
    *"${expect}"*) echo "  ✓ ${label}" ;;
    *)
      echo "✗ ${label}：期望返回体包含 ${expect}，实际 ${body:0:300}" >&2
      return 1
      ;;
  esac
}

echo "▶ 教学数据微服务：$TD_IMAGE"
wait_probe "$TD_ID" "$TD_PROBE" "teaching-data"
assert_body "$TD_ID" "http://127.0.0.1:5931/api/teaching-data/health" '"healthy"' "health 端点"
assert_body "$TD_ID" "http://127.0.0.1:5931/api/teaching-data/config" '"campus"' "config 端点（默认校区）"
# 调试页与静态资源在镜像里：漏 COPY templates/static 时这里 500，而 health 依旧 healthy
assert_body "$TD_ID" "http://127.0.0.1:5931/api/teaching-data/" '教学数据' "调试页模板渲染"
assert_body "$TD_ID" "http://127.0.0.1:5931/api/teaching-data/static/app.js" 'function' "静态资源 app.js"

echo "▶ 志愿填报微服务：$VI_IMAGE"
wait_probe "$VI_ID" "$VI_PROBE" "volunteer-info"
assert_body "$VI_ID" "http://127.0.0.1:5932/api/volunteer/health" '"healthy"' "health 端点"
# data/ 下的 JSON 没打进镜像时接口仍 200 但返回 [] —— 必须断言有内容
assert_body "$VI_ID" "http://127.0.0.1:5932/api/volunteer/schools" 'school_id' "学校清单（data/ 已打包）"
assert_body "$VI_ID" "http://127.0.0.1:5932/api/volunteer/plans?year=2026" 'plan_id' "招生计划 2026"
assert_body "$VI_ID" "http://127.0.0.1:5932/api/volunteer/scores?year=2026&type=A" 'school_id' "分数线 2026 A 类"

# 端口监听：仅凭进程存在会误判（app.run 失败也可能留住容器）
for pair in "$TD_ID:5931" "$VI_ID:5932"; do
  id="${pair%%:*}"; port="${pair##*:}"
  docker exec "$id" python -c "import socket,sys;s=socket.socket();s.settimeout(3);sys.exit(0 if s.connect_ex(('127.0.0.1',$port))==0 else 1)" \
    || { echo "容器内 $port 端口未监听" >&2; exit 1; }
  echo "  ✓ 容器内 $port 端口监听"
done

echo "✅ 微服务镜像验收通过：非 root 运行、compose 同款探针就绪、关键接口返回体正确、端口监听"
