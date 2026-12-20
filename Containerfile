FROM docker.io/library/node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production TZ=Asia/Jerusalem DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "server/index.js"]
