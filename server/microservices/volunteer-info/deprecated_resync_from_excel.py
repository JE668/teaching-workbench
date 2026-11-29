#!/usr/bin/env python3
"""从 Excel 原始数据重新同步 admission_scores 的详细字段
更新: major_name, boarding_type, fee_type, junior_school
同步: plans 的 fee_type, boarding_type
"""

import openpyxl
import sqlite3

EXCEL = "/Users/je/Desktop/中考模拟系统/数据库文件/中考相关结构化数据.xlsx"
DB = "data/v2_simulation.db"

wb = openpyxl.load_workbook(EXCEL, read_only=True)
conn = sqlite3.connect(DB)

# ── 1. 更新 admission_scores ──
print("=== 更新 admission_scores ===")
ws = wb['Scores']

# 读取 Excel 全部数据
headers = None
excel_data = []
for i, row in enumerate(ws.iter_rows(values_only=True)):
    if i == 0:
        headers = list(row)
        continue
    excel_data.append(row)

print(f"Excel Scores 行数: {len(excel_data)}")

# 读取当前 DB 全部记录
cur = conn.execute("""
    SELECT score_id, school_id, year, plan_type, min_score, 
           major_name, boarding_type, junior_school, fee_type
    FROM admission_scores
    ORDER BY school_id, year, plan_type, min_score
""")
db_rows = cur.fetchall()
print(f"DB admission_scores 行数: {len(db_rows)}")

# Excel 列索引
COL_YEAR = 0
COL_BATCH = 1
COL_CODE = 2
COL_SNAME = 3
COL_ATTR = 4
COL_PTYPE = 5
COL_MAJCODE = 6
COL_MAJNAME = 7
COL_SCORE = 8
COL_RANK = 9
COL_BOARD = 10
COL_FEE = 11
COL_JUNIOR = 12
COL_TOTALREQ = 13
COL_SUBJREQ = 14
COL_TOTALGRREQ = 15
COL_QUALITY = 16

# 按 (school_id, year, plan_type, min_score) 分组匹配
from collections import defaultdict

excel_by_key = defaultdict(list)
for r in excel_data:
    code = str(r[COL_CODE]) if r[COL_CODE] else ''
    year = r[COL_YEAR]
    ptype = r[COL_PTYPE] or ''
    score = r[COL_SCORE]
    if not code or not year: continue
    
    major = r[COL_MAJNAME] if r[COL_MAJNAME] and r[COL_MAJNAME] != '/' else '/'
    board = r[COL_BOARD] if r[COL_BOARD] and r[COL_BOARD] != '/' else '/'
    fee = r[COL_FEE] if r[COL_FEE] and r[COL_FEE] != '/' else '/'
    junior = r[COL_JUNIOR] if r[COL_JUNIOR] and r[COL_JUNIOR] != '/' else '/'
    
    key = (code, year, ptype, score)
    excel_by_key[key].append({
        'major': major, 'board': board, 'fee': fee, 'junior': junior
    })

updated = 0
unmatched = 0
for db_row in db_rows:
    score_id, sid, year, ptype, score, cur_major, cur_board, cur_junior, cur_fee = db_row
    key = (sid, year, ptype, score)
    if key in excel_by_key and excel_by_key[key]:
        rec = excel_by_key[key].pop(0)
        conn.execute(
            "UPDATE admission_scores SET major_name=?, boarding_type=?, fee_type=?, junior_school=? WHERE score_id=?",
            (rec['major'], rec['board'], rec['fee'], rec['junior'], score_id)
        )
        updated += 1
    else:
        unmatched += 1

print(f"  匹配更新: {updated} 条")
print(f"  未匹配: {unmatched} 条")

# ── 2. 更新 plans: fee_type, boarding_type ──
print("\n=== 更新 plans ===")
ws_plans = wb['Plans']
plan_headers = None
plan_data = []
for i, row in enumerate(ws_plans.iter_rows(values_only=True)):
    if i == 0:
        plan_headers = list(row)
        continue
    plan_data.append(row)

