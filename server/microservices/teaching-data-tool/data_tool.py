from flask import Flask, render_template, request, send_file, jsonify
import requests
import pandas as pd
import time
import io
import os
import re
import uuid
import base64
import threading
import logging
import math
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from functools import wraps

# JWT：workbench 主服务签发的令牌，代理层原样透传 Authorization
import jwt

app = Flask(__name__)

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("data_tool")

# --- 🎯 核心配置 ---

def _https_env(name, fallback):
    """读取第三方平台 https 地址；默认用中性占位，避免把真实域名写进仓库。"""
    raw = (os.environ.get(name) or "").strip()
    url = (raw or fallback).rstrip("/")
    if not url.startswith("https://"):
        raise ValueError(f"{name} 必须是合法的 https 地址，当前值：{url}")
    return url


TEACHING_BASE = _https_env("TEACHING_BASE_URL", "https://teaching.example.test")
SSO_BASE = _https_env("SSO_BASE_URL", "https://login.example.test")


def _env(name, fallback):
    """环境变量取值：空串/纯空白视为未设置。

    compose 里写 ${BRANCH_ID:-} 时变量一定存在（只是值为空），
    os.environ.get(name, fallback) 会返回 ""，校区就变成全空的假 ID，
    抓取"成功"但一条数据都没有 —— 比不设置更难排查。
    """
    raw = os.environ.get(name)
    return raw.strip() if raw and raw.strip() else fallback

URL_CONFIG = {
    "feedback": TEACHING_BASE + "/tea_api/v1/mon/feedback/detail",
    "tutorplan": TEACHING_BASE + "/tea_api/v1/mon/tutorplan/detail",
    "evaluate_analysis": TEACHING_BASE + "/tea_api/v1/mon/evaluateanalysis/detail",
    "prepare": TEACHING_BASE + "/tea_api/management/statistics/v2/1v1/prepare-leasons/details",
}

DEPT_MAP = {
    "math": {"name": "数学组", "id": _env("DEPT_MATH_ID", "DEPT_MATH")},
    "science": {"name": "理综组", "id": _env("DEPT_SCIENCE_ID", "DEPT_SCIENCE")},
    "arts": {"name": "文科组", "id": _env("DEPT_ARTS_ID", "DEPT_ARTS")},
}

# 按 fetch_id 隔离每次查询的数据，避免多用户/多次查询互相覆盖
# 导出表头中文化：未收录的字段保留原名，排在已收录字段之后（平台改字段时不会丢列）
COLUMN_LABELS = {
    "科组": "科组", "统计口径": "统计口径",
    "branchName": "分公司", "campusName": "学习中心", "departmentName": "科组（平台）",
    "teacherName": "教师姓名", "teacherNo": "教师工号",
    "subjectName": "科目", "gradeName": "年级", "className": "班级",
    "studentName": "学生姓名", "studentNo": "学生学号",
    "courseDate": "上课日期", "courseTime": "上课时间",
    "courseTagName": "课程标签", "courseTypeName": "课程类型",
    "stateName": "状态", "studentCount": "学生人数",
    "courseNum": "课次量", "newStuCourseNum": "新学生课次量",
    "mustUploadNum": "应上传", "uploadNum": "已上传",
    "notOnTimeUploadNum": "未按时上传", "notUploadNum": "未上传", "uploadRate": "完成率",
    "totalMustUploadNum": "应阶测科次", "totalUploadNum": "按时完成科次",
    "totalNotOnTimeUploadNum": "未按时完成科次", "totalNotUploadNum": "待完成科次",
    "evaluateRate": "覆盖率", "tutorRate": "完成率",
    "planNum": "计划数", "finishNum": "完成数",
    "createTime": "创建时间", "updateTime": "更新时间", "remark": "备注",
}
COLUMN_ORDER = [
    "科组", "统计口径", "分公司", "学习中心", "教师姓名", "教师工号", "科目", "年级", "班级",
    "学生姓名", "学生学号", "上课日期", "上课时间", "课程标签", "课程类型", "状态", "学生人数",
    "课次量", "新学生课次量", "应上传", "已上传", "未按时上传", "未上传", "完成率",
    "应阶测科次", "按时完成科次", "未按时完成科次", "待完成科次", "覆盖率",
    "计划数", "完成数", "创建时间", "更新时间", "备注",
]

# 跨词词组（键为小写连写）：先把 ontime / signin / schoolyear 这类连续片段整体
# 翻掉，避免逐词拼出"签到入时间""学年年"这类怪列名。贪心时优先匹配长词组。
FIELD_PHRASES = {
    "ontime": "按时", "signin": "签到", "signout": "签退",
    "schoolyear": "学年", "coursehour": "课时",
}
# 词级词典：兜底翻译字典里没收录的英文字段（按驼峰/下划线拆词后逐词翻译）。
# 只收录"整词翻译不粘连"的词；遇到纯未知词原样保留，保证不翻出乱码或丢列。
WORD_LABELS = {
    "course": "课程", "teacher": "教师", "student": "学生", "stu": "学生",
    "subject": "科目", "grade": "年级", "class": "班级", "branch": "分公司",
    "campus": "学习中心", "department": "科组", "section": "校区",
    "state": "状态", "status": "状态", "count": "人数", "num": "数", "rate": "率",
    "upload": "上传", "must": "应", "not": "未", "time": "时间", "date": "日期",
    "total": "总", "evaluate": "评估", "tutor": "个辅", "plan": "计划",
    "finish": "完成", "create": "创建", "update": "更新", "remark": "备注",
    "exam": "考试", "term": "学期", "feedback": "反馈", "prepare": "备课",
    "new": "新", "hour": "课时", "no": "编号", "type": "类型", "tag": "标签",
    "name": "名称", "id": "ID", "content": "内容", "url": "链接",
    "attendance": "考勤", "sign": "签到", "listen": "听课",
    "homework": "作业", "score": "成绩", "level": "等级",
    "start": "开始", "end": "结束", "code": "编码",
    "phone": "手机号", "sex": "性别", "age": "年龄", "week": "周", "month": "月",
    "amount": "金额", "price": "价格", "order": "订单", "product": "产品",
    "goods": "商品", "refund": "退费", "pay": "支付",
}

