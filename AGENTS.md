# AGENTS.md

本文件记录在本仓库工作时需要遵守的协作约定。

## 提交与合并

- 改完并通过验证后，**直接提交、推送、开 PR、合并到 main**，不需要等用户逐条下命令。
- 分支命名沿用现有风格：`feat/xxx`、`fix/xxx`、`chore/xxx`。
- 合并方式用 merge commit（`gh pr merge <n> --merge --delete-branch`），与历史保持一致，不做 squash/rebase。
- 合并前必须自己跑通验证，至少包含：
  - `cd server && npm test`、`cd web && npx vitest run`
  - 双端 `npm run typecheck`
  - `npm run check:assets`（涉及部署资产 / compose / 模板时必跑）
- 合并后切回 main 并 `git pull`，确认本地与 origin/main 一致，清理临时探针脚本。

## 环境

- Node 由 `.nvmrc` 指定；server 用 express 5 + better-sqlite3 + exceljs，web 用 React + Vite。
- 内嵌 Python 微服务（`server/microservices/*`）共用 `server/microservices/.venv`，Python 3.12。
- 本机没有 docker CLI，镜像相关核查走 GHCR registry HTTP API。

## 共享代码

- `shared/*.ts` 是唯一真源，改完必须 `node scripts/sync-shared.mjs` 同步到 server/web 副本，`--check` 要过。
