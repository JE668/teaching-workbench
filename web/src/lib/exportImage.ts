import { GROUPING_LABEL, type PendingGrouping, type PendingSheet, type PendingSheetSection } from './pendingSheet';

/**
 * 把清单画成一张 PNG：白底、等宽数字、按块分区。
 * 不引第三方截图库：html2canvas 那类要读 DOM 计算样式，暗色主题、分页表格、滚动区域都会画歪；
 * 这里直接按数据画表，尺寸和字体自己控制，输出稳定且能在无 DOM 的地方复用。
 *
 * 每一块可以带自己的表头、数字列与强调列：3S 未完成清单 8 列、学管台账 10 列、科目周转 8 列，列数不同不能共用一套。
 */
const FONT = '"PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", system-ui, sans-serif';
const WIDTH = 1240;
const PAD = 36;
/** 未完成清单默认：应完成 / 已完成 / 缺口 右对齐，缺口用琥珀色加粗 */
const DEFAULT_NUMERIC = [5, 6, 7];
const DEFAULT_EMPHASIS = 7;

function clip(ctx: CanvasRenderingContext2D, value: string, width: number): string {
  if (ctx.measureText(value).width <= width) return value;
  let text = value;
  while (text.length > 1 && ctx.measureText(text + '…').width > width) text = text.slice(0, -1);
  return text + '…';
}

function columnWidths(ctx: CanvasRenderingContext2D, headers: string[], rows: string[][]): number[] {
  const widths = headers.map(() => 0);
  ctx.font = '600 13px ' + FONT;
  headers.forEach((header, index) => { widths[index] = ctx.measureText(header).width; });
  ctx.font = '13.5px ' + FONT;
  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 0, ctx.measureText(cell).width);
    });
  }
  const padded = widths.map((width, index) => Math.ceil(width) + (index === 0 ? 18 : 28));
  const total = padded.reduce((sum, width) => sum + width, 0);
  const available = WIDTH - PAD * 2;
  if (total <= available) return padded;
  const factor = available / total;
  return padded.map(width => Math.floor(width * factor));
}

function headersOf(sheet: PendingSheet, section: PendingSheetSection): string[] {
  return section.headers ?? sheet.headers;
}

function numericOf(sheet: PendingSheet, section: PendingSheetSection): Set<number> {
  return new Set(section.numericColumns ?? sheet.numericColumns ?? DEFAULT_NUMERIC);
}

function emphasisOf(sheet: PendingSheet, section: PendingSheetSection): number {
  return section.emphasisColumn ?? sheet.emphasisColumn ?? DEFAULT_EMPHASIS;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const char of text) {
    const next = current + char;
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current);
      current = char;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

export function drawPendingSheet(sheet: PendingSheet, scale = 2): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  const measure = canvas.getContext('2d');
  if (!measure) return null;
  const rowHeight = 30;
  const headerHeight = 32;
  // 页脚口径说明常常两三行，先按行数算高度，否则会被截断成半句
  const footerHeight = 18;
  measure.font = '12.5px ' + FONT;
  const footerLines = wrapText(measure, sheet.footer, WIDTH - PAD * 2);
  let height = PAD * 2 + 34 + 22 + 8;
  for (const section of sheet.sections) {
    height += 26 + headerHeight + section.rows.length * rowHeight + (section.overflow > 0 ? 20 : 0) + 22;
  }
  height += footerLines.length * footerHeight + 8;
  canvas.width = WIDTH * scale;
  canvas.height = Math.ceil(height) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);

  let y = PAD;
  ctx.fillStyle = '#0f172a';
  ctx.font = '600 28px ' + FONT;
  ctx.textBaseline = 'top';
  ctx.fillText(sheet.title, PAD, y);
  y += 38;
  ctx.fillStyle = '#64748b';
  ctx.font = '14px ' + FONT;
  ctx.fillText(clip(ctx, sheet.subtitle, WIDTH - PAD * 2), PAD, y);
  y += 30;

  for (const section of sheet.sections) {
    const headers = headersOf(sheet, section);
    const numeric = numericOf(sheet, section);
    const emphasis = emphasisOf(sheet, section);
    const widths = columnWidths(ctx, headers, section.rows);

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 17px ' + FONT;
    ctx.fillText(clip(ctx, section.heading, WIDTH - PAD * 2 - 220), PAD, y);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px ' + FONT;
    ctx.textAlign = 'right';
    ctx.fillText(section.subheading, WIDTH - PAD, y + 3);
    ctx.textAlign = 'left';
    y += 26;

    let x = PAD;
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(PAD, y, WIDTH - PAD * 2, headerHeight);
    ctx.fillStyle = '#475569';
    ctx.font = '600 13px ' + FONT;
    headers.forEach((header, index) => {
      const width = widths[index];
      if (numeric.has(index)) {
        ctx.textAlign = 'right';
        ctx.fillText(header, x + width - 12, y + 9);
        ctx.textAlign = 'left';
      } else {
        ctx.fillText(header, x + (index === 0 ? 12 : 8), y + 9);
      }
      x += width;
    });
    y += headerHeight;

    section.rows.forEach((row, rowIndex) => {
      if (rowIndex % 2 === 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(PAD, y, WIDTH - PAD * 2, rowHeight);
      }
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD, y + rowHeight + 0.5);
      ctx.lineTo(WIDTH - PAD, y + rowHeight + 0.5);
      ctx.stroke();
      x = PAD;
      row.forEach((cell, index) => {
        const width = widths[index];
        ctx.font = index === emphasis ? '600 13.5px ' + FONT : '13.5px ' + FONT;
        ctx.fillStyle = index === emphasis ? '#b45309' : index === 0 ? '#0f172a' : '#475569';
        if (numeric.has(index)) {
          ctx.textAlign = 'right';
          ctx.fillText(cell, x + width - 12, y + 8);
          ctx.textAlign = 'left';
        } else {
          ctx.fillText(clip(ctx, cell, width - (index === 0 ? 18 : 16)), x + (index === 0 ? 12 : 8), y + 8);
        }
        x += width;
      });
      y += rowHeight;
    });
    if (section.overflow > 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12.5px ' + FONT;
      ctx.fillText('另有 ' + section.overflow + ' 条没画进来，完整清单用「导出 CSV」', PAD + 12, y + 5);
      y += 20;
    }
    y += 22;
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = '12.5px ' + FONT;
  footerLines.forEach((line, index) => {
    ctx.fillText(line, PAD, height - PAD - footerLines.length * footerHeight + index * footerHeight);
  });
  return canvas;
}

export function pendingSheetFilename(month: string | null, grouping: PendingGrouping, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return ['3S-未完成', month ?? '当月', '按' + GROUPING_LABEL[grouping], extra].filter(Boolean).map(value => safe(String(value))).join('-') + '.png';
}

/** 画好就直接下载；返回 false 说明当前环境拿不到 2D context（例如服务端渲染）。 */
export function downloadPendingSheetPng(sheet: PendingSheet, filename: string): boolean {
  const canvas = drawPendingSheet(sheet);
  if (!canvas) return false;
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, 'image/png');
  return true;
}
