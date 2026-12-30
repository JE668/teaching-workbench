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
/** 最后一列（风险与建议）文字长，先给它留出固定宽度，剩下的列再按比例分，否则整张表被压扁、学生名只剩一个字 */
const MIN_TAIL_WIDTH = 340;
/** 最后一列最多折几行：一行 30px 放不下「风险 → 建议」这种整句 */
const WRAP_MAX_LINES = 3;
const LINE_HEIGHT = 17;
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
  headers.forEach((header, index) => {
    widths[index] = ctx.measureText(header).width;
  });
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
  // 从末尾往前给长文字列（风险与建议、学管师）留出最小宽度，剩下的列再按比例分，
  // 否则一列长文本把整张表按比例压扁，学生名都只剩一个字
  const fixed = new Map<number, number>();
  let reserved = 0;
  const last = padded.length - 1;
  if ((widths[last] ?? 0) > MIN_TAIL_WIDTH) {
    fixed.set(last, MIN_TAIL_WIDTH);
    reserved += MIN_TAIL_WIDTH;
  }
  const remaining = available - reserved;
  const flexible = padded.reduce((sum, width, index) => (fixed.has(index) ? sum : sum + width), 0);
  const factor = flexible > 0 ? remaining / flexible : 0;
  return padded.map((width, index) => fixed.get(index) ?? Math.max(0, Math.floor(width * factor)));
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
  // 先排版再定画布高度：最后一列（风险与建议）折两行，行高跟着长，否则这句最关键的话只剩「重…」
  const layouts = sheet.sections.map((section) => {
    const headers = headersOf(sheet, section);
    const widths = columnWidths(measure, headers, section.rows);
    const last = headers.length - 1;
    const lastWidth = Math.max(40, (widths[last] ?? 0) - 16);
    const emphasis = emphasisOf(sheet, section);
    // 表头也折行：「科目 / 产品」这种长表头被截成「科目 / 产」会让人猜列义
    measure.font = '600 13px ' + FONT;
    const headerLines = headers.map((header, index) => {
      const lines = wrapText(measure, header, Math.max(28, (widths[index] ?? 0) - 18));
      return lines.length <= 2 ? lines : [lines[0], lines[1]];
    });
    const headerRows = headerLines.reduce((max, lines) => Math.max(max, lines.length), 1);
    const sectionHeaderHeight = Math.max(headerHeight, headerRows * 16 + 12);
    const cellLines = section.rows.map((row) => {
      measure.font = last === emphasis ? '600 13.5px ' + FONT : '13.5px ' + FONT;
      const lines = wrapText(measure, row[last] ?? '', lastWidth);
      if (lines.length <= WRAP_MAX_LINES) return lines;
      // 超出行数：保留前两行，第三行起压成一行加省略号，行高仍按三行算
      return [
        ...lines.slice(0, WRAP_MAX_LINES - 1),
        clip(measure, lines.slice(WRAP_MAX_LINES - 1).join(''), lastWidth),
      ];
    });
    const rowHeights = cellLines.map((lines) => Math.max(rowHeight, lines.length * LINE_HEIGHT + 13));
    return { widths, emphasis, headerLines, sectionHeaderHeight, cellLines, rowHeights };
  });
  let height = PAD * 2 + 34 + 22 + 8;
  sheet.sections.forEach((section, index) => {
    const rows = layouts[index].rowHeights.reduce((sum, value) => sum + value, 0);
    height += 26 + layouts[index].sectionHeaderHeight + rows + (section.overflow > 0 ? 20 : 0) + 22;
  });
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

  sheet.sections.forEach((section, sectionIndex) => {
    const headers = headersOf(sheet, section);
    const numeric = numericOf(sheet, section);
    const { widths, emphasis, headerLines, sectionHeaderHeight, cellLines, rowHeights } = layouts[sectionIndex];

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
    ctx.fillRect(PAD, y, WIDTH - PAD * 2, sectionHeaderHeight);
    ctx.fillStyle = '#475569';
    ctx.font = '600 13px ' + FONT;
    headers.forEach((header, index) => {
      const width = widths[index];
      const lines = headerLines[index];
      if (numeric.has(index)) {
        ctx.textAlign = 'right';
        lines.forEach((line, lineIndex) => ctx.fillText(line, x + width - 12, y + 8 + lineIndex * 16));
        ctx.textAlign = 'left';
      } else {
        lines.forEach((line, lineIndex) => ctx.fillText(line, x + (index === 0 ? 12 : 8), y + 8 + lineIndex * 16));
      }
      x += width;
    });
    y += sectionHeaderHeight;

    section.rows.forEach((row, rowIndex) => {
      const lineHeight = rowHeights[rowIndex];
      if (rowIndex % 2 === 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(PAD, y, WIDTH - PAD * 2, lineHeight);
      }
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD, y + lineHeight + 0.5);
      ctx.lineTo(WIDTH - PAD, y + lineHeight + 0.5);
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
        } else if (index === row.length - 1) {
          // 最后一列按折行画，行高已经按行数算过
          cellLines[rowIndex].forEach((line, lineIndex) => {
            ctx.fillText(line, x + 8, y + 8 + lineIndex * LINE_HEIGHT);
          });
        } else {
          ctx.fillText(clip(ctx, cell, width - (index === 0 ? 18 : 16)), x + (index === 0 ? 12 : 8), y + 8);
        }
        x += width;
      });
      y += lineHeight;
    });
    if (section.overflow > 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12.5px ' + FONT;
      ctx.fillText('另有 ' + section.overflow + ' 条没画进来，完整清单用「导出 CSV」', PAD + 12, y + 5);
      y += 20;
    }
    y += 22;
  });

  ctx.fillStyle = '#94a3b8';
  ctx.font = '12.5px ' + FONT;
  footerLines.forEach((line, index) => {
    ctx.fillText(line, PAD, height - PAD - footerLines.length * footerHeight + index * footerHeight);
  });
  return canvas;
}

export function pendingSheetFilename(month: string | null, grouping: PendingGrouping, extra?: string): string {
  const safe = (value: string) => value.replace(/[\\/:*?"<>|]/g, '_');
  return (
    ['3S-未完成', month ?? '当月', '按' + GROUPING_LABEL[grouping], extra]
      .filter(Boolean)
      .map((value) => safe(String(value)))
      .join('-') + '.png'
  );
}

/** 画好就直接下载；返回 false 说明当前环境拿不到 2D context（例如服务端渲染）。 */
export function downloadPendingSheetPng(sheet: PendingSheet, filename: string): boolean {
  const canvas = drawPendingSheet(sheet);
  if (!canvas) return false;
  canvas.toBlob((blob) => {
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
