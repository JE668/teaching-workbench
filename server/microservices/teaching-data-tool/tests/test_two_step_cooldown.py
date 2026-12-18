import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import data_tool as dt  # noqa: E402


class FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


class FakeSession:
    def __init__(self, payload=None):
        self.payload = payload or {'success': True, 'msg': '验证码已发送'}
        self.calls = []

    def post(self, url, json=None, timeout=None):
        self.calls.append((url, json, timeout))
        return FakeResponse(self.payload)


@pytest.fixture(autouse=True)
def clean_cooldown_state():
    dt.TWO_STEP_SESSIONS.clear()
    dt.TWO_STEP_SEND_COOLDOWNS.clear()
    yield
    dt.TWO_STEP_SESSIONS.clear()
    dt.TWO_STEP_SEND_COOLDOWNS.clear()


@pytest.fixture
def fake_time(monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(dt.time, 'time', lambda: clock[0])
    return clock


def _add_session(two_step_id, account, session, now):
    dt.TWO_STEP_SESSIONS[two_step_id] = {
        'session': session,
        'ts': now,
        'account': dt._normalize_account(account),
    }


def test_two_step_cooldown_is_isolated_by_login_system_and_ends_after_60s(fake_time):
    client = dt.app.test_client()
    now = fake_time[0]
    session_a1 = FakeSession()
    session_a2 = FakeSession()
    session_b = FakeSession()
    _add_session('sid-a1', ' Teacher-A ', session_a1, now)
    _add_session('sid-a2', 'teacher-a', session_a2, now)
    _add_session('sid-b1', 'teacher-b', session_b, now)

    # BI/Boss 登录系统里同一账号的冷却，不应阻塞教学平台。
    dt.TWO_STEP_SEND_COOLDOWNS['bi_boss:teacher-a'] = now + 60
    first = client.post('/2step/send', json={'twoStepId': 'sid-a1', 'method': 'sms', 'phone': '13800001111'})
    assert first.status_code == 200
    assert first.get_json()['retryAfter'] == 60
    assert first.headers.get('Retry-After') == '60'
    assert len(session_a1.calls) == 1

    # 同一教学账号、不同 twoStepId + 不同验证方式，共用一个桶被拦截，且不再请求上游。
    blocked = client.post('/2step/send', json={'twoStepId': 'sid-a2', 'method': 'wx', 'phone': ''})
    assert blocked.status_code == 429
    body = blocked.get_json()
    assert body['retryAfter'] == 60
    assert '60' in body['message']
    assert blocked.headers.get('Retry-After') == '60'
    assert len(session_a2.calls) == 0

    # 另一个教学账号不受影响。
    other = client.post('/2step/send', json={'twoStepId': 'sid-b1', 'method': 'sms', 'phone': '13900002222'})
    assert other.status_code == 200
    assert other.get_json()['retryAfter'] == 60
    assert len(session_b.calls) == 1

    # 同一账号的 BI/Boss 桶仍在冷却，也未受影响。
    assert dt.TWO_STEP_SEND_COOLDOWNS['bi_boss:teacher-a'] == now + 60

    # 冷却期间会话仍有效，60 秒后可以再次发送。
    fake_time[0] = now + 60.5
    again = client.post('/2step/send', json={'twoStepId': 'sid-a2', 'method': 'wx', 'phone': ''})
    assert again.status_code == 200
    assert again.get_json()['retryAfter'] == 60
    assert len(session_a2.calls) == 1


def test_two_step_cooldown_uses_seconds_ceil_and_releases_on_upstream_failure(fake_time):
    client = dt.app.test_client()
    now = fake_time[0]
    failing = FakeSession({'success': False, 'msg': '平台繁忙'})
    _add_session('sid-fail', 'User-C', failing, now)

    first = client.post('/2step/send', json={'twoStepId': 'sid-fail', 'method': 'sms', 'phone': '13800003333'})
    assert first.status_code == 401
    # 上游明确失败时释放本次占位，用户可以立即重试。
    retry = client.post('/2step/send', json={'twoStepId': 'sid-fail', 'method': 'sms', 'phone': '13800003333'})
    assert retry.status_code == 401
    assert len(failing.calls) == 2

    ok_session = FakeSession()
    _add_session('sid-ok', 'user-c', ok_session, now)
    sent = client.post('/2step/send', json={'twoStepId': 'sid-ok', 'method': 'wx', 'phone': ''})
    assert sent.status_code == 200
    fake_time[0] = now + 59.2
    wait = client.post('/2step/send', json={'twoStepId': 'sid-ok', 'method': 'wx', 'phone': ''})
    assert wait.status_code == 429
    assert wait.get_json()['retryAfter'] == 1
    assert wait.headers.get('Retry-After') == '1'
    assert len(ok_session.calls) == 1
