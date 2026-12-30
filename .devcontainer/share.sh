#!/usr/bin/env bash
# Lets a friend into the app running in this codespace.
#   bash .devcontainer/share.sh                              start the app and make its link public
#   bash .devcontainer/share.sh friend@example.com Friend    also create a password login for them
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${CODESPACE_NAME:-}" ]; then
  echo "Run this in the terminal of your GitHub codespace." >&2
  exit 1
fi
if [ $# -ne 0 ] && [ $# -ne 2 ]; then
  echo "Use: bash .devcontainer/share.sh [friend-email friend-username]" >&2
  exit 1
fi

port="${PORT:-3000}"
url="https://${CODESPACE_NAME}-${port}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
PORT="$port" bash .devcontainer/start.sh

gh codespace ports visibility "${port}:public" -c "$CODESPACE_NAME" || true

# Asks for the page as a stranger would, without any GitHub sign-in.
status=000
for _ in $(seq 10); do
  status="$(curl -s -o /dev/null --max-time 10 -w '%{http_code}' "$url/api/health" || true)"
  [ "$status" = 200 ] && break
  sleep 2
done

if [ $# -eq 2 ]; then
  pnpm create-account --email "$1" --username "$2"
fi

echo
if [ "$status" = 200 ]; then
  echo "PUBLIC. Send your friend this link: $url"
  echo "Anyone with the link can open it. It works while this codespace is running."
else
  echo "NOT PUBLIC YET (the link answered $status)."
  echo "Open the Ports tab, right-click $port, choose Port Visibility > Public, then run this again without a name."
  exit 1
fi
