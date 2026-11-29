"""
2026年分数线预测生成脚本。
融合策略：得分率推算(反映趋势) × 名额敏感模型(反映名额变化)
"""

import sqlite3
from pathlib import Path

DB = Path("/Users/je/volunteer-information-system/data/v2_simulation.db")

# ── Excel三年得分率推算2026值 ───────────────────
# 格式: {学校名或别名: (A类预测, B类预测)}
SCORE_RATE_PRED = {
    "纪中": (568, 571),
    "一中": (562, 562),
    "侨中": (557, 551),
    "华实（公费）": (561, 568),
    "桂山": (550, 546),
    "实高": (534, 525),
    "永安中学": (540, 533),
    "烟洲中学": (532, 530),
    "二中": (520, 525),
    "龙山": (524, 523),
    "杨仙逸": (515, None),
    "东升": (499, 507),
    "榄中住宿": (511, None),
    "榄中走读": (503, None),
    "东区住宿": (508, None),
    "东区走读": (505, 491),
    "濠头住宿": (496, 500),
    "濠头走读": (497, None),
    "古镇住宿": (495, None),
    "迪茵（公）": (566, None),
    "弘科（公）": (499, None),
    "西湾（公）": (487, None),
}

# 民办自费 Excel预测
PRIVATE_PRED = {
    "华实（自）": 518,
    "博文": 464,
    "德恒": 440,
    "光正": 444,  # corrected: avg(447,398)/600×630
    "西湾（自）": 444,
    "三鑫": 444,
    "卓雅": 459,
    "中港": 444,
    "迪茵（自）": 449,
    "弘科（自）": 418,
}

# ── 别名 -> DB全名映射 ─────────────────────────
NAME_MAP = {
    "纪中": "中山市中山纪念中学",
    "一中": "中山市第一中学",
    "侨中": "中山市华侨中学",
    "华实（公费）": "中山市华辰实验中学",
    "桂山": "中山市桂山中学",
    "实高": "中山市实验中学",
    "永安中学": "中山市永安中学",
    "烟洲中学": "中山市烟洲中学",
    "二中": "中山市第二中学",
    "龙山": "中山市龙山中学",
    "杨仙逸": "中山市杨仙逸中学",
    "东升": "中山市东升高级中学",
    "榄中住宿": "中山市小榄中学",
    "榄中走读": "中山市小榄中学",
    "东区住宿": "中山市东区中学",
    "东区走读": "中山市东区中学",
    "濠头住宿": "中山市濠头中学",
    "濠头走读": "中山市濠头中学",
    "古镇住宿": "中山市古镇高级中学",
    "迪茵（公）": "中山市迪茵公学",
    "弘科（公）": "中山市弘科未来学校",
    "西湾（公）": "中山市西湾外国语学校",
    "华实（自）": "中山市华辰实验中学",
    "博文": "中山市广东博文学校",
    "德恒": "中山市民众德恒学校",
    "光正": "中山市光正实验学校",
    "西湾（自）": "中山市西湾外国语学校",
    "三鑫": "中山市三鑫学校",
    "卓雅": "中山市卓雅外国语学校",
    "中港": "中山市中港英文学校",
    "迪茵（自）": "中山市迪茵公学",
    "弘科（自）": "中山市弘科未来学校",
    "宁徽": "中山市宁徽学校",
}

# 各条目的boarding和fee_type信息
ENTRY_BOARDING = {
    "榄中住宿": "住宿", "榄中走读": "走读",
    "东区住宿": "住宿", "东区走读": "走读",
    "濠头住宿": "住宿", "濠头走读": "走读",  # 注意：濠头2025住宿463走读473
    "古镇住宿": "住宿",
}

ENTRY_FEE_TYPE = {
    "华实（自）": "自费", "迪茵（自）": "自费", "弘科（自）": "自费", "西湾（自）": "自费",
    "博文": "自费", "德恒": "自费", "光正": "自费", "三鑫": "自费", "卓雅": "自费", "中港": "自费",
}

# ── 参数 ────────────────────────────────────────
β = -0.0151
PE_BOOST = 27
MATH_BOOST = 3  # 2026数学比2025更容易，预计抬高分线2-3分


def get_s25_lookup(cur):
    """构建2025 A类分查找: (db_name, boarding, fee_type) -> score
    查询时按 score 降序，确保走读/住宿同时存在时取高分那条。
    """
    cur.execute("""
        SELECT s.name, a.boarding_type, a.fee_type, ROUND(a.min_score) as score
        FROM admission_scores a
        JOIN schools s ON a.school_id = s.school_id
        WHERE a.year = 2025 AND (a.plan_type LIKE '%A类%' OR a.plan_type = '普通高中')
        ORDER BY s.name, a.boarding_type, a.min_score DESC
    """)
    lookup = {}
    for name, boarding, fee_type, score in cur.fetchall():
        boarding = boarding or '/'
        fee_type = fee_type or '公费'
        key = (name, boarding, fee_type)
        # 如果已存在相同key，取更优的（已按score降序，第一个即可）
        if key not in lookup:
            lookup[key] = score
    return lookup

