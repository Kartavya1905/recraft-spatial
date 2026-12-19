# Backend image (CPU). Suitable for a Hugging Face Docker Space (port 7860) or any container host.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    HF_HOME=/app/.hf APP_ENV=production TRUST_PROXY=true VISION_DEVICE=cpu PORT=7860

RUN useradd -m -u 1000 user
WORKDIR /app

COPY backend/requirements.txt backend/requirements-vision.txt backend/
RUN pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu \
 && pip install -r backend/requirements-vision.txt

# Bake the open model weights into the image so the first request does not download them.
RUN python -c "from transformers import Owlv2ForObjectDetection, Owlv2Processor as P; \
m='google/owlv2-base-patch16-ensemble'; P.from_pretrained(m); Owlv2ForObjectDetection.from_pretrained(m)"

COPY backend/app backend/app
COPY shared shared
COPY demo demo
COPY docs/evaluation docs/evaluation
RUN mkdir -p backend/data && chown -R user:user /app
USER user

EXPOSE 7860
CMD ["sh", "-c", "uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT} --proxy-headers"]
