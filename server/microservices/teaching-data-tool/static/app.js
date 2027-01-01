// ===== 教学数据中枢 V6 前端 =====
// workbench 集成说明：页面既可能挂在 /（本机调试），也可能挂在 /api/teaching-data/
// （经主服务代理）。这里按当前路径自动推断前缀，下面所有请求都走 API_BASE。
const API_BASE = (function () {
    const p = (location.pathname || '/').replace(/\/+$/, '');
    return p.endsWith('/api/teaching-data') ? '/api/teaching-data' : '';
})();
// 相比 V5：alert() → Toast 通知；预览表头吸顶 + 点击排序；CSV 导出；暗色模式。

// ---- 主题（暗色模式）----
function initTheme() {
    const saved = localStorage.getItem('tdh-theme') ||
        (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    applyTheme(saved);
}
function applyTheme(t) {
    document.documentElement.setAttribute('data-bs-theme', t);
    const btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = t === 'dark' ? '☀️' : '🌙';
    localStorage.setItem('tdh-theme', t);
}
function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-bs-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
}

// ---- Toast 通知（替代 alert）----
function toast(msg, type = 'info', duration = 3800) {
    const box = document.getElementById('toastBox');
    if (!box) { console.log('[' + type + ']', msg); return; }
    const icons = { success: '✅', error: '❌', warn: '⚠️', info: '💡' };
    const el = document.createElement('div');
    el.className = 'toast-item ' + type;
    el.innerHTML = '<span class="t-icon">' + (icons[type] || icons.info) + '</span>' +
                   '<span class="t-msg"></span>' +
                   '<button class="t-close" aria-label="关闭">✕</button>';
    el.querySelector('.t-msg').textContent = msg;
    const close = () => {
        if (el.classList.contains('leaving')) return;
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 260);
    };
    el.querySelector('.t-close').onclick = close;
    box.appendChild(el);
    if (duration > 0) setTimeout(close, duration);
    return el;
}

// ---- 初始化：默认校区 + 记住上次表单选择 ----
const FORM_KEYS = ['modelType','dept','startDate','endDate','schoolYear','term','examType','eaColType','prepColType',
                   'branchId','branchName','campusId','campusName'];

async function initConfig() {
    initTheme();
    const themeBtn = document.getElementById('themeBtn');
    if (themeBtn) themeBtn.onclick = toggleTheme;

    // 1) 上次用的值优先（localStorage）
    try {
        const saved = JSON.parse(localStorage.getItem('teachingToolForm') || '{}');
        FORM_KEYS.forEach(k => {
            const el = document.getElementById(k);
            if (el && saved[k] !== undefined && saved[k] !== '') el.value = saved[k];
        });
    } catch (e) { /* 忽略损坏的缓存 */ }

    // 2) 服务端默认值兜底（仅在本地没有值时写入）
    try {
        const res = await fetch(API_BASE + '/config').then(r => r.json());
        const c = res.campus || {};
        [['branchId', c.branchId], ['branchName', c.branchName],
         ['campusId', c.campusId], ['campusName', c.campusName]].forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el && !el.value) el.value = val || '';
        });
        const hint = document.getElementById('campus-hint');
        if (hint) hint.innerText = (c.branchName || '-') + ' / ' + (c.campusName || '-');
        window.__SSO_AUTH_PAGE = res.ssoAuthPage || '';
    } catch (e) { /* 离线也能用，只是没有默认值 */ }

    // 日期默认：没有任何值时取当月
    const sd = document.getElementById('startDate'), ed = document.getElementById('endDate');
    if ((sd && !sd.value) || (ed && !ed.value)) {
        const now = new Date();
        const first = new Date(now.getFullYear(), now.getMonth(), 1);
        const iso = d => d.toISOString().slice(0, 10);
        if (sd && !sd.value) sd.value = iso(first);
        if (ed && !ed.value) ed.value = iso(now);
    }
    toggleUI();
}

function rememberForm() {
    const obj = {};
    FORM_KEYS.forEach(k => {
        const el = document.getElementById(k);
        if (el) obj[k] = el.value;
    });
    try { localStorage.setItem('teachingToolForm', JSON.stringify(obj)); } catch (e) {}
}

document.addEventListener('DOMContentLoaded', initConfig);
document.addEventListener('change', e => { if (e.target && e.target.id) rememberForm(); });

