FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json ./
RUN npm install --legacy-peer-deps

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    PRINTXPRESS_DATA_DIR=/tmp/printxpress-staging-data

COPY package.json ./
RUN npm install --omit=dev --legacy-peer-deps \
    && npm cache clean --force

COPY --from=build --chown=node:node /app/server.ts ./server.ts
COPY --from=build --chown=node:node /app/app.ts ./app.ts
COPY --from=build --chown=node:node /app/database-schema.ts ./database-schema.ts
COPY --from=build --chown=node:node /app/repository.ts ./repository.ts
COPY --from=build --chown=node:node /app/json-file-repository.ts ./json-file-repository.ts
COPY --from=build --chown=node:node /app/file-storage.ts ./file-storage.ts
COPY --from=build --chown=node:node /app/installer-assets.ts ./installer-assets.ts
COPY --from=build --chown=node:node /app/password-security.ts ./password-security.ts
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/src/types ./src/types

USER node

EXPOSE 8080

CMD ["npm", "start"]
