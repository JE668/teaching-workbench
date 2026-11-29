"""
录取模拟引擎 — 纯逻辑，不碰数据库。

核心职责:
  1. 解析数据库中的等级要求字符串 (如 "B等级或以上")
  2. 将用户等级与学校等级要求比对
  3. 计算分差并划分"冲/稳/保"区间
  4. 处理 C 等级特殊规则 (体育素质分 = 0)
"""

from __future__ import annotations

import math
import re

from src.config import (
    GRADE_RANK,
    NO_REQUIREMENT,
    PROB_K,
    PROB_MIDPOINT,
    RUSH_LOW,
    STABLE_LOW,
    STABLE_HIGH,
    SUBJECT_MAP,
    GRADE_TOP_SCHOOLS,
    GRADE_TOP_TOTAL,
    GRADE_PUBLIC_TOTAL,
)
from src.repository import _safe_float


# ── 录取率概率 ────────────────────────────────────────────

def admission_probability(diff: float) -> float:
    """
    基于分差估算录取概率 (logistic S 形曲线)。
    P(diff) = 1 / (1 + exp(-k * (diff - midpoint)))

    典型值:
      diff=-20 → 1%
      diff=-10 → 6%
      diff=  0 → 29%
      diff= +5 → 50%
      diff=+10 → 71%
      diff=+20 → 94%
    """
    try:
        p = 1.0 / (1.0 + math.exp(-PROB_K * (diff - PROB_MIDPOINT)))
        return round(p * 100, 0)
    except OverflowError:
        return 100.0 if diff > PROB_MIDPOINT else 0.0


def prob_label(prob: float) -> str:
    """将概率转为文字标签。"""
    if prob >= 85:
        return "稳妥"
    elif prob >= 50:
        return "可冲"
    elif prob >= 25:
        return "冒险"
    else:
        return "希望渺茫"


# ── 等级解析 ────────────────────────────────────────────

def parse_grade_requirement(req_str: str | None) -> str | None:
    """
    解析数据库中的 subject_grade_req 字段。
    格式示例: "B等级或以上" → "B"
              "/" → None (无要求)
              None → None
    """
    if not req_str or req_str.strip() == NO_REQUIREMENT:
        return None
    m = re.match(r"([AB]\+?)", req_str.strip())
    return m.group(1) if m else None


def parse_total_grade_req(req_str) -> int | None:
    """
    解析 total_grade_req 字段 — 这是一个数字 (如 12, 9, 8)。
    "/" → None (无要求)
    支持传入 int / float / str 类型。
    """
    if req_str is None:
        return None
    s = str(req_str).strip()
    if s == NO_REQUIREMENT or s == "":
        return None
    try:
        return int(float(s))
    except (ValueError, TypeError):
        return None


# ── 等级校验 ────────────────────────────────────────────

def compute_grade_total(user_grades: dict[str, str]) -> int:
    """计算用户等级总分 (A类: 生物/地理/历史/道法, 满分20分)"""
    total = 0
    for key in ("bio", "geo", "his", "pol"):
        g = user_grades.get(key, "C")
        rank = GRADE_RANK.get(g, 99)
        total += max(0, 5 - rank)
    return total



def check_grade_pass(
    user_grades: dict[str, str],
    subject_grade_req: str | None,
    total_grade_req,
    plan_type: str,
    school_id: str | None = None,
    fee_type: str = "",
    attr: str = "",
) -> tuple[bool, str | None]:
    """
    等级校验。

    核心原则：一所学校的每条收费条线（公费/参公/折价/自费）是独立的志愿，
    等级要求以**该条线自带的 subject_grade_req / total_grade_req** 为准。
      - 公费/参公线：通常有「单科B或以上」+「总分9或12」要求
      - 折价自费/自费线：通常无等级要求（字段为 "/" 或空）→ 直接通过

    硬编码规则仅作为**数据缺失时的兜底**：
      1) 单科B：纪中/一中/侨中/桂山 要求每科≥B
      2) 等级总分 < 12：禁报 纪中/一中/侨中/桂山
      3) 等级总分 < 12：禁报 华辰(2001008)参公收费
      4) 等级总分 < 9 ：禁报 所有公办普通高中
    """
    total = compute_grade_total(user_grades)

    # ── 优先：读取该条线自带的等级要求 ─────────────────────
    # 单科等级要求（如 "B等级或以上" → "B"）
    req_sub = parse_grade_requirement(subject_grade_req)
    if req_sub:
        subjects = SUBJECT_MAP.get(plan_type or "A", SUBJECT_MAP["A"])
        for key, label in subjects.items():
            user_g = user_grades.get(key, "C")
            if GRADE_RANK.get(user_g, 99) > GRADE_RANK.get(req_sub, 3):
                return False, f"{label}未达{req_sub}等级要求"

    # 总分等级要求（如 9 / 12）—— 参公/公费线数据自带
    req_total = parse_total_grade_req(total_grade_req)
    if req_total is not None and total < req_total:
        return False, f"等级总分{total}未达{req_total}"

    # ── 兜底：硬编码规则（仅当数据未明确给出该类要求时生效）──
    # 1) 单科 B（纪中/一中/侨中/桂山）
    if school_id in GRADE_TOP_SCHOOLS and not req_sub:
        subjects = SUBJECT_MAP.get(plan_type or "A", SUBJECT_MAP["A"])
        for key, label in subjects.items():
            user_g = user_grades.get(key, "C")
            if GRADE_RANK.get(user_g, 99) > GRADE_RANK.get("B", 3):
                return False, f"{label}未达B等级要求"

    # 2) 等级总分 < 12（纪中/一中/侨中/桂山）
    if total < GRADE_TOP_TOTAL and school_id in GRADE_TOP_SCHOOLS and req_total is None:
        return False, f"等级总分{total}未达{GRADE_TOP_TOTAL}"

    # 3) 等级总分 < 12（华辰参公收费）
    if total < GRADE_TOP_TOTAL and school_id == "2001008" and fee_type == "参公" and req_total is None:
        return False, f"等级总分{total}未达{GRADE_TOP_TOTAL}"

    # 4) 等级总分 < 9（所有公办普通高中，政策级，不受单条线数据影响）
    if total < GRADE_PUBLIC_TOTAL and attr == "公办":
        return False, f"等级总分{total}未达{GRADE_PUBLIC_TOTAL}"

    return True, None