def _split_words(name):
    """把驼峰 / 下划线 / 中划线命名字段拆成小写词列表：courseName -> [course, name]。"""
    s = re.sub(r"[_\-]+", " ", str(name))
    s = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", s)   # 驼峰处插空格
    return [w.lower() for w in s.split() if w]

def _auto_label(name):
    """词级兜底翻译：把未收录的英文字段拼成可读中文；一个词都翻不出则保留原名。
    先拆词，再从左到右贪心匹配最长片段（先跨词词组后单词），避免"签到入时间"怪列名。"""
    words = _split_words(name)
    if not words:
        return str(name)
    parts, translated, i, n = [], 0, 0, len(words)
    while i < n:
        hit = None
        for L in (3, 2, 1):   # 最长优先：连续 3 / 2 / 1 个词
            if i + L <= n:
                seg = "".join(words[i:i + L])
                zh = FIELD_PHRASES.get(seg) if L > 1 else (FIELD_PHRASES.get(seg) or WORD_LABELS.get(seg))
                if zh:
                    hit = zh
                    i += L
                    break
        if hit is None:
            parts.append(words[i])
            i += 1
        else:
            parts.append(hit)
            translated += 1
    return "".join(parts) if translated > 0 else str(name)

def _localize_df(df):
    """列名换中文，并按 COLUMN_ORDER 排；表头容错：驼峰/下划线两种写法都认。
    顺序：显式字典 → 词级兜底 → 原名，保证任何字段都尽量是中文且不丢列。"""
    if df is None or df.empty:
        return df
    snake = lambda s: "".join(["_" + c.lower() if c.isupper() else c for c in s])
    renamed = {}
    for c in df.columns:
        label = COLUMN_LABELS.get(c) or COLUMN_LABELS.get(snake(c)) or _auto_label(c)
        if label and label != c:
            renamed[c] = label
    df = df.rename(columns=renamed)
    known = [c for c in COLUMN_ORDER if c in df.columns]
    rest = [c for c in df.columns if c not in known]
    return df[known + rest]

DATA_STORE = {}  # fetch_id -> {"rows": [...], "meta": {...}}
DATA_STORE_MAX = 20
DATA_STORE_LOCK = threading.Lock()   # Flask 多线程下保护 DATA_STORE / TWO_STEP_SESSIONS

# --- workbench 集成层 ---------------------------------------------------
# 本副本被 teaching-workbench 反向代理，与上游独立部署的差别全集中在这里：
#   1. 业务路由统一挂 /api/teaching-data 前缀（serviceProxy 的 prefix 约定）
#   2. /fetch、/download 用主服务签发的 JWT 鉴权，取代上游的 TOOL_PASSCODE
#   3. 同一套逻辑再裸挂一份（无前缀），供自带调试页使用，仅回环地址可访问
#   4. 响应同时给出 snake_case（上游）与 camelCase（workbench 前端）两套字段名
API_PREFIX = "/api/teaching-data"

# JWT 配置：从环境变量读取，与 teaching-workbench 主服务共用
JWT_SECRET = os.environ.get("JWT_SECRET", "")
JWT_ALGORITHM = "HS256"

# 上游的口令校验在这里不启用：鉴权已交给 JWT，留着两套只会互相打架。
TOOL_PASSCODE = ""

if not JWT_SECRET:
    log.warning("JWT_SECRET 未设置：/fetch 与 /download 会返回 500，请通过环境变量或 server/data/.jwt_secret 提供")


def require_jwt_auth(f):
    """要求 JWT 认证的装饰器，复用 teaching-workbench 的 JWT 逻辑。"""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not JWT_SECRET:
            log.error("JWT_SECRET 未配置，无法验证令牌")
            return jsonify({"error": "服务配置错误：JWT_SECRET 未设置"}), 500

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "未提供认证令牌"}), 401

        token = auth_header.split(" ", 1)[1]
        try:
            decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
            request.user_id = decoded.get("userId")
            request.user_iat = decoded.get("iat")
        except jwt.ExpiredSignatureError:
            return jsonify({"error": "登录已过期，请重新登录", "reason": "expired"}), 401
        except jwt.InvalidTokenError:
            return jsonify({"error": "登录状态已失效，请重新登录", "reason": "invalid"}), 401

        return f(*args, **kwargs)
    return decorated_function


def _is_local_request():
    """裸路由（无前缀）只给回环地址用：容器内调试页 / 本机 curl。
    5931 一旦被映射出去，裸路由不能成为绕过 JWT 的后门。"""
    return (request.remote_addr or "") in ("127.0.0.1", "::1", "localhost")


def api_route(rule, auth=False, **options):
    """同一份 handler 同时挂到 /api/teaching-data/<rule> 与裸 <rule>。

    - 前缀路由：给 teaching-workbench 主服务代理调用，auth=True 时强制校验 JWT。
    - 裸路由：只给 debug 页 / 本机 curl 用，非回环来源直接 404；因为只有回环可达，
      不再重复校验 JWT（浏览器跳转下载带不了 Authorization 头，否则下载必然 401）。
    """
    def decorator(fn):
        guarded = require_jwt_auth(fn) if auth else fn
        app.add_url_rule(API_PREFIX + rule, fn.__name__ + "__prefixed", guarded, **options)

        @wraps(fn)
        def bare(*args, **kwargs):
            if not _is_local_request():
                return jsonify({"error": "接口不存在"}), 404
            return fn(*args, **kwargs)
        app.add_url_rule(rule, fn.__name__ + "__bare", bare, **options)
        return fn
    return decorator


