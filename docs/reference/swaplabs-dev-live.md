# Live UI preview

`LOCAL:` `pnpm dev:live` serves a checkout's UI with hot reload to an Orca client on another
computer. Use it to watch a UI change on your laptop while an agent edits the code on a dev VM.
The code is [`config/scripts/swaplabs-dev-live.mjs`](../../config/scripts/swaplabs-dev-live.mjs).

## In a browser

1. In the checkout on the dev VM, run `pnpm dev:live`. It prints the URL to open.
2. On the first visit, run `orca-ide pair --address <Tailscale IP>` on the Orca server you want to
   use, with that server's own address. Paste its link into the page and select **Connect**.

The preview then shows that server's real projects and agents. Treat the link like a password. The
port stays the same for a checkout, so the browser stays paired. A second preview of the same
checkout gets the next free port and needs its own pairing.

The page is served on the VM's Tailscale address, on a port between 3100 and 3999. Anyone on the
tailnet who can reach it can read the checkout's source. `--host` and `--port` override both.

The browser version lacks features that need the desktop app; for those, use the desktop.

## In the desktop app

1. On the dev VM, run `pnpm dev:live --desktop`. It prints two commands for a macOS or Linux shell.
2. On your laptop, keep the first one, an SSH tunnel, running in one terminal.
3. In a second terminal, in an Orca checkout of the same branch after `pnpm install`, run the
   other one. It builds and starts a dev app; add `--skipBuild` after the first run.

This opens a separate dev app with the `orca-dev` profile, beside the installed one. The installed
app cannot do this, because packaged builds ignore `ELECTRON_RENDERER_URL`. Keep the page behind
the tunnel: it has the desktop app's full access to your laptop.

## What updates live

| Change                       | Result                                                                    |
| ---------------------------- | ------------------------------------------------------------------------- |
| Component or CSS             | Swaps in place in about a second; terminals stay open                     |
| Store or shared code         | The page reloads; terminals come back with their output                   |
| Main process or preload      | Not live: pull on the laptop, then run `pnpm start` without `--skipBuild` |
| Orca server (runtime, `rpc`) | Not live: the server you paired with keeps running its own build          |