def lookup_s25(lookup: dict, db_name: str, boarding: str, fee_type: str) -> float | None:
    """带fallback的s25查找"""
    boarding = boarding or '/'
    fee_type = fee_type or '公费'
    # 1) 精确匹配
    val = lookup.get((db_name, boarding, fee_type))
    if val is not None:
        return val
    # 2) 走读/住宿 -> 匹配另一个
    other_boarding = '走读' if boarding == '住宿' else '住宿'
    val = lookup.get((db_name, other_boarding, fee_type))
    if val is not None:
        return val
    # 3) 用 '/' 匹配
    val = lookup.get((db_name, '/', fee_type))
    if val is not None:
        return val
    # 4) 任何boarding
    for (n, b, f), v in lookup.items():
        if n == db_name and f == fee_type:
            return v
    return None


def get_quota_changes(cur):
    """获取2025→2026 A类名额变化"""
    cur.execute("""
        SELECT s.name,
               COALESCE(SUM(CASE WHEN p.year=2025 THEN p.quota END), 0) AS q25,
               COALESCE(SUM(CASE WHEN p.year=2026 THEN p.quota END), 0) AS q26
        FROM schools s
        JOIN plans p ON s.school_id = p.school_id
        WHERE (p.plan_type LIKE '%A类%' OR p.plan_type = '普通高中')
          AND p.batch = '第一批'
          AND p.year IN (2025, 2026)
        GROUP BY s.school_id
    """)
    return {row[0]: (row[1], row[2]) for row in cur.fetchall()}


def get_2025_b(cur):
    cur.execute("""
        SELECT s.name, a.fee_type, ROUND(a.min_score) as score
        FROM admission_scores a
        JOIN schools s ON a.school_id = s.school_id
        WHERE a.year = 2025 AND a.plan_type = '普通高中-B类计划'
    """)
    b_map = {}
    for name, fee_type, score in cur.fetchall():
        b_map[(name, fee_type or '公费')] = score
    return b_map


def calc_model_pred(s25: float, q25: int, q26: int):
    if q25 <= 0:
        return None
    return round(s25 + β * (q26 - q25) + PE_BOOST, 0)


def fusion_weight(delta_ratio: float) -> float:
    """根据名额变化比例 -> 得分率法权重"""
    abs_ratio = abs(delta_ratio)
    if abs_ratio <= 0.15:
        return 0.7
    elif abs_ratio >= 0.40:
        return 0.3
    else:
        t = (abs_ratio - 0.15) / 0.25
        return 0.7 - t * 0.4


def merge(sr_pred: float, model_pred: float | None, q25: int, q26: int) -> float:
    if model_pred is None:
        return sr_pred
    if q25 > 0:
        delta_ratio = (q26 - q25) / q25
        w_sr = fusion_weight(delta_ratio)
    else:
        w_sr = 0.5
    return round(w_sr * sr_pred + (1 - w_sr) * model_pred + MATH_BOOST, 0)


