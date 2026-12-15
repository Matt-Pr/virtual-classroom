FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache libreoffice-impress font-dejavu font-liberation font-noto-arabic ffmpeg poppler-utils
COPY fonts/classroom-persian.conf /etc/fonts/conf.d/64-classroom-persian.conf
RUN fc-cache -f
COPY package.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3002
CMD ["node", "dist/server.js"]
