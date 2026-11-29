#!/usr/bin/env python3
"""从 Excel 全量重新导入数据库（Schools / Plans / Scores / Indicator_Quotas）。

操作逻辑：
1. 读取 Excel 四个 sheet 的全部数据
2. 清空 SQLite 对应四张表
3. 重新插入，保持表结构不变
4. 重新运行 fix_plans_boarding_fee.py 修正 Plans 的 boarding/fee
"""

import openpyxl
import sqlite3
import sys
import os

EXCEL = "/Users/je/Desktop/中考模拟系统/数据库文件/中考相关结构化数据.xlsx"
DB = os.path.join(os.path.dirname(__file__), "data", "v2_simulation.db")

wb = openpyxl.load_workbook(EXCEL, read_only=True)
conn = sqlite3.connect(DB)
conn.execute("PRAGMA journal_mode=WAL")
conn.execute("PRAGMA foreign_keys=OFF")

# ── 1. Schools ──
print("=== 导入 Schools ===")
ws = wb['Schools']
rows = []
for i, row in enumerate(ws.iter_rows(values_only=True)):
    if i == 0:
        continue
    code = str(row[0])
    name = str(row[1]).strip()
    attr = str(row[2]).strip() if row[2] else '/'
    stype = str(row[3]).strip() if row[3] else '/'
    rows.append((code, name, attr, '/', stype))

conn.execute("DELETE FROM schools")
conn.executemany("INSERT INTO schools (school_id, name, attr, fee_type, school_type) VALUES (?,?,?,?,?)", rows)
conn.commit()
print(f"  导入 {len(rows)} 条")

# ── 2. Plans ──
print("=== 导入 Plans ===")
ws = wb['Plans']
rows = []
for i, row in enumerate(ws.iter_rows(values_only=True)):
    if i == 0:
        continue
    year = int(row[0])
    batch = str(row[1]).strip()
    code = str(row[2])
    # sname = row[3]  # 不用，用 school_id 关联
    # attr = row[4]   # 不用
    plan_type = str(row[5]).strip()
    fee_type = str(row[6]).strip() if row[6] else '/'
    boarding_type = str(row[7]).strip() if row[7] else '/'
    quota = int(row[8]) if row[8] else 0
    rows.append((code, year, batch, plan_type, quota, fee_type, boarding_type))

conn.execute("DELETE FROM plans")
conn.executemany(
    "INSERT INTO plans (school_id, year, batch, plan_type, quota, fee_type, boarding_type) VALUES (?,?,?,?,?,?,?)",
    rows,
)
conn.commit()
print(f"  导入 {len(rows)} 条")

# ── 3. Admission_Scores ──
print("=== 导入 Admission_Scores ===")
ws = wb['Scores']
rows = []
for i, row in enumerate(ws.iter_rows(values_only=True)):
    if i == 0:
        continue
    year = int(row[0])
    batch = str(row[1]).strip()
    code = str(row[2])
    # sname = row[3]
    # attr = row[4]   # 不用，从 schools 表取
    plan_type = str(row[5]).strip()
    # maj_code = row[6]  # 不存
    major_name = str(row[7]).strip() if row[7] else '/'
    # 最低分数: 可能是数字、'/'、或空
    raw_score = row[8]
    if raw_score is not None and str(raw_score).strip() not in ('/', '', 'None'):
        try:
            min_score = float(raw_score)
        except (ValueError, TypeError):
            min_score = None
    else:
        min_score = None

    # 走读/住宿
    boarding_type = str(row[10]).strip() if row[10] else '/'
    # 收费类型
    fee_type = str(row[11]).strip() if row[11] else '/'
    # 指标生初中学校
    junior_school = str(row[12]).strip() if row[12] else '/'

    # 中考总分最低要求
    total_req = str(row[13]).strip() if row[13] else '/'
    # 考查科目等级最低要求
    subj_req = str(row[14]).strip() if row[14] else '/'
    # 考查科目等级总最低要求
    total_grade_req = str(row[15]).strip() if row[15] else '/'

    # 学校类型: 从 plan_type 推断或者从 schools 取
    # 先用 '/' 占位，后面可以回填
    school_type = '/'

    rows.append((code, year, batch, plan_type, school_type,
                 min_score, subj_req, total_grade_req,
                 major_name, boarding_type, junior_school, fee_type))

