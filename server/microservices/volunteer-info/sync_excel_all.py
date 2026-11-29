#!/usr/bin/env python3
"""
全量从 Excel 同步数据到 JSON 文件 + SQLite 数据库。

Excel: /Users/je/Desktop/2026分数线/中考相关结构化数据.xlsx (已更新2026年分数线)
输出:
  - data/scores.json, data/plans.json, data/schools.json, data/indicator_quotas.json
  - data/v2_simulation.db (SQLite)

用法: python3 sync_excel_all.py
"""

import json
import sqlite3
import os
import re
from collections import defaultdict

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))
EXCEL = "/Users/je/Desktop/2026分数线/中考相关结构化数据.xlsx"
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
DB_PATH = os.path.join(DATA_DIR, "v2_simulation.db")

import openpyxl


def cln(v):
    """Clean a value: None/empty → '/'"""
    if v is None:
        return '/'
    s = str(v).strip()
    return s if s not in ('', 'None', 'nan', 'NaN') else '/'


def extract_campus(school_name):
    """从学校名提取校区，如 '中山市第一中学(金字山校区)' → '金字山校区'"""
    if not school_name:
        return None
    m = re.search(r'\(([^)]*校区)\)', school_name)
    return m.group(1) if m else None


def ns(val):
    """Clean a numeric value, return None if invalid"""
    if val is None:
        return None
    s = str(val).strip()
    if s in ('/', '', 'None', '--', '——', '-', 'NaN', 'nan'):
        return None
    try:
        return float(s)
    except (ValueError, TypeError):
        return None


# 招生类别 → plan_type 映射
CATEGORY_TO_PLAN_TYPE = {
    "A类计划": "普通高中-A类计划",
    "B类计划": "普通高中-B类计划",
    "学科类自主招生": "学科类自主招生",
    "指标生": "指标生",
    "艺术类": "艺术类",
    "艺术生": "艺术生",
    "高水平运动队": "高水平运动队",
    "港澳台班": "港澳台班",
    "外国语班": "外国语班",
    "3+4中本贯通": "3+4中本贯通",
    "中职学校": "中职学校",
    "中职学校试点专业": "中职学校",
    "本市中职学校": "中职学校",
}


