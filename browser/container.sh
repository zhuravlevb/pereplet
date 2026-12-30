#!/bin/sh
# Install from signed Debian indices. Stage just the headless runtime and its
# shared libraries, not the desktop browser, package manager or dev tools.
set -eu
if [ -f /run/secrets/proxy_ca ]; then
  echo 'Acquire::https::CaInfo "/run/secrets/proxy_ca";' > /etc/apt/apt.conf.d/90temp
fi
sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources
apt-get update
apt-get install -y --no-install-recommends chromium-headless-shell fonts-liberation ca-certificates libatomic1
root=/runtime
mkdir -p "$root/usr/lib/chromium" "$root/tmp" "$root/app"
chmod 1777 "$root/tmp"
cd /usr/lib/chromium
for file in chromium-headless-shell headless*.pak icudtl.dat snapshot_blob.bin v8_context_snapshot.bin; do
  if [ -e "$file" ]; then cp -L "$file" "$root/usr/lib/chromium/"; fi
done
cd /
cp -a --parents usr/local/bin/node usr/share/fonts/truetype/liberation etc/fonts usr/share/fontconfig \
  etc/ssl/certs/ca-certificates.crt etc/passwd etc/group etc/nsswitch.conf \
  usr/share/doc/chromium-headless-shell/copyright usr/share/doc/fonts-liberation/copyright "$root/"
# NSS and the system resolver load a few providers lazily.
ldd /usr/lib/chromium/chromium-headless-shell /usr/local/bin/node | awk 'NF > 1 && $1 ~ /^\// { print $1 } $2 == "=>" { print $3 }' > /tmp/linked
find /usr/lib -name libsoftokn3.so -o -name libfreebl3.so -o -name libfreeblpriv3.so -o -name libnssckbi.so \
  -o -name libnss_dns.so.2 -o -name libnss_files.so.2 -o -name libnssdbm3.so -o -name libsqlite3.so.0 \
  -o -name libatomic.so.1 -o -name libnssutil3.so -o -name libsmime3.so >> /tmp/linked
sort -u /tmp/linked | while read -r lib; do cp -L --parents "$lib" "$root/"; done
