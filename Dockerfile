# The browser bundle is the same on every architecture, so it is built once, natively.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY angular.json tsconfig.json ./
COPY shared shared
COPY web web
RUN npm run build

FROM node:22-bookworm-slim AS server
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=:: DATA_DIR=/data STATIC_DIR=/app/dist/web/browser
WORKDIR /app
COPY --from=server /app/node_modules node_modules
COPY package.json ./
COPY shared shared
COPY server/src server/src
COPY server/migrations server/migrations
COPY --from=web /src/dist/web/browser dist/web/browser
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4311
CMD ["node", "/app/server/src/main.ts"]
