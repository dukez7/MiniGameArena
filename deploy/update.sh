#!/usr/bin/env bash
# Run as root: pull main, rebuild and restart. A restart ends every running tournament (rooms live in memory).
set -euo pipefail
cd /opt/minigame-arena
# The checkout belongs to `arena`; git as root would refuse it ("dubious ownership").
sudo -u arena git pull --ff-only
sudo -u arena npm ci
sudo -u arena npm run build
systemctl restart minigame-arena
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:4100/api/health && echo && exit 0
  sleep 0.5
done
echo "server did not come up; see: journalctl -u minigame-arena -n 50" >&2
exit 1
