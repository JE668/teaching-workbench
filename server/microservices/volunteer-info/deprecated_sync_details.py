#!/usr/bin/env python3
"""从旧库 zs_scores_new.db 同步 major_name, boarding_type, fee_type 到 v2_simulation.db"""

import sqlite3

OLD_DB = "data/zs_scores_new.db"
NEW_DB = "data/v2_simulation.db"

old = sqlite3.connect(OLD_DB)
old.row_factory = sqlite3.Row
new = sqlite3.connect(NEW_DB)

# ── 1. 同步 admission_scores: major_name, boarding_type ──
print("=== 同步 admission_scores ===")

# 旧库: scores JOIN schools → (code, year, score_type, major_name, boarding_type, min_score)
old_cur = old.execute("""
    SELECT s.code, sc.year, sc.score_type, sc.major_name, sc.boarding_type, sc.min_score,
           sc.req_subject_grade, sc.req_total_grade
    FROM scores sc
    JOIN schools s ON sc.school_id = s.id
    ORDER BY s.code, sc.year, sc.score_type, sc.min_score
""")
old_rows = old_cur.fetchall()

# 新库: admission_scores → (school_id, year, plan_type, min_score, subject_grade_req, total_grade_req)
new_cur = new.execute("""
    SELECT score_id, school_id, year, plan_type, min_score, subject_grade_req, total_grade_req,
           major_name, boarding_type
    FROM admission_scores
    ORDER BY school_id, year, plan_type, min_score
""")
new_rows = new_cur.fetchall()

# 按 (school_id, year, plan_type, min_score) 匹配
# 由于同一学校同类型同分可能有多个，用顺序匹配
old_by_key = {}
for r in old_rows:
    key = (r[0], r[1], r[2], r[5])  # code, year, score_type, min_score
    if key not in old_by_key:
        old_by_key[key] = []
    old_by_key[key].append(r)

updated = 0
unmatched = 0
for nr in new_rows:
    score_id, sid, year, ptype, mscore, sg, tg, cur_major, cur_board = nr
    key = (sid, year, ptype, mscore)
    if key in old_by_key and old_by_key[key]:
        old_r = old_by_key[key].pop(0)
        major = old_r[3] if old_r[3] and old_r[3] != '/' else '/'
        board = old_r[4] if old_r[4] and old_r[4] != '/' else '/'
        if cur_major == '/' or cur_major != major:
            new.execute("UPDATE admission_scores SET major_name=?, boarding_type=? WHERE score_id=?",
                       (major, board, score_id))
            updated += 1
    else:
        unmatched += 1

print(f"  匹配更新: {updated} 条")
print(f"  未匹配: {unmatched} 条")

# ── 2. 同步 plans: fee_type, boarding_type ──
print("\n=== 同步 plans ===")

old_plans = old.execute("""
    SELECT s.code, p.year, p.plan_type, p.fee_type, p.boarding_type, p.plan_count
    FROM plans p
    JOIN schools s ON p.school_id = s.id
    ORDER BY s.code, p.year, p.plan_type, p.fee_type, p.boarding_type
""").fetchall()

new_plans = new.execute("""
    SELECT plan_id, school_id, year, plan_type, quota, fee_type, boarding_type
    FROM plans
    ORDER BY school_id, year, plan_type, fee_type, boarding_type
""").fetchall()

# 按 (school_id, year, plan_type) 分组，顺序匹配
old_plan_by_key = {}
for r in old_plans:
    key = (r[0], r[1], r[2])  # code, year, plan_type
    if key not in old_plan_by_key:
        old_plan_by_key[key] = []
    old_plan_by_key[key].append(r)

plan_updated = 0
plan_unmatched = 0
for nr in new_plans:
    pid, sid, year, ptype, quota, cur_fee, cur_board = nr
    key = (sid, year, ptype)
    if key in old_plan_by_key and old_plan_by_key[key]:
        old_r = old_plan_by_key[key].pop(0)
        fee = old_r[3] if old_r[3] and old_r[3] != '/' else '/'
        board = old_r[4] if old_r[4] and old_r[4] != '/' else '/'
        if cur_fee == '/' or cur_fee != fee:
            new.execute("UPDATE plans SET fee_type=?, boarding_type=? WHERE plan_id=?",
                       (fee, board, pid))
            plan_updated += 1
    else:
        plan_unmatched += 1

print(f"  匹配更新: {plan_updated} 条")
print(f"  未匹配: {plan_unmatched} 条")

new.commit()

# ── 3. 验证 ──
print("\n=== 验证 ===")

# 学科类自主招生
rows = new.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.min_score, a.boarding_type
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '学科类自主招生' AND a.year = 2025 AND s.school_id = '2001001'
""").fetchall()
print("学科类自主招生(纪念中学):")
for r in rows:
    print(f"  {r[0]} | {r[1]} | 专业={r[2]} | 分数={r[3]} | 住宿={r[4]}")

# 艺术生
rows = new.execute("""
    SELECT s.name, a.plan_type, a.major_name, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE a.plan_type = '艺术生' AND a.year = 2025
    LIMIT 5
""").fetchall()
print("\n艺术生:")
for r in rows:
    print(f"  {r[0]} | 专业={r[2]} | 分数={r[3]}")

# A类+走读/住宿
rows = new.execute("""
    SELECT s.name, a.plan_type, a.boarding_type, a.min_score
    FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
    WHERE (a.plan_type LIKE '%A类%' OR a.plan_type LIKE '%B类%') AND a.year = 2025
    AND a.boarding_type != '/'
    LIMIT 10
""").fetchall()
print("\nA/B类(有走读/住宿区分):")
for r in rows:
    print(f"  {r[0]} | {r[1]} | {r[2]} | 分数={r[3]}")

# plans fee_type
rows = new.execute("""
    SELECT s.name, p.plan_type, p.fee_type, p.boarding_type, p.quota
    FROM plans p JOIN schools s ON p.school_id = s.school_id
    WHERE p.fee_type != '/' AND p.year = 2025
    LIMIT 10
""").fetchall()
print("\n招生计划(有公费/自费/参公区分):")
for r in rows:
    print(f"  {r[0]} | {r[1]} | 费用={r[2]} | 住宿={r[3]} | 名额={r[4]}")

old.close()
new.close()
print("\n迁移完成!")