# 调试页的静态资源：页面在 /api/teaching-data/ 时浏览器按相对路径取 static/app.js
@app.route(API_PREFIX + "/static/<path:filename>")
def prefixed_static(filename):
    from flask import send_from_directory
    return send_from_directory(app.static_folder, filename)


@app.errorhandler(Exception)
def _handle_unexpected(error):
    """任何未捕获异常都回 JSON。Flask 默认回 HTML 500 页，代理层拿到它只能
    给用户一句「内部服务器错误」，日志里的真实原因谁都看不到。"""
    from werkzeug.exceptions import HTTPException
    if isinstance(error, HTTPException):
        return error
    log.exception("未捕获异常 path=%s", request.path)
    return jsonify({
        "error": "教学数据服务内部错误：" + type(error).__name__ + ": " + str(error),
        "hint": "本地日志 .service-logs/teaching-data-tool.log；容器 docker logs teaching-workbench-teaching-data --tail 50",
    }), 500

# --- 统一登录（员工账号中心）自动登录配置 ---
# 链路：POST /v2/user/signin（密码 RSA 加密）→ 拿 next(含 code) → 跟随 302 →
#       GET /tea_api/v1/oauth2/callback?code= → access-token
# 地址由 SSO_BASE_URL / TEACHING_BASE_URL 环境变量配置（见上方）。
SSO_SIGNIN = SSO_BASE + "/v2/user/signin"
SSO_NEXT_PREFIX = SSO_BASE  # next 为相对路径，如 /oauth2/teaching?code=XXX
TEACHING_CALLBACK = TEACHING_BASE + "/tea_api/v1/oauth2/callback?code={code}"
# SSO 站密码加密用的 RSA 公钥（PKCS#1，前端 bundle 内置）
SSO_RSA_PUB = "-----BEGIN RSA PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwgYdR3wRh2U4cZ1wSO/p\naFGK/YvZIJL629GC6QG5UqiohU3ecMb04eJ7a3FeszVv+q0FXoVZgBhpSMGzwXsW\nkwU8swM3SZ0MZdo40EiPgKvEguqB93KvHyNZm3LFFvQkLmFFSYrJFYJZo5aHadz2\nl5XkIMjcd2SAeEQH1zOnpQe18saYFopCt4GGbKdKu82fdPxfolFXZrxThwGAe4xT\nZwGPJIlmG73pxot04ENhUctQY/uz7GbrsTpZ5KwqimvCuNxsJGSSOhaZ/UCoQjZ9\nPtKiU8+UfkwECJctcAkagG2LXMcDMMo0/HrEVDbv0hmO5uNBow4RI+efzAZvJ4qS\nOQIDAQAB\n-----END RSA PUBLIC KEY-----"

# --- 二次验证（2step）配置 ---
# 账号开启二次验证时，账密正确后 SSO 会把跳转落在 /index/user/authenticate，
# 需提交短信验证码或企业微信验证码后才发最终 code。
SSO_AUTH_PAGE = SSO_BASE + "/index/user/authenticate"
SSO_2STEP_SEND_SMS = SSO_BASE + "/v2/oauth2/2step/sms"      # {phone} 发短信码
SSO_2STEP_SEND_WX = SSO_BASE + "/v2/oauth2/2step/wxMs"      # {} 向企业微信推送码
SSO_2STEP_VERIFY_SMS = SSO_BASE + "/v2/oauth2/2step"        # {code} 短信码提交
SSO_2STEP_VERIFY_WX = SSO_BASE + "/v2/oauth2/2step/wxMsOAuth"  # {code} 企微码提交
TWO_STEP_SESSIONS = {}   # two_step_id -> {"session": requests.Session, "ts": float}
TWO_STEP_TTL = 600       # 二次验证会话有效期（秒）
# 发码冷却按「登录系统 + 规范化账号」隔离：教学平台只和自己的桶共享 60 秒间隔，
# 账号开了多个二次验证会话或换了验证方式也不能绕过。BI/Boss 在 Node 服务里另有独立桶。
TWO_STEP_SEND_COOLDOWN = 60
TWO_STEP_SEND_COOLDOWNS = {}   # bucket -> expires_at (epoch seconds)

def _normalize_account(account):
    return unicodedata.normalize("NFKC", str(account or "")).strip().casefold()

def _two_step_send_bucket(account, two_step_id):
    normalized = _normalize_account(account)
    # 老会话若没有账号，退化为按会话隔离，至少不会把不同用户混进同一个全局桶
    if normalized:
        return "teaching:" + normalized
    return "teaching:session:" + str(two_step_id or "")

def _release_two_step_cooldown(bucket, expires_at):
    with DATA_STORE_LOCK:
        if TWO_STEP_SEND_COOLDOWNS.get(bucket) == expires_at:
            TWO_STEP_SEND_COOLDOWNS.pop(bucket, None)

# --- 校区 / 分支机构配置 ---
# 默认值为中性占位；换校区时优先用环境变量，前端也可临时覆盖
DEFAULT_CAMPUS = {
    "branchId":  _env("BRANCH_ID",  "BRANCH_DEMO"),
    "branchName": _env("BRANCH_NAME", "示例分公司"),
    "campusId":  _env("CAMPUS_ID",  "ORG_DEMO"),
    "campusName": _env("CAMPUS_NAME", "示例学习中心"),
}

# --- 抓取参数 ---
PAGE_SIZE = int(os.environ.get("PAGE_SIZE", "50"))
MAX_PAGES = int(os.environ.get("MAX_PAGES", "200"))   # 单科组最大翻页数，防异常 totalPage 死循环
MAX_WORKERS = int(os.environ.get("MAX_WORKERS", "3"))   # 同时抓几个科组
RETRY_TIMES = 3                                      # 单页失败重试次数
RETRY_BACKOFF = 0.5                                  # 退避基数：0.5s / 1s / 2s
SCRAPE_DEADLINE = int(os.environ.get("SCRAPE_DEADLINE", "120"))   # 整轮抓取总时限（秒），超时提前收尾避免前端无限等待
PAGE_WORKERS = int(os.environ.get("PAGE_WORKERS", "1"))           # 科组内分页并发数：1=串行（默认，稳）；调大可加速但更易触发平台限流

