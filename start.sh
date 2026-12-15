#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
while true; do
  echo "⚡ Starting SANJU OS..."
  node sanju.js "$@"
  echo "⚠️ SANJU OS stopped. Restarting in 3 seconds..."
  sleep 3
done