def has_c_grade(user_grades: dict[str, str]) -> bool:
    """检查用户是否有 C 等级 (体育素质分将为 0)。"""
    return any(g == "C" for g in user_grades.values())


def check_c_grade_block(user_grades: dict[str, str], attr: str, fee_type: str, plan_type: str) -> tuple[bool, str | None]:
    """
    C 等级阻塞规则：考查科目有 C 等级的，不能填报：
    1. 所有公办学校（任何计划类型）
    2. 民办参公收费的 自主招生/指标生/A类/B类 计划
    
    Returns (is_allowed, reason_if_blocked)
    """
    if not has_c_grade(user_grades):
        return True, None

    # 1) 公办 → 全部不能报
    if attr == "公办":
        return False, "考查科目有C等级，不能填报公办学校"

    # 2) 民办参公收费 → 限制自主招生/指标生/A类/B类
    if fee_type == "参公":
        if any(kw in plan_type for kw in ["自主招生", "指标生", "A类", "B类"]):
            return False, "考查科目有C等级，不能填报民办参公收费的自主招生/指标生/A类/B类计划"

    return True, None


# ── 模拟匹配 ────────────────────────────────────────────

def simulate_match(
    user_score: float,
    user_grades: dict[str, str],
    scores_data: list[dict],
    plan_type: str,
) -> dict:
    """
    执行完整的录取模拟匹配。

    参数:
      user_score: 用户中考总分 (不含体育素质分)
      user_grades: {"bio": "B+", "geo": "A", "his": "A", "pol": "B+"}
      scores_data: repository.get_scores_for_match() 返回的分数线列表
      plan_type: "A" or "B"

    返回:
    {
    "rush": [...], # 冲 (-10 ≤ 分差 ≤ 0)
    "stable": [...], # 稳 (0 < 分差 ≤ 15)
    "backup": [...], # 保 (分差 > 15)
    "grade_failed": [...], # 等级不达标
    "has_c_grade": bool, # 是否有 C 等级
    "c_grade_note": str, # C 等级提示
    }
    """
    rush = []
    stable = []
    backup = []
    grade_failed = []

    # 如果用户没传任何等级，跳过等级校验（视为无等级要求）
    skip_grade_check = len(user_grades) == 0

    for row in scores_data:
        raw_score = row.get("min_score")
        min_score = _safe_float(raw_score)
        if min_score <= 0:
            continue
        school_name = row.get("school_name", "")
        batch = row.get("batch", "")
        plan_type_label = row.get("plan_type", "")
        boarding_type = row.get("boarding_type", "")
        fee_type = row.get("score_fee_type", "")

        # 等级校验（仅用户传入等级时执行）
        if not skip_grade_check:
            passed, reason = check_grade_pass(
                user_grades,
                row.get("subject_grade_req"),
                row.get("total_grade_req"),
                plan_type,
                row.get("school_id"),
                fee_type=row.get("score_fee_type", ""),
                attr=row.get("attr", ""),  # ⚠️ 不是 score_attr！_scores_join_schools 返回的是 attr
            )
            if not passed:
                grade_failed.append({
                    "school_name": school_name,
                    "batch": batch,
                    "plan_type": plan_type_label,
                    "min_score": min_score,
                    "grade_reason": reason,
                })
                continue

        # C 等级阻塞：不能报公办 + 民办参公的自主/指标/A/B
        c_allowed, c_reason = check_c_grade_block(
            user_grades, row.get("attr", ""), fee_type, plan_type_label
        )
        if not c_allowed:
            grade_failed.append({
                "school_name": school_name,
                "batch": batch,
                "plan_type": plan_type_label,
                "min_score": min_score,
                "grade_reason": c_reason,
            })
            continue

        diff = round(user_score - min_score, 1)
        prob = admission_probability(diff)

        item = {
            "school_name": school_name,
            "school_id": row.get("school_id", ""),
            "batch": batch,
            "plan_type": plan_type_label,
            "boarding_type": boarding_type,
            "fee_type": fee_type,
            "min_score": min_score,
            "diff": diff,
            "prob": prob,
        }

        if diff < RUSH_LOW:
            # 低于冲区间下限 → 未达线，不归类
            continue
        elif diff <= STABLE_LOW:
            # -10 ≤ diff ≤ 0 → 冲
            rush.append(item)
        elif diff <= STABLE_HIGH:
            # 0 < diff ≤ 15 → 稳
            stable.append(item)
        else:
            # diff > 15 → 保
            backup.append(item)

    c_grade = has_c_grade(user_grades)
    c_note = ""
    if c_grade:
        c_note = "注意：您有考查科目获得C等级。根据规定：①所有公办学校（含A类/B类/指标生/自主招生/外国语班/港澳台班/中职等）均不可填报；②民办参公收费的自主招生/指标生/A类/B类计划不可填报。仅限填报民办普通高中自费生计划。"

    return {
        "rush": rush,
        "stable": stable,
        "backup": backup,
        "grade_failed": grade_failed,
        "has_c_grade": c_grade,
        "c_grade_note": c_note,
    }


