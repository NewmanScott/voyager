# SPIKE (M0, issue #3): throwaway.
FROM node:22-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends traceroute iputils-tracepath curl ca-certificates tar \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
# Run unprivileged, as the real API will: traceroute -U must work without root or raw sockets.
RUN mkdir -p /data && chown node:node /data
USER node
ENV GEOLITE_DIR=/data
CMD ["sh", "./start.sh"]
