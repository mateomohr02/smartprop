# Servidor de fakes. Contexto de build: la raiz del repo (ver docker-compose.yml).
# Solo para desarrollo y pruebas; nunca se despliega.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/config/package.json packages/config/
COPY infra/fakes/package.json infra/fakes/
RUN pnpm install --frozen-lockfile --filter @smartprop/fakes...
COPY packages/config packages/config
COPY infra/fakes infra/fakes
RUN pnpm --filter @smartprop/fakes build \
 && pnpm --filter @smartprop/fakes --prod deploy --legacy /out

FROM node:22-alpine
ENV NODE_ENV=production PORT=4010
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY --from=build /out/package.json ./
USER node
EXPOSE 4010
CMD ["node", "dist/server.js"]
