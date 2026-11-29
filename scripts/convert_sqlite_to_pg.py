#!/usr/bin/env python3
"""
SQLite to PostgreSQL 方言转换脚本

用法：
  python3 scripts/convert_sqlite_to_pg.py input.sql output.sql
"""

import re
import sys
from pathlib import Path

def convert(content: str) -> str:
    """将 SQLite SQL 转换为 PostgreSQL 兼容语法"""

    # 1. 移除 SQLite 特有的 PRAGMA 语句
    content = re.sub(r'PRAGMA\s+\w+\s*=\s*\w+;', '', content)

    # 2. CREATE TABLE IF NOT EXISTS -> CREATE TABLE (PG 不支持 IF NOT EXISTS 在 CREATE TABLE 中)
    # 但保留 IF NOT EXISTS 在索引等对象上
    content = re.sub(
        r'CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+',
        'CREATE TABLE ',
        content,
        flags=re.IGNORECASE
    )

    # 3. AUTOINCREMENT -> GENERATED ALWAYS AS IDENTITY
    # 匹配: id INTEGER PRIMARY KEY AUTOINCREMENT
    content = re.sub(
        r'(\w+)\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT',
        r'\1 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY',
        content,
        flags=re.IGNORECASE
    )
    # 也匹配不带 PRIMARY KEY 的情况
    content = re.sub(
        r'(\w+)\s+INTEGER\s+AUTOINCREMENT',
        r'\1 BIGINT GENERATED ALWAYS AS IDENTITY',
        content,
        flags=re.IGNORECASE
    )

    # 4. datetime('now', '+8 hours') -> now() AT TIME ZONE 'Asia/Shanghai'
    content = re.sub(
        r"datetime\('now'\s*,\s*['\"](\+|-)\d+\s*hours?['\"]\)",
        "now() AT TIME ZONE 'Asia/Shanghai'",
        content,
        flags=re.IGNORECASE
    )
    # 也处理无时区偏移的 datetime('now')
    content = re.sub(
        r"datetime\('now'\)",
        "now() AT TIME ZONE 'Asia/Shanghai'",
        content,
        flags=re.IGNORECASE
    )

    # 5. 类型映射
    type_map = {
        r'\bINTEGER\b': 'BIGINT',
        r'\bREAL\b': 'DOUBLE PRECISION',
        r'\bBLOB\b': 'BYTEA',
        r'\bTEXT\b': 'TEXT',  # 保持
        r'\bNUMERIC\b': 'NUMERIC',
        r'\bBOOLEAN\b': 'BOOLEAN',
    }
    for sqlite_type, pg_type in type_map.items():
        content = re.sub(sqlite_type, pg_type, content, flags=re.IGNORECASE)

    # 6. JSON -> JSONB (PG 推荐用 JSONB)
    content = re.sub(r'\bJSON\b', 'JSONB', content)

    # 7. 处理 DEFAULT (datetime('now', '+8 hours')) -> DEFAULT now() AT TIME ZONE 'Asia/Shanghai'
    content = re.sub(
        r"DEFAULT\s*\(?\s*datetime\('now'\s*,\s*['\"](\+|-)\d+\s*hours?['\"]\)\s*\)?",
        "DEFAULT now() AT TIME ZONE 'Asia/Shanghai'",
        content,
        flags=re.IGNORECASE
    )

    # 7. 处理 CURRENT_TIMESTAMP -> now() AT TIME ZONE 'Asia/Shanghai'
    content = re.sub(
        r'\bCURRENT_TIMESTAMP\b',
        "now() AT TIME ZONE 'Asia/Shanghai'",
        content,
        flags=re.IGNORECASE
    )

    # 8. 处理 IF NOT EXISTS 在 CREATE INDEX 上 (PG 支持)
    # 保持不变

    # 9. 处理双引号标识符 -> 双引号保持，但单引号字符串不变
    # 这里不做处理

    # 9. 处理 LIMIT offset, count -> LIMIT count OFFSET offset
    # SQLite: LIMIT 10 OFFSET 20 或 LIMIT 20, 10
    # PG: LIMIT 10 OFFSET 20
    def fix_limit(match):
        full = match.group(0)
        # 匹配 LIMIT x, y 格式
        m = re.match(r'LIMIT\s+(\d+)\s*,\s*(\d+)', full, re.IGNORECASE)
        if m:
            offset, limit = m.groups()
            return f'LIMIT {limit} OFFSET {offset}'
        return full

    content = re.sub(r'LIMIT\s+\d+\s*,\s*\d+', fix_limit, content, flags=re.IGNORECASE)

    # 10. 处理 REPLACE INTO -> INSERT ... ON CONFLICT DO UPDATE
    # 这里只做简单标记，实际需要根据表结构手动处理
    content = re.sub(
        r'REPLACE\s+INTO\s+',
        '-- TODO: Convert REPLACE to INSERT ON CONFLICT: INSERT INTO ',
        content,
        flags=re.IGNORECASE
    )

    # 11. 处理 || 字符串拼接 (PG 也支持 ||) - 保持

    # 12. 清理多余空行
    content = re.sub(r'\n{3,}', '\n\n', content)

    return content

def main():
    if len(sys.argv) != 3:
        print("Usage: python3 convert_sqlite_to_pg.py <input.sql> <output.sql>")
        sys.exit(1)

    input_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])

    if not input_path.exists():
        print(f"Error: Input file not found: {input_path}")
        sys.exit(1)

    content = input_path.read_text(encoding='utf-8')
    converted = convert(content)
    output_path.write_text(converted, encoding='utf-8')
    print(f"Converted {input_path} -> {output_path}")

if __name__ == '__main__':
    import sys
    main()