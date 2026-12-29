FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates curl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY . .
RUN bash scripts/prepare-release-map.sh && npm run build
ENV NODE_ENV=production VELIBERI_MODE=crm VELIBERI_BIND_HOST=0.0.0.0
EXPOSE 3000
CMD ["sh", "-c", "npm run db:migrate && npm run start:prod"]
