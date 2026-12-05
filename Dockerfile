# Build with `bun run build:server` first; the image only copies out/.
FROM node:24-trixie-slim

# trixie ships flac 1.5.0, the oldest version Gravlax accepts.
RUN apt-get update \
  && apt-get install -y --no-install-recommends sox flac lame \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY out/server ./out/server
COPY out/renderer ./out/renderer

RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
ENV GRAVLAX_DATA_DIR=/data
EXPOSE 7480

CMD ["node", "out/server/index.js", "--host", "0.0.0.0"]