class TokenInvalid(Exception):
    """平台返回 401/403：Token 失效，继续请求没有意义，直接中止整轮抓取。"""
    pass

# --- 高颜值 HTML 模板 V5.1 ---

# --- 后端抓取逻辑 ---

def _post_page(session, url, payload, headers):
    """单页请求：失败重试 RETRY_TIMES 次（0.5s/1s/2s 退避）。401/403 直接抛 TokenInvalid。"""
    last_err = None
    for attempt in range(RETRY_TIMES):
        try:
            r = session.post(url, json=payload, headers=headers, timeout=15)
            if r.status_code in (401, 403):
                raise TokenInvalid(f"HTTP {r.status_code}")
            r.raise_for_status()
            return r.json()
        except TokenInvalid:
            raise
        except (requests.exceptions.RequestException, ValueError) as e:
            last_err = e
            if attempt < RETRY_TIMES - 1:
                time.sleep(RETRY_BACKOFF * (2 ** attempt))
    raise last_err

def _build_page_payload(base_payload, dept, p, page):
    """组装某一页的请求体。"""
    payload = dict(base_payload)
    payload["baseCriteriaDto"] = {"pageNum": page, "pageSize": PAGE_SIZE}
    payload["departmentId"] = dept["id"]
    payload["departmentName"] = dept["name"]
    if p["modelType"] == "evaluate_analysis":
        payload.update({"examType": p.get("examType", ""), "schoolYear": p["schoolYear"], "term": p["term"]})
    else:
        payload.update({"startDate": p["startDate"], "endDate": p["endDate"]})
        if p["modelType"] == "prepare" and p.get("courseTags"):
            payload["courseTags"] = p["courseTags"]
    return payload

def _fetch_page(session, url, headers, payload):
    """抓单页并返回 criteria；401/403 抛 TokenInvalid。"""
    return (_post_page(session, url, payload, headers).get("data") or {}).get("criteria") or {}

def _tag_rows(items, dept, col_label):
    """给明细补 科组 / 统计口径 标记。"""
    for it in items:
        it["科组"] = dept["name"]
        if col_label:
            it["统计口径"] = col_label
    return items

def _scrape_dept(session, url, headers, base_payload, dept, col_label, p, deadline=None):
    """抓一个科组的全部分页，返回 (rows, errors, ok_pages, failed_pages, truncated)。
    先抓第 1 页拿到 totalPage；PAGE_WORKERS>1 时用线程池并发抓 2..N 页，否则串行。"""
    rows, errors = [], []
    ok_pages = failed_pages = 0
    truncated = False

    # --- 第 1 页：拿 totalPage 与首批数据 ---
    try:
        criteria = _fetch_page(session, url, headers, _build_page_payload(base_payload, dept, p, 1))
    except TokenInvalid:
        raise
    except Exception as e:
        failed_pages += 1
        errors.append(f"{dept['name']} 第1页失败（已重试{RETRY_TIMES}次）：{type(e).__name__}: {e}")
        log.warning("抓取失败 %s 第1页：%s", dept["name"], e)
        return rows, errors, ok_pages, failed_pages, truncated   # 第一页失败，总页数未知，放弃该科组

    ok_pages += 1
    total_page = criteria.get("totalPage") or 1
    items = criteria.get("result") or []
    rows.extend(_tag_rows(items, dept, col_label))

    if total_page <= 1 or not items:
        return rows, errors, ok_pages, failed_pages, truncated

    # --- 剩余页 2..N ---
    remaining = list(range(2, min(total_page, MAX_PAGES) + 1))
    if PAGE_WORKERS > 1 and len(remaining) > 1:
        # 并发抓：每个线程独立 Session（requests.Session 非线程安全）
        def fetch_one(pg):
            if deadline is not None and time.time() > deadline:
                return pg, None, "deadline"
            s = requests.Session()
            try:
                return pg, _fetch_page(s, url, headers, _build_page_payload(base_payload, dept, p, pg)), None
            except TokenInvalid:
                raise
            except Exception as e:
                return pg, None, e
            finally:
                s.close()

        workers = min(PAGE_WORKERS, len(remaining))
        pool = ThreadPoolExecutor(max_workers=workers)
        page_results = {}
        try:
            futures = {pool.submit(fetch_one, pg): pg for pg in remaining}
            for fut in as_completed(futures):
                pg = futures[fut]
                try:
                    _, crit, err = fut.result()
                except TokenInvalid:
                    pool.shutdown(wait=False, cancel_futures=True)
                    raise
                if err is None:
                    page_results[pg] = crit
                else:
                    failed_pages += 1
                    errors.append(f"{dept['name']} 第{pg}页失败：{type(err).__name__}: {err}" if err != "deadline"
                                  else f"{dept['name']} 达到整轮时限 {SCRAPE_DEADLINE}s，第{pg}页未抓取")
                    log.warning("抓取失败 %s 第%s页：%s", dept["name"], pg, err)
        finally:
            pool.shutdown(wait=True)

        ok_pages += len(page_results)
        # 按页序号还原顺序，保证 Excel 行序稳定
        for pg in sorted(page_results):
            rows.extend(_tag_rows(page_results[pg].get("result") or [], dept, col_label))
        if any("时限" in e for e in errors):
            truncated = True
    else:
        # 串行抓（默认）：稳定、对平台友好
        for pg in remaining:
            if deadline is not None and time.time() > deadline:
                errors.append(f"{dept['name']} 达到整轮时限 {SCRAPE_DEADLINE}s，已提前收尾（结果可能不完整）")
                truncated = True
                break
            try:
                crit = _fetch_page(session, url, headers, _build_page_payload(base_payload, dept, p, pg))
            except TokenInvalid:
                raise
            except Exception as e:
                failed_pages += 1
                errors.append(f"{dept['name']} 第{pg}页失败（已重试{RETRY_TIMES}次）：{type(e).__name__}: {e}")
                log.warning("抓取失败 %s 第%s页：%s", dept["name"], pg, e)
                continue
            ok_pages += 1
            page_items = crit.get("result") or []
            if not page_items:
                break
            rows.extend(_tag_rows(page_items, dept, col_label))
            time.sleep(0.05)   # 轻微限速，避免被平台当异常流量

    return rows, errors, ok_pages, failed_pages, truncated


