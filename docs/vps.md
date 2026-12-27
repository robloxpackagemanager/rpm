# Run rpm on a VPS

These steps assume a fresh Ubuntu 24.04 x86-64 server with Git, curl, unzip and [Caddy](https://caddyserver.com/docs/install) installed. Replace `rpm.example.com` with your domain. Set its DNS records to the server’s public address and allow inbound HTTP and HTTPS. Keep port 3473 on loopback.

## Install the registry

Run these commands as the account that will update the code. The service runs under a separate user.

```sh
sudo useradd --system --user-group --home-dir /var/lib/rpm --shell /usr/sbin/nologin rpm
sudo install -d -m 0755 -o "$USER" /opt/rpm
git clone https://github.com/robloxpackagemanager/rpm.git /opt/rpm
cd /opt/rpm
sh deploy/tools.sh .tools/bin
sudo install -m 0755 .tools/bin/bun .tools/bin/luau-compile /usr/local/bin/
bun install --production --frozen-lockfile --ignore-scripts
sudo install -d -g rpm -m 0750 /etc/rpm
sudo install -g rpm -m 0640 .env.example /etc/rpm/rpm.env
sudoedit /etc/rpm/rpm.env
```

Set these values and keep the GitHub fields empty until you register the app.

```dotenv
PORT=3473
RPM_ORIGIN=https://rpm.example.com
RPM_DATA=/var/lib/rpm
```

The [systemd service](../deploy/rpm.service) creates the data directory. Start the service and check the local endpoint.

```sh
sudo install -m 0644 deploy/rpm.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rpm
curl -fsS http://127.0.0.1:3473/healthz
```

Copy the site block from [deploy/Caddyfile](../deploy/Caddyfile) into `/etc/caddy/Caddyfile` and change the domain. Caddy sets the client IP header used by RPM’s form rate limit. Keep the service bound to `127.0.0.1` and run a single instance.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl -fsS https://rpm.example.com/healthz
```

The response should contain `{"ok":true}`. If the service fails, read `sudo journalctl -u rpm -n 50`. Never expose the demo through the proxy.

## Keep publishing private

To share the package directory while keeping imports behind SSH, use two addresses.
Set the main origin to your local tunnel address and configure a separate read-only listener.
For example, if the SSH tunnel forwards port 3474 on your PC to port 3474 on the VPS, use

```dotenv
PORT=3474
RPM_ORIGIN=http://127.0.0.1:3474
RPM_READONLY_ORIGIN=https://rpm.example.com
RPM_READONLY_PORT=3475
```

Use [deploy/Caddyfile.readonly](../deploy/Caddyfile.readonly) for the public site. Route it to
port 3475 and keep both Bun ports on loopback. Restart RPM and reload Caddy. Check that the
public directory loads, the public client uses the public address and a POST to the public
`/publish` returns 405. The public listener has no sign-in, publishing, report or webhook routes.

Both addresses share a registry. Every published package and its available source history
are readable by anyone who can reach the public site. Keep unpublished work in a separate
registry. For an HTTP-only preview, use the same explicit `http://` origin in Caddy and
`RPM_READONLY_ORIGIN`. Use HTTPS or the SSH tunnel to fetch code you plan to run.

## Connect GitHub

[Register a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) under your organization. Allow other accounts to install the app if you want public sign-ups.

| Setting                | Value                                        |
| ---------------------- | -------------------------------------------- |
| Homepage               | `https://rpm.example.com`                    |
| Callback URL           | `https://rpm.example.com/auth/callback`      |
| Webhook URL            | `https://rpm.example.com/api/github/webhook` |
| Webhook content type   | `application/json`                           |
| Repository permissions | Contents read-only and Metadata read-only    |
| Events                 | Push                                         |

Set a random webhook secret. Generate a client secret and a private key. Store the key outside the checkout at `/etc/rpm/github.pem` with owner `root:rpm` and mode `0640`. Use `sudoedit /etc/rpm/rpm.env` to fill in all six GitHub fields.

| Variable                  | Value                             |
| ------------------------- | --------------------------------- |
| `GITHUB_APP_ID`           | Numeric App ID                    |
| `GITHUB_APP_SLUG`         | The part after `github.com/apps/` |
| `GITHUB_CLIENT_ID`        | OAuth client ID                   |
| `GITHUB_CLIENT_SECRET`    | Client secret                     |
| `GITHUB_PRIVATE_KEY_FILE` | `/etc/rpm/github.pem`             |
| `GITHUB_WEBHOOK_SECRET`   | The secret configured on GitHub   |

Run `sudo systemctl restart rpm`. Visit `/publish`, sign in, install the app for a selected public repository and enter its URL. Confirm that the package page links to the expected commit. Change the module on the default branch and check that a new revision appears.

RPM verifies webhook signatures, queues deliveries in SQLite and retries temporary failures. A failed import keeps the last published revision available. To recover a missed push, submit the repo again or [redeliver the webhook](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries). After a branch rename or app reinstall, link the repository again.

## Maintain packages

Run admin commands from `/opt/rpm` with the same environment and data directory as the service. The shell function below is local to your terminal.

```sh
Registry() {
	sudo -u rpm /usr/local/bin/bun --env-file=/etc/rpm/rpm.env server/cli.ts "$@"
}
```

| Command                                         | Effect                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| `Registry alias concurrency @owner/concurrency` | Assign a short name. Each package can have one.                  |
| `Registry unalias concurrency`                  | Remove the short name.                                           |
| `Registry reports`                              | Show open package reports.                                       |
| `Registry resolve 5`                            | Close report 5.                                                  |
| `Registry rollback @owner/concurrency 2`        | Make revision 2 current. A later publish can replace it.         |
| `Registry block @owner/concurrency 3`           | Withdraw revision 3 and copies of the same file in that package. |
| `Registry block @owner/concurrency`             | Hide the package and stop new publishes.                         |

A withdrawal changes the registry and stops the server from serving that revision. It cannot erase existing downloads or stop code already running.

## Back up and restore

```sh
sudo install -d -o rpm -g rpm -m 0700 /var/backups/rpm
Registry backup "/var/backups/rpm/$(date -u +%Y%m%dT%H%M%SZ)"
```

The destination must be new. RPM snapshots SQLite, verifies the files referenced by that snapshot and saves them in `objects/`. A complete backup contains `registry.sqlite`. Keep a copy off the VPS, with the GitHub key and environment file stored separately.

To restore, stop the service. Preserve the old data directory, including any SQLite journal files. Copy a complete backup into a fresh `/var/lib/rpm` owned by `rpm:rpm` with mode `0700`. Make sure the service user owns the files inside. Start the service, check `/healthz` and compare a known package and its revision history with the backup.

## Update the code

Back up first. In `/opt/rpm`, run `git pull --ff-only` and `bun install --production --frozen-lockfile --ignore-scripts`. If the pinned tools changed, rerun the tool install commands. Restart `rpm` and check `/healthz`. A restart signs users out of the website.