conn.execute("DELETE FROM admission_scores")
conn.executemany(
    """INSERT INTO admission_scores
       (school_id, year, batch, plan_type, school_type,
        min_score, subject_grade_req, total_grade_req,
        major_name, boarding_type, junior_school, fee_type)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
    rows,
)
conn.commit()
print(f"  导入 {len(rows)} 条")

# ── 4. Indicator_Quotas ──
print("=== 导入 Indicator_Quotas ===")
ws = wb['Indicator_Distribution']
rows = []
for i, row in enumerate(ws.iter_rows(values_only=True)):
    if i == 0:
        continue
    year = int(row[0])
    junior = str(row[1]).strip()
    code = str(row[2])
    # sname = row[3]  # 不用
    quota = int(row[4]) if row[4] else 0
    rows.append((code, junior, year, quota))

conn.execute("DELETE FROM indicator_quotas")
conn.executemany(
    "INSERT INTO indicator_quotas (school_id, junior_school, year, quota) VALUES (?,?,?,?)",
    rows,
)
conn.commit()
print(f"  导入 {len(rows)} 条")

# ── 5. 回填 school_type ──
print("=== 回填 school_type ===")
conn.execute("""
    UPDATE admission_scores SET school_type = (
        SELECT s.school_type FROM schools s WHERE s.school_id = admission_scores.school_id
    )
    WHERE school_type = '/' OR school_type IS NULL
""")
conn.commit()
print("  完成")

# ── 6. 回填 schools.fee_type ──
print("=== 回填 schools.fee_type ===")
# 公办默认公费, 民办默认自费
conn.execute("""
    UPDATE schools SET fee_type = CASE
        WHEN attr = '公办' THEN '公费'
        WHEN attr = '民办' THEN '自费'
        ELSE '/'
    END
    WHERE fee_type = '/' OR fee_type IS NULL
""")
conn.commit()
print("  完成")

# ── 7. 修正 Plans 的 boarding_type/fee_type ──
print("=== 修正 Plans boarding/fee (从 Scores 回推) ===")
# 同 school_id + year + plan_type 有多条且 boarding/fee 相同时，从 scores 回推
cur = conn.execute("""
    SELECT p.school_id, p.year, p.plan_type, p.boarding_type, p.fee_type, COUNT(*) as cnt
    FROM plans p
    GROUP BY p.school_id, p.year, p.plan_type, p.boarding_type, p.fee_type
    HAVING cnt > 1
""")
dup_groups = cur.fetchall()
fixed = 0
for school_id, year, plan_type, bt, ft, cnt in dup_groups:
    # 获取 scores 中对应的 distinct boarding/fee
    scores = conn.execute("""
        SELECT DISTINCT boarding_type, fee_type
        FROM admission_scores
        WHERE school_id = ? AND year = ? AND plan_type = ?
        ORDER BY boarding_type, fee_type
    """, (school_id, year, plan_type)).fetchall()

    if len(scores) == cnt:
        # 一一对应修正
        plan_ids = conn.execute("""
            SELECT plan_id FROM plans
            WHERE school_id = ? AND year = ? AND plan_type = ? AND boarding_type = ? AND fee_type = ?
            ORDER BY plan_id
        """, (school_id, year, plan_type, bt, ft)).fetchall()

        for idx, (s_bt, s_ft) in enumerate(scores):
            if idx < len(plan_ids):
                conn.execute(
                    "UPDATE plans SET boarding_type = ?, fee_type = ? WHERE plan_id = ?",
                    (s_bt or '/', s_ft or '/', plan_ids[idx][0]),
                )
                fixed += 1

conn.commit()
print(f"  修正 {fixed} 条")

# 修正 fee_type='/' 的 Plans 记录
cur2 = conn.execute("""
    UPDATE plans SET fee_type = (
        SELECT s.fee_type FROM admission_scores s
        WHERE s.school_id = plans.school_id AND s.year = plans.year AND s.plan_type = plans.plan_type
        LIMIT 1
    )
    WHERE (fee_type = '/' OR fee_type IS NULL)
    AND EXISTS (
        SELECT 1 FROM admission_scores s
        WHERE s.school_id = plans.school_id AND s.year = plans.year AND s.plan_type = plans.plan_type
        AND s.fee_type IS NOT NULL AND s.fee_type != '/'
    )
""")
conn.commit()
print(f"  回填 fee_type {cur2.rowcount} 条")

# ── 8. 验证 ──
print("\n=== 验证 ===")
for table in ['schools', 'plans', 'admission_scores', 'indicator_quotas']:
    cnt = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    print(f"  {table}: {cnt} 条")

# 小榄中学验证
print("\n小榄中学 Scores 验证:")
cur3 = conn.execute("""
    SELECT s.name, sc.plan_type, sc.min_score, sc.boarding_type, sc.fee_type
    FROM admission_scores sc JOIN schools s ON sc.school_id = s.school_id
    WHERE sc.school_id = '2001011' AND sc.year = 2025
    ORDER BY sc.plan_type, sc.boarding_type
    LIMIT 10
""")
for row in cur3.fetchall():
    print(f"  {row}")

print("\n小榄中学 Schools 验证:")
cur4 = conn.execute("SELECT * FROM schools WHERE school_id = '2001011'")
for row in cur4.fetchall():
    print(f"  {row}")

conn.close()
wb.close()
print("\n导入完成!")
