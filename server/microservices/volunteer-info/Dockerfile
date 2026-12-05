# Volunteer Info Microservice Dockerfile
# 基于 python:3.12-slim，暴露端口 5932，工作目录 /app
FROM python:3.12-slim

WORKDIR /app

# 只依赖 flask / gunicorn（纯 Python，无编译需求），不装 gcc：
# 装 gcc 只会给镜像加约 200MB，且 security 面更大。
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制应用代码
COPY src/ ./src/
COPY data/ ./data/
COPY app.py .

# 文件权限必须放开读：compose 里容器以 ${PUID:-1001} 非 root 运行，
# 而这些文件拷进镜像时属主是 root。之前 data/*.json 在仓库里是 600，
# 非 root 读不到 → repository._load_json 捕获异常返回 [] →
# 接口全部 200 但内容为空，health 依然 healthy，页面一片空白还查不出原因。
RUN chmod -R a+r /app/src /app/data /app/app.py

# 暴露端口
EXPOSE 5932

# 设置环境变量
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=5932 \
    HOST=0.0.0.0

# 启动命令：用 gunicorn（requirements 里已装）而不是 Flask 开发服务器，
# app.py 的 __main__ 只在本地调试用。
CMD ["gunicorn", "--bind", "0.0.0.0:5932", "--workers", "2", "--threads", "4", "--timeout", "60", "app:app"]
