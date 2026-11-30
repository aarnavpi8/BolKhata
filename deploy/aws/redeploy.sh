#!/bin/bash
# Pull the latest code and keys, then (re)start the app. Safe to run any time, as root:
#   sudo /opt/galla/deploy/aws/redeploy.sh
# or from your laptop: the "redeploy" Terraform output (SSM send-command, no SSH).
set -euo pipefail
exec > >(tee -a /var/log/galla-deploy.log) 2>&1
echo "=== redeploy $(date -Is) ==="

# Settings written by the first-boot script (repo, branch, domain, region, key names).
# shellcheck disable=SC1091
source /etc/galla.env
export PATH="$PATH:/snap/bin:/usr/local/bin"
APP_DIR=/opt/galla

cd "$APP_DIR"
git fetch --depth 1 origin "$GALLA_BRANCH"
git reset --hard FETCH_HEAD
chmod +x deploy/aws/redeploy.sh

# Keys: each one from SSM Parameter Store (/galla/<NAME>) with the VM's own role.
# A parameter that doesn't exist just stays empty, and the app runs without that feature.
umask 077
{
  echo "# Written by redeploy.sh from SSM Parameter Store. Do not edit; change the parameters instead."
  echo "SITE_DOMAIN=$GALLA_DOMAIN"
  for NAME in $GALLA_SECRETS; do
    VALUE="$(aws ssm get-parameter --region "$GALLA_REGION" --name "/galla/$NAME" --with-decryption \
      --query Parameter.Value --output text 2>/dev/null | tr -d '\r\n' || true)"
    echo "$NAME=$VALUE"
    if [ -n "$VALUE" ]; then echo "  $NAME: set" >&2; else echo "  $NAME: empty" >&2; fi
  done
} > .env

# Self-signed stand-in so nginx can serve HTTPS before Let's Encrypt has issued the real cert.
SELF=/opt/galla-selfsigned
if [ ! -s "$SELF/fullchain.pem" ]; then
  mkdir -p "$SELF"
  openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=$GALLA_DOMAIN" \
    -keyout "$SELF/privkey.pem" -out "$SELF/fullchain.pem" 2>/dev/null
fi

# Same production overlay as GCP: nginx (rate limits, headers, TLS) + certbot.
docker compose -f docker-compose.yml -f deploy/gcp/docker-compose.gcp.yml up -d --build --remove-orphans
docker image prune -f >/dev/null
echo "=== up: https://$GALLA_DOMAIN ==="
