"""Volunteer Information Microservice — Flask application.
Exports Flask app object for gateway integration.
All routes prefixed with /api/volunteer/
"""

from flask import Flask, jsonify, request
import traceback
import os

from src.config import SUPPORTED_YEARS
from src import repository, engine


def _safe_float(val, default=0.0):
    """安全转换请求参数为 float，空字符串/None 返回 default。"""
    if val is None or (isinstance(val, str) and val.strip() == ""):
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default


def _safe_int(val, default=0):
    """安全转换请求参数为 int，空字符串/None/非法值 返回 default。"""
    if val is None or (isinstance(val, str) and val.strip() == ""):
        return default
    try:
        return int(float(val))
    except (ValueError, TypeError):
        return default


# Create Flask app
app = Flask(__name__)


# ── 全局错误处理 ──────────────────────────────────────────
@app.errorhandler(Exception)
def handle_exception(e):
    tb = traceback.format_exc()
    print(f"[ERROR] {e}\n{tb}")
    return jsonify({"error": str(e)}), 500


# ── 健康检查端点 ──────────────────────────────────────────

@app.route("/api/volunteer/health", methods=["GET"])
def health_check():
    """健康检查端点"""
    return jsonify({
        "status": "healthy",
        "service": "volunteer-info",
        "version": "1.0.0"
    })


# ── API: 学校列表 ──────────────────────────────────────────

@app.route("/api/volunteer/schools", methods=["GET"])
def get_schools():
    """获取所有学校列表"""
    schools = repository.get_all_schools()
    return jsonify(schools)


# ── API: 招生计划 ──────────────────────────────────────────

@app.route("/api/volunteer/plans", methods=["GET"])
def get_plans():
    """获取某年份的招生计划"""
    year = _safe_int(request.args.get("year"), 2025)
    plans = repository.get_plans_by_year(year)
    return jsonify(plans)


# ── API: 分数线 ────────────────────────────────────────────

@app.route("/api/volunteer/scores", methods=["GET"])
def get_scores():
    """获取某年份、某类型的分数线"""
    year = _safe_int(request.args.get("year"), 2025)
    # 前端传小写 "all"，兼容大写 "ALL" 与其他 code；统一转大写后匹配
    plan_type = (request.args.get("type") or "A").strip().upper()

    TYPE_CN = {
        "IND": "指标生",
        "ART": "艺术生",
        "SELF": "学科类自主招生",
        "34": "3+4中本贯通",
        "HW": "港澳台班",
        "FL": "外国语班",
        "VOC": "中职学校",
    }

    if plan_type == "ALL":
        data = repository.get_all_scores_by_year(year)
    elif plan_type in TYPE_CN:
        data = repository.get_scores_by_year_type(year, TYPE_CN[plan_type])
    else:
        data = repository.get_scores_by_year_type(year, plan_type)
    return jsonify(data)


# ── API: 指标分配 ──────────────────────────────────────────

@app.route("/api/volunteer/indicators", methods=["GET"])
def get_indicators():
    """获取指标分配数据"""
    year = _safe_int(request.args.get("year"), 2025)
    # 前端传 camelCase juniorSchool / schoolId，兼容下划线形式
    junior_school = request.args.get("juniorSchool") or request.args.get("junior_school", "")
    school_id = request.args.get("schoolId") or request.args.get("school_id", "")

    if junior_school:
        data = repository.get_indicators_by_junior(junior_school, year)
    elif school_id:
        data = repository.get_indicators_by_year_and_school(year, school_id)
    else:
        data = repository.get_indicators_by_year(year)
    return jsonify(data)


# ── API: 执行模拟匹配 ──────────────────────────────────────

@app.route("/api/volunteer/match", methods=["POST"])
def match():
    """执行模拟匹配

    请求体 (JSON):
    {
        "user_score": 580,           // 文化分+体育分总分
        "user_grades": {             // 等级字典，可选
            "bio": "B+",
            "geo": "A",
            "his": "B",
            "pol": "A",
            "phy": "B+",
            "che": "B",
            "pe": "A"
        },
        "year": 2025,                // 年份
        "plan_type": "A"             // 计划类型前缀: A 或 B
    }
    """
    data = request.get_json() or {}

    # 前端传 camelCase（totalScore/score/planType/grades），兼容下划线形式
    user_score = _safe_float(
        data.get("user_score") if data.get("user_score") is not None
        else data.get("totalScore") if data.get("totalScore") is not None
        else data.get("score"),
        0,
    )
    user_grades = data.get("user_grades") or data.get("grades") or {}
    year = _safe_int(data.get("year"), 2025)
    plan_type = data.get("planType") or data.get("plan_type") or "A"

    if user_score <= 0:
        return jsonify({"error": "user_score is required and must be > 0"}), 400

    scores_data = repository.get_scores_for_match(year, plan_type)
    result = engine.simulate_match(user_score, user_grades, scores_data, plan_type)

    return jsonify(result)


