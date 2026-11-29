// ---- 初始化：默认校区 + 记住上次表单选择 ----
const FORM_KEYS = ['modelType','dept','startDate','endDate','schoolYear','term','examType','eaColType','prepColType',
                   'branchId','branchName','campusId','campusName'];

async function initConfig() {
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
        const res = await fetch('/config').then(r => r.json());
        const c = res.campus || {};
        [['branchId', c.branchId], ['branchName', c.branchName],
         ['campusId', c.campusId], ['campusName', c.campusName]].forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el && !el.value) el.value = val || '';
        });
        const hint = document.getElementById('campus-hint');
        if (hint) hint.innerText = `${c.branchName || '-'} / ${c.campusName || '-'}`;
        const st = document.getElementById('fetch-stats');
        if (st && res.pageSize) st.innerText = `每页 ${res.pageSize} 条 · 失败重试 ${res.retryTimes} 次 · 单科组上限 ${res.maxPages} 页`;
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
    document.getElementById('date-section').style.display = (model === 'evaluate_analysis') ? 'none' : 'flex';
    document.getElementById('eval-section').style.display = (model === 'evaluate_analysis') ? 'flex' : 'none';
    document.getElementById('prepare-section').style.display = (model === 'prepare') ? 'block' : 'none';
    if(model === 'evaluate_analysis') checkTerm();
}

function checkTerm() {
    const term = document.getElementById('term').value;
    const isBreak = (term === '3' || term === '4');
    document.getElementById('examType').value = isBreak ? "" : document.getElementById('examType').value;
    document.getElementById('mid').style.display = isBreak ? 'none' : 'block';
    document.getElementById('final').style.display = isBreak ? 'none' : 'block';
}

let currentFetchId = null;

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
    if (!username || !password) return alert("请输入账号和密码");
    btn.disabled = true; btn.innerText = '登录中...';
    try {
        const response = await fetch('/login', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({username, password})
        });
        const res = await response.json();
        if (res.error) { alert("❌ " + res.error); return; }
        if (res.need_2step) {
            twoStepId = res.twoStepId;
            document.getElementById('ts-msg').innerText = res.msg || '该账号开启了二次验证，请选择验证方式。';
            document.getElementById('login-panel').style.display = 'none';
            document.getElementById('twostep-panel').style.display = 'block';
            return;
        }
        document.getElementById('token').value = res.token;
        alert("✅ 登录成功，Token 已自动填入，可以直接提取数据了");
    } catch (e) {
        alert("💥 连接中断");
    } finally {
        btn.disabled = false; btn.innerText = '获取 Token';
    }
}

// ---- 二次验证（短信 / 企业微信验证码）----
let twoStepId = '';
let tsMethod = 'sms';

function switch2StepMethod(m) {
    tsMethod = m;
    document.getElementById('ts-tab-sms').classList.toggle('active', m === 'sms');
    document.getElementById('ts-tab-wx').classList.toggle('active', m === 'wx');
    document.getElementById('ts-sms-block').style.display = m === 'sms' ? 'block' : 'none';
}

async function send2StepCode() {
    const btn = document.getElementById('ts-send-btn');
    const phone = (document.getElementById('ts-phone') || {}).value || '';
    if (tsMethod === 'sms' && !phone.trim()) return alert("请先输入账号绑定的手机号");
    btn.disabled = true; btn.innerText = '发送中...';
    try {
        const response = await fetch('/2step/send', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({twoStepId, method: tsMethod, phone: phone.trim()})
        });
        const res = await response.json();
        if (res.error) { alert("❌ " + res.error); return; }
        alert("✅ " + (res.msg || "验证码已发送"));
        let n = 60; btn.innerText = n + 's';
        const timer = setInterval(() => {
            n--;
            if (n <= 0) { clearInterval(timer); btn.disabled = false; btn.innerText = '发送验证码'; }
            else btn.innerText = n + 's';
        }, 1000);
        document.getElementById('ts-code').focus();
    } catch (e) {
        alert("💥 发送失败，连接中断");
        btn.disabled = false; btn.innerText = '发送验证码';
    }
}

