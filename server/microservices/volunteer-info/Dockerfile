# Volunteer Info Microservice Dockerfile
# 基于 python:3.12-slim
# 暴露端口 5932
# 工作目录 /app

FROM python:3.12-slim

# 设置工作目录
WORKDIR /app

# 安装系统依赖（如需要）
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# 复制依赖文件并安装 Python 依赖
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制应用代码
COPY src/ ./src/
COPY data/ ./data/
COPY app.py .

# 暴露端口
EXPOSE 5932

# 设置环境变量
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=5932

# 启动命令
CMD ["python", "app.py"]