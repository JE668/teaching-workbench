from flask import Flask, render_template, request, send_file, jsonify
import requests
import pandas as pd
import time
import io
import os
import uuid
import base64
import threading
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from functools import wraps

# 导入 JWT 验证工具
import jwt

app = Flask(__name__)

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("data_tool")

# --- 核心配置 ---
URL_CONFIG = {
    "feedback": "https://teaching.xiaojiaoyu100.com/tea_api/v1/mon/feedback/detail",
    "tutorplan": "https://teaching.xiaojiaoyu100.com/tea_api/v1/mon/tutorplan/detail",
    "evaluate_analysis": "https://teaching.xiaojiaoyu100.com/tea_api/v1/mon/evaluateanalysis/detail",
    "prepare": "https://teaching.xiaojiaoyu100.com/tea_api/management/statistics/v2/1v1/prepare-leasons/details"
}

DEPT_MAP = {
    "math": {"name": "数学组", "id": "DAT0000000436"},
    "science": {"name": "理综组", "id": "DAT0000000440"},
    "arts": {"name": "文科组", "id": "DAT0000000443"}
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

def _localize_df(df):
    """列名换中文，并按 COLUMN_ORDER 排；表头容错：驼峰/下划线两种写法都认。"""
    if df is None or df.empty:
        return df
    snake = lambda s: "".join(["_" + c.lower() if c.isupper() else c for c in s])
    renamed = {}
    for c in df.columns:
        label = COLUMN_LABELS.get(c) or COLUMN_LABELS.get(snake(c))
        if label:
            renamed[c] = label
    df = df.rename(columns=renamed)
    known = [c for c in COLUMN_ORDER if c in df.columns]
    rest = [c for c in df.columns if c not in known]
    return df[known + rest]

DATA_STORE = {}  # fetch_id -> {"rows": [...], "meta": {...}}
DATA_STORE_MAX = 20
DATA_STORE_LOCK = threading.Lock()   # Flask 多线程下保护 DATA_STORE / TWO_STEP_SESSIONS

# JWT 配置：从环境变量读取，与 teaching-workbench 主服务共用
JWT_SECRET = os.environ.get("JWT_SECRET", "")
JWT_ALGORITHM = "HS256"

# --- 晓教育统一登录（员工账号中心）自动登录配置 ---
# 链路：POST /v2/user/signin（密码 RSA 加密）→ 拿 next(含 code) → 跟随 302 →
#       GET /tea_api/v1/oauth2/callback?code= → access-token
SSO_BASE = "https://login.xiaojiaoyu100.com"
SSO_SIGNIN = SSO_BASE + "/v2/user/signin"
SSO_NEXT_PREFIX = SSO_BASE  # next 为相对路径，如 /oauth2/teaching?code=XXX
TEACHING_CALLBACK = "https://teaching.xiaojiaoyu100.com/tea_api/v1/oauth2/callback?code={code}"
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

# --- 校区 / 分支机构配置 ---
# 默认值用于小榄龙山学习中心；换校区时优先用环境变量，前端也可临时覆盖
DEFAULT_CAMPUS = {
    "branchId":  os.environ.get("BRANCH_ID",  "ff808081482d0c3801482d2a301a0003"),
    "branchName": os.environ.get("BRANCH_NAME", "中山分公司"),
    "campusId":  os.environ.get("CAMPUS_ID",  "ORG0000000706"),
    "campusName": os.environ.get("CAMPUS_NAME", "小榄龙山学习中心"),
}

# --- 抓取参数 ---
PAGE_SIZE = int(os.environ.get("PAGE_SIZE", "50"))
MAX_PAGES = int(os.environ.get("MAX_PAGES", "200"))   # 单科组最大翻页数，防异常 totalPage 死循环
MAX_WORKERS = int(os.environ.get("MAX_WORKERS", "3"))   # 同时抓几个科组
RETRY_TIMES = 3                                      # 单页失败重试次数
RETRY_BACKOFF = 0.5                                  # 退避基数：0.5s / 1s / 2s

class TokenInvalid(Exception):
    """平台返回 401/403：Token 失效，继续请求没有意义，直接中止整轮抓取。"""
    pass

# --- JWT 验证装饰器 ---
def require_jwt_auth(f):
    """要求 JWT 认证的装饰器，复用 teaching-workbench 的 JWT 逻辑"""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if not JWT_SECRET:
            log.error("JWT_SECRET 未配置，无法验证令牌")
            return jsonify({"error": "服务配置错误：JWT_SECRET 未设置"}), 500

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "未提供认证令牌"}), 401

        token = auth_header.split(" ")[1]
        try:
            # 显式锁定算法白名单：不写的话 jwt.verify 会接受令牌头里声明的任意算法
            decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
            request.user_id = decoded.get("userId")
            request.user_iat = decoded.get("iat")
        except jwt.ExpiredSignatureError:
            return jsonify({"error": "登录已过期，请重新登录", "reason": "expired"}), 401
        except jwt.InvalidTokenError:
            return jsonify({"error": "登录状态已失效，请重新登录", "reason": "invalid"}), 401

        return f(*args, **kwargs)
    return decorated_function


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