function toggleUI() {
    const model = document.getElementById('modelType').value;
    // 日期区间：除阶段评估外的所有模块（课堂反馈/个辅/备课）都用 startDate/endDate 查询
    document.getElementById('date-section').style.display = (model === 'evaluate_analysis') ? 'none' : 'flex';
    // 学年/学期/考试类型/统计口径：仅阶段评估使用
    document.getElementById('eval-section').style.display = (model === 'evaluate_analysis') ? 'flex' : 'none';
    // 备课口径 + 课程标签：仅课前备课使用
    document.getElementById('prepare-section').style.display = (model === 'prepare') ? 'block' : 'none';
    if (model === 'evaluate_analysis') checkTerm();
}

function checkTerm() {
    const term = document.getElementById('term').value;
    const isBreak = (term === '3' || term === '4');
    if (isBreak) document.getElementById('examType').value = "";
    document.getElementById('mid').style.display = isBreak ? 'none' : 'block';
    document.getElementById('final').style.display = isBreak ? 'none' : 'block';
}

let currentFetchId = null;
// 预览数据缓存（用于排序）
let previewRows = [];
let previewKeys = [];
let sortState = { key: null, dir: 1 };

// ---- 登录方式切换 ----
function switchLoginTab(tab) {
    const isLogin = tab === 'login';
    document.getElementById('login-panel').style.display = isLogin ? 'block' : 'none';
    document.getElementById('manual-panel').style.display = isLogin ? 'none' : 'block';
    document.getElementById('tab-login').classList.toggle('active', isLogin);
    document.getElementById('tab-manual').classList.toggle('active', !isLogin);
}

// ---- 账号密码自动登录 ----
async function doLogin() {
    const btn = document.getElementById('login-btn');
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    if (!username || !password) { toast('请输入账号和密码', 'warn'); return; }
    reset2StepCountdown();
    btn.disabled = true; btn.innerText = '登录中…';
    try {
        const response = await fetch(API_BASE + '/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const res = await response.json();
        if (res.error) { toast(res.error, 'error', 5000); return; }
        if (res.need_2step) {
            twoStepId = res.twoStepId;
            reset2StepCountdown();
            document.getElementById('ts-msg').innerText = res.msg || '该账号开启了二次验证，请选择验证方式。';
            document.getElementById('login-panel').style.display = 'none';
            document.getElementById('twostep-panel').style.display = 'block';
            toast('该账号需要二次验证', 'warn');
            return;
        }
        document.getElementById('token').value = res.token;
        toast('登录成功，Token 已填入，可以直接提取数据', 'success');
    } catch (e) {
        toast('连接中断，请检查网络', 'error');
    } finally {
        btn.disabled = false; btn.innerText = '获取 Token';
    }
}

// ---- 二次验证（短信 / 企业微信验证码）----
let twoStepId = '';
let tsMethod = 'sms';
let twoStepSendTimer = null;

function stop2StepCountdown() {
    if (twoStepSendTimer) { clearInterval(twoStepSendTimer); twoStepSendTimer = null; }
}

function reset2StepCountdown() {
    stop2StepCountdown();
    const btn = document.getElementById('ts-send-btn');
    if (btn) { btn.disabled = false; btn.innerText = '发送验证码'; }
}

function start2StepCountdown(seconds) {
    stop2StepCountdown();
    const btn = document.getElementById('ts-send-btn');
    let n = Math.max(1, Math.ceil(Number(seconds)));
    if (btn) { btn.disabled = true; btn.innerText = n + 's 后重发'; }
    twoStepSendTimer = setInterval(() => {
        n--;
        if (n <= 0) {
            stop2StepCountdown();
            if (btn) { btn.disabled = false; btn.innerText = '发送验证码'; }
        } else if (btn) {
            btn.innerText = n + 's 后重发';
        }
    }, 1000);
}

function switch2StepMethod(m) {
    tsMethod = m;
    document.getElementById('ts-tab-sms').classList.toggle('active', m === 'sms');
    document.getElementById('ts-tab-wx').classList.toggle('active', m === 'wx');
    document.getElementById('ts-sms-block').style.display = m === 'sms' ? 'block' : 'none';
}

async function send2StepCode() {
    const btn = document.getElementById('ts-send-btn');
    const phone = (document.getElementById('ts-phone') || {}).value || '';
    if (tsMethod === 'sms' && !phone.trim()) { toast('请先输入账号绑定的手机号', 'warn'); return; }
    if (btn.disabled) return;
    btn.disabled = true; btn.innerText = '发送中…';
    try {
        const response = await fetch(API_BASE + '/2step/send', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ twoStepId, method: tsMethod, phone: phone.trim() })
        });
        const res = await response.json().catch(() => ({}));
        const retryAfter = Math.ceil(Number(res.retryAfter));
        const retrySeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 0;
        if (!response.ok || res.error) {
            toast(res.error || res.message || '发送验证码失败', 'error');
            if (retrySeconds > 0) start2StepCountdown(retrySeconds);
            else { btn.disabled = false; btn.innerText = '发送验证码'; }
            return;
        }
        toast(res.msg || res.message || '验证码已发送', 'success');
        start2StepCountdown(retrySeconds > 0 ? retrySeconds : 60);
        document.getElementById('ts-code').focus();
    } catch (e) {
        toast('发送失败，连接中断', 'error');
        stop2StepCountdown();
        btn.disabled = false; btn.innerText = '发送验证码';
    }
}

