FROM node:22-alpine AS relay
WORKDIR /app
COPY relay.mjs ./
USER node
CMD ["node", "relay.mjs"]

FROM node:22-alpine AS runner
RUN apk add --no-cache docker-cli
WORKDIR /app
COPY runner.mjs ./
CMD ["node", "runner.mjs"]