print(f"Excel Plans 行数: {len(plan_data)}")

# Plans 列: 年份, 批次, 学校代码, 学校名称, 学校属性, 计划类型, 收费类型, 走读/住宿, 招生计划
excel_plans = defaultdict(list)
for r in plan_data:
    code = str(r[2]) if r[2] else ''
    year = r[0]
    ptype = r[5] or ''
    fee = r[6] if r[6] and r[6] != '/' else '/'
    board = r[7] if r[7] and r[7] != '/' else '/'
    quota = r[8] or 0
    key = (code, year, ptype)
    excel_plans[key].append({'fee': fee, 'board': board, 'quota': quota})

db_plans = conn.execute("""
    SELECT plan_id, school_id, year, plan_type, quota, fee_type, boarding_type
    FROM plans
    ORDER BY school_id, year, plan_type
""").fetchall()

plan_updated = 0
plan_unmatched = 0
for db_row in db_plans:
    pid, sid, year, ptype, quota, cur_fee, cur_board = db_row
    key = (sid, year, ptype)
    if key in excel_plans and excel_plans[key]:
        rec = excel_plans[key].pop(0)
        conn.execute(
            "UPDATE plans SET fee_type=?, boarding_type=? WHERE plan_id=?",
            (rec['fee'], rec['board'], pid)
        )
        plan_updated += 1
    else:
        plan_unmatched += 1

print(f"  匹配更新: {plan_updated} 条")
print(f"  未匹配: {plan_unmatched} 条")

conn.commit()

# ── 3. 验证 ──
print("\n=== 验证 ===")

# 指标生+初中
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.junior_school, a.min_score, a.fee_type
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '指标生' AND a.year = 2025 AND a.junior_school != '/'
    LIMIT 8
""").fetchall()
print("指标生(含初中):")
for r in rows:
    print(f"  {r[0]} | 初中={r[2]} | 分数={r[3]} | 收费={r[4]}")

# 艺术生+专业
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.min_score, a.fee_type
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '艺术生' AND a.year = 2025 AND a.major_name != '/'
    LIMIT 5
""").fetchall()
print("\n艺术生(含专业):")
for r in rows:
    print(f"  {r[0]} | 专业={r[2]} | 分数={r[3]} | 收费={r[4]}")

# 中职+专业+收费
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.min_score, a.fee_type, a.boarding_type
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '中职学校' AND a.year = 2025 AND a.major_name != '/'
    LIMIT 5
""").fetchall()
print("\n中职(含专业+收费):")
for r in rows:
    print(f"  {r[0]} | 专业={r[2]} | 分数={r[3]} | 收费={r[4]} | 住宿={r[5]}")

# A类+走读/住宿+收费
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.boarding_type, a.fee_type, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type LIKE '%A类%' AND a.year = 2025
    LIMIT 8
""").fetchall()
print("\nA类(含住宿+收费):")
for r in rows:
    print(f"  {r[0]} | {r[1]} | 住宿={r[2]} | 收费={r[3]} | 分数={r[4]}")

# 自主招生+专业
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '学科类自主招生' AND a.year = 2025
    LIMIT 8
""").fetchall()
print("\n学科类自主招生(含专业):")
for r in rows:
    print(f"  {r[0]} | 专业={r[2]} | 分数={r[3]}")

# 港澳台+收费
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.fee_type, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '港澳台班' AND a.year = 2025
    LIMIT 5
""").fetchall()
print("\n港澳台(含收费):")
for r in rows:
    print(f"  {r[0]} | 收费={r[2]} | 分数={r[3]}")

# 外国语+专业+收费
rows = conn.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.fee_type, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '外国语班' AND a.year = 2025
    LIMIT 5
""").fetchall()
print("\n外国语(含专业+收费):")
for r in rows:
    print(f"  {r[0]} | 专业={r[2]} | 收费={r[3]} | 分数={r[4]}")

conn.close()
print("\n同步完成!")
