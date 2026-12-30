import DataHubPanel from '../components/renewal/DataHubPanel';
import { Database, ShieldCheck } from 'lucide-react';

/** 全局数据同步入口：三源登录、范围同步、逐类结果及本地数据资产都集中在这里。看板只读数据，不再挂零散登录控件。 */
export default function DataSync() {
  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6">
      <header className="rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 via-white to-sky-50 p-6 shadow-soft dark:border-brand-900 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
            <Database className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">数据同步中心</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
              BI、BOSS
              与教学平台统一在这里登录、更新和回填。登录哪个平台，只自动更新该平台对应的数据；续费分析与经营看板只展示已同步结果。
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" /> Excel 上传与个人业绩粘贴已退役，业绩以 BOSS 自动同步为准。
            </p>
          </div>
        </div>
      </header>
      <DataHubPanel />
    </div>
  );
}
