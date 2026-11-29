#!/usr/bin/env python3
"""从 Scores 表反推 Plans 表的 boarding_type 和 fee_type。

对于同 school_id+year+plan_type 下有多条 Plans 记录但 boarding/fee 相同的情况，
根据 Scores 表中对应记录的 boarding_type 和 fee_type 进行修正。

逻辑：
1. 找出 plans 中同 school_id+year+plan_type 有多条记录但 boarding+fee 无法区分的组
2. 从 scores 中查找该组对应的 boarding_type/fee_type 组合
3. 按 quota 大小排序，将 scores 中的 boarding/fee 组合依次赋给 plans 行
"""

import sqlite3

DB = "data/v2_simulation.db"

def main():
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # 1. 找出需要修正的 plans 组（同 school+year+plan_type 有多条，且 boarding+fee 都一样）
    dup_groups = cur.execute("""
        SELECT school_id, year, plan_type, COUNT(*) as cnt,
               COUNT(DISTINCT boarding_type || '/' || fee_type) as distinct_bf
        FROM plans
        GROUP BY school_id, year, plan_type
        HAVING cnt > 1 AND distinct_bf = 1
    """).fetchall()

    print(f"需要修正的组: {len(dup_groups)}")

    fixed = 0
    for g in dup_groups:
        sid, year, ptype = g['school_id'], g['year'], g['plan_type']

        # 获取该组的 plans 行（按 quota DESC 排序，大名额在前）
        plan_rows = cur.execute("""
            SELECT plan_id, quota, boarding_type, fee_type
            FROM plans
            WHERE school_id = ? AND year = ? AND plan_type = ?
            ORDER BY quota DESC
        """, (sid, year, ptype)).fetchall()

        # 从 scores 获取该组的 boarding/fee 组合
        score_combos = cur.execute("""
            SELECT DISTINCT boarding_type, fee_type
            FROM admission_scores
            WHERE school_id = ? AND year = ? AND plan_type = ?
            ORDER BY boarding_type, fee_type
        """, (sid, year, ptype)).fetchall()

        if not score_combos:
            # Scores 也没有区分，跳过
            # 对于像东区中学这种有走读/住宿区分但 plans 两条都是住宿的
            # 尝试用 boarding_type 从 '/' 修正
            print(f"  跳过 {sid} {year} {ptype} - Scores 无记录")
            continue

        if len(score_combos) != len(plan_rows):
            print(f"  注意: {sid} {year} {ptype} - plans有{len(plan_rows)}条, scores有{len(score_combos)}种组合")
            # 尝试匹配：如果 plans 比 scores 多，可能有些是走读/住宿拆分
            # 如果 scores 比 plans 多，不太可能

        # 按 quota 从大到小和 score combo 排序匹配
        # 策略：住宿 > 走读，参公 > 自费（大名额配住宿/参公）
        # 先排序 score_combos: 住宿在前，参公在前
        def combo_sort_key(c):
            b = c['boarding_type'] or '/'
            f = c['fee_type'] or '/'
            b_rank = 0 if '住宿' in b else (1 if '走读' in b else 2)
            f_rank = 0 if '参公' in f else (1 if '公费' in f else 2)
            return (b_rank, f_rank)

        sorted_combos = sorted(score_combos, key=combo_sort_key)

        for i, plan in enumerate(plan_rows):
            if i < len(sorted_combos):
                combo = sorted_combos[i]
                new_bt = combo['boarding_type'] if combo['boarding_type'] else '/'
                new_ft = combo['fee_type'] if combo['fee_type'] else '/'

                cur.execute("""
                    UPDATE plans SET boarding_type = ?, fee_type = ?
                    WHERE plan_id = ?
                """, (new_bt, new_ft, plan['plan_id']))
                fixed += 1
                print(f"  修正 plan_id={plan['plan_id']}: {new_bt}/{new_ft} (quota={plan['quota']})")

    # 2. 同样处理同 school+year+plan_type 有多条且 boarding/fee 已经区分的，但和 scores 不一致的
    # 对于 fee_type='/' 的记录，如果 scores 中对应有具体 fee_type，也修正
    single_fixes = cur.execute("""
        SELECT p.plan_id, p.school_id, p.year, p.plan_type, p.boarding_type, p.fee_type, p.quota
        FROM plans p
        WHERE p.fee_type = '/' AND p.year = 2025
        AND EXISTS (
            SELECT 1 FROM admission_scores sc
            WHERE sc.school_id = p.school_id AND sc.year = p.year
            AND sc.plan_type = p.plan_type AND sc.fee_type != '/'
        )
    """).fetchall()

    print(f"\nfee_type 为'/'但有 scores 记录的: {len(single_fixes)}")

    conn.commit()
    conn.close()
    print(f"\n共修正 {fixed} 条 plans 记录")

if __name__ == "__main__":
    main()