def scrape_worker(p):
    """并行抓多个科组：每个科组独立 Session、独立线程，互不影响。"""
    headers = {"access-token": p["token"], "Content-Type": "application/json", "User-Agent": "Mozilla/5.0"}
    target_url = URL_CONFIG.get(p["modelType"])
    if not target_url:
        raise ValueError(f"未知模块：{p.get('modelType')}")
    depts = [DEPT_MAP[p["dept"]]] if p["dept"] != "all" else list(DEPT_MAP.values())

    # 校区：前端可覆盖，缺省用环境变量 / 内置默认值
    campus = {
        "branchId":   p.get("branchId")   or DEFAULT_CAMPUS["branchId"],
        "branchName": p.get("branchName") or DEFAULT_CAMPUS["branchName"],
        "campusId":   p.get("campusId")   or DEFAULT_CAMPUS["campusId"],
        "campusName": p.get("campusName") or DEFAULT_CAMPUS["campusName"],
    }

    # 统计口径（columnType）：阶段评估支持 考核率/覆盖率 两组（both=两种都抓），课前备课支持 全部/新学生
    default_col = {
        "feedback": "course_num",
        "prepare": "course_num",
        "tutorplan": "must_upload_num",
        "evaluate_analysis": "must_upload_num",
    }
    col_type = p.get("colType") or default_col.get(p["modelType"], "must_upload_num")
    if p["modelType"] == "evaluate_analysis" and col_type == "both":
        col_types = ["must_upload_num", "total_must_upload_num"]   # 考核率 + 覆盖率
    else:
        col_types = [col_type]

    # 组装任务：(口径, 口径标签, 基础 payload, 科组, 排序号)
    jobs = []
    idx = 0
    for ct in col_types:
        col_label = {"must_upload_num": "考核率", "total_must_upload_num": "覆盖率"}.get(ct) if len(col_types) > 1 else None
        base_payload = dict(campus)
        base_payload.update({"modelType": p["modelType"], "columnType": ct, "sectionId": "", "subjectId": ""})
        for dept in depts:
            jobs.append((ct, col_label, base_payload, dept, idx))
            idx += 1

    stats = {"ok_pages": 0, "failed_pages": 0, "empty_depts": [], "truncated": []}

    def run_job(job):
        ct, col_label, base_payload, dept, _ = job
        session = requests.Session()       # Session 不是线程安全的，每个科组一个
        try:
            return _scrape_dept(session, target_url, headers, base_payload, dept, col_label, p, deadline)
        finally:
            session.close()

    buckets, all_errors = [], []
    deadline = time.time() + SCRAPE_DEADLINE   # 整轮统一时限，所有科组共享
    workers = max(1, min(MAX_WORKERS, len(jobs)))
    pool = ThreadPoolExecutor(max_workers=workers)
    try:
        futures = {pool.submit(run_job, j): j for j in jobs}
        for fut in as_completed(futures):
            job = futures[fut]
            dept = job[3]
            try:
                rows, errs, ok_pages, failed_pages, truncated = fut.result()
            except TokenInvalid:
                pool.shutdown(wait=False, cancel_futures=True)
                raise
            buckets.append((job[4], rows))
            all_errors.extend(errs)
            stats["ok_pages"] += ok_pages
            stats["failed_pages"] += failed_pages
            if truncated:
                stats["truncated"].append(f"{dept['name']} 达到分页上限")
            if not rows and not failed_pages:
                stats["empty_depts"].append(dept["name"])
    finally:
        pool.shutdown(wait=True)

    buckets.sort(key=lambda x: x[0])       # 并发回来的顺序不定，按任务序号还原
    results = [row for _, rows in buckets for row in rows]
    return results, all_errors, stats


@api_route('/health')
def health():
    """健康检查：serviceProxy 与 compose healthcheck 都打这里（不带前缀的老路径已废弃）。"""
    return jsonify({
        "status": "healthy",
        "service": "teaching-data-service",
        "version": "6.0.0",
    })


@api_route('/')
def index(): return render_template('index.html')

@api_route('/config')
def config():
    """前端初始化用：默认校区与抓取参数（不含任何密钥）。"""
    return jsonify({
        "campus": DEFAULT_CAMPUS,
        "pageSize": PAGE_SIZE,
        "maxPages": MAX_PAGES,
        "retryTimes": RETRY_TIMES,
        "deadline": SCRAPE_DEADLINE,
        "pageWorkers": PAGE_WORKERS,
        # workbench 侧鉴权走 JWT（代理层透传 Authorization），不再使用访问口令
        "passcodeRequired": bool(TOOL_PASSCODE),
        "jwtRequired": True,
        # 前端「打开统一登录页」按钮用；地址来自 SSO_BASE_URL，未配置时为占位域名
        "ssoAuthPage": SSO_AUTH_PAGE,
    })

