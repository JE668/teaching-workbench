#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成「星火个性化教学听评课表 v2」Word 模板。

输入是用户从公司系统导出的空白表（横向 A4、8 个评分板块、亮点/待优化两个纵向合并格），
本脚本只做一件事：在指定单元格里追加 {{tag}} 占位符 run，其余 XML 一字节不动 ——
字体「等线」、边框、底色、合并关系、横向版式全部沿用原表。

用法：
    python3 scripts/build-observation-template-v2.py [源文件] [输出文件]

默认：
    源  /Users/je/Downloads/星火个性化教学听评课表.docx
    出  server/templates/observation-template-v2.docx

改表结构时只改下面的 TARGETS，然后重跑本脚本，不要手改 docx。
"""
import re
import sys
import zipfile

DEFAULT_SRC = '/Users/je/Downloads/星火个性化教学听评课表.docx'
DEFAULT_OUT = 'server/templates/observation-template-v2.docx'

# (行号, 单元格序号, 占位符名) —— 行列都以原表「实际写的 tc 个数」为准，不是网格列号
# R12 有 6 个 tc（总分行被拆成 6 格），所以签名在 c5 而不是 c4。
TARGETS = [
    (1, 0, 'campus'),
    (1, 1, 'teacher'),
    (1, 2, 'subject'),
    (1, 3, 'type'),
    (2, 0, 'group'),
    (2, 1, 'student'),
    (2, 2, 'topic'),
    (2, 3, 'observer_time'),
    (4, 2, 'score1'),
    (5, 2, 'score2'),
    (6, 2, 'score3'),
    (7, 2, 'score4'),
    (8, 2, 'score5'),
    (9, 2, 'score6'),
    (10, 2, 'score7'),
    (11, 2, 'score8'),
    (4, 3, 'highlight'),
    (4, 4, 'optimize'),
    (12, 2, 'total'),
    (12, 5, 'signature'),
]

FALLBACK_RPR = (
    '<w:rPr><w:rFonts w:hint="eastAsia" w:ascii="等线" w:hAnsi="等线" '
    'w:eastAsia="等线" w:cs="等线"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>'
)


def rpr_of_cell(tc: str) -> str:
    """取这个单元格里现成的字体设置：优先第一个 run，其次段落标记的 rPr。"""
    m = re.search(r'<w:r\b[^>]*>\s*(<w:rPr\b.*?</w:rPr>)', tc, re.S)
    if m:
        return m.group(1)
    m = re.search(r'<w:pPr>.*?(<w:rPr\b.*?</w:rPr>)', tc, re.S)
    if m:
        return m.group(1)
    return FALLBACK_RPR


def build_run(rpr: str, text: str) -> str:
    return '<w:r>' + rpr + '<w:t xml:space="preserve">' + text + '</w:t></w:r>'


def patch(document_xml: str) -> str:
    rows = [(m.start(), m.end()) for m in re.finditer(r'<w:tr\b.*?</w:tr>', document_xml, re.S)]
    # 先算出所有插入点，再从后往前改，避免偏移失效
    inserts = []  # (pos, xml)
    for row_idx, cell_idx, tag in TARGETS:
        if row_idx >= len(rows):
            raise SystemExit('表格没有第 %d 行，源文件结构不符' % row_idx)
        rs, re_ = rows[row_idx]
        row = document_xml[rs:re_]
        tcs = [(m.start(), m.end()) for m in re.finditer(r'<w:tc\b.*?</w:tc>', row, re.S)]
        if cell_idx >= len(tcs):
            raise SystemExit('第 %d 行只有 %d 个单元格，取不到第 %d 个' % (row_idx, len(tcs), cell_idx))
        cs, ce = tcs[cell_idx]
        tc = row[cs:ce]
        marker = '{{' + tag + '}}'
        if marker in tc:
            continue  # 幂等：重复运行不会叠加占位符
        # 占位符追加到该单元格最后一个段落内（不新建段落，避免把格子撑高）
        p_end = tc.rfind('</w:p>')
        if p_end < 0:
            raise SystemExit('第 %d 行第 %d 格没有段落' % (row_idx, cell_idx))
        run = build_run(rpr_of_cell(tc), marker)
        inserts.append((rs + cs + p_end, run))

    for pos, xml in sorted(inserts, key=lambda x: -x[0]):
        document_xml = document_xml[:pos] + xml + document_xml[pos:]
    return document_xml


def main() -> None:
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    out = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_OUT

    zin = zipfile.ZipFile(src)
    xml = zin.read('word/document.xml').decode('utf-8')
    patched = patch(xml)

    # 逐条目重打包：除 document.xml 外全部原样拷贝，[Content_Types].xml 保持第一个
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == 'word/document.xml':
                data = patched.encode('utf-8')
            zout.writestr(item, data)

    missing = [t for _, _, t in TARGETS if '{{' + t + '}}' not in patched]
    if missing:
        raise SystemExit('占位符没写全：' + ', '.join(missing))
    print('已生成 %s（%d 个占位符）' % (out, len(TARGETS)))


if __name__ == '__main__':
    main()
