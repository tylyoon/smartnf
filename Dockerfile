# Prepared Java 21/Python/OCR image. Verify the build in the deployment environment.
FROM eclipse-temurin:21-jdk-noble
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SMARTNF_PYTHON=/opt/smartnf-python/bin/python \
    SMARTNF_RUNTIME_ROOT=/data \
    SMARTNF_APP_JAR=/app/build/libs/smartnf-0.0.1-SNAPSHOT.jar \
    SMARTNF_OCR_LANG=kor+eng \
    PATH=/opt/smartnf-python/bin:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv tesseract-ocr tesseract-ocr-kor tesseract-ocr-eng \
      poppler-utils fonts-noto-cjk ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/smartnf-python
WORKDIR /app
COPY tools/business/requirements.txt /tmp/business-requirements.txt
RUN python -m pip install --no-cache-dir -r /tmp/business-requirements.txt
COPY . /app
RUN bash ./gradlew bootJar --no-daemon \
    && groupadd --gid 10001 smartnf \
    && useradd --uid 10001 --gid 10001 --no-create-home smartnf \
    && mkdir -p /data && chown -R smartnf:smartnf /app /data
USER 10001:10001
EXPOSE 8080
CMD ["bash", "tools/business/start_production.sh"]