@api_route('/login', methods=['POST'])
def login():
    """账号密码自动登录：换取 access-token，免去手动 F12 抄 token。"""
    p = request.json or {}
    # workbench 前端发 account，上游网页发 username：两个都认，别再让用户吃 400
    username = (p.get('username') or p.get('account') or '').strip()
    password = p.get('password') or ''
    if not username or not password:
        return jsonify({"error": "请输入账号和密码。"}), 400

    try:
        from Crypto.Cipher import PKCS1_v1_5
        from Crypto.PublicKey import RSA
    except ImportError:
        return jsonify({"error": "服务端缺少 pycryptodome，请在 requirements 安装。"}), 500

    # 1) 密码 RSA 加密（与 SSO 前端一致：PKCS#1 v1.5）
    key = RSA.import_key(SSO_RSA_PUB)
    cipher = PKCS1_v1_5.new(key)
    enc_pwd = base64.b64encode(cipher.encrypt(password.encode('utf-8'))).decode()

    s = requests.Session()
    s.headers.update({"User-Agent": "Mozilla/5.0", "Referer": SSO_BASE + "/index/user/"})

    # 2) 登录
    try:
        r = s.post(SSO_SIGNIN, json={
            "username": username, "password": enc_pwd,
            "remember_me": False, "next": "/oauth2/teaching"
        }, timeout=15)
        r.raise_for_status()
        res = r.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        return jsonify({"error": f"登录请求失败: {type(e).__name__}: {e}"}), 502

    if not res.get('success'):
        msg = res.get('msg') or '登录失败'
        if res.get('should_pass_captcha'):
            msg += "（触发风控验证码，请稍后再试，或先用网页登录一次）"
        return jsonify({"error": msg}), 401

    # 3) 跟随 next（/oauth2/teaching?code=XXX）拿回跳
    next_path = res.get('next') or ''
    if not next_path:
        return jsonify({"error": "登录成功但未返回跳转地址。"}), 502
    from urllib.parse import urlparse, parse_qs
    code = None
    landed_auth = False
    try:
        resp = s.get(SSO_NEXT_PREFIX + next_path, timeout=15, allow_redirects=False)
        # 手动跟 302 链：账号开启二次验证时会落在 /index/user/authenticate
        for _ in range(6):
            loc = resp.headers.get('Location', '')
            if resp.status_code in (301, 302, 303, 307) and loc:
                if 'authenticate' in loc:
                    landed_auth = True
                    break
                resp = s.get(loc if loc.startswith('http') else SSO_BASE + loc,
                             timeout=15, allow_redirects=False)
                continue
            break
        # 账密正确但需要二次验证：暂存会话，前端弹出验证码面板
        if landed_auth:
            two_step_id = uuid.uuid4().hex[:12]
            TWO_STEP_SESSIONS[two_step_id] = {
                "session": s, "ts": time.time(), "account": _normalize_account(username),
            }
            # 清理过期会话
            for k in [k for k, v in TWO_STEP_SESSIONS.items() if time.time() - v["ts"] > TWO_STEP_TTL]:
                TWO_STEP_SESSIONS.pop(k, None)
            need_msg = "该账号开启了二次验证，请选择短信验证码或企业微信验证码。"
            return jsonify({
                "need_2step": True, "needTwoStep": True, "twoStepId": two_step_id,
                "methods": ["sms", "wx"],
                "msg": need_msg, "message": need_msg,
            })
        # 正常链路：code 从 next 或最终 URL 解析
        q = parse_qs(urlparse(next_path).query)
        code = (q.get('code') or [None])[0]
        if not code:
            q = parse_qs(urlparse(resp.url).query)
            code = (q.get('code') or [None])[0]
    except requests.exceptions.RequestException:
        pass
    if not code:
        return jsonify({"error": "未从登录跳转中解析到授权码。"}), 502

    # 4) code 换 access-token
    try:
        r2 = s.get(TEACHING_CALLBACK.format(code=code), timeout=15)
        r2.raise_for_status()
        token = (r2.json().get('data') or {}).get('access-token')
    except (requests.exceptions.RequestException, ValueError) as e:
        return jsonify({"error": f"换取 token 失败: {type(e).__name__}: {e}"}), 502
    if not token:
        return jsonify({"error": "授权码已失效或换取 token 未返回。"}), 401

    return jsonify({"token": token})

def _get_2step_entry(two_step_id):
    """取二次验证暂存条目，过期/不存在返回 None。"""
    entry = TWO_STEP_SESSIONS.get(two_step_id or '')
    if not entry or time.time() - entry["ts"] > TWO_STEP_TTL:
        TWO_STEP_SESSIONS.pop(two_step_id or '', None)
        return None
    entry["ts"] = time.time()
    return entry

def _get_2step_session(two_step_id):
    """取二次验证暂存会话，过期/不存在返回 None。"""
    entry = _get_2step_entry(two_step_id)
    return entry["session"] if entry else None

def _finish_login(s, redirect_uri):
    """二次验证通过后：从 redirect_uri 解析最终 code → 换 access-token。"""
    from urllib.parse import urlparse, parse_qs
    code = (parse_qs(urlparse(redirect_uri).query).get('code') or [None])[0]
    if not code:
        # redirect_uri 可能是相对路径或不含 code，兜底跟一次
        try:
            r = s.get(redirect_uri if redirect_uri.startswith('http') else SSO_BASE + redirect_uri,
                      timeout=15, allow_redirects=True)
            q = parse_qs(urlparse(r.url).query)
            code = (q.get('code') or [None])[0]
        except requests.exceptions.RequestException:
            pass
    if not code:
        return None, "验证通过但未解析到最终授权码。"
    try:
        r2 = s.get(TEACHING_CALLBACK.format(code=code), timeout=15)
        r2.raise_for_status()
        token = (r2.json().get('data') or {}).get('access-token')
    except (requests.exceptions.RequestException, ValueError) as e:
        return None, f"换取 token 失败: {type(e).__name__}: {e}"
    if not token:
        return None, "授权码已失效或换取 token 未返回。"
    return token, None

