# syntax=docker/dockerfile:1
# 多阶段构建：builder 装依赖到虚拟环境，runtime 只拷 site-packages，镜像更小
FROM python:3.12-slim AS builder

WORKDIR /app
COPY requirements.txt .
# 装到独立前缀，便于 runtime 阶段整目录拷贝
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

FROM python:3.12-slim AS runtime

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=5931 \
    MAX_WORKERS=3 \
    THREADS=8 \
    PAGE_WORKERS=1 \
    SCRAPE_DEADLINE=120

# 只拷依赖（不含 pip 缓存/编译工具），镜像显著瘦身
COPY --from=builder /install /usr/local

# 源代码（templates/ 与 static/ 必须一起带上）
COPY data_tool.py .
COPY templates ./templates
COPY static ./static

EXPOSE 5931

# waitress 由 data_tool.py 内部启动（多线程 WSGI）
CMD ["python", "data_tool.py"]
