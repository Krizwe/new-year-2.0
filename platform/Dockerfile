FROM node:24-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/ ./src/
COPY config/ ./config/
COPY media/ ./media/
COPY migrations/ ./migrations/

USER node
CMD ["node", "src/server.ts"]