@api_route('/2step/send', methods=['POST'])
def two_step_send():
    """发送二次验证码：method=sms 需带手机号（须与账号绑定手机号一致）；method=wx 推送到企业微信。"""
    p = request.json or {}
    two_step_id = p.get('twoStepId') or ''
    entry = _get_2step_entry(two_step_id)
    if entry is None:
        return jsonify({"error": "二次验证会话已过期，请重新登录。"}), 410
    s = entry["session"]
    method = p.get('method') or 'sms'
    phone = ''
    if method == 'sms':
        phone = (p.get('phone') or '').strip()
        if not phone:
            return jsonify({"error": "请输入账号绑定的手机号。"}), 400
    elif method != 'wx':
        return jsonify({"error": "不支持的验证方式。"}), 400
    bucket = _two_step_send_bucket(entry.get('account'), two_step_id)
    now = time.time()
    with DATA_STORE_LOCK:
        for k in [k for k, v in TWO_STEP_SEND_COOLDOWNS.items() if v <= now]:
            TWO_STEP_SEND_COOLDOWNS.pop(k, None)
        until = TWO_STEP_SEND_COOLDOWNS.get(bucket)
        if until and until > now:
            retry_after = max(1, int(math.ceil(until - now)))
            busy_msg = f"验证码发送过于频繁，请 {retry_after} 秒后再试。"
            return jsonify({
                "error": busy_msg, "message": busy_msg, "retryAfter": retry_after,
            }), 429, {"Retry-After": str(retry_after)}
        reserved_until = now + TWO_STEP_SEND_COOLDOWN
        TWO_STEP_SEND_COOLDOWNS[bucket] = reserved_until
    try:
        if method == 'sms':
            r = s.post(SSO_2STEP_SEND_SMS, json={"phone": phone}, timeout=15)
        else:
            r = s.post(SSO_2STEP_SEND_WX, json={}, timeout=15)
        r.raise_for_status()
        res = r.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        _release_two_step_cooldown(bucket, reserved_until)
        return jsonify({"error": f"发送验证码失败: {type(e).__name__}: {e}"}), 502
    if not res.get('success'):
        _release_two_step_cooldown(bucket, reserved_until)
        return jsonify({"error": res.get('msg') or "验证码发送失败。"}), 401
    sent_msg = res.get('msg') or "验证码已发送，请查收。"
    return jsonify({
        "sent": True, "msg": sent_msg, "message": sent_msg,
        "retryAfter": TWO_STEP_SEND_COOLDOWN,
    }), 200, {"Retry-After": str(TWO_STEP_SEND_COOLDOWN)}

@api_route('/2step/verify', methods=['POST'])
def two_step_verify():
    """提交二次验证码，通过后自动换取 access-token。method=sms 短信码 / wx 企业微信推送码。"""
    p = request.json or {}
    s = _get_2step_session(p.get('twoStepId') or '')
    if s is None:
        return jsonify({"error": "二次验证会话已过期，请重新登录。"}), 410
    method = p.get('method') or 'sms'
    code = (p.get('code') or '').strip()
    if not code:
        return jsonify({"error": "请输入验证码。"}), 400
    url = SSO_2STEP_VERIFY_SMS if method == 'sms' else SSO_2STEP_VERIFY_WX
    try:
        r = s.post(url, json={"code": code}, timeout=15)
        r.raise_for_status()
        res = r.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        return jsonify({"error": f"验证请求失败: {type(e).__name__}: {e}"}), 502
    if not res.get('success'):
        return jsonify({"error": res.get('msg') or "验证码不正确。"}), 401
    redirect_uri = res.get('redirect_uri') or ''
    token, err = _finish_login(s, redirect_uri)
    if err:
        return jsonify({"error": err}), 502
    TWO_STEP_SESSIONS.pop(p.get('twoStepId') or '', None)  # 用完即弃
    return jsonify({"token": token})

@api_route('/fetch', methods=['POST'], auth=True)
def fetch():
    p = request.json or {}
    # 参数校验：缺字段时给明确提示，而不是 500
    missing = []
    if not (p.get('token') or '').strip(): missing.append('token')
    mt = p.get('modelType')
    if mt not in URL_CONFIG: missing.append('modelType')
    if p.get('dept') not in list(DEPT_MAP) + ['all']: missing.append('dept')
    if mt == 'evaluate_analysis':
        for k, label in (('schoolYear', '学年'), ('term', '学期')):
            if not p.get(k): missing.append(label)
    elif mt:
        for k, label in (('startDate', '开始日期'), ('endDate', '结束日期')):
            if not p.get(k): missing.append(label)
    if missing:
        return jsonify({"error": "缺少必填参数：" + "、".join(missing)}), 400

    t0 = time.time()
    try:
        rows, errors, stats = scrape_worker(p)
    except TokenInvalid as e:
        log.warning("Token 失效：%s", e)
        return jsonify({"error": "Token 已过期或无效，请重新登录获取。", "code": "token_invalid"}), 401
    except ValueError as e:
        return jsonify({"error": str(e)}), 400

    elapsed = time.time() - t0
    log.info("抓取完成 模块=%s 科组=%s 口径=%s 条数=%d 成功页=%d 失败页=%d 耗时=%.2fs",
             p.get('modelType'), p.get('dept'), p.get('colType') or '-',
             len(rows), stats['ok_pages'], stats['failed_pages'], elapsed)

    if not rows:
        campus_name = p.get('campusName') or DEFAULT_CAMPUS['campusName']
        scope = f"校区「{campus_name}」"
        if p.get('modelType') == 'evaluate_analysis':
            scope += f"，学年 {p.get('schoolYear')}，学期 {p.get('term')}，考试 {p.get('examType') or '全部'}"
        else:
            scope += f"，日期 {p.get('startDate')} ~ {p.get('endDate')}"
        msg = f"没有查到数据（{scope}）。请确认校区是否正确、Token 是否有该校区权限。"
        if errors:
            msg += " 错误详情：" + "；".join(errors[:5])
        return jsonify({"error": msg}), 400

    fetch_id = uuid.uuid4().hex[:12]
    meta = {k: v for k, v in p.items() if k != 'token'}
    with DATA_STORE_LOCK:
        DATA_STORE[fetch_id] = {"rows": rows, "meta": meta}
        if len(DATA_STORE) > DATA_STORE_MAX:
            for old_id in sorted(DATA_STORE)[:-DATA_STORE_MAX]:
                DATA_STORE.pop(old_id, None)

    mapping = {'科组': '所属组', 'teacherName': '教师', 'courseDate': '日期', 'studentName': '学生', 'stateName': '状态', 'courseTagName': '课程标签', '统计口径': '统计口径'}
    preview = [{mapping.get(k, k): v for k, v in row.items() if k in mapping} for row in rows]
    # 两套字段名同时给：上游调试页读 snake_case，workbench 前端读 camelCase。
    # 只给一套的话另一侧会 undefined，历史上就是这里统计全 0 / 直接崩。
    payload_stats = {**stats, "elapsed": round(elapsed, 2)}
    payload_stats.update({
        "okPages": stats.get("ok_pages", 0),
        "failedPages": stats.get("failed_pages", 0),
        "emptyDepartments": stats.get("empty_depts", []),
        "truncated": stats.get("truncated", []),
        "elapsedSeconds": round(elapsed, 2),
    })
    return jsonify({
        "data": preview, "total": len(rows), "fetchId": fetch_id,
        "warnings": errors,
        "stats": payload_stats,
    })

