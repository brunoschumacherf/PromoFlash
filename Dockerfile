FROM node:22-bookworm
WORKDIR /app
COPY package.json ./
RUN npm install && npx playwright install --with-deps chromium
COPY src ./src
ENV NODE_ENV=production
CMD ["npm","start"]
