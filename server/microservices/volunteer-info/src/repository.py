"""
数据访问层 — 将原 SQL 查询转换为 JSON 文件读取。
适用环境: Vercel Serverless (读写速度快, 不依赖 SQLite 连接)
"""

import json
import os

# ── JSON 加载辅助 ────────────────────────────────────────

_CACHE = {}

def _load_json(filename: str) -> list[dict]:
    """加载 JSON 数据并简单缓存。"""
    if filename in _CACHE:
        return _CACHE[filename]
    path = os.path.join(os.path.dirname(__file__), '..', 'data', filename)
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
            _CACHE[filename] = data
            return data
    except Exception as e:
        print(f"Error loading {filename}: {e}")
        return []

# ── 通用工具 ─────────────────────────────────────────────

def _safe_float(val, default=0.0) -> float:
    if val is None:
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default

def _school_name_with_campus(school_name: str | None, campus: str | None) -> str:
    if campus:
        return f"{school_name}({campus})"
    return school_name or ""

# ── Schools ─────────────────────────────────────────────

def get_all_schools() -> list[dict]:
    return [{
        "school_id": s["school_id"], "name": s["name"],
        "attr": s["attr"], "fee_type": s["fee_type"],
        "school_type": s["school_type"]
    } for s in _load_json('schools.json')]

def get_all_school_names() -> list[str]:
    return sorted([s["name"] for s in _load_json('schools.json')])

def get_school_by_id(school_id: str) -> dict | None:
    for s in _load_json('schools.json'):
        if s["school_id"] == school_id:
            return {
                "school_id": s["school_id"], "name": s["name"],
                "attr": s["attr"], "fee_type": s["fee_type"],
                "school_type": s["school_type"]
            }
    return None

# ── Plans ───────────────────────────────────────────────

def get_plans_by_year(year: int) -> list[dict]:
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    plans = _load_json('plans.json')

    rows = []
    for p in plans:
        if int(p["year"]) != year:
            continue
        s = school_map.get(p["school_id"], {})
        rows.append({
            "plan_id": p.get("plan_id"),
            "school_id": p["school_id"],
            "school_name": _school_name_with_campus(s.get("name"), p.get("campus")),
            "attr": s.get("attr"),
            "fee_type": s.get("fee_type"),
            "year": p["year"],
            "batch": p["batch"],
            "plan_type": p["plan_type"],
            "quota": p.get("quota"),
            "campus": p.get("campus")
        })
    # 按 s.name, campus, batch, plan_type 排序
    rows.sort(key=lambda x: (x["school_name"].split("(")[0] if x["school_name"] else "", x.get("campus") or "", x.get("batch") or "", x.get("plan_type") or ""))
    return rows

# ── Indicator Quotas ────────────────────────────────────

def get_indicators_by_junior(junior_school: str, year: int) -> list[dict]:
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    quotas = _load_json('indicator_quotas.json')

    rows = []
    for q in quotas:
        if int(q["year"]) != year:
            continue
        if q.get("junior_school") and junior_school.lower() not in q["junior_school"].lower():
            continue
        s = school_map.get(q["school_id"], {})
        rows.append({
            "indicator_id": q.get("indicator_id"),
            "school_id": q["school_id"],
            "school_name": _school_name_with_campus(s.get("name"), q.get("campus")),
            "junior_school": q.get("junior_school"),
            "year": q["year"],
            "quota": q.get("quota"),
            "campus": q.get("campus")
        })
    rows.sort(key=lambda x: (x["school_name"] or "", x.get("campus") or ""))
    return rows

