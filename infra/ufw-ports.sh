#!/usr/bin/env bash
# دو قاعدهٔ تازه برای UFW. هیچ قاعدهٔ موجودی تغییر نمی‌کند.
# قبل از اجرا، مقادیر را با .env هم‌تراز کن.
set -euo pipefail

UDP_START="${LIVEKIT_UDP_START:-41000}"
UDP_END="${LIVEKIT_UDP_END:-41064}"
TCP_PORT="${LIVEKIT_TCP_PORT:-7881}"

ufw allow "${UDP_START}:${UDP_END}/udp" comment 'virtual-classroom media'
ufw allow "${TCP_PORT}/tcp"           comment 'virtual-classroom ice/tcp'

ufw status verbose
