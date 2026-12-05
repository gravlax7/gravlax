# Gravlax server

The server runs Gravlax on a seedbox or home server so you can use it from a
browser. It is the same app as the desktop build, with a Node host in place of
Electron.

> **Not ready yet.** Accounts and login are still being built. Until they land,
> the server only starts with `--dev-no-auth`, which listens on loopback only.
> The Docker image and tarball below won't start until then.

## Options

Flags win over environment variables.

| Flag | Env | Default |
| --- | --- | --- |
| `--host` | `GRAVLAX_HOST` | `127.0.0.1` |
| `--port` | `GRAVLAX_PORT` | `7480` |
| `--data-dir` | `GRAVLAX_DATA_DIR` | `~/.local/share/gravlax` |
| `--allowed-host` (repeat) | `GRAVLAX_ALLOWED_HOSTS` (comma list) | any |
| `--sox`, `--flac`, `--metaflac`, `--lame` | `GRAVLAX_SOX` … | found on `PATH` |

Set `--allowed-host` to the name you reach Gravlax by whenever it listens on
more than loopback. It stops other sites from reaching it through DNS tricks.

## Docker

```bash
bun run build:server
docker build -t gravlax .
docker run -d --name gravlax -p 7480:7480 \
  -v gravlax-data:/data -v /path/to/music:/music \
  gravlax
```

Mount every music folder you want Gravlax to see.

## Shared seedbox (no Docker)

Needs Node 24 and `sox`, `flac` (1.5.0 or newer), `metaflac` and `lame`.

```bash
bun run dist:server   # writes dist/gravlax-server-<version>.tar.gz
tar -xzf gravlax-server-<version>.tar.gz
./gravlax-server-<version>/gravlax-server --port 7480
```

Point `--flac` and friends at your own builds if the system ones are too old.

## Reverse proxy

Gravlax has no HTTPS of its own. Put it behind a proxy. The `/api/events`
stream must not be buffered.

nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:7480;
  proxy_set_header Host $host;
  proxy_http_version 1.1;
  proxy_buffering off;
  proxy_read_timeout 1h;
  client_max_body_size 5m;
}
```

Caddy:

```caddy
gravlax.example.com {
  reverse_proxy 127.0.0.1:7480 {
    flush_interval -1
  }
}
```

## Backups

Everything lives in the data folder: config, upload state, stats, logs and the
workspace. Back that folder up.

## Development

```bash
bun run dev:server
```

This runs the server with `--dev-no-auth` on port 7480 and Vite for the UI,
which proxies `/api` to it. Open the URL Vite prints.