def get_indicators_by_junior_multi_year(junior_school: str) -> list[dict]:
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    quotas = _load_json('indicator_quotas.json')
    scores = _load_json('scores.json')

    def _get_a_score(sid, yr):
        for sc in scores:
            if sc["school_id"] == sid and int(sc["year"]) == yr and sc["plan_type"] and "A类计划" in sc["plan_type"]:
                return sc["min_score"]
        return None

    rows = []
    for q in quotas:
        if q.get("junior_school") and junior_school.lower() not in q["junior_school"].lower():
            continue
        s = school_map.get(q["school_id"], {})
        # 找指标生分数线
        ind_score = None
        subject_grade = None
        total_grade = None
        for sc in scores:
            if (sc["school_id"] == q["school_id"] and int(sc["year"]) == int(q["year"])
                    and sc["plan_type"] == "指标生" and sc.get("junior_school") == q.get("junior_school")):
                ind_score = sc["min_score"]
                subject_grade = sc["subject_grade_req"]
                total_grade = sc["total_grade_req"]
                break
        a_score = _get_a_score(q["school_id"], int(q["year"]))
        rows.append({
            "school_name": _school_name_with_campus(s.get("name"), q.get("campus")),
            "school_attr": s.get("attr"),
            "junior_school": q.get("junior_school"),
            "year": q["year"],
            "quota": q.get("quota"),
            "campus": q.get("campus"),
            "indicator_score": ind_score,
            "subject_grade_req": subject_grade,
            "total_grade_req": total_grade,
            "a_score": a_score
        })
    rows.sort(key=lambda x: (x["school_name"] or "", x.get("campus") or "", int(x["year"]) if x["year"] else 0))
    return rows

def get_indicator_matrix(junior_school: str) -> dict:
    raw = get_indicators_by_junior_multi_year(junior_school)
    if not raw:
        return {"junior_school": junior_school, "years": [], "rows": []}

    years = sorted({r["year"] for r in raw if r["year"] and int(r["year"]) >= 2023}, reverse=True)
    year_strs = [str(y) for y in years]

    schools_map = {}
    school_order = []
    school_id_of_name = {}  # name → school_id（用于排序）
    campus_sort_key = {"金字山校区": 0, "丰山校区": 1, None: 2, "": 2}
    tail_school_ids = {"2001011"}

    def _add_school(name, attr, sid):
        if name not in schools_map:
            schools_map[name] = {"school_name": name, "school_attr": attr, "cols": {}}
            school_id_of_name[name] = sid
            school_order.append(name)

    seen = set()
    for r in raw:
        sid = r.get("school_id", "")
        campus = r.get("campus")
        if sid == "2001002":
            key = (sid, campus)
            if key not in seen:
                seen.add(key)
                _add_school(_school_name_with_campus(r["school_name"], campus if campus else None), r["school_attr"], sid)
        else:
            _add_school(_school_name_with_campus(r["school_name"], None), r["school_attr"], sid)

    # 按 school_id 排序
    school_order.sort(key=lambda n: school_id_of_name.get(n, "999999"))

    # 填充 cols
    for r in raw:
        sid = r.get("school_id", "")
        campus = r.get("campus")
        if sid == "2001002":
            name = _school_name_with_campus(r["school_name"], campus if campus else None)
        else:
            name = _school_name_with_campus(r["school_name"], None)
        y = str(r["year"])
        ind = r.get("indicator_score")
        a = r.get("a_score")
        diff = round(ind - a, 0) if ind is not None and a is not None else None
        if name in schools_map:
            schools_map[name]["cols"][y] = {
                "quota": r.get("quota"),
                "indicator_score": ind,
                "a_score": a,
                "a_diff": diff
            }

    return {
        "junior_school": raw[0].get("junior_school") if raw[0].get("junior_school") else junior_school,
        "years": year_strs,
        "rows": [schools_map[n] for n in school_order]
    }

def get_junior_school_list() -> list[str]:
    quotas = _load_json('indicator_quotas.json')
    names = set()
    for q in quotas:
        js = q.get("junior_school")
        if js:
            names.add(js)
    return sorted(names)

def get_indicators_by_year(year: int) -> list[dict]:
    """获取某年全部指标分配数据（含初中学校、指标生分数、A类最低分数、分差）。"""
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    quotas = _load_json('indicator_quotas.json')
    scores = _load_json('scores.json')

    rows = []
    for q in quotas:
        if int(q["year"]) != year:
            continue
        s = school_map.get(q["school_id"], {})
        # 指标生分数
        ind_score = None
        for sc in scores:
            if (sc["school_id"] == q["school_id"] and int(sc["year"]) == year
                    and sc["plan_type"] == "指标生" and sc.get("junior_school") == q.get("junior_school")):
                ind_score = sc["min_score"]
                break
        # A类最低
        a_score = None
        for sc in scores:
            if sc["school_id"] == q["school_id"] and int(sc["year"]) == year and sc["plan_type"] and "A类计划" in sc["plan_type"]:
                if a_score is None or (sc["min_score"] is not None and sc["min_score"] < a_score):
                    a_score = sc["min_score"]
        rows.append({
            "school_id": q["school_id"],
            "school_name": _school_name_with_campus(s.get("name"), q.get("campus")),
            "attr": s.get("attr"),
            "fee_type": s.get("fee_type"),
            "junior_school": q.get("junior_school"),
            "quota": q.get("quota"),
            "campus": q.get("campus"),
            "indicator_score": ind_score,
            "a_score": a_score,
            "a_diff": round(ind_score - a_score, 0) if ind_score is not None and a_score is not None else None,
            "batch": "提前批"
        })
    rows.sort(key=lambda x: (x["school_id"] or "", x.get("campus") or "", x.get("junior_school") or ""))
    return rows