def _scrape_dept(session, url, headers, base_payload, dept, col_label, p):
    """抓一个科组的全部分页，返回 (rows, errors, ok_pages, failed_pages, truncated)。"""
    rows, errors = [], []
    ok_pages = failed_pages = 0
    page, total_page, dept_failed, truncated = 1, None, False, False
    while True:
        if page > MAX_PAGES:
            errors.append(f"{dept['name']} 超过 {MAX_PAGES} 页上限，已停止（结果可能不完整）")
            truncated = True
            break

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

        try:
            criteria = (_post_page(session, url, payload, headers).get("data") or {}).get("criteria") or {}
        except TokenInvalid:
            raise                                  # 交给 /fetch 统一提示「Token 已过期」
        except Exception as e:                     # 单页彻底失败不放弃整个科组
            failed_pages += 1
            dept_failed = True
            errors.append(f"{dept['name']} 第{page}页失败（已重试{RETRY_TIMES}次）：{type(e).__name__}: {e}")
            log.warning("抓取失败 %s 第%s页：%s", dept["name"], page, e)
            if total_page is None:
                break                              # 第一页就失败，总页数未知，只能放弃该科组
            page += 1                              # 已知总页数 → 跳过这页继续
            if page > total_page:
                break
            continue

        ok_pages += 1
        items = criteria.get("result") or []
        total_page = criteria.get("totalPage") or 1
        if not items:
            break
        for i in items:
            i["科组"] = dept["name"]
            if col_label:
                i["统计口径"] = col_label
        rows.extend(items)
        if page >= total_page:
            break
        page += 1
        time.sleep(0.05)                           # 轻微限速，避免被平台当异常流量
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
            return _scrape_dept(session, target_url, headers, base_payload, dept, col_label, p)
        finally:
            session.close()

    buckets, all_errors = [], []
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


# --- API 路由（所有路由以 /api/teaching-data/ 为前缀）---

@app.route('/api/teaching-data/health')
def health():
    """健康检查端点"""
    return jsonify({
        "status": "healthy",
        "service": "teaching-data-service",
        "version": "1.0.0"
    })


@app.route('/api/teaching-data/config')
def config():
    """前端初始化用：默认校区与抓取参数（不含任何密钥）。"""
    return jsonify({
        "campus": DEFAULT_CAMPUS,
        "pageSize": PAGE_SIZE,
        "maxPages": MAX_PAGES,
        "retryTimes": RETRY_TIMES,
    })


