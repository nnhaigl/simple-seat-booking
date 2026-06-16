FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx prisma generate
USER node
EXPOSE 4003
CMD ["npm", "run", "start:payment"]