def main():
    print("=" * 60)
    print("全量数据同步: Excel → JSON + SQLite")
    print("=" * 60)

    wb = openpyxl.load_workbook(EXCEL, read_only=True)

    # ════════════════════════════════════════════════════
    # 1. Schools
    # ════════════════════════════════════════════════════
    print("\n>>> 1. Schools")
    ws = wb["Schools"]
    schools = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        code = str(row[0]).strip()
        name = str(row[1]).strip()
        attr = str(row[2]).strip() if row[2] else '/'
        school_type = str(row[3]).strip() if row[3] else '/'
        fee_type = "公费" if attr == "公办" else "自费" if attr == "民办" else "/"
        schools.append({
            "school_id": code,
            "name": name,
            "attr": attr,
            "fee_type": fee_type,
            "school_type": school_type,
        })

    # Write schools.json
    with open(os.path.join(DATA_DIR, "schools.json"), "w", encoding="utf-8") as f:
        json.dump(schools, f, ensure_ascii=False, indent=2)
    print(f"  schools.json: {len(schools)}行")

    # ════════════════════════════════════════════════════
    # 2. Plans
    # ════════════════════════════════════════════════════
    print("\n>>> 2. Plans")
    ws = wb["Plans"]
    plans = []
    plan_id = 1

    # Plans列: [0]年份 [1]学校代码 [2]学校名称 [3]招生批次 [4]招生类别 [5]类别细项 [6]招生人数 [7]收费类型 [8]走读/住宿
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        year = int(row[0]) if row[0] else 0
        code = cln(row[1])
        name = cln(row[2])
        batch = cln(row[3])
        category = cln(row[4])
        subtype = cln(row[5] if len(row) > 5 else None)
        quota = int(row[6]) if row[6] else 0
        fee = cln(row[7]) if len(row) > 7 else '/'
        board = cln(row[8]) if len(row) > 8 else '/'

        if not code or not year or not category:
            continue

        pt = CATEGORY_TO_PLAN_TYPE.get(category, category)
        campus = extract_campus(name)

        # fee/board 处理
        fee_type = fee if fee not in ('/', 'None', '') else '/'
        boarding_type = board if board not in ('/', 'None', '') else '/'

        plans.append({
            "plan_id": plan_id,
            "school_id": code,
            "year": year,
            "batch": batch,
            "plan_type": pt,
            "quota": quota,
            "fee_type": fee_type,
            "boarding_type": boarding_type,
            "campus": campus,
        })
        plan_id += 1

    with open(os.path.join(DATA_DIR, "plans.json"), "w", encoding="utf-8") as f:
        json.dump(plans, f, ensure_ascii=False, indent=2)
    print(f"  plans.json: {len(plans)}行")

    # 年份分布
    plan_years = defaultdict(int)
    for p in plans:
        plan_years[p["year"]] += 1
    for y in sorted(plan_years):
        print(f"    {y}年: {plan_years[y]}行")

    # ════════════════════════════════════════════════════
    # 3. Scores
    # ════════════════════════════════════════════════════
    print("\n>>> 3. Scores")
    ws = wb["Scores"]
    scores = []
    # Scores列: [0]年份 [1]批次 [2]学校代码 [3]学校名称 [4]学校属性 [5]计划类型
    # [6]专业代码 [7]专业名称 [8]最低分数 [9]统分最低排位 [10]走读/住宿
    # [11]收费类型 [12]指标生初中学校名称 [13]中考总分最低要求
    # [14]考查科目等级最低要求 [15]考查科目等级总最低要求
    # [16]综合素质评价要求 [17]备注
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        year = int(row[0]) if row[0] else 0
        batch = cln(row[1])
        code = cln(row[2])
        sname = cln(row[3])
        attr = cln(row[4])
        plan_type = cln(row[5])
        major_code = cln(row[6])
        major_name = cln(row[7])

        # 分数 / 排位
        min_score = ns(row[8])
        rank = ns(row[9])

        boarding_type = cln(row[10])
        fee_type = cln(row[11])
        junior_school = cln(row[12])
        total_req = cln(row[13])
        subj_req = cln(row[14])
        total_grade_req = cln(row[15])
        quality = cln(row[16])
        note = cln(row[17])

        if not code or not year or not plan_type:
            continue

        campus = extract_campus(sname)

        # 推断 school_type
        school_type = "普通高中"
        if "中职" in plan_type or "中本贯通" in plan_type:
            school_type = "中职学校"
        else:
            # 从 schools 查
            for s in schools:
                if s["school_id"] == code:
                    school_type = s["school_type"]
                    break

        scores.append({
            "score_id": None,
            "school_id": code,
            "year": year,
            "batch": batch,
            "plan_type": plan_type,
            "school_type": school_type,
            "min_score": min_score,
            "subject_grade_req": '/' if subj_req in ('/', '--', '') else subj_req,
            "total_grade_req": '/' if total_grade_req in ('/', '--', '') else total_grade_req,
            "major_name": major_name if major_name not in ('/', '') else None,
            "boarding_type": boarding_type if boarding_type not in ('/', '') else None,
            "junior_school": junior_school if junior_school not in ('/', '') else None,
            "fee_type": fee_type if fee_type not in ('/', '') else '公费',
            "campus": campus,
            "version": "综合评估版",
        })

    with open(os.path.join(DATA_DIR, "scores.json"), "w", encoding="utf-8") as f:
        json.dump(scores, f, ensure_ascii=False, indent=2)
    print(f"  scores.json: {len(scores)}行")

    # 年份分布
    score_years = defaultdict(int)
    for s in scores:
        score_years[s["year"]] += 1
    for y in sorted(score_years):
        print(f"    {y}年: {score_years[y]}行")

    # 2026年细项
    s26 = [s for s in scores if s["year"] == 2026]
    s26_types = defaultdict(int)
    for s in s26:
        s26_types[s["plan_type"]] += 1
    print(f"    2026年分布 ({len(s26)}行):")
    for k, v in sorted(s26_types.items(), key=lambda x: -x[1]):
        print(f"      {k}: {v}")

    # ════════════════════════════════════════════════════
    # 4. Indicator_Quotas
    # ════════════════════════════════════════════════════
    print("\n>>> 4. Indicator_Quotas")
    ws = wb["Indicator_Distribution"]
    indicators = []
    ind_id = 1
    # 列: [0]年份 [1]指标生初中学校名称 [2]学校代码 [3]学校名称 [4]指标生名额 [5]备注
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0:
            continue
        year = int(row[0]) if row[0] else 0
        junior = cln(row[1])
        code = cln(row[2])
        sname = cln(row[3])
        quota = int(row[4]) if row[4] else 0

        if not code or not year or not junior:
            continue

        campus = extract_campus(sname)
        indicators.append({
            "indicator_id": ind_id,
            "school_id": code,
            "junior_school": junior,
            "year": year,
            "quota": quota,
            "campus": campus,
        })
        ind_id += 1

    with open(os.path.join(DATA_DIR, "indicator_quotas.json"), "w", encoding="utf-8") as f:
        json.dump(indicators, f, ensure_ascii=False, indent=2)
    print(f"  indicator_quotas.json: {len(indicators)}行")

    ind_years = defaultdict(int)
    for ind in indicators:
        ind_years[ind["year"]] += 1
    for y in sorted(ind_years):
        print(f"    {y}年: {ind_years[y]}行")

    # ════════════════════════════════════════════════════
    # 5. SQLite
    # ════════════════════════════════════════════════════
    print("\n>>> 5. SQLite 数据库")
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys=OFF")

    # 建表
    conn.executescript("""
        CREATE TABLE schools (
            school_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            attr TEXT,
            fee_type TEXT,
            school_type TEXT
        );
        CREATE TABLE plans (
            plan_id INTEGER PRIMARY KEY AUTOINCREMENT,
            school_id TEXT NOT NULL,
            year INTEGER NOT NULL,
            batch TEXT,
            plan_type TEXT,
            quota INTEGER DEFAULT 0,
            fee_type TEXT DEFAULT '/',
            boarding_type TEXT DEFAULT '/',
            campus TEXT,
            FOREIGN KEY (school_id) REFERENCES schools(school_id)
        );
        CREATE TABLE admission_scores (
            score_id INT,
            school_id TEXT,
            year INT,
            batch TEXT,
            plan_type TEXT,
            school_type TEXT,
            min_score REAL,
            subject_grade_req TEXT,
            total_grade_req TEXT,
            major_name TEXT,
            boarding_type TEXT,
            junior_school TEXT,
            fee_type TEXT,
            campus TEXT,
            version TEXT DEFAULT '综合评估版'
        );
        CREATE TABLE indicator_quotas (
            indicator_id INTEGER PRIMARY KEY AUTOINCREMENT,
            school_id TEXT NOT NULL,
            junior_school TEXT NOT NULL,
            year INTEGER NOT NULL,
            quota INTEGER DEFAULT 0,
            campus TEXT,
            FOREIGN KEY (school_id) REFERENCES schools(school_id)
        );
    """)

    # 写入 schools
    conn.executemany(
        "INSERT INTO schools (school_id, name, attr, fee_type, school_type) VALUES (?,?,?,?,?)",
        [(s["school_id"], s["name"], s["attr"], s["fee_type"], s["school_type"]) for s in schools],
    )

    # 写入 plans
    conn.executemany(
        "INSERT INTO plans (school_id, year, batch, plan_type, quota, fee_type, boarding_type, campus) VALUES (?,?,?,?,?,?,?,?)",
        [(p["school_id"], p["year"], p["batch"], p["plan_type"], p["quota"],
          p["fee_type"], p["boarding_type"], p["campus"]) for p in plans],
    )

    # 写入 scores
    conn.executemany(
        """INSERT INTO admission_scores
           (school_id, year, batch, plan_type, school_type, min_score,
            subject_grade_req, total_grade_req, major_name,
            boarding_type, junior_school, fee_type, campus, version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [(s["school_id"], s["year"], s["batch"], s["plan_type"], s["school_type"],
          s["min_score"], s["subject_grade_req"], s["total_grade_req"], s["major_name"],
          s["boarding_type"], s["junior_school"], s["fee_type"], s["campus"], s["version"])
         for s in scores],
    )

    # 写入 indicators
    conn.executemany(
        "INSERT INTO indicator_quotas (school_id, junior_school, year, quota, campus) VALUES (?,?,?,?,?)",
        [(ind["school_id"], ind["junior_school"], ind["year"], ind["quota"], ind["campus"]) for ind in indicators],
    )

    conn.commit()
    conn.close()
    print(f"  SQLite: {DB_PATH}")

    # 验证
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()
    for table in ["schools", "plans", "admission_scores", "indicator_quotas"]:
        cnt = cur.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        print(f"    {table}: {cnt}行")
    conn.close()

    wb.close()
    print("\n" + "=" * 60)
    print("✅ 全量同步完成!")
    print("=" * 60)


if __name__ == "__main__":
    main()
