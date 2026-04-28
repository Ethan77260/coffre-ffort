# ── Build multi-stage Node.js ──────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

# ── Image finale ───────────────────────────────────────────────
FROM node:20-alpine

# Utilisateur non-root pour sécurité
RUN addgroup -S coffre && adduser -S coffre -G coffre

WORKDIR /app
RUN mkdir -p logs && chown -R coffre:coffre /app

COPY --from=builder /app/node_modules ./node_modules
COPY --chown=coffre:coffre . .

USER coffre

EXPOSE 3000

# Healthcheck intégré
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "app.js"]
