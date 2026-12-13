#!/bin/sh
# SPIKE (M0, issue #3): throwaway.
# Downloads GeoLite2 at container start. The real build (M5) bakes it in at Docker build time
# with a build secret (ADR-0005); the spike only needs the files present to measure memory.
set -u
if [ -n "${MAXMIND_ACCOUNT_ID:-}" ] && [ -n "${MAXMIND_LICENSE_KEY:-}" ]; then
  for ed in GeoLite2-City GeoLite2-ASN; do
    echo "downloading $ed"
    curl -fsSL -u "$MAXMIND_ACCOUNT_ID:$MAXMIND_LICENSE_KEY" \
      "https://download.maxmind.com/geoip/databases/$ed/download?suffix=tar.gz" -o "/tmp/$ed.tar.gz" \
      && tar -xzf "/tmp/$ed.tar.gz" -C /tmp \
      && cp /tmp/${ed}_*/$ed.mmdb "$GEOLITE_DIR/$ed.mmdb" \
      || echo "WARN: $ed download failed; /memory will report geoLoaded false"
    rm -rf /tmp/${ed}*
  done
else
  echo "WARN: MAXMIND_ACCOUNT_ID / MAXMIND_LICENSE_KEY not set; skipping GeoLite2"
fi
exec node server.mjs
