FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
ENV NODE_ENV=production
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
