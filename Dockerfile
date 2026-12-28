# Stage 1: Build Admin Dashboard SPA (web/dist)
FROM node:22-alpine AS web-builder
WORKDIR /app/web

COPY web/package*.json ./
RUN npm install

COPY web ./
RUN npm run build

# Stage 2: Build Backend TypeScript & Prisma Client
FROM node:22-alpine AS api-builder
WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma/
RUN npm install

COPY tsconfig.json ./
COPY src ./src/

RUN npx prisma generate
RUN npm run build

# Stage 3: Minimal Production Runtime (API + Static SPA)
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
COPY prisma ./prisma/
RUN npm install --omit=dev && npx prisma generate

COPY --from=api-builder /app/dist ./dist
COPY --from=web-builder /app/web/dist ./web/dist

USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
