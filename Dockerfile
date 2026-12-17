FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js db.js pricing.js ./
COPY public ./public
ENV HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_URL=sqlite:///data/spanmint.sqlite
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
