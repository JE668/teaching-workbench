#!/bin/bash
# ============================================
# 1对1教学工作台 - NAS 部署脚本
# ============================================

set -euo pipefail

COMPOSE_FILE="docker-compose.yml"
BACKUP_DIR="${HOME}/backups/teaching-workbench"
ROLLBACK_FILE="${ROLLBACK_FILE:-/tmp/teaching-workbench-last-tag}"

# Compose 会读取 .env，但 shell 不会自动获得其中的 DATA_PATH。
# 显式解析并允许环境变量优先；无匹配必须兜底，不能让 pipefail 中止部署。
DEPLOY_DATA_PATH="${DATA_PATH:-}"
if [ -z "$DEPLOY_DATA_PATH" ]; then
  DEPLOY_DATA_PATH="$(grep -E '^DATA_PATH=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'" | tr -d ' \r' || true)"
fi
DEPLOY_DATA_PATH="${DEPLOY_DATA_PATH:-./data}"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

log() { echo -e "${GREEN}[INFO]${NC} $1"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

DO_BACKUP=true
DO_ROLLBACK=false
for arg in "$@"; do
  case $arg in
    --backup) DO_BACKUP=true ;;
    --no-backup) DO_BACKUP=false ;;
    --rollback) DO_ROLLBACK=true ;;
    *) error "未知参数: $arg" ;;
  esac
done

# ===== 部署前检查关键密钥 =====
ensure_env_secrets() {
  if [ ! -f .env ]; then
    warn "未找到 .env，请先执行: cp .env.production.example .env"
    return 0
  fi

  # JWT_SECRET 为空时自动生成，避免退回源码中公开的默认密钥
  if ! grep -qE '^JWT_SECRET=.+' .env; then
    NEW_SECRET=$(openssl rand -hex 32)

    if grep -qE '^JWT_SECRET=' .env; then
      # 已有该行但值为空 -> 就地替换
      if sed --version >/dev/null 2>&1; then
        sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${NEW_SECRET}|" .env
      else
        sed -i '' "s|^JWT_SECRET=.*|JWT_SECRET=${NEW_SECRET}|" .env
      fi
      log "已自动生成 JWT_SECRET 并写入 .env"
    else
      # 完全没有该行 -> 必须追加。
      # 原来直接 sed 会"匹配不到就不替换"却仍报成功，
      # 导致每次部署重复生成、密钥从未落盘。
      printf '
# 自动生成的 JWT 签名密钥（请勿泄露；丢失会导致所有登录失效）
JWT_SECRET=%s
' "$NEW_SECRET" >> .env
      log "已在 .env 中新增 JWT_SECRET（自动生成）"
    fi
  fi

  if ! grep -qE '^SENSENOVA_API_KEY=.+' .env; then
    warn "SENSENOVA_API_KEY 尚未配置，AI 生成功能将不可用"
  fi

  if grep -qE '^DEFAULT_ADMIN_PASS=(123456|password|your-strong-password-here| CHANGE_ME.*)?$' .env; then
    warn "默认管理员密码仍是弱口令/示例占位值，必须修改 DEFAULT_ADMIN_PASS"
  fi
}
ensure_env_secrets

diagnose_frontend() {
  local container_id
  container_id=$(docker compose -f "$COMPOSE_FILE" ps -q frontend 2>/dev/null || true)
  if [ -n "$container_id" ]; then
    docker inspect "$container_id" --format \
      'ref={{.Config.Image}} id={{.Image}} entrypoint={{json .Config.Entrypoint}} cmd={{json .Config.Cmd}} ports={{json .NetworkSettings.Ports}} mounts={{json .Mounts}} health={{json .State.Health}}' || true
  fi
  docker compose -f "$COMPOSE_FILE" exec -T frontend nginx -t || true
  docker compose -f "$COMPOSE_FILE" exec -T frontend netstat -lnt || true
  docker compose -f "$COMPOSE_FILE" logs --tail=100 frontend || true
}

frontend_runtime_error() {
  warn "$1"
  diagnose_frontend
  exit 1
}