def recommend_vocational(
    user_score: float,
    year: int,
    vocational_scores: list[dict],
) -> list[dict]:
    """
    为用户推荐中职/技工学校和专业。
    逻辑说明:
      - 按各专业分数线与用户分差排列
      - 3+4中本贯通按高分数线(470+), 中职学校按低分数线排序
      - 若使用的不是当年数据则标记 fallback_year

    返回:
    [
      {
        "school_name": str,
        "plan_type": str,
        "batch": str,
        "min_score": float,
        "diff": float,  # 用户分 - 录取分
        "school_avg": float | None,  # 该学校该年所有专业均分(辅助判断学校档次)
        "fallback_year": int | None,  # 如果使用了往年数据, 标记回退年份
      }
    ]
    """
    if not vocational_scores:
        return []

    fallback_year = vocational_scores[0].get("fallback_year")

    # 按学校聚合, 计算该学校的整体均分(用于区分学校档次)
    from collections import defaultdict
    school_stats = defaultdict(lambda: {"scores": [], "count": 0, "types": set()})
    for r in vocational_scores:
        sid = r["school_id"]
        school_stats[sid]["scores"].append(r["min_score"])
        school_stats[sid]["count"] += 1
        school_stats[sid]["types"].add(r.get("plan_type", ""))
        # 缓存第一个出现的学校名
        if "name" not in school_stats[sid]:
            school_stats[sid]["name"] = r["school_name"]

    # 对每所学校，只保留两条：3+4（如有）取 diff 最高的，中职取 diff 最高的
    # 避免同一个学校几十个专业全部列出来
    best_per_school = {}  # {(school_id, type_key): {score_item}}

    for r in vocational_scores:
        min_score = _safe_float(r.get("min_score"))
        if min_score <= 0:
            continue
        sid = r["school_id"]
        # 计算该学校该类型下 diff 最高的那条
        type_key = "3+4" if "3+4" in (r.get("plan_type", "")) else "voc"

        valid_scores = [s for s in school_stats[sid]["scores"] if s is not None]
        school_avg = sum(valid_scores) / len(valid_scores) if valid_scores else min_score
        diff = round(user_score - min_score, 1)

        key = (sid, type_key)
        # 保留 diff 最高的
        prev = best_per_school.get(key)
        if prev is None or diff > prev["diff"]:
            # 过滤: 3+4差距超过30分的不推荐, 中职差距超过50分的不推荐
            if type_key == "3+4" and diff < -30:
                continue
            if type_key == "voc" and diff < -50:
                continue
            best_per_school[key] = {
                "school_name": r["school_name"],
                "plan_type": r.get("plan_type", ""),
                "batch": r.get("batch", ""),
                "min_score": min_score,
                "diff": diff,
                "school_avg": round(school_avg, 0),
                "fallback_year": fallback_year,
                "major_name": r.get("major_name", ""),
                "boarding_type": r.get("boarding_type", ""),
                "attr": r.get("attr", ""),
                "school_type": r.get("school_type", ""),
            }

    results = list(best_per_school.values())

    # 排序: 先按 plan_type (3+4 > 中职), 再按 |diff| 升序（最接近用户分数的排前面）
    def sort_key(item):
        type_rank = 0 if "3+4" in item["plan_type"] else 1
        return (type_rank, abs(item["diff"]))

    results.sort(key=sort_key)
    # 最多返回 12 条，避免前端列表过长
    return results[:12]
