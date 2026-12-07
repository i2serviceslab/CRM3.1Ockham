# Multi-stage Production Dockerfile for EasyPanel / Hostinger VPS
FROM node:20-alpine AS base

# Step 1: Install dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund --maxsockets=3 --fetch-retries=5 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=60000 && npm install --no-save --no-audit --no-fund --maxsockets=3 @tailwindcss/oxide-linux-x64-musl

# Step 2: Build Application
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
RUN npx prisma generate
RUN npm run build

# Step 3: Production Runner
FROM base AS runner
RUN apk add --no-cache openssl ffmpeg
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

COPY --from=builder /app/public ./public
RUN mkdir .next

# Copy Standalone Bundle
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/data ./data-seed

EXPOSE 3000

CMD ["sh", "-c", "mkdir -p /app/data && if [ ! -f /app/data/production.db ]; then cp /app/data-seed/production.db /app/data/production.db; fi && node server.js"]
