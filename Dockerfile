FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY web ./web
COPY scripts ./scripts
COPY bin ./bin
COPY fixtures ./fixtures
RUN node scripts/build-web.js
ENV HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
# The app runs as user node, so the data folder has to be its own or nothing is ever written.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "src/index.js"]
