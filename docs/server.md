# Gravlax server

The server runs Gravlax on a seedbox or home server so you can use it from a
browser. It is the same app as the desktop build, with a Node host in place of
Electron.

## Options

Flags win over environment variables.

| Flag | Env | Default |
| --- | --- | --- |
| `--host` | `GRAVLAX_HOST` | `127.0.0.1` |
| `--port` | `GRAVLAX_PORT` | `7480` |
| `--data-dir` | `GRAVLAX_DATA_DIR` | `~/.local/share/gravlax` |
| `--allowed-host` (repeat) | `GRAVLAX_ALLOWED_HOSTS` (comma list) | any |
| `--trusted-proxy` (repeat; IP or CIDR) | `GRAVLAX_TRUSTED_PROXIES` (comma list) | none |
| `--session-ttl` (hours) | `GRAVLAX_SESSION_TTL` | `24` |
| `--sox`, `--flac`, `--metaflac`, `--lame` | `GRAVLAX_SOX` … | found on `PATH` |

Tool paths come only from these flags. Settings shows them but can't change
them, so a stolen session can't point Gravlax at another program.

Set `--allowed-host` to the name you reach Gravlax by whenever it listens on
more than loopback. It stops other sites from reaching it through DNS tricks.

## Account

There is one account. The first time the server starts it prints a setup
token. Open the page, enter the token and choose a username and a password (12
characters or more). Each restart prints a new token until the account exists.

You can also make the account from the command line, which closes the setup
page for good:

```bash
gravlax-server bootstrap-auth --username <name>
```

A login lasts `--session-ttl` hours and ends when the server stops. Tick "Keep
me logged in" to stay logged in for 30 days, across restarts.

Settings → Account lets you change the password, which logs out every other
browser, and log out. It also lists the last 5 logins since the server started.

Logins are limited to 10 tries per 5 minutes from one address. After 100 failed
logins in an hour from anywhere, login closes for everyone until the hour is up.

Forgot the password? Stop the server and run `gravlax-server reset-password`.
The saved secrets (API keys, cookies, passwords) can't be read without the old
password, so they are wiped and you enter them again in Settings.

Both commands read the password from the terminal, or from stdin when it's
piped. In Docker, run them with `docker exec -it <container> node
out/server/index.js <command>`.

## Secrets

API keys, cookies and passwords from Settings live in `secrets.json`, encrypted
with a key that only your password unlocks. `config.json` keeps them blank. The
server can't use them until you log in after a start, so nothing runs before
that.

Settings never sends a saved secret back to the browser. A set field shows "Set,
type to replace"; the clear button empties it on the next save.

If you copy a `config.json` from the desktop app, the secrets in it move to
`secrets.json` the first time you log in.

`auth.json` in the data folder must not be readable by others (mode 600 or
640; 400 or 440 makes it read-only).

## Browse folders

Out of the box the server only touches the `workspace` folder inside its data
folder; the rest of the data folder (account, secrets, sessions) is off limits. In Settings →
Account, under Browse folders, list the folders it may read and change (your music, your
torrent folder), and enter your password to save. The folder picker, the source
and other folder settings, and deleting the original folder after an upload
all stay inside these folders. Symlinks that lead out of them are refused.

"Allow every folder" lifts the limit. Then your password alone guards every
file the server can reach.

## Docker

```bash
docker run -d --name gravlax -p 7480:7480 \
  -v gravlax-data:/data -v /path/to/music:/music \
  ghcr.io/gravlax7/gravlax:latest
```

To build the image from source instead:

```bash
bun run build:server
docker build -t gravlax .
```

Mount every music folder you want Gravlax to see, and add it (`/music` here)
in Settings → Account. Find the setup token with `docker logs gravlax`.

"Delete original folder" moves the folder to `/data/trash/`. A move can't cross
mounts, so with `/data` and `/music` on separate volumes, as above, it fails and
keeps the folder.

## Shared seedbox (no Docker)

Needs Node 24 and `sox`, `flac` (1.5.0 or newer), `metaflac` and `lame`.
Download `gravlax-server-<version>.tar.gz` from the GitHub release, or build it
locally with `bun run dist:server`:

```bash
tar -xzf gravlax-server-<version>.tar.gz
./gravlax-server-<version>/gravlax-server --port 7480
```

Point `--flac` and friends at your own builds if the system ones are too old.

## Reverse proxy

Gravlax has no HTTPS of its own. Put it behind a proxy, and pass the proxy's
address to `--trusted-proxy` (`127.0.0.1` when it runs on the same machine).
Gravlax then reads the client's address, `https` and the host from the
`X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host` headers. Without
it, every client shares the proxy's address and one rate limit, and the login
cookie isn't marked secure. The `/api/events` stream must not be buffered.

nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:7480;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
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
