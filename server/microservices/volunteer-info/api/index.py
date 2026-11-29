"""
Vercel Serverless 入口 — 将 Flask app 适配为 Vercel Serverless Function。
"""

import os
import sys

# 确保项目根目录在 sys.path 中
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from app import app  # noqa: E402

# Vercel 要求导出名为 `app` 的 WSGI callable
