# Builds the client and server, then runs the server, which also serves the client.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production PORT=5000 DATA_DIR=/app/data
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
RUN npm ci --omit=dev --workspace=@hyperhax/server --workspace=@hyperhax/shared && npm cache clean --force
COPY --from=build /app/packages/shared/src packages/shared/src
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/client/dist packages/client/dist
# Dokku reads the health check from here when deploying a prebuilt image (scripts/deploy.sh).
COPY app.json ./
# Player profiles; mount persistent storage here (owned by uid 1000).
RUN mkdir -p /app/data && chown node:node /app/data
USER node
# No EXPOSE on purpose: with one, Dokku publishes that port instead of the default 80/443 -> 5000.
CMD ["node", "packages/server/dist/index.js"]
