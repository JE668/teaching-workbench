#!/usr/bin/env bash
#
# 本地微服务一键启停
#
#   npm run dev:services          # 启动 志愿填报(5932) + 教学数据(5931)
#   npm run dev:services:stop     # 停止两者
#   npm run dev:services -- status # 查看状态
#
# 两个 Flask 微服务跑在独立 venv（server/microservices/.venv），首次会自动创建并装依赖。
# 主后端（npm --prefix server run dev）与前端（npm --prefix web run dev）不依赖本脚本；
# 但「志愿填报」「教学数据」两个页面需要这些服务在线，否则页面会提示先运行本脚本。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="$ROOT/server/microservices/.venv"
VOL_DIR="$ROOT/server/microservices/volunteer-info"
TD_DIR="$ROOT/server/microservices/teaching-data-tool"
LOG_DIR="$ROOT/.service-logs"

VOL_PORT="${VOLUNTEER_PORT:-5932}"
TD_PORT="${TEACHING_DATA_PORT:-5931}"

VENV_PY="$VENV/bin/python"

port_listening() {
  lsof -tiTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

pid_on_port() {
  lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1
}

ensure_venv() {
  if [ -x "$VEVN_PY" ]; then
    return 0
  fi
  echo "[dev-services] 未找到 venv，创建中（首次需安装 pandas 等，约 1-3 分钟）..."
  mkdir -p "$(dirname "$VEVN")"
  python3 -m venv "$VEVN"
  "$VEVN/bin/pip" install --quiet --upgrade pip
  "$VEVN/bin/pip" install --quiet -r "$TD_DIR/requirements.txt"
  echo "[dev-services] venv 就绪：$VEVN"
}

start_one() {
  # $1=名称 $2=端口 $3=运行目录 $4=入口脚本 $5=健康检查路径
  local name="$1" port="$2" dir="$3" script="$4" health="$5"
  if port_listening "$port"; then
    echo "[dev-services] $name 已在 :$port 运行 (pid $(pid_on_port "$port"))，跳过"
    return 0
  fi
  mkdir -p "$LOG_DIR"
  echo "[dev-services] 启动 $name (:$port)..."
  ( cd "$dir" && PORT="$port" nohup "$VEVN_PY" "$script" >>"$LOG_DIR/$(basename "$dir").log" 2>&1 & echo $! > "$LOG_DIR/$(basename "$dir").pid" )
  # 轮询健康检查，最多 ~15s
  local i=0
  while [ "$i" -lt 30 ]; do
    if curl -fsS "http://127.0.0.1:$port$health" >/dev/null 2>&1; then
      echo "[dev-services] $name 就绪 :$port (pid $(cat "$LOG_DIR/$(basename "$dir").pid"))"
      return 0
    fi
    sleep 0.5
    i=$((i+1))
  done
  echo "[dev-services] 警告：$name 未在 15s 内通过健康检查，详见 $LOG_DIR/$(basename "$dir").log" >&2
  return 1
}

stop_one() {
  local name="$1" port="$2"
  local pid
  if pid="$(pid_on_port "$port")" && [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    echo "[dev-services] 已停止 $name (pid $pid)"
  else
    echo "[dev-services] $name 未在 :$port 运行，无需停止"
  fi
}

print_status() {
  for pair in "志愿填报:$VOL_PORT:/api/volunteer/health" "教学数据:$TD_PORT:/api/teaching-data/health"; do
    local name="${pair%%:*}"
    local rest="${pair#*:}"
    local port="${rest%%:*}"
    local health="${rest#*:}"
    if curl -fsS "http://127.0.0.1:$port$health" >/dev/null 2>&1; then
      echo "  ✔ $name  :$port  up (pid $(pid_on_port "$port"))"
    else
      echo "  ✘ $name  :$port  down"
    fi
  done
}

cmd="${1:-start}"
case "$cmd" in
  start)
    ensure_venv
    start_one "志愿填报" "$VOL_PORT" "$VOL_DIR" "app.py" "/api/volunteer/health" || true
    start_one "教学数据" "$TD_PORT" "$TD_DIR" "data_tool.py" "/api/teaching-data/health" || true
    echo "[dev-services] 当前状态："
    print_status
    ;;
  stop)
    stop_one "志愿填报" "$VOL_PORT"
    stop_one "教学数据" "$TD_PORT"
    ;;
  status)
    print_status
    ;;
  *)
    echo "用法: $0 [start|stop|status]" >&2
    exit 2
    ;;
esac