async function verify2Step() {
    const btn = document.getElementById('ts-verify-btn');
    const code = document.getElementById('ts-code').value.trim();
    if (!code) { toast('请输入验证码', 'warn'); return; }
    btn.disabled = true; btn.innerText = '验证中…';
    try {
        const response = await fetch(API_BASE + '/2step/verify', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ twoStepId, method: tsMethod, code })
        });
        const res = await response.json();
        if (res.error) { toast(res.error, 'error'); return; }
        document.getElementById('token').value = res.token;
        reset2StepCountdown();
        document.getElementById('twostep-panel').style.display = 'none';
        document.getElementById('login-panel').style.display = 'block';
        toast('验证成功，Token 已填入', 'success');
    } catch (e) {
        toast('验证失败，连接中断', 'error');
    } finally {
        btn.disabled = false; btn.innerText = '验证并获取 Token';
    }
}

function backToLogin() {
    reset2StepCountdown();
    document.getElementById('twostep-panel').style.display = 'none';
    document.getElementById('login-panel').style.display = 'block';
    twoStepId = '';
    return false;
}

function openAuthPage() {
    // 统一登录页地址由后端 /config 下发（来自 .env 的 SSO_BASE_URL），不在前端硬编码
    window.open(window.__SSO_AUTH_PAGE || '', '_blank');
    return false;
}

// ---- 下载 ----
function downloadExcel() {
    if (!currentFetchId) { toast('请先提取数据', 'warn'); return; }
    location.href = API_BASE + '/download?fetch_id=' + encodeURIComponent(currentFetchId) + '&format=xlsx';
}
function downloadCsv() {
    if (!currentFetchId) { toast('请先提取数据', 'warn'); return; }
    location.href = API_BASE + '/download?fetch_id=' + encodeURIComponent(currentFetchId) + '&format=csv';
}

// ---- 预览表排序 ----
function sortPreview(key) {
    if (sortState.key === key) sortState.dir = -sortState.dir;
    else { sortState.key = key; sortState.dir = 1; }
    renderPreview();
}
function renderPreview() {
    const thead = document.querySelector('#previewTable thead');
    const tbody = document.querySelector('#previewTable tbody');
    thead.innerHTML = ''; tbody.innerHTML = '';
    if (!previewKeys.length) return;
    const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // 表头（吸顶 + 排序箭头）
    thead.innerHTML = '<tr>' + previewKeys.map(k => {
        const active = sortState.key === k;
        const arrow = sortState.dir === 1 ? '▲' : '▼';
        return '<th class="' + (active ? 'sorted' : '') + '" onclick="sortPreview(\'' + esc(k) + '\')">' +
               esc(k) + '<span class="sort-arrow">' + (active ? arrow : '⇅') + '</span></th>';
    }).join('') + '</tr>';
    // 排序
    let rows = previewRows;
    if (sortState.key) {
        const k = sortState.key, dir = sortState.dir;
        rows = previewRows.slice().sort((a, b) => {
            const av = a[k], bv = b[k];
            const an = parseFloat(av), bn = parseFloat(bv);
            if (!isNaN(an) && !isNaN(bn)) return (an - bn) * dir;
            return String(av == null ? '' : av).localeCompare(String(bv == null ? '' : bv), 'zh') * dir;
        });
    }
    tbody.innerHTML = rows.slice(0, 100).map(row =>
        '<tr>' + previewKeys.map(k => '<td title="' + esc(row[k]) + '">' + (esc(row[k]) || '-') + '</td>').join('') + '</tr>'
    ).join('');
}

