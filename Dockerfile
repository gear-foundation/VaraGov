FROM node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm run build:worker \
 && npm prune --omit=dev --no-audit --no-fund \
 && rm -rf .next/standalone/node_modules


FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:205ca5a5517c7c6177471aa27774daa918e87e291796688877eded3b01e3f8b6
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    CHECKPOINT_DISABLE=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/prisma.config.ts ./
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/public ./public
COPY --from=build /app/dist ./dist
COPY --from=build --chown=nonroot:nonroot /app/.next/standalone ./
COPY --from=build --chown=nonroot:nonroot /app/.next/static ./.next/static

# web:        node server.js (default)
# worker:     node dist/worker.mjs
# migrations: node node_modules/prisma/build/index.js migrate deploy
EXPOSE 3000
CMD ["server.js"]
