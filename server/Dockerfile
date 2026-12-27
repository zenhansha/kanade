# KANADE の共同編集サーバー。リポジトリの一番上で：docker compose -f server/docker-compose.yml up -d --build
FROM node:22-alpine
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/*.mjs ./
COPY js/collab/doc.js ../js/collab/doc.js
COPY js/core/ ../js/core/
COPY server/js-package.json ../package.json
RUN mkdir -p /data && chown node:node /data
USER node
ENV DATA_DIR=/data HOST=0.0.0.0 PORT=8790 NODE_OPTIONS=--max-old-space-size=220
EXPOSE 8790
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8790/health || exit 1
CMD ["node", "server.mjs"]