async function verify2Step() {
    const btn = document.getElementById('ts-verify-btn');
    const code = document.getElementById('ts-code').value.trim();
    if (!code) return alert("请输入验证码");
    btn.disabled = true; btn.innerText = '验证中...';
    try {
        const response = await fetch('/2step/verify', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({twoStepId, method: tsMethod, code})
        });
        const res = await response.json();
        if (res.error) { alert("❌ " + res.error); return; }
        document.getElementById('token').value = res.token;
        document.getElementById('twostep-panel').style.display = 'none';
        document.getElementById('login-panel').style.display = 'block';
        alert("✅ 验证成功，Token 已自动填入，可以直接提取数据了");
    } catch (e) {
        alert("💥 验证失败，连接中断");
    } finally {
        btn.disabled = false; btn.innerText = '验证并获取 Token';
    }
}

function backToLogin() {
    document.getElementById('twostep-panel').style.display = 'none';
    document.getElementById('login-panel').style.display = 'block';
    twoStepId = '';
    return false;
}

function openAuthPage() {
    window.open('https://login.xiaojiaoyu100.com/index/user/authenticate', '_blank');
    return false;
}

function downloadExcel() {
    if (!currentFetchId) return alert("请先提取数据");
    location.href = '/download?fetch_id=' + encodeURIComponent(currentFetchId);
}

async function handleFetch() {
    const loader = document.getElementById('loading');
    const resultArea = document.getElementById('result-area');
    const btn = document.querySelector('.btn-primary');
    
    // 获取选中的课程标签 (整数数组)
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

    // 统计口径：阶段评估用考核率/覆盖率下拉，课前备课用全部/新学生下拉，其余模块不传
    if (params.modelType === 'evaluate_analysis') {
        params.colType = document.getElementById('eaColType').value;
    } else if (params.modelType === 'prepare') {
        params.colType = document.getElementById('prepColType').value;
    }

    if(!params.token) return alert("❌ 请先获取 Token（账号密码登录或手动填写）");
    loader.style.display = 'block'; resultArea.style.display = 'none'; btn.disabled = true;

    try {
        const response = await fetch('/fetch', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(params)
        });
        const res = await response.json();
        loader.style.display = 'none'; btn.disabled = false;
        if (res.code === 'token_invalid') {
            alert("🔒 " + res.error);
            document.getElementById('token').focus();
            return;
        }
        rememberForm();
        if(res.error) return alert("❌ 报错: " + res.error);

        currentFetchId = res.fetchId;

        // 部分科组分页失败时后端会带回警告（全量，不再截断）
        const warnEl = document.getElementById('fetch-warnings');
        if (warnEl) {
            warnEl.innerText = (res.warnings && res.warnings.length) ? '⚠️ ' + res.warnings.join('；') : '';
        }

        // 抓取概况：成功页 / 失败页 / 耗时，失败页非 0 时标红提示数据可能不完整
        const s = res.stats || {};
        const stEl = document.getElementById('fetch-stats');
        if (stEl) {
            const parts = [`成功 ${s.ok_pages || 0} 页`, `耗时 ${s.elapsed || 0}s`];
            if (s.failed_pages) parts.push(`失败 ${s.failed_pages} 页`);
            if (s.empty_depts && s.empty_depts.length) parts.push(`无数据科组：${s.empty_depts.join('、')}`);
            stEl.innerText = parts.join(' · ');
            stEl.className = s.failed_pages ? 'small text-danger mt-1' : 'small text-muted mt-1';
        }

        document.getElementById('summary-text').innerText = `提取成功：共汇总 ${res.total} 条明细记录`;
        const thead = document.querySelector('#previewTable thead');
        const tbody = document.querySelector('#previewTable tbody');
        thead.innerHTML = ''; tbody.innerHTML = '';

        if(res.data.length > 0) {
            const keys = Object.keys(res.data[0]);
            // 平台数据里可能出现 < & 等字符，拼 HTML 前先转义，避免坏版
            const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c =>
                ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
            thead.innerHTML = '<tr>' + keys.map(k => `<th>${esc(k)}</th>`).join('') + '</tr>';
            tbody.innerHTML = res.data.slice(0, 10).map(row =>
                '<tr>' + keys.map(k => `<td>${esc(row[k]) || '-'}</td>`).join('') + '</tr>'
            ).join('');
            resultArea.style.display = 'block';
        }
    } catch (e) { alert("💥 连接中断"); loader.style.display = 'none'; btn.disabled = false; }
}