# ── API: 推荐中职/技工学校 ──────────────────────────────────

@app.route("/api/volunteer/recommend", methods=["POST"])
def recommend():
    """推荐中职/技工学校

    请求体 (JSON):
    {
        "user_score": 450,           // 文化分+体育分总分
        "year": 2026,                // 年份
        "plan_type": "VOC"           // 可选，默认推荐所有中职类型
    }
    """
    data = request.get_json() or {}

    # 前端传 {year, score}，兼容 user_score / totalScore
    user_score = _safe_float(
        data.get("user_score") if data.get("user_score") is not None
        else data.get("score") if data.get("score") is not None
        else data.get("totalScore"),
        0,
    )
    year = _safe_int(data.get("year"), 2026)

    if user_score <= 0:
        return jsonify({"error": "user_score is required and must be > 0"}), 400

    vocational_data = repository.get_vocational_scores(year)

    # 如果使用了回退年份数据，按PE满分比例折算总分
    adjusted_total = user_score
    fallback_year = None
    if vocational_data and vocational_data[0].get("fallback_year"):
        from src.config import PE_FULL_SCORE
        fb_year = vocational_data[0]["fallback_year"]
        curr_pe_full = PE_FULL_SCORE.get(year, 50)
        fb_pe_full = PE_FULL_SCORE.get(fb_year, 50)
        # 这里假设用户传入的已包含体育分，不再单独处理PE折算
        # 如需要精确折算，前端应传入 culture_score 和 pe_score 分开
        adjusted_total = user_score
        fallback_year = fb_year

    recommendations = engine.recommend_vocational(adjusted_total, year, vocational_data)

    return jsonify({
        "total_score": user_score,
        "adjusted_total": adjusted_total if adjusted_total != user_score else None,
        "year": year,
        "fallback_year": fallback_year,
        "recommendations": recommendations,
    })


# ── 导出业务逻辑函数供网关调用 ─────────────────────────────

# 这些函数可以直接被网关/其他服务导入调用，不经过HTTP
def get_all_schools():
    """获取所有学校列表（供网关直接调用）"""
    return repository.get_all_schools()


def get_plans_by_year(year: int):
    """获取某年份招生计划（供网关直接调用）"""
    return repository.get_plans_by_year(year)


def get_scores_by_year_type(year: int, plan_type: str):
    """获取分数线（供网关直接调用）"""
    TYPE_CN = {
        "IND": "指标生",
        "ART": "艺术生",
        "SELF": "学科类自主招生",
        "34": "3+4中本贯通",
        "HW": "港澳台班",
        "FL": "外国语班",
        "VOC": "中职学校",
    }
    if plan_type == "ALL":
        return repository.get_all_scores_by_year(year)
    elif plan_type in TYPE_CN:
        return repository.get_scores_by_year_type(year, TYPE_CN[plan_type])
    else:
        return repository.get_scores_by_year_type(year, plan_type)


def get_indicators_data(year: int, junior_school: str = "", school_id: str = ""):
    """获取指标数据（供网关直接调用）"""
    if junior_school:
        return repository.get_indicators_by_junior(junior_school, year)
    elif school_id:
        return repository.get_indicators_by_year_and_school(year, school_id)
    else:
        return repository.get_indicators_by_year(year)


def simulate_match_logic(user_score: float, user_grades: dict, year: int, plan_type: str):
    """模拟匹配核心逻辑（供网关直接调用）"""
    scores_data = repository.get_scores_for_match(year, plan_type)
    return engine.simulate_match(user_score, user_grades, scores_data, plan_type)


def recommend_vocational_logic(user_score: float, year: int):
    """推荐中职核心逻辑（供网关直接调用）"""
    vocational_data = repository.get_vocational_scores(year)
    fallback_year = None
    if vocational_data and vocational_data[0].get("fallback_year"):
        fallback_year = vocational_data[0]["fallback_year"]
    recommendations = engine.recommend_vocational(user_score, year, vocational_data)
    return {
        "total_score": user_score,
        "year": year,
        "fallback_year": fallback_year,
        "recommendations": recommendations,
    }


if __name__ == "__main__":
    # 从环境变量读取端口，默认5932
    port = int(os.environ.get("PORT", 5932))
    app.run(host="0.0.0.0", port=port, debug=False)