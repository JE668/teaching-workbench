import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';

/**
 * 用户偏好（服务端保存）。
 *
 * 存服务端而非 localStorage：手机与电脑需要一致，
 * 而这两个设备是不同步 localStorage 的。
 */

export interface Preferences {
  /** 快捷短语模式：mixed = 历史 + 内置通用词；history_only = 只用我的历史 */
  phraseMode: 'mixed' | 'history_only';
  /** 工作台「待回访」的默认天数 */
  pendingDays: number;
  /** 听评课 Word 里的评课人签名；留空时导出回落到登录用户名 */
  signature: string;
  /** 导航序列键（g f 等）。默认关闭，避免输入时误跳页面 */
  navShortcutsEnabled: boolean;
}

const DEFAULTS: Preferences = {
  phraseMode: 'mixed',
  // 一周一次课的节奏：7 天刚到期就提醒
  pendingDays: 7,
  signature: '',
  navShortcutsEnabled: false,
};

export function usePreferences() {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULTS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get('/auth/preferences')
      .then((r) => {
        if (alive && r?.preferences) setPreferences({ ...DEFAULTS, ...r.preferences });
      })
      .catch(() => {
        /* 读取失败就用默认值，不打扰用户 */
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  /** 乐观更新：先改界面，再落库；失败则只回滚本次改动的键。
   *  不能整体 setPreferences(previous)：连续快速改 A、B 两项时，
   *  A 的失败回滚会把 B 的乐观值（甚至 B 的成功响应）一并吞掉。 */
  const update = useCallback(
    async (partial: Partial<Preferences>) => {
      const keys = Object.keys(partial) as (keyof Preferences)[];
      const previousKeys = Object.fromEntries(keys.map((k) => [k, preferences[k]]));
      const next = { ...preferences, ...partial };
      setPreferences(next);

      try {
        const r = await api.put('/auth/preferences', next);
        if (r?.preferences) setPreferences({ ...DEFAULTS, ...r.preferences });
      } catch {
        setPreferences((cur) => ({ ...cur, ...previousKeys }));
      }
    },
    [preferences],
  );

  return { preferences, loaded, update };
}
