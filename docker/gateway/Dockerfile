# Dockerfile for EmbyX Park Gateway
FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.mjs park-host.mjs ai-sidecar.mjs admin.html ./
COPY runtime/ ./runtime/
COPY img/ ./img/

ENV PORT=8091
ENV DATA_DIR=/app/data
ENV PLUGINS_DIR=/app/data/plugins

EXPOSE 8091
VOLUME ["/app/data"]

CMD ["node", "server.mjs"]
