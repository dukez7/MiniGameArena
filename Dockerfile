FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-alpine
WORKDIR /app
# PORT is overridden by hosts such as Render; the server reads it at startup.
ENV NODE_ENV=production PORT=3000
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server ./server
# The server imports the games' pure logic and the shared protocol.
COPY games/registry.ts ./games/registry.ts
COPY games/liquid/core ./games/liquid/core
COPY games/nut/core ./games/nut/core
COPY games/runner/core ./games/runner/core
COPY games/whack/core ./games/whack/core
COPY games/jigsaw/core ./games/jigsaw/core
COPY games/sumo/core ./games/sumo/core
COPY games/stack/core ./games/stack/core
COPY games/hook/core ./games/hook/core
COPY games/tower/core ./games/tower/core
COPY games/drift/core ./games/drift/core
COPY games/shared ./games/shared
COPY src/net/protocol.ts ./src/net/protocol.ts
EXPOSE 3000
CMD ["node", "server/index.ts"]
