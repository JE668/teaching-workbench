import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardPaste, Loader2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { Card, CardBody, CardHeader } from '../ui/Card';
import { useToast } from '../ui/Toast';
import { pasteActualPerf, type ActualPerfPasteResult } from '../../lib/renewalPaste';
import { wan2 } from '../../lib/money';

/**
 * 个人业绩统计：从网页直接复制粘贴。
 *
 * 这份表平时是在系统网页上看的，用户不会为它单独存一个 xlsx。
 * 剪贴板里的 text/html 带合并单元格的 colspan，这里摊平成二维表交给服务端；
 * text/plain 作为兜底（按行、按制表符切）。
 */

/** 剪贴板 HTML 里的第一张表 → 二维数组；colspan 摊平（只保留文本在第一格） */
export function gridFromHtml(html: string): string[][] {
  if (!/<s*table/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return [];
  const grid: string[][] = [];
  table.querySelectorAll('tr').forEach((tr) => {
    const line: string[] = [];
    tr.querySelectorAll('th, td').forEach((cell) => {
      const colspan = Math.max(1, Number(cell.getAttribute('colspan') ?? 1) || 1);
      const text = (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
      line.push(text);
      for (let i = 1; i < colspan; i += 1) line.push('');
    });
    grid.push(line);
  });
  return grid;
}

/** 纯文本兜底：一行一条记录，列之间是制表符 */
export function gridFromText(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => line.split('\t').map((cell) => cell.trim()));
}

export default function ActualPerfPaste({ reportId }: { reportId: number | null }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [htmlGrid, setHtmlGrid] = useState<string[][] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActualPerfPasteResult | null>(null);
  const [error, setError] = useState('');

  const canSubmit = reportId !== null && !busy && (htmlGrid !== null || text.trim() !== '');

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const clipboard = e.clipboardData;
    if (!clipboard) return;
    const html = clipboard.getData('text/html');
    const plain = clipboard.getData('text/plain');
    if (!html && !plain) return;
    // 自己接管粘贴：textarea 里留一份纯文本给人看，结构化数据走 htmlGrid
    e.preventDefault();
    const parsed = gridFromHtml(html);
    setHtmlGrid(parsed.length > 0 ? parsed : null);
    setText(plain || parsed.map((line) => line.join('\t')).join('\n'));
    setResult(null);
    setError('');
  }

  async function submit() {
    if (reportId === null) return;
    setBusy(true);
    setError('');
    try {
      const res = await pasteActualPerf(reportId, htmlGrid ? { grid: htmlGrid } : { text });
      setResult(res);
      setText('');
      setHtmlGrid(null);
      toast.success('个人业绩已写入');
    } catch (err) {
      const message = err instanceof Error ? err.message : '粘贴失败';
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setText('');
    setHtmlGrid(null);
    setResult(null);
    setError('');
  }

  return (
    <Card>
      <CardHeader
        title="粘贴个人业绩统计"
        description="在系统网页上选中「个人业绩统计」整张表（连表头）复制，粘到下面即可；只替换这一批的业绩行"
        icon={<ClipboardPaste className="h-5 w-5" />}
      />
      <CardBody className="space-y-3 p-5">
        {reportId === null ? (
          <p className="rounded-xl bg-slate-50 px-3 py-3 text-xs text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
            先上传一份续费统计表，才有批次可以写入业绩。
          </p>
        ) : null}
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value); setHtmlGrid(null); setResult(null); setError(''); }}
          onPaste={onPaste}
          rows={6}
          spellCheck={false}
          placeholder={reportId === null
            ? '等待批次…'
            : '把网页上的个人业绩统计表复制到这里（Ctrl/Cmd+V），表格、小计行、分页脚注一起带上也没关系'}
          aria-label="粘贴个人业绩统计"
          className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-700 outline-none transition-colors placeholder:font-sans placeholder:text-xs placeholder:text-slate-400 focus:border-brand-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-400 dark:text-slate-500">
            {htmlGrid
              ? '已识别表格 ' + htmlGrid.length + ' 行 × ' + Math.max(...htmlGrid.map((line) => line.length)) + ' 列，写入时按表头重新取列'
              : '纯文本粘也行：一行一条记录、列之间是制表符。小计行与「共 N 条」会被忽略'}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={reset} disabled={busy || (text === '' && !result)}>
              清空
            </Button>
            <Button onClick={submit} loading={busy} disabled={!canSubmit} icon={<ClipboardPaste className="h-4 w-4" />}>
              {busy ? '写入中…' : '解析并写入'}
            </Button>
          </div>
        </div>
        {error && (
          <p className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
          </p>
        )}
        {result && (
          <div className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-3 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">
                已写入 {result.rows} 行明细 · {result.contracts} 份合同 · {wan2(result.amount)}（{result.persons} 位业绩人员）
              </p>
              <p className="mt-0.5 text-emerald-600/80 dark:text-emerald-400/80">
                覆盖这批原来的业绩行，重复粘贴不会翻倍；看板金额会在下次打开时按新数据算。
              </p>
            </div>
          </div>
        )}
        {busy && (
          <p className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> 正在解析粘贴内容…
          </p>
        )}
      </CardBody>
    </Card>
  );
}
