# Remiel PSP simulator. Build from the repository root:
#   docker build -f apps/psp-server/Dockerfile -t remiel-psp .
# No npm install: the server has no third-party runtime dependencies and Node 24 runs TypeScript directly.
FROM node:24-slim

WORKDIR /app
COPY packages/contracts/package.json packages/contracts/
COPY packages/contracts/src packages/contracts/src
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
COPY apps/psp-server/package.json apps/psp-server/
COPY apps/psp-server/src apps/psp-server/src
COPY apps/psp-server/public apps/psp-server/public
RUN mkdir -p node_modules/@remiel /data \
  && ln -s ../../packages/contracts node_modules/@remiel/contracts \
  && ln -s ../../packages/core node_modules/@remiel/core \
  && chown node:node /data

ENV NODE_ENV=production PSP_HOST=0.0.0.0 PSP_PORT=8787 PSP_DB_PATH=/data/psp.sqlite
USER node
VOLUME ["/data"]
EXPOSE 8787
# A large regional graph takes a while to load, hence the long start period.
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PSP_PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/psp-server/src/main.ts"]