wait_for_frontend() {
  local attempt
  log "等待前端 nginx 配置、80 监听与容器内健康探针就绪..."
  # compose up 返回不代表 nginx 已完成启动；有界重试避免启动竞态造成假失败。
  for attempt in $(seq 1 15); do
    if docker compose -f "$COMPOSE_FILE" exec -T frontend nginx -t >/dev/null 2>&1 \
      && docker compose -f "$COMPOSE_FILE" exec -T frontend netstat -lnt 2>/dev/null \
        | awk '$4 ~ /:80$/ { found=1 } END { exit !found }' \
      && docker compose -f "$COMPOSE_FILE" exec -T frontend \
        wget --quiet --tries=1 -T 3 --spider http://127.0.0.1:80/healthz >/dev/null 2>&1; then
      log "前端容器运行时检查通过（第 ${attempt} 次探测）"
      return 0
    fi
    sleep 2
  done
  frontend_runtime_error "前端 nginx 配置、80 监听或容器内健康探针在 30 秒内未就绪"
}

verify_deployment() {
  local completion_label="$1"
  local frontend_address frontend_port frontend_health_url health_url
  wait_for_frontend

  # 从实际运行容器取得 Compose 已规范化的映射端口，避免自行解析引号/注释时误判。
  frontend_address=$(docker compose -f "$COMPOSE_FILE" port frontend 80 2>/dev/null | head -1 | tr -d ' \r' || true)
  frontend_port="${frontend_address##*:}"
  case "$frontend_port" in
    '' | *[!0-9]*) frontend_runtime_error "无法从 docker compose port frontend 80 取得有效端口（${frontend_address:-empty}）" ;;
  esac

  log "等待宿主机端口上的前端与后端健康检查..."
  # /healthz 验证前端静态服务；/health 经 nginx 反代验证后端，二者必须同时通过。
  frontend_health_url="http://127.0.0.1:${frontend_port}/healthz"
  health_url="http://127.0.0.1:${frontend_port}/health"
  for attempt in $(seq 1 10); do
    if curl -sf --connect-timeout 2 --max-time 3 "$frontend_health_url" > /dev/null 2>&1 \
      && curl -sf --connect-timeout 2 --max-time 3 "$health_url" > /dev/null 2>&1; then
      log "前后端服务已启动并健康 ($frontend_health_url, $health_url)"
      break
    fi
    if [ "$attempt" -eq 10 ]; then
      frontend_runtime_error "前后端健康检查超时 ($frontend_health_url, $health_url)"
    fi
    sleep 2
  done

  log "========== ${completion_label}状态 =========="
  docker compose -f "$COMPOSE_FILE" ps
  log "本地访问: http://127.0.0.1:${frontend_port}"
  log "========== ${completion_label}完成 =========="
}

if [ "$DO_ROLLBACK" = true ]; then
  if [ -f "$ROLLBACK_FILE" ]; then
    LAST_TAG=$(cat "$ROLLBACK_FILE")
    # 老版本脚本记录的是完整镜像名（ghcr.io/...:latest），塞回 compose 的
    # ${TAG} 会展开成嵌套的非法引用，且 latest 回滚等于没回滚。校验格式，
    # 旧格式的存量记录直接拒绝并提示手动回滚，别让它悄悄拉起一个错误引用。
    case "$LAST_TAG" in
      latest | ghcr.io* | *[!A-Za-z0-9._-]*)
        error "上次部署记录格式不对（$LAST_TAG）——latest/完整镜像名无法回滚。请手动执行: TAG=<git-sha> docker compose up -d（CI 给镜像同时打了 SHA 标签，可看后端 /health 的 build 字段或 gh run list 查历史提交号）"
        ;;
    esac
    log "回滚到版本: $LAST_TAG"
    # 四个服务全部是预构建镜像（微服务也从 GHCR 拉），回滚要一起换回旧 SHA
    TAG="$LAST_TAG" docker compose -f "$COMPOSE_FILE" pull backend frontend \
      teaching-data-service volunteer-info-service \
      || error "回滚镜像拉取失败（TAG=$LAST_TAG）——确认该 SHA 的四个镜像都在 GHCR 上，且 NAS 已登录或镜像为 public"
    TAG="$LAST_TAG" docker compose -f "$COMPOSE_FILE" up -d --remove-orphans
    verify_deployment "回滚"
  else
    error "未找到上次部署记录"
  fi
  exit 0
fi

