"""冒烟测试：只覆盖不依赖网络的纯逻辑（汉化、参数校验、文件名）。
运行：python -m pytest tests/test_smoke.py -v
注意：系统 python 可能没有 flask/pandas，需要在装好依赖的环境（或 Docker 镜像）里跑。
"""
import os
import sys
import types

import pytest

# data_tool.py 在项目根，导入前把根目录加进 path
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import data_tool as dt  # noqa: E402


# ---------- 汉化：_auto_label ----------
class TestAutoLabel:
    def test_explicit_dict_field(self):
        """COLUMN_LABELS 已收录的字段优先用显式中文名。"""
        import pandas as pd
        df = pd.DataFrame([{"teacherName": "张三", "courseDate": "2025-01-01"}])
        out = dt._localize_df(df)
        assert "教师姓名" in out.columns
        assert "上课日期" in out.columns

    def test_auto_label_word(self):
        """词级兜底：courseName → 课程名称。"""
        assert dt._auto_label("courseName") == "课程名称"

    def test_auto_label_content(self):
        assert dt._auto_label("feedbackContent") == "反馈内容"

    def test_auto_label_score(self):
        assert dt._auto_label("homeworkScore") == "作业成绩"

    def test_auto_label_phrase_greedy(self):
        """跨词词组贪心匹配：避免「未 on 时间」这类怪列名。"""
        assert "按时" in dt._auto_label("notOnTimeUploadNum")
        assert "学年" in dt._auto_label("examSchoolYear")
        assert "签到" in dt._auto_label("attendanceSignInTime")

    def test_auto_label_unknown_keeps_original(self):
        """完全未知的字段保留英文名，不翻出乱码。"""
        assert dt._auto_label("zzzUnknownXyz") == "zzzUnknownXyz"

    def test_localize_keeps_all_columns(self):
        """未收录字段不丢列，排在已收录字段之后。"""
        import pandas as pd
        df = pd.DataFrame([{"teacherName": "张三", "zzzUnknown": 1}])
        out = dt._localize_df(df)
        assert "zzzUnknown" in out.columns   # 未收录字段保留
        assert "教师姓名" in out.columns      # 已收录字段中文化


# ---------- 参数校验：/fetch 缺字段返回 400 ----------
class TestFetchValidation:
    @pytest.fixture
    def client(self):
        dt.app.config["TESTING"] = True
        with dt.app.test_client() as c:
            yield c

    def test_missing_token(self, client):
        resp = client.post("/fetch", json={"modelType": "feedback", "dept": "math",
                                           "startDate": "2025-01-01", "endDate": "2025-01-31"})
        assert resp.status_code == 400
        assert "token" in resp.get_json()["error"]

    def test_missing_model_type(self, client):
        resp = client.post("/fetch", json={"token": "x", "dept": "math",
                                           "startDate": "2025-01-01", "endDate": "2025-01-31"})
        assert resp.status_code == 400

    def test_bad_dept(self, client):
        resp = client.post("/fetch", json={"token": "x", "modelType": "feedback", "dept": "nope",
                                           "startDate": "2025-01-01", "endDate": "2025-01-31"})
        assert resp.status_code == 400

    def test_eval_needs_year_term(self, client):
        """阶段评估必须带 学年/学期。"""
        resp = client.post("/fetch", json={"token": "x", "modelType": "evaluate_analysis", "dept": "math"})
        assert resp.status_code == 400
        assert "学年" in resp.get_json()["error"]


# ---------- 配置接口 ----------
class TestConfig:
    def test_config_endpoint(self):
        dt.app.config["TESTING"] = True
        with dt.app.test_client() as c:
            resp = c.get("/config")
            assert resp.status_code == 200
            data = resp.get_json()
            assert "campus" in data
            assert data["pageSize"] == dt.PAGE_SIZE
            assert data["deadline"] == dt.SCRAPE_DEADLINE