def get_high_school_list_for_indicators(year: int) -> list[dict]:
    quotas = _load_json('indicator_quotas.json')
    sc_map = {s["school_id"]: s["name"] for s in _load_json('schools.json')}
    seen = set()
    result = []
    for q in quotas:
        if int(q["year"]) == year:
            sid = q["school_id"]
            if sid not in seen:
                seen.add(sid)
                result.append({"school_id": sid, "name": sc_map.get(sid, "")})
    result.sort(key=lambda x: x["school_id"])
    return result

def get_indicator_summary(year: int) -> list[dict]:
    rows = get_indicators_by_year(year)
    # 按 school_id + campus 聚合
    groups = {}
    for r in rows:
        key = (r["school_id"], r.get("campus"))
        if key not in groups:
            groups[key] = {
                "school_name": r["school_name"],
                "attr": r["attr"],
                "campus": r.get("campus"),
                "total_quota": 0,
                "junior_count": set(),
                "min_indicator_score": None,
                "max_indicator_score": None,
                "a_score": r.get("a_score")
            }
        g = groups[key]
        g["total_quota"] = (g["total_quota"] or 0) + (r["quota"] or 0)
        if r.get("junior_school"):
            g["junior_count"].add(r["junior_school"])
        ind = r.get("indicator_score")
        if ind is not None:
            if g["min_indicator_score"] is None or ind < g["min_indicator_score"]:
                g["min_indicator_score"] = ind
            if g["max_indicator_score"] is None or ind > g["max_indicator_score"]:
                g["max_indicator_score"] = ind

    result = []
    for key, g in groups.items():
        result.append({
            "school_name": g["school_name"],
            "attr": g["attr"],
            "campus": g["campus"],
            "total_quota": g["total_quota"],
            "junior_count": len(g["junior_count"]),
            "min_indicator_score": g["min_indicator_score"],
            "max_indicator_score": g["max_indicator_score"],
            "a_score": g["a_score"],
            "a_diff": round(g["a_score"] - g["min_indicator_score"], 0) if g["a_score"] is not None and g["min_indicator_score"] is not None else None
        })
    return result

def get_indicators_by_year_and_school(year: int, school_id: str) -> list[dict]:
    rows = get_indicators_by_year(year)
    return [r for r in rows if r["school_id"] == school_id]

# ── Admission Scores ────────────────────────────────────

def _scores_join_schools(scores: list[dict], schools: dict) -> list[dict]:
    """将 scores 与 schools 数据合并"""
    result = []
    for sc in scores:
        s = schools.get(sc["school_id"], {})
        result.append({
            "school_id": sc["school_id"],
            "school_name": _school_name_with_campus(s.get("name"), sc.get("campus")),
            "attr": s.get("attr"),
            "fee_type": s.get("fee_type"),
            "score_id": sc.get("score_id"),
            "year": sc["year"],
            "batch": sc["batch"],
            "plan_type": sc["plan_type"],
            "school_type": sc["school_type"],
            "campus": sc.get("campus"),
            "min_score": sc["min_score"],
            "subject_grade_req": sc["subject_grade_req"],
            "total_grade_req": sc["total_grade_req"],
            "major_name": sc["major_name"],
            "boarding_type": sc["boarding_type"],
            "junior_school": sc["junior_school"],
            "score_fee_type": sc["fee_type"]
        })
    return result

def get_scores_by_year_type(year: int, plan_type_prefix: str) -> list[dict]:
    scores = _load_json('scores.json')
    schools = {s["school_id"]: s for s in _load_json('schools.json')}

    filtered = []
    for sc in scores:
        if int(sc["year"]) != year:
            continue
        if plan_type_prefix in ("A", "B"):
            if f"{plan_type_prefix}类计划" not in (sc["plan_type"] or ""):
                continue
        elif sc["plan_type"] != plan_type_prefix:
            continue
        filtered.append(sc)

    result = _scores_join_schools(filtered, schools)
    result.sort(key=lambda x: _safe_float(x["min_score"]), reverse=True)
    return result

def get_all_scores_by_year(year: int) -> list[dict]:
    filtered = [sc for sc in _load_json('scores.json') if int(sc["year"]) == year]
    schools = {s["school_id"]: s for s in _load_json('schools.json')}
    result = _scores_join_schools(filtered, schools)
    result.sort(key=lambda x: _safe_float(x["min_score"]), reverse=True)
    return result

def get_scores_for_match(year: int, plan_type_prefix: str) -> list[dict]:
    scores = _load_json('scores.json')
    schools = {s["school_id"]: s for s in _load_json('schools.json')}

    filtered = []
    for sc in scores:
        if int(sc["year"]) != year:
            continue
        # 计划类型
        if plan_type_prefix in ("A", "B"):
            if f"{plan_type_prefix}类计划" not in (sc["plan_type"] or ""):
                continue
        elif sc["plan_type"] != plan_type_prefix:
            continue
        filtered.append(sc)

    result = _scores_join_schools(filtered, schools)
    result.sort(key=lambda x: _safe_float(x["min_score"]), reverse=True)
    return result

def get_scores_comparison(year: int) -> list[dict]:
    filtered = [
        sc for sc in _load_json('scores.json')
        if int(sc["year"]) == year and sc.get("plan_type") and "类计划" in sc["plan_type"]
    ]
    schools = {s["school_id"]: s for s in _load_json('schools.json')}
    result = []
    for sc in filtered:
        s = schools.get(sc["school_id"], {})
        result.append({
            "school_name": _school_name_with_campus(s.get("name"), sc.get("campus")),
            "attr": s.get("attr"),
            "score_fee_type": sc["fee_type"],
            "plan_type": sc["plan_type"],
            "boarding_type": sc["boarding_type"],
            "campus": sc.get("campus"),
            "min_score": sc["min_score"]
        })
    return result

def get_vocational_scores(year: int) -> list[dict]:
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    scores = _load_json('scores.json')

    fallback_year = None
    results = []
    for y in range(year, 2022, -1):
        chunk = []
        for sc in scores:
            if int(sc["year"]) != y:
                continue
            if sc.get("plan_type") in ("中职学校", "3+4中本贯通"):
                s = school_map.get(sc["school_id"], {})
                chunk.append({
                    "school_id": sc["school_id"],
                    "school_name": _school_name_with_campus(s.get("name"), sc.get("campus")),
                    "attr": s.get("attr"),
                    "fee_type": s.get("fee_type"),
                    "school_type": s.get("school_type"),
                    "score_id": sc.get("score_id"),
                    "batch": sc["batch"],
                    "plan_type": sc["plan_type"],
                    "min_score": sc["min_score"],
                    "boarding_type": sc["boarding_type"],
                    "score_fee_type": sc["fee_type"],
                    "major_name": sc["major_name"],
                    "campus": sc.get("campus"),
                    "fallback_year": fallback_year
                })
        if chunk:
            results = chunk
            if y != year:
                fallback_year = y
                for r in results:
                    r["fallback_year"] = fallback_year
            break
    return results


def get_detailed_enrollment(year: int) -> list[dict]:
    plans = _load_json('plans.json')
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}

    result = []
    for p in plans:
        if int(p["year"]) != year:
            continue
        s = school_map.get(p["school_id"], {})
        result.append({
            "school_id": p["school_id"],
            "high_school": s.get("name"),
            "school_attr": s.get("attr"),
            "batch": p["batch"],
            "plan_type": p["plan_type"],
            "plan_count": p.get("quota"),
            "fee_type": s.get("fee_type"),
            "boarding_type": p.get("boarding_type"),
            "plan_fee_type": p.get("fee_type"),
            "campus": p.get("campus")
        })
    result.sort(key=lambda x: (x["school_id"] or "", x.get("campus") or "", x.get("batch") or "", x.get("plan_type") or "", x.get("boarding_type") or "", x.get("plan_fee_type") or ""))
    return result

def get_scores_by_school(school_id: str) -> list[dict]:
    filtered = [sc for sc in _load_json('scores.json') if sc["school_id"] == school_id]
    schools = {s["school_id"]: s for s in _load_json('schools.json')}
    result = _scores_join_schools(filtered, schools)
    result.sort(key=lambda x: int(x["year"]) if x["year"] else 0, reverse=True)
    return result

def get_plans_by_school_multi_year(school_id: str) -> list[dict]:
    plans = _load_json('plans.json')
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}

    result = []
    for p in plans:
        if p["school_id"] != school_id:
            continue
        s = school_map.get(p["school_id"], {})
        result.append({
            "school_name": s.get("name"),
            "year": p["year"],
            "batch": p["batch"],
            "plan_type": p["plan_type"],
            "quota": p.get("quota"),
            "boarding_type": p.get("boarding_type"),
            "plan_fee_type": p.get("fee_type"),
            "campus": p.get("campus")
        })
    result.sort(key=lambda x: (int(x["year"]) if x["year"] else 0, x.get("campus") or "", x.get("plan_type") or "", x.get("boarding_type") or "", x.get("plan_fee_type") or ""), reverse=True)
    return result

def _fetch_by_plan_type(plans, school_map, year, plan_type_filter, order_key=None):
    """通用函数：按计划类型过滤 plans"""
    result = []
    for p in plans:
        if int(p["year"]) != year:
            continue
        if not p.get("quota") or p["quota"] <= 0:
            continue
        s = school_map.get(p["school_id"], {})
        result.append({
            "school_id": p["school_id"],
            "name": _school_name_with_campus(s.get("name"), p.get("campus")),
            "attr": s.get("attr"),
            "boarding_type": p.get("boarding_type"),
            "fee_type": p.get("fee_type"),
            "quota": p.get("quota"),
            "plan_type": p["plan_type"],
            "campus": p.get("campus"),
        })
    return result

def get_volunteer_options(year: int) -> dict:
    plans = _load_json('plans.json')
    schools_raw = _load_json('schools.json')
    school_map = {s["school_id"]: s for s in schools_raw}
    scores = _load_json('scores.json')

    def _f(pt_like):
        res = []
        for p in plans:
            if int(p["year"]) != year:
                continue
            if not p.get("quota") or p["quota"] <= 0:
                continue
            pt = p["plan_type"] or ""
            if isinstance(pt_like, str):
                if pt_like not in pt:
                    continue
            s = school_map.get(p["school_id"], {})
            res.append({
                "school_id": p["school_id"],
                "name": _school_name_with_campus(s.get("name"), p.get("campus")),
                "attr": s.get("attr"),
                "boarding_type": p.get("boarding_type"),
                "fee_type": p.get("fee_type"),
                "quota": p.get("quota"),
                "plan_type": p["plan_type"],
                "campus": p.get("campus")
            })
        return res

    # 分数线参考
    score_refs = []
    for sc in scores:
        if int(sc["year"]) == year and sc["min_score"] is not None:
            score_refs.append({
                "school_id": sc["school_id"],
                "plan_type": sc["plan_type"],
                "boarding_type": sc["boarding_type"],
                "fee_type": sc["fee_type"],
                "campus": sc.get("campus"),
                "min_score": sc["min_score"],
                "subject_grade_req": sc["subject_grade_req"],
                "total_grade_req": sc["total_grade_req"]
            })

    # 指标生学校列表
    ind_schools = set()
    for p in plans:
        if int(p["year"]) == year and p.get("plan_type") == "指标生":
            ind_schools.add(p["school_id"])

    return {
        "early_self": _f("学科类自主招生"),
        "early_fl": _f("外国语班"),
        "early_art": _f("艺术类"),
        "early_sport": _f("高水平运动队"),
        "early_ind": _f("指标生"),
        "early_hw": _f("港澳台"),
        "early_34": _f("3+4中本贯通"),
        "first_b": _f("B类"),
        "first_a": _f("A类"),
        "first_vocational": _f("中职学校试点专业计划"),
        "second_vocational": _f("本市中职学校"),
        "third_vocational": _f("外市中职学校"),
        "scores_ref": score_refs,
        "indicator_school_ids": list(ind_schools)
    }

def reset_cache():
    """重置缓存（用于测试/reload）"""
    _CACHE.clear()
