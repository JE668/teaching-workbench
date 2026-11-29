"""
数据库连接层 — 只负责拿连接，不写 SQL。
- 本地开发: 直接打开 DEFAULT_DB_PATH
- Vercel 部署: 使用 URI mode=ro&immutable=1 避免只读文件系统写入 journal
"""

import sqlite3
from src.config import DEFAULT_DB_PATH

# 全局缓存 (单进程 Serverless 场景足够)
_conn = None
_db_path = None


def set_db_path(path: str | None = None):
    """允许外部（如 Vercel entry point）覆盖数据库路径。"""
    global _db_path, _conn
    _db_path = path
    _conn = None  # 重置缓存


def get_connection() -> sqlite3.Connection:
    """
    返回一个可复用的只读 SQLite 连接。
    Vercel 环境下使用 URI 模式 + mode=ro + immutable=1。
    """
    global _conn, _db_path
    if _conn is not None:
        return _conn

    path = _db_path or DEFAULT_DB_PATH

    # 判断是否在 Vercel Serverless 环境
    import os
    is_vercel = os.environ.get("VERCEL") == "1"

    if is_vercel:
        # 绝对路径需要 file:/// 前缀（3个斜杠）
        # immutable=1: 告诉 SQLite 文件不会改变，无需 journal/WAL
        uri = f"file://{path}?mode=ro&immutable=1"
        _conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
    else:
        _conn = sqlite3.connect(path, check_same_thread=False)

    _conn.row_factory = sqlite3.Row
    return _conn
