FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MPLCONFIGDIR=/tmp/matplotlib
# MediaPipe's native library links against EGL/GLES even when running on the CPU.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libegl1 libgles2 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --no-deps mediapipe==1.2.3 \
 && pip install --no-cache-dir -r requirements.txt

COPY models ./models
RUN printf '%s\n' \
    '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4  models/face_detection_yunet_2023mar.onnx' \
    '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79  models/face_recognition_sface_2021dec.onnx' \
    '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  models/face_landmarker.task' \
  | sha256sum -c -

COPY face_service ./face_service
COPY tests ./tests
# Fail the build, not the first request, if a test or a model/library cannot load.
RUN python -m unittest discover -s tests -t . \
 && python -c "from face_service.analysis import Analyzer; Analyzer(); print('models loaded')"

RUN useradd --system --no-create-home face
USER face
CMD ["python", "-m", "face_service.server"]
