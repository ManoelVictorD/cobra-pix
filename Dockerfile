# syntax=docker/dockerfile:1
# cobra-pix — imagem multi-stage, usuário não-root.

FROM node:20-alpine AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM node:20-alpine AS server-build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ ./src/
COPY migrations/ ./migrations/
RUN npm run build

FROM node:20-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN groupadd -r cobra && useradd -r -g cobra cobra \
  && mkdir -p /app/data && chown -R cobra:cobra /app
COPY --chown=cobra:cobra package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund
COPY --from=server-build --chown=cobra:cobra /app/dist ./dist
COPY --from=server-build --chown=cobra:cobra /app/migrations ./migrations
COPY --from=web-build --chown=cobra:cobra /app/web/dist ./web/dist
USER cobra
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