@api_route('/download', auth=True)
def download():
    """导出抓取结果。format=xlsx（默认，两种口径拆多 sheet）/ csv（单表，UTF-8 BOM 便于 Excel 打开）。"""
    fetch_id = request.args.get('fetch_id', '')
    fmt = (request.args.get('format') or 'xlsx').lower()
    with DATA_STORE_LOCK:
        entry = DATA_STORE.get(fetch_id)
    if not entry:
        return jsonify({"error": "查询结果已过期或不存在，请重新查询后再导出。"}), 400
    meta = entry['meta']

    # 全量行（未本地化、未拆 sheet）：workbench 侧要落库，预览那 7 列不够
    if fmt == 'json':
        return jsonify({"rows": entry['rows'], "meta": meta, "total": len(entry['rows'])})

    m_name = {"feedback": "课堂反馈", "tutorplan": "个辅方案", "evaluate_analysis": "阶段评估", "prepare": "课前备课"}.get(meta['modelType'], "数据")
    d_name = {"all": "全科组", "math": "数学组", "science": "理综组", "arts": "文科组"}.get(meta['dept'], "")

    col_name = {
        "total_must_upload_num": "覆盖率统计",
        "total_upload_num": "覆盖率统计",
        "total_not_on_time_upload_num": "覆盖率统计",
        "total_not_upload_num": "覆盖率统计",
        "new_stu_course_num": "新学生备课",
        "both": "考核率+覆盖率",
    }.get(meta.get('colType', ""), "")
    if col_name: d_name = (d_name + "_" if d_name else "") + col_name

    if meta['modelType'] == 'evaluate_analysis':
        t_name = {"1": "上学期", "2": "下学期", "3": "暑假", "4": "寒假"}.get(meta['term'], "")
        e_name = {"1": "期中", "2": "期末", "": "", None: ""}.get(str(meta.get('examType', "")), "")
        suffix = f"{meta['schoolYear']}_{t_name}{('_' + e_name) if e_name else ''}"
    else:
        tag_str = ""
        if meta.get('courseTags'):
            tag_map = {0: "代课", 1: "换老师", 2: "临时加课", 3: "正常"}
            tag_str = "_" + "_".join([tag_map[t] for t in meta['courseTags']])
        suffix = f"{meta['startDate']}_至_{meta['endDate']}{tag_str}"

    rows = entry['rows']
    ext = 'csv' if fmt == 'csv' else 'xlsx'
    filename = f"{m_name}_{d_name}_{suffix}.{ext}"
    out = io.BytesIO()

    if fmt == 'csv':
        df = _localize_df(pd.DataFrame(rows))
        df.to_csv(out, index=False, encoding='utf-8-sig')
    elif any('统计口径' in row for row in rows):
        col_order = {"考核率": 0, "覆盖率": 1}
        groups = {}
        for row in rows:
            groups.setdefault(row.get('统计口径', '考核率'), []).append(row)
        with pd.ExcelWriter(out, engine='openpyxl') as writer:
            for label in sorted(groups, key=lambda k: col_order.get(k, 9)):
                df = _localize_df(pd.DataFrame(groups[label]))
                sheet = f"{label}统计"[:31]
                df.to_excel(writer, sheet_name=sheet, index=False)
    else:
        df = _localize_df(pd.DataFrame(rows))
        with pd.ExcelWriter(out, engine='openpyxl') as writer: df.to_excel(writer, index=False)
    out.seek(0)
    mimetype = 'text/csv' if fmt == 'csv' else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    return send_file(out, as_attachment=True, download_name=filename, mimetype=mimetype)

if __name__ == '__main__':
    # 5931 是 workbench 代理约定端口；默认绑回环，容器里由 compose 显式给 HOST=0.0.0.0
    port = int(os.environ.get("PORT", "5931"))
    host = os.environ.get("HOST", "127.0.0.1")
    # 默认用 waitress（多线程 WSGI，比 Flask 开发服务器稳），装了就用，没装退回 app.run
    try:
        from waitress import serve
        log.info("waitress 启动 http://%s:%s", host, port)
        serve(app, host=host, port=port, threads=int(os.environ.get("THREADS", "8")))
    except ImportError:
        log.warning("未安装 waitress，使用 Flask 开发服务器（生产环境请 pip install waitress）")
        app.run(host=host, port=port, threaded=True)
