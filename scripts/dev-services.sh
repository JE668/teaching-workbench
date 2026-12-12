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

# JWT_SECRET 必须与主后端一致，否则教学数据的 /fetch、/download 会被微服务判为「服务配置错误」并回 500。
# 主后端未设置该变量时会自动生成并落到 <DATA_DIR>/.jwt_secret，这里按同一优先级解析：
#   $JWT_SECRET（.env 或 shell）> ${DATA_DIR:-~/.teaching-workbench/data}/.jwt_secret（老版本的 server/data 也会找）
resolve_jwt_secret() {
  if [ -n "${JWT_SECRET:-}" ]; then
    printf '%s' "$JWT_SECRET"
    return 0
  fi
  local env_file="$ROOT/.env"
  if [ -f "$env_file" ]; then
    local from_env
    from_env="$(grep -E '^JWT_SECRET=' "$env_file" | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")"
    if [ -n "$from_env" ]; then
      printf '%s' "$from_env"
      return 0
    fi
  fi
  # 主后端未配置 DATA_DIR 时，本地 checkout 落在 ~/.teaching-workbench/data，
  # 老版本（以及容器）落在 <appRoot>/data。两个都找一遍，否则升级后会表现成「一直提示登录已失效」。
  local candidates=()
  if [ -n "${DATA_DIR:-}" ]; then
    candidates+=("$DATA_DIR")
  fi
  candidates+=("${HOME}/.teaching-workbench/data" "$ROOT/server/data")
  local data_dir
  for data_dir in "${candidates[@]}"; do
    if [ -f "$data_dir/.jwt_secret" ]; then
      tr -d '\n' < "$data_dir/.jwt_secret"
      return 0
    fi
  done
  echo "[dev-services] 警告：未找到 JWT_SECRET，也没有 ${candidates[*]} 下的 .jwt_secret；教学数据的抓取/下载会返回 500，请先启动一次主后端以生成密钥。" >&2
  return 0
}

port_listening() {
  lsof -tiTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

pid_on_port() {
  lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1
}

ensure_venv() {
  if [ -x "$VENV_PY" ]; then
    return 0
  fi
  echo "[dev-services] 未找到 venv，创建中（首次需安装 pandas 等，约 1-3 分钟）..."
  mkdir -p "$(dirname "$VENV")"
  python3 -m venv "$VENV"
  # 两个微服务的依赖取并集：之前只装了教学数据的 requirements，
  # 志愿填报要的 gunicorn / 志愿侧依赖缺失时它照样起（app.run），
  # 但换 gunicorn 或多装依赖的那天会一头雾水。
  "$VENV/bin/pip" install --quiet --upgrade pip
  "$VENV/bin/pip" install --quiet -r "$TD_DIR/requirements.txt"
  if [ -f "$VOL_DIR/requirements.txt" ]; then
    "$VENV/bin/pip" install --quiet -r "$VOL_DIR/requirements.txt"
  fi
  echo "[dev-services] venv 就绪：$VENV"
}

start_one() {
  # $1=名称 $2=端口 $3=运行目录 $4=入口脚本 $5=健康检查路径
  local name="$1" port="$2" dir="$3" script="$4" health="$5"
  if port_listening "$port"; then
    # JWT_SECRET 是启动时读进进程的，密钥变了（比如主后端换了工作目录）旧进程会一直判「登录已失效」，
    # 这里顺手比对一次，不一致就重启，别让人对着一个永远 401 的服务查半天。
    echo "[dev-services] $name 已在 :$port 运行 (pid $(pid_on_port "$port"))，跳过"
    return 0
  fi
  mkdir -p "$LOG_DIR"
  echo "[dev-services] 启动 $name (:$port)..."
  ( cd "$dir" && PORT="$port" JWT_SECRET="$JWT_FOR_SERVICE" nohup "$VENV_PY" "$script" >>"$LOG_DIR/$(basename "$dir").log" 2>&1 & echo $! > "$LOG_DIR/$(basename "$dir").pid" )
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
    JWT_FOR_SERVICE="$(resolve_jwt_secret)"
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
