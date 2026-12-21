# Le bot tourne directement sur les sources TypeScript (Node 22.18+), sans build.

FROM node:22-bookworm-slim AS deps
# Outils de compilation, au cas où better-sqlite3 n'a pas de binaire précompilé pour l'architecture.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DATABASE_PATH=/data/ttc-bot.sqlite
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY assets ./assets
USER node
CMD ["node", "src/main.ts"]