// ---- 主流程：提取数据 ----
async function handleFetch() {
    const loader = document.getElementById('loading');
    const resultArea = document.getElementById('result-area');
    const btn = document.getElementById('fetch-btn');

    const selectedTags = Array.from(document.querySelectorAll('.course-tag:checked')).map(cb => parseInt(cb.value));

    const params = {
        token: document.getElementById('token').value,
        branchId: document.getElementById('branchId').value.trim(),
        branchName: document.getElementById('branchName').value.trim(),
        campusId: document.getElementById('campusId').value.trim(),
        campusName: document.getElementById('campusName').value.trim(),
        modelType: document.getElementById('modelType').value,
        dept: document.getElementById('dept').value,
        startDate: document.getElementById('startDate').value,
        endDate: document.getElementById('endDate').value,
        schoolYear: document.getElementById('schoolYear').value,
        term: document.getElementById('term').value,
        examType: document.getElementById('examType').value,
        courseTags: selectedTags.length > 0 ? selectedTags : null
    };

    if (params.modelType === 'evaluate_analysis') {
        params.colType = document.getElementById('eaColType').value;
    } else if (params.modelType === 'prepare') {
        params.colType = document.getElementById('prepColType').value;
    }

    if (!params.token) { toast('请先获取 Token（账号密码登录或手动填写）', 'warn'); return; }
    loader.style.display = 'block'; resultArea.style.display = 'none'; btn.disabled = true;

    const t0 = performance.now();
    try {
        const response = await fetch(API_BASE + '/fetch', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params)
        });
        const res = await response.json();
        loader.style.display = 'none'; btn.disabled = false;
        if (res.code === 'token_invalid') {
            toast(res.error, 'error', 5000);
            document.getElementById('token').focus();
            return;
        }
        rememberForm();
        if (res.error) { toast(res.error, 'error', 6000); return; }

        currentFetchId = res.fetchId;

        // 警告（分页失败等）
        const warnEl = document.getElementById('fetch-warnings');
        if (warnEl) warnEl.innerText = (res.warnings && res.warnings.length) ? '⚠️ ' + res.warnings.join('；') : '';

        // 统计徽章
        const s = res.stats || {};
        const stEl = document.getElementById('fetch-stats');
        if (stEl) {
            const elapsed = s.elapsed || ((performance.now() - t0) / 1000).toFixed(2);
            let badges = '<span class="stat-badge">📦 共 <b>' + res.total + '</b> 条</span>' +
                         '<span class="stat-badge">✅ 成功 <b>' + (s.ok_pages || 0) + '</b> 页</span>' +
                         '<span class="stat-badge">⏱ 耗时 <b>' + elapsed + '</b>s</span>';
            if (s.failed_pages) badges += '<span class="stat-badge bad">⚠️ 失败 <b>' + s.failed_pages + '</b> 页</span>';
            if (s.empty_depts && s.empty_depts.length) badges += '<span class="stat-badge warn">无数据：<b>' + s.empty_depts.join('、') + '</b></span>';
            if (s.truncated && s.truncated.length) badges += '<span class="stat-badge warn">已达上限：<b>' + s.truncated.join('、') + '</b></span>';
            stEl.innerHTML = badges;
        }

        document.getElementById('summary-text').innerText = '提取成功：共 ' + res.total + ' 条明细记录';
        previewRows = res.data || [];
        previewKeys = previewRows.length ? Object.keys(previewRows[0]) : [];
        sortState = { key: null, dir: 1 };
        renderPreview();
        const foot = document.getElementById('preview-foot');
        if (foot) foot.innerText = previewRows.length > 100
            ? '预览显示前 100 条（点击表头可排序），完整 ' + res.total + ' 条请下载 Excel / CSV'
            : '点击表头可排序';

        resultArea.style.display = 'block';
        toast('提取成功，共 ' + res.total + ' 条记录', 'success');
    } catch (e) {
        toast('连接中断，请检查网络', 'error');
        loader.style.display = 'none'; btn.disabled = false;
    }
}
