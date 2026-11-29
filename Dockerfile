# Lumenwild — build the static client, then run the Node server that serves
# it, proxies the model routes and, with HOST_SIM=1, hosts the living world.
# The world's code under src/ runs headless on the server, so the runtime
# image carries src/ and the production dependency (three). The OpenRouter key
# is never baked in: pass it at runtime (`-e OPENROUTER_API_KEY=...`). Mount a
# volume at DATA_DIR (default /data on Railway) so the world survives deploys.

# --- build stage -------------------------------------------------------------
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- runtime stage -----------------------------------------------------------
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    SERVE_STATIC=1 \
    BIND_HOST=0.0.0.0 \
    AGENT_PORT=8787
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/ ./server/
COPY src/ ./src/
COPY --from=build /app/dist ./dist/
# The volume at /data is mounted root-owned by the platform, so the process
# stays root inside the container; it reads nothing but its own files.
RUN mkdir -p /data
EXPOSE 8787
CMD ["node", "server/index.js"]
