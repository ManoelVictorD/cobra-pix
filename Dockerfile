# syntax=docker/dockerfile:1
# cobra-pix — imagem multi-stage, usuário não-root.
#
# O runtime NÃO contém npm: o node_modules de produção vem do estágio de
# build. O npm empacotado na imagem base traz pacotes com CVEs conhecidas
# (tar, pacote, sigstore, glob, cross-spawn) que o app nunca usa — removê-lo
# elimina essa superfície. Os pacotes Debian são atualizados (apt upgrade)
# para aplicar os fixes de segurança do bookworm. O que não tem fix
# disponível está documentado em .trivyignore.

FROM node:22-alpine@sha256:6a0bf90f61533d4e81c50cde9fef48e29ee57f96ad8c8fe55b1d2dbeb234cb5f AS web-build
WORKDIR /app/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM node:22-bookworm-slim@sha256:d20a7b8b4184bf74fe77499b5460a3d69e582bc733d50287e40c3fe791764851 AS server-build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ ./src/
COPY migrations/ ./migrations/
RUN npm run build \
  && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim@sha256:d20a7b8b4184bf74fe77499b5460a3d69e582bc733d50287e40c3fe791764851 AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN groupadd -r cobra && useradd -r -g cobra cobra \
  && mkdir -p /app/data && chown -R cobra:cobra /app \
  && apt-get update && apt-get upgrade -y && apt-get clean \
  && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=server-build --chown=cobra:cobra /app/package.json ./
COPY --from=server-build --chown=cobra:cobra /app/node_modules ./node_modules
COPY --from=server-build --chown=cobra:cobra /app/dist ./dist
COPY --from=server-build --chown=cobra:cobra /app/migrations ./migrations
COPY --from=web-build --chown=cobra:cobra /app/web/dist ./web/dist
USER cobra
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
