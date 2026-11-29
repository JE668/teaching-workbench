# 使用轻量级 Python 镜像
FROM python:3.12-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PORT=5931 \
    MAX_WORKERS=3 \
    THREADS=8

# 装依赖（单独一层，改代码不用重装）
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制源代码（templates/ 与 static/ 必须一起带上）
COPY data_tool.py .
COPY templates ./templates
COPY static ./static

EXPOSE 5931

# waitress 由 data_tool.py 内部启动（多线程 WSGI）
CMD ["python", "-c", "from data_tool import app; from waitress import serve; import os; serve(app, host='0.0.0.0', port=int(os.environ.get('PORT', '5931')), threads=int(os.environ.get('THREADS', '8')))"]
