#!/usr/bin/env bash
# node-pty (the terminal panel) ships no Linux binary: npm compiles it. On the
# release runner that binds it to the runner's glibc (v0.15.0's first build
# asked for 2.42: only Ubuntu 26.04), and the terminal does not open on older
# systems. Compiled here on Debian 11 (glibc 2.31) and tried there.
#   docker run --rm -v "$PWD/node_modules/node-pty:/pty" -v "$PWD/scripts/ci:/ci:ro" \
#     node:22-bullseye bash /ci/build-linux-pty.sh
set -euo pipefail
OWNER=$(stat -c '%u:%g' /pty)
cd /pty
node /usr/local/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js rebuild
node -e '
  const pty = require("/pty")
  let out = ""
  const p = pty.spawn("/bin/sh", ["-c", "echo horse-$((40 + 2))"], { cols: 80, rows: 24 })
  p.onData((d) => { out += d })
  p.onExit(({ exitCode }) => {
    if (exitCode !== 0 || !out.includes("horse-42")) { console.error("pty failed", exitCode, out); process.exit(1) }
    console.log("pty ok on glibc", process.report.getReport().header.glibcVersionRuntime)
  })
'
chown -R "$OWNER" /pty