def main():
    conn = sqlite3.connect(str(DB))
    cur = conn.cursor()

    s25_lookup = get_s25_lookup(cur)
    quota_changes = get_quota_changes(cur)
    b25_map = get_2025_b(cur)

    school_id_map = {row[1]: row[0] for row in cur.execute("SELECT school_id, name FROM schools")}

    # ── 写入辅助函数 ───────────────────────────
    def insert_score(sid, plan_type, min_score, subj_req, total_req, boarding, fee_type, version):
        cur.execute("""
            INSERT INTO admission_scores
            (school_id, year, batch, plan_type, school_type, min_score,
             subject_grade_req, total_grade_req, boarding_type, fee_type, campus, version)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (sid, 2026, '第一批', plan_type, '普通高中', min_score,
               subj_req, total_req, boarding, fee_type, '', version))

    # ── 生成并写入两版 ───────────────────────────
    cur.execute("DELETE FROM admission_scores WHERE year = 2026")
    conn.commit()

    print(f"{'别名':<14} {'学校名':<16} {'B/费':<4} {'25分':>4} {'25名':>5} {'26名':>5} {'Δ名%':>7} {'趋势推':>6} {'模型推':>6} {'综合版':>6} {'得分率版':>6}")
    print("=" * 100)
    inserted = 0

    # --- A类公办/参公 ---
    for alias, (sr_a, sr_b) in SCORE_RATE_PRED.items():
        db_name = NAME_MAP[alias]
        boarding = ENTRY_BOARDING.get(alias)
        fee_type = ENTRY_FEE_TYPE.get(alias, '公费')
        if alias in ['华实（公费）', '迪茵（公）', '弘科（公）', '西湾（公）']:
            fee_type = '参公'

        s25_val = lookup_s25(s25_lookup, db_name, boarding or '/', fee_type)
        q25, q26 = quota_changes.get(db_name, (0, 0))
        model_a = calc_model_pred(s25_val or 0, q25, q26) if s25_val else None
        final_a = merge(sr_a, model_a, q25, q26)

        delta_str = f"{(q26 - q25) / q25 * 100:+.1f}%" if q25 > 0 else "N/A"
        model_str = f"{model_a:.0f}" if model_a else "N/A"
        s25_str = f"{s25_val:.0f}" if s25_val else "N/A"

        print(f"{alias:<14} {db_name:<16} {boarding or '/':<4} {s25_str:>4} {q25:>5} {q26:>5} {delta_str:>7} {sr_a:>6.0f} {model_str:>6} {final_a:>6.0f} {sr_a:>6.0f}")

        sid = school_id_map.get(db_name)
        if sid:
            # 综合评估版: 融合预测
            insert_score(sid, '普通高中-A类计划', final_a,
                        'B等级或以上', 12, boarding or '/', fee_type, '综合评估版')
            inserted += 1
            # 得分率版: 纯粹得分率推算
            insert_score(sid, '普通高中-A类计划', float(sr_a),
                        'B等级或以上', 12, boarding or '/', fee_type, '得分率版')
            inserted += 1

        # B类
        if sr_b:
            b_fee_type = '公费' if fee_type in ('公费', '参公') else fee_type
            b25_val = b25_map.get((db_name, b_fee_type))
            model_b = calc_model_pred(b25_val, q25, q26) if b25_val else (model_a + 4 if model_a else None)
            final_b = merge(sr_b, model_b, q25, q26)

            cur.execute("""
                SELECT subject_grade_req, total_grade_req
                FROM admission_scores
                WHERE school_id = ? AND year = 2025 AND plan_type = '普通高中-B类计划'
                  AND fee_type = ? LIMIT 1
            """, (sid, b_fee_type))
            grade_row = cur.fetchone()
            subj_req = grade_row[0] if grade_row else 'B等级或以上'
            total_req = grade_row[1] if grade_row else 12

            # 综合评估版
            insert_score(sid, '普通高中-B类计划', final_b,
                        subj_req, total_req, '/', b_fee_type, '综合评估版')
            inserted += 1
            # 得分率版
            insert_score(sid, '普通高中-B类计划', float(sr_b),
                        subj_req, total_req, '/', b_fee_type, '得分率版')
            inserted += 1

    # --- 民办自费 A类 ---
    print("--- 民办自费 ---")
    for alias, sr_a in PRIVATE_PRED.items():
        db_name = NAME_MAP[alias]
        fee_type = '自费'
        boarding = '/'

        s25_val = lookup_s25(s25_lookup, db_name, '/', '自费')
        q25, q26 = quota_changes.get(db_name, (0, 0))
        model_a = calc_model_pred(s25_val or 0, q25, q26) if s25_val else None
        # 民办自费直接用得分率推算值
        final_a = sr_a

        model_str = f"{model_a:.0f}" if model_a else "N/A"
        s25_str = f"{s25_val:.0f}" if s25_val else "N/A"

        print(f"{alias:<14} {db_name:<16} {boarding:<4} {s25_str:>4} {q25:>5} {q26:>5} N/A      {sr_a:>6.0f} {model_str:>6} {final_a:>6.0f} {sr_a:>6.0f}")

        sid = school_id_map.get(db_name)
        if sid:
            # 民办自费两版相同（只有得分率推算一种来源）
            insert_score(sid, '普通高中-A类计划', float(final_a),
                        '/', 0, '/', '自费', '综合评估版')
            inserted += 1
            insert_score(sid, '普通高中-A类计划', float(sr_a),
                        '/', 0, '/', '自费', '得分率版')
            inserted += 1

    conn.commit()

    # ── 验证 ─────────────────────────────────────
    cur.execute("SELECT version, COUNT(*) FROM admission_scores WHERE year = 2026 GROUP BY version")
    print(f"\n✅ 成功写入 2026年分数线:")
    for r in cur.fetchall():
        print(f"   {r[1]} 条 [{r[0]}]")

    print("\n📊 综合评估版 A类排行:")
    cur.execute("""
        SELECT s.name, a.min_score, a.boarding_type, a.fee_type
        FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
        WHERE a.year = 2026 AND a.plan_type = '普通高中-A类计划'
          AND a.version = '综合评估版'
        ORDER BY a.min_score DESC LIMIT 15
    """)
    for row in cur.fetchall():
        print(f"  {row[0]:<16} {row[1]:>6.0f}分  {row[2]:<4}{row[3]:<4}")

    print("\n📊 得分率版 A类排行:")
    cur.execute("""
        SELECT s.name, a.min_score, a.boarding_type, a.fee_type
        FROM admission_scores a JOIN schools s ON a.school_id = s.school_id
        WHERE a.year = 2026 AND a.plan_type = '普通高中-A类计划'
          AND a.version = '得分率版'
        ORDER BY a.min_score DESC LIMIT 15
    """)
    for row in cur.fetchall():
        print(f"  {row[0]:<16} {row[1]:>6.0f}分  {row[2]:<4}{row[3]:<4}")

    conn.close()


if __name__ == '__main__':
    main()
