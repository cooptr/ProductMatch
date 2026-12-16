# syntax=docker/dockerfile:1
# ProductMatch API server. The build stage bundles the server (and hono) into one file with esbuild,
# so the runtime image needs no node_modules. Configure with environment variables (server/.env.example).

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY extension/package.json extension/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY shared shared
COPY server server
RUN npm run build -w shared && npm run build -w server

FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=build /app/server/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "--enable-source-maps", "dist/index.js"]