@app.route('/api/teaching-data/login', methods=['POST'])
def login():
    """账号密码自动登录：换取 access-token，免去手动 F12 抄 token。"""
    p = request.json or {}
    username = (p.get('username') or '').strip()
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
        # 账密正确但需要二次验证：暂存会话，前端弹出验证码面板
        if landed_auth:
            two_step_id = uuid.uuid4().hex[:12]
            TWO_STEP_SESSIONS[two_step_id] = {"session": s, "ts": time.time()}
            # 清理过期会话
            for k in [k for k, v in TWO_STEP_SESSIONS.items() if time.time() - v["ts"] > TWO_STEP_TTL]:
                TWO_STEP_SESSIONS.pop(k, None)
            return jsonify({
                "need_2step": True, "twoStepId": two_step_id,
                "methods": ["sms", "wx"],
                "msg": "该账号开启了二次验证，请选择短信验证码或企业微信验证码。"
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


def _get_2step_session(two_step_id):
    """取二次验证暂存会话，过期/不存在返回 None。"""
    entry = TWO_STEP_SESSIONS.get(two_step_id or '')
    if not entry or time.time() - entry["ts"] > TWO_STEP_TTL:
        TWO_STEP_SESSIONS.pop(two_step_id or '', None)
        return None
    entry["ts"] = time.time()
    return entry["session"]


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


@app.route('/api/teaching-data/2step/send', methods=['POST'])
def two_step_send():
    """发送二次验证码：method=sms 需带手机号（须与账号绑定手机号一致）；method=wx 推送到企业微信。"""
    p = request.json or {}
    s = _get_2step_session(p.get('twoStepId') or '')
    if s is None:
        return jsonify({"error": "二次验证会话已过期，请重新登录。"}), 410
    method = p.get('method') or 'sms'
    try:
        if method == 'sms':
            phone = (p.get('phone') or '').strip()
            if not phone:
                return jsonify({"error": "请输入账号绑定的手机号。"}), 400
            r = s.post(SSO_2STEP_SEND_SMS, json={"phone": phone}, timeout=15)
        elif method == 'wx':
            r = s.post(SSO_2STEP_SEND_WX, json={}, timeout=15)
        else:
            return jsonify({"error": "不支持的验证方式。"}), 400
        r.raise_for_status()
        res = r.json()
    except (requests.exceptions.RequestException, ValueError) as e:
        return jsonify({"error": f"发送验证码失败: {type(e).__name__}: {e}"}), 502
    if not res.get('success'):
        return jsonify({"error": res.get('msg') or "验证码发送失败。"}), 401
    return jsonify({"sent": True, "msg": res.get('msg') or "验证码已发送，请查收。"})


@app.route('/api/teaching-data/2step/verify', methods=['POST'])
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


@app.route('/api/teaching-data/fetch', methods=['POST'])
@require_jwt_auth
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
    return jsonify({
        "data": preview, "total": len(rows), "fetchId": fetch_id,
        "warnings": errors,
        "stats": {**stats, "elapsed": round(elapsed, 2)},
    })


@app.route('/api/teaching-data/download')
@require_jwt_auth
def download():
    fetch_id = request.args.get('fetch_id', '')
    with DATA_STORE_LOCK:
        entry = DATA_STORE.get(fetch_id)
    if not entry: return "查询结果已过期或不存在，请重新查询后再导出。", 400
    meta = entry['meta']

    m_name = {"feedback": "课堂反馈", "tutorplan": "个辅方案", "evaluate_analysis": "阶段评估", "prepare": "课前备课"}.get(meta['modelType'], "数据")
    d_name = {"all": "全科组", "math": "数学组", "science": "理综组", "arts": "文科组"}.get(meta['dept'], "")

    # 口径后缀：覆盖率统计/新学生备课会体现在文件名里，避免和考核率文件混淆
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

    filename = f"{m_name}_{d_name}_{suffix}.xlsx"
    out = io.BytesIO()
    rows = entry['rows']
    # 两种口径都抓时（阶段评估 both），按 统计口径 拆成两个工作表
    if any('统计口径' in row for row in rows):
        col_order = {"考核率": 0, "覆盖率": 1}
        groups = {}
        for row in rows:
            groups.setdefault(row.get('统计口径', '考核率'), []).append(row)
        with pd.ExcelWriter(out, engine='openpyxl') as writer:
            for label in sorted(groups, key=lambda k: col_order.get(k, 9)):
                df = _localize_df(pd.DataFrame(groups[label]))
                sheet = f"{label}统计"[:31]  # Excel 工作表名上限 31 字符
                df.to_excel(writer, sheet_name=sheet, index=False)
    else:
        df = _localize_df(pd.DataFrame(rows))
        with pd.ExcelWriter(out, engine='openpyxl') as writer: df.to_excel(writer, index=False)
    out.seek(0)
    return send_file(out, as_attachment=True, download_name=filename)


# 导出 Flask app 对象供 WSGI 服务器使用
# 本地 / e2e 直接启动：PORT=5931 python3 data_tool.py（waitress，多线程）
if __name__ == "__main__":
    import os as _os
    from waitress import serve as _serve

    _serve(
        app,
        host=_os.environ.get("HOST", "0.0.0.0"),
        port=int(_os.environ.get("PORT", 5931)),
        threads=8,
    )
