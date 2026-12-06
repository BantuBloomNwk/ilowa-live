# Live Line's keeper: marks, pauses, settlement, the faucet and the page's RPC door. Built from live-line/:
#   docker build -f keeper/Dockerfile -t live-line-keeper .
FROM node:22-slim
WORKDIR /app
COPY keeper/package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY keeper/keeper.mjs ./keeper/
COPY client/*.mjs ./client/
USER node
ENV NODE_ENV=production PORT=8840
EXPOSE 8840
CMD ["node", "keeper/keeper.mjs"]
