# ========== Stage 1: Build ==========
FROM node:26-bookworm-slim AS build
WORKDIR /app

# 安装系统依赖（better-sqlite3 原生模块需要）
RUN apt-get update && apt-get install -y --no-install-recommends     python3     make     g++     && rm -rf /var/lib/apt/lists/*

# 安装所有依赖（含 devDependencies 用于编译）
COPY package*.json ./
RUN npm ci

# 复制源码并编译 TypeScript
COPY . .
# shared 模块由 CI 预拷贝（docker-publish.yml 在构建前 cp -r shared server/src/shared）；
# 本地构建依赖仓库里已跟踪的 server/src/shared 副本。此前的 `cp -r ../shared || true` 
# 在 build context=server 下永远失败，是掩盖配置漂移的死代码，已删。
RUN npm run build

# 移除 devDependencies，但保留 build 阶段编译出的 better-sqlite3.node，
# 供生产阶段直接复用 —— 生产阶段没有 Python/make/g++，无法二次编译。
RUN npm prune --omit=dev

# ========== Stage 2: Production ==========
FROM node:26-bookworm-slim AS production
WORKDIR /app

# 安装系统依赖（运行时必需）
# tzdata 不能省：SQLite 的 datetime('now',...) 依赖容器时区，
# 不设 TZ 时容器默认是 UTC，所有时间戳会比北京时间慢 8 小时。
# 代码里已改用显式 '+8 hours' 兜底，这里设 TZ 是双保险。
# ca-certificates 不能省：kdocs-cli 的下载走 https，slim 基础镜像里没有 CA 根证书，
# 缺它时 wget 直接以 exit code 5（SSL verification failure）失败。
RUN apt-get update && apt-get install -y --no-install-recommends     wget tzdata ca-certificates     && update-ca-certificates     && ln -snf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime     && echo 'Asia/Shanghai' > /etc/timezone     && rm -rf /var/lib/apt/lists/*

ENV TZ=Asia/Shanghai

# 构建时传入的 git 提交号（见 .github/workflows 的 build-args）。
# 镜像里带上它，线上出问题时 `docker exec <容器> printenv BUILD_SHA` 就能对上代码版本，
# 不用再猜「我到底部署的是哪一版」——本地跑没有这个变量，返回 dev。
ARG BUILD_SHA=dev
ENV BUILD_SHA=${BUILD_SHA}

# 创建非 root 用户
RUN addgroup --system --gid 1001 nodejs     && adduser --system --uid 1001 nodejs

# 仅安装生产依赖
# 直接复用 build 阶段已编译好的依赖，而不是在这里重新 npm ci：
# better-sqlite3@13 已移除 prebuild-install，始终源码编译，
# 而本阶段只有 wget、没有 Python/make/g++，重新安装必然失败。
COPY --from=build /app/node_modules ./node_modules
# 复制编译产物
COPY --from=build /app/dist ./dist
# 听评课 Word 导出依赖的模板。必须在 dist 之外单独 COPY ——
# 漏掉这一步生产环境会 ENOENT，Word 导出直接 500，而本地测试全绿。
COPY --from=build /app/templates ./templates
# 内置课程目录（随镜像发版的机构级参考数据），启动时由 seedBuiltInCatalog 灌库。
# 同样必须在 dist 之外单独 COPY，路径口径见 seed/builtinCatalog.ts 的 seedDir()。
COPY --from=build /app/seed ./seed
# OCR 语言数据。必须随镜像分发：生产环境不联网，TESSDATA_PREFIX 缺语言包时
# worker 创建失败被 catch 吞掉 → OCR 静默无结果（AI 上下文缺料但一切"看起来正常"）。
COPY --from=build /app/chi_sim.traineddata /app/eng.traineddata /app/tessdata/
ENV TESSDATA_PREFIX=/app/tessdata

# 金山文档同步用的 kdocs-cli（Linux 二进制，官方 CDN 下载并校验 sha256）。
# 本地开发机上这个工具装在 ~/.local/bin（macOS 二进制），NAS 容器里没有，
# 曾导致「寒假课表同步」报 kdocs-cli 不存在。容器内没有系统钥匙串，
# 认证只能走 KINGSOFT_DOCS_TOKEN 环境变量（由 compose 从 .env 传入）。
# 版本固定，升级时改 KDOCS_CLI_VERSION 即可。
ARG KDOCS_CLI_VERSION=2.10.7
ARG TARGETARCH=amd64
ARG KDOCS_CLI_MIRROR=
# 官方 CDN 的 TLS 握手偶发超时（30s 内未完成），这里做外层重试 + 可配置镜像源；
# 下载后仍用官方 checksums.txt 校验 sha256，镜像源只影响下载速度，不改变可信度。
RUN set -eux; \
    case "${TARGETARCH}" in amd64|arm64) arch="${TARGETARCH}" ;; *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; esac; \
    file="kdocs-cli-${KDOCS_CLI_VERSION}-linux-${arch}.tar.gz"; \
    bases="https://wpsai.wpscdn.cn/skillhub/pro/v${KDOCS_CLI_VERSION}/releases"; \
    if [ -n "${KDOCS_CLI_MIRROR}" ]; then bases="${KDOCS_CLI_MIRROR} ${bases}"; fi; \
    fetch() { \
      out="$1"; url="$2"; \
      for attempt in 1 2 3 4 5; do \
        if wget --tries=3 --timeout=60 --waitretry=5 --read-timeout=60 --connect-timeout=20 -O "${out}" "${url}"; then return 0; fi; \
        sleep $((attempt * 5)); \
      done; \
      echo "failed to download ${url}" >&2; return 1; \
    }; \
    ok=0; \
    for base in ${bases}; do \
      if fetch "/tmp/${file}" "${base}/${file}" && fetch /tmp/kdocs-checksums.txt "${base}/checksums.txt"; then ok=1; break; fi; \
    done; \
    test "${ok}" = "1"; \
    expected="$(awk -v f="${file}" '$2 == f { print $1; exit }' /tmp/kdocs-checksums.txt)"; \
    test -n "${expected}"; \
    echo "${expected}  /tmp/${file}" | sha256sum -c -; \
    tar -xzf "/tmp/${file}" -C /tmp; \
    install -m 0755 /tmp/kdocs-cli /usr/local/bin/kdocs-cli; \
    rm -f "/tmp/${file}" /tmp/kdocs-checksums.txt /tmp/kdocs-cli; \
    kdocs-cli version
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json

# 创建数据目录
RUN mkdir -p data/uploads && chown -R nodejs:nodejs /app
# OCR 语言数据目录归非 root 用户可读（COPY 默认 root:root，读取只需 r 权限，保持只读更安全）
RUN chmod -R a+r /app/tessdata

# 切换到非 root 用户
USER nodejs

# 暴露端口
EXPOSE 3000

# Docker Health Check
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

# 启动命令
CMD ["node", "dist/index.js"]
