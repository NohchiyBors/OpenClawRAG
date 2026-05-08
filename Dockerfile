FROM node:20-bookworm

WORKDIR /app

ENV OPENCLAW_RAG_STORE=/data/rag/memories.jsonl

COPY package.json ./
RUN npm install --omit=dev

COPY . .

RUN node --check src/server.js \
  && npm run smoke \
  && python3 -m py_compile scripts/inbox_ingest.py

VOLUME ["/data"]

CMD ["node", "./src/server.js"]

