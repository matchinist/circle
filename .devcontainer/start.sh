#!/usr/bin/env bash
# Builds the web app and starts Circle in the background. Runs each time the codespace starts.
set -euo pipefail
cd "$(dirname "$0")/.."

# A Codespaces secret named DEMO_PASSWORD wins. Otherwise each codespace gets its own random one.
password_file="$HOME/.circle-demo-password"
if [ -z "${DEMO_PASSWORD:-}" ]; then
  [ -s "$password_file" ] || node -e 'console.log("circle-" + require("crypto").randomBytes(9).toString("base64url"))' > "$password_file"
  DEMO_PASSWORD="$(cat "$password_file")"
fi

port="${PORT:-3000}"
if [ -n "${CODESPACE_NAME:-}" ]; then
  url="https://${CODESPACE_NAME}-${port}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
else
  url="http://localhost:${port}"
fi

CI=true pnpm install --frozen-lockfile
pnpm build

# Stop a copy that is already running, so this one can take the port.
if pkill -f '^node --import tsx src/server.ts'; then
  while pgrep -f '^node --import tsx src/server.ts' > /dev/null; do sleep 0.2; done
fi

cd apps/api
# No real email: sign-in links are printed to the log.
# Listen on every address, so the port forwarder can reach the app however it connects.
# "::" covers IPv4 and IPv6, but does not work where IPv6 is missing.
if [ -s /proc/net/if_inet6 ]; then host="::"; else host="0.0.0.0"; fi
DEMO_PASSWORD="$DEMO_PASSWORD" APP_URL="$url" PORT="$port" HOST="$host" MAIL_TO_CONSOLE=true WEB_DIR="$PWD/../web/dist" \
  nohup setsid node --import tsx src/server.ts > /tmp/circle.log 2>&1 &

for _ in $(seq 60); do
  curl -sf --noproxy '*' "http://127.0.0.1:${port}/api/health" > /dev/null && break
  sleep 1
done
curl -sf --noproxy '*' "http://127.0.0.1:${port}/api/health" > /dev/null || { cat /tmp/circle.log; exit 1; }

cat > /tmp/circle-info.txt <<INFO

Circle is running: $url
Demo username:     demo
Demo password:     $DEMO_PASSWORD
Server log (email sign-in links appear here): /tmp/circle.log

INFO
cat /tmp/circle-info.txt
