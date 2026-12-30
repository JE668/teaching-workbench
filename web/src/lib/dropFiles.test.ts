import { describe, it, expect } from 'vitest';
import { extractInlineImageDataUrls, dataUrlToFile, extractDroppedImages } from './dropFiles';

// jsdom 没有 DataTransfer，这里按真实浏览器的可观察行为造一个最小替身
function makeDataTransfer(opts: { files?: File[]; items?: { kind: string; file: File | null }[]; html?: string } = {}) {
  const files = opts.files ?? [];
  return {
    types: [...(files.length ? ['Files'] : []), ...(opts.html ? ['text/html'] : [])],
    files: files as unknown as FileList,
    items: (opts.items ?? []).map((i) => ({
      kind: i.kind,
      getAsFile: () => i.file,
    })) as unknown as DataTransferItemList,
    getData: (type: string) => (type === 'text/html' ? (opts.html ?? '') : ''),
  } as unknown as DataTransfer;
}

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('extractInlineImageDataUrls', () => {
  it('从 HTML 里取出所有 data: 图片，忽略普通 URL', () => {
    const html =
      '<img src="data:image/png;base64,AAA"><img src="https://x/a.png"><img src=\'data:image/jpeg;base64,BBB\'>';
    expect(extractInlineImageDataUrls(html)).toEqual(['data:image/png;base64,AAA', 'data:image/jpeg;base64,BBB']);
  });

  it('空串返回空数组', () => {
    expect(extractInlineImageDataUrls('')).toEqual([]);
  });
});

describe('dataUrlToFile', () => {
  it('解码 base64 并按 MIME 修正扩展名（jpeg → jpg）', () => {
    const f = dataUrlToFile('data:image/jpeg;base64,' + PNG_BASE64, 'wechat.png');
    expect(f).not.toBeNull();
    expect(f!.name).toBe('wechat.jpg');
    expect(f!.type).toBe('image/jpeg');
    expect(f!.size).toBeGreaterThan(0);
  });

  it('MIME 带 charset 等额外参数时不再丢图', () => {
    const f = dataUrlToFile('data:image/png;charset=utf-8;base64,' + PNG_BASE64);
    expect(f).not.toBeNull();
    expect(f!.type).toBe('image/png');
    expect(f!.name).toBe('dropped-image.png');
  });

  it('不是 base64 的 data URL 返回 null', () => {
    expect(dataUrlToFile('data:image/png,rawbytes')).toBeNull();
    expect(dataUrlToFile('data:text/plain;base64,AAA')).toBeNull();
  });
});

describe('extractDroppedImages', () => {
  it('传 null 时返回空结果而不是抛错', () => {
    const r = extractDroppedImages(null);
    expect(r.files).toEqual([]);
    expect(r.inlineDataUrls).toEqual([]);
    expect(r.debug).toEqual({ types: [], fileCount: 0, itemCount: 0, sawHtml: false });
  });

  it('标准路径：files 里的图片全部收下，非图片类型被排除', () => {
    const png = new File(['a'], 'a.png', { type: 'image/png' });
    const pdf = new File(['b'], 'b.pdf', { type: 'application/pdf' });
    const r = extractDroppedImages(makeDataTransfer({ files: [png, pdf] }));
    expect(r.files).toEqual([png]);
    expect(r.debug.fileCount).toBe(2);
    expect(r.debug.types).toEqual(['Files']);
  });

  it('无 MIME 但有图片扩展名时仍收下（微信常见）', () => {
    const f = new File(['a'], 'photo.JPEG', { type: '' });
    expect(extractDroppedImages(makeDataTransfer({ files: [f] })).files).toEqual([f]);
  });

  it('既无 MIME 也无扩展名时放行给服务端校验', () => {
    const f = new File(['a'], '', { type: '' });
    expect(extractDroppedImages(makeDataTransfer({ files: [f] })).files).toEqual([f]);
  });

  it('items 路径能补上 files 里没有的图片，且不重复', () => {
    const a = new File(['a'], 'a.png', { type: 'image/png' });
    const b = new File(['b'], 'b.png', { type: 'image/png' });
    const r = extractDroppedImages(
      makeDataTransfer({
        files: [a],
        items: [
          { kind: 'file', file: a },
          { kind: 'string', file: null },
          { kind: 'file', file: b },
        ],
      }),
    );
    expect(r.files).toEqual([a, b]);
    expect(r.debug.itemCount).toBe(3);
  });

  it('只有 HTML 时用内联 data: 图片兜底成文件', () => {
    const r = extractDroppedImages(makeDataTransfer({ html: '<img src="data:image/png;base64,' + PNG_BASE64 + '">' }));
    expect(r.debug.sawHtml).toBe(true);
    expect(r.inlineDataUrls).toHaveLength(1);
    expect(r.files).toHaveLength(1);
    expect(r.files[0].name).toBe('inline-1.png');
  });

  it('已有真实文件时不再用 HTML 兜底，只记录 inlineDataUrls', () => {
    const png = new File(['a'], 'a.png', { type: 'image/png' });
    const r = extractDroppedImages(
      makeDataTransfer({ files: [png], html: '<img src="data:image/png;base64,' + PNG_BASE64 + '">' }),
    );
    expect(r.files).toEqual([png]);
    expect(r.inlineDataUrls).toHaveLength(1);
  });

  it('getData 抛错时安静降级，已取到的文件不受影响', () => {
    const png = new File(['a'], 'a.png', { type: 'image/png' });
    const dt = makeDataTransfer({ files: [png] });
    (dt as unknown as { getData: () => string }).getData = () => {
      throw new Error('boom');
    };
    expect(extractDroppedImages(dt).files).toEqual([png]);
  });
});