# ===== 记录当前运行版本，供 --rollback 使用 =====
# 首选 BUILD_SHA：CI 给镜像同时打 latest + git SHA 双标签，后端镜像把提交号
# 烤进了环境变量（/health 的 build 字段就是它）。记「可用的 SHA」才能真回滚。
# 旧脚本这里有两个坑：--format 写成了 '${{.Image}}'（非法模板，命令报错被吞，
# 回滚记录其实从未落盘）；就算成功，记的也是完整镜像名或 latest ——
# 前者塞回 compose 的 ${TAG} 会变成嵌套的坏引用，后者等于没回滚。
record_current_version() {
  local sha
  sha=$(docker compose -f "$COMPOSE_FILE" exec -T backend printenv BUILD_SHA 2>/dev/null | tr -d ' \r' || true)
  case "$sha" in
    '' | dev) ;; # 老镜像/本地构建没有 SHA，走下面的镜像标签兜底
    *)
      echo "$sha" > "$ROLLBACK_FILE"
      log "已记录当前版本（BUILD_SHA）: $sha"
      return 0
      ;;
  esac

  local tag
  tag=$(docker compose -f "$COMPOSE_FILE" ps --format '{{.Image}}' backend 2>/dev/null | head -1 | awk -F: '{print $NF}' || true)
  case "$tag" in
    '' | latest | *[!A-Za-z0-9._-]*)
      warn "无法记录可回滚版本（容器未运行或跑的是 :latest 且镜像无 BUILD_SHA）；本次部署后 --rollback 可能不可用"
      ;;
    *)
      echo "$tag" > "$ROLLBACK_FILE"
      log "已记录当前版本（镜像标签）: $tag"
      ;;
  esac
}
record_current_version

if [ "$DO_BACKUP" = true ]; then
  log "部署前备份数据..."
  BACKUP_DIR="$BACKUP_DIR" ./backup.sh
else
  log "已用 --no-backup 跳过部署前备份"
fi

log "拉取 backend/frontend 与两个微服务镜像（由 Compose 统一解析 TAG 与 .env）..."
# 不再自行 grep TAG 后 docker pull：pull 与 up 必须共享 Compose 的环境展开。
# 微服务必须一起 pull：它们不再是 build 服务，漏拉会让 up 拿旧镜像/不存在镜像，
# 表现为教学数据页 503「上游服务未运行」。
docker compose -f "$COMPOSE_FILE" pull backend frontend \
  teaching-data-service volunteer-info-service \
  || error "镜像拉取失败。两个微服务镜像是 CI 推到 GHCR 的 teaching-workbench-teaching-data / -volunteer-info；若 404/unauthorized：先在 main 跑一次 Build & Publish Docker Images，再把 GHCR 上这两个包（新包默认 private）设为 public，或在 NAS 上 docker login ghcr.io"

# ====== 老版本数据迁移（命名卷 → 目录）======
# 早期版本用 Docker 命名卷 teaching_workbench_db 存数据。
# 改成目录挂载后，若不迁移，用户会以为"数据全没了"。
migrate_legacy_volume() {
  local data_path="$DEPLOY_DATA_PATH"

  # 只在老卷存在、且新目录还没有数据库时才迁移
  if ! docker volume inspect teaching_workbench_db >/dev/null 2>&1; then
    return 0
  fi
  if [ -f "$data_path/teaching.db" ]; then
    return 0
  fi

  log "检测到旧版命名卷，正在把数据迁移到 $data_path ..."
  mkdir -p "$data_path"

  docker run --rm \
    -v teaching_workbench_db:/from \
    -v "$(cd "$data_path" && pwd)":/to \
    alpine sh -c "cd /from && cp -a . /to/" >/dev/null 2>&1 || {
      warn "自动迁移失败，请手动执行："
      warn "  docker run --rm -v teaching_workbench_db:/from -v \$(pwd)/data:/to alpine sh -c 'cd /from && cp -a . /to/'"
      return 0
    }

  log "数据已迁移（旧卷仍保留，确认无误后可执行 docker volume rm teaching_workbench_db 清理）"
}

migrate_legacy_volume

# 绑定挂载目录不存在时 Docker 会以 root 创建，容器内非 root 用户写库 EACCES。
# 部署前显式建好并提示属主（属主不对时 Docker Desktop/根less 环境通常可写，本地 root 环境需 chown）。
mkdir -p "$DEPLOY_DATA_PATH/uploads"
log "更新服务（保留未变化容器，避免全栈 down 带来额外停机）..."
# up 会按新镜像/配置重建需要更新的服务；不要先 down 整个栈，
# 否则前端镜像异常时连本来健康的后端也会被主动停掉。
docker compose -f "$COMPOSE_FILE" up -d --remove-orphans

verify_deployment "部署"
