#!/usr/bin/env python3
"""
SQLite 到 PostgreSQL 迁移校验脚本

用法：
  python3 scripts/verify_migration.py
"""

import os
import sys
import sqlite3
import subprocess
from pathlib import Path

def get_pg_conn():
    """获取 PostgreSQL 连接"""
    import psycopg2
    return psycopg2.connect(
        host=os.getenv('PG_HOST', 'localhost'),
        port=int(os.getenv('PG_PORT', '5432')),
        database=os.getenv('PG_DATABASE', 'teaching_workbench'),
        user=os.getenv('PG_USER', 'postgres'),
        password=os.getenv('PG_PASSWORD', ''),
    )

def get_sqlite_conn():
    """获取 SQLite 连接"""
    sqlite_path = os.getenv('SQLITE_PATH', 'data/teaching.db')
    return sqlite3.connect(sqlite_path)

def get_table_list(conn, db_type: str):
    """获取表列表"""
    cur = conn.cursor()
    if db_type == 'sqlite':
        cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    else:
        cur.execute("""
            SELECT tablename FROM pg_tables
            WHERE schemaname = 'public'
        """)
    return [row[0] for row in cur.fetchall()]

def count_rows(conn, table: str, db_type: str):
    """统计表行数"""
    cur = conn.cursor()
    # 防止 SQL 注入：只允许字母数字下划线
    if not re.match(r'^[a-zA-Z_][a-zA-Z0-9_]*$', table):
        return -1
    cur.execute(f'SELECT COUNT(*) FROM "{table}"')
    return cur.fetchone()[0]

def compare_schemas(sqlite_conn, pg_conn):
    """对比表结构"""
    sqlite_tables = get_table_list(sqlite_conn, 'sqlite')
    pg_tables = get_table_list(pg_conn, 'pg')

    missing_in_pg = set(sqlite_tables) - set(pg_tables)
    extra_in_pg = set(pg_tables) - set(sqlite_tables)

    if missing_in_pg:
        print(f"⚠️  PG 缺少表: {missing_in_pg}")
    if extra_in_pg:
        print(f"ℹ️  PG 多出表: {extra_in_pg}")

    return missing_in_pg, extra_in_pg

def compare_row_counts(sqlite_conn, pg_conn, tables):
    """对比行数"""
    mismatches = []
    for table in tables:
        sqlite_count = count_rows(sqlite_conn, table, 'sqlite')
        pg_count = count_rows(pg_conn, table, 'pg')
        if sqlite_count != pg_count:
            mismatches.append((table, sqlite_count, pg_count))
            print(f"❌ 行数不匹配: {table} SQLite={sqlite_count} PG={pg_count}")
        else:
            print(f"✅ {table}: {sqlite_count} 行")
    return mismatches

def main():
    import re
    print("🔍 开始校验 SQLite -> PostgreSQL 迁移...")
    print()

    # 连接数据库
    sqlite_conn = get_sqlite_conn()
    pg_conn = get_pg_conn()

    try:
        # 1. 对比表结构
        print("📋 对比表结构...")
        missing, extra = compare_schemas(sqlite_conn, pg_conn)
        print()

        # 2. 对比行数
        print("📊 对比行数...")
        common_tables = set(get_table_list(sqlite_conn, 'sqlite')) & set(get_table_list(pg_conn, 'pg'))
        mismatches = compare_row_counts(sqlite_conn, pg_conn, sorted(common_tables))
        print()

        # 3. 结果汇总
        print("=" * 50)
        if not missing and not extra and not mismatches:
            print("✅ 迁移校验通过！表结构一致，行数完全匹配。")
            return 0
        else:
            print("❌ 迁移校验发现差异：")
            if missing:
                print(f"  - PG 缺少表: {missing}")
            if extra:
                print(f"  - PG 多出表: {extra}")
            if mismatches:
                print(f"  - 行数不匹配: {len(mismatches)} 个表")
            return 1

    finally:
        sqlite_conn.close()
        pg_conn.close()

if __name__ == '__main__':
    import re
    sys.exit(main())