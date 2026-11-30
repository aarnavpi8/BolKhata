#!/bin/bash
# EC2 user data: runs once, on first boot. Installs Docker and the AWS CLI, saves the
# deployment settings, clones the repo and hands over to redeploy.sh.
# (Terraform fills in the $${...} values; Docker restarts the app by itself after a reboot.)
set -euo pipefail
exec >>/var/log/galla-deploy.log 2>&1
echo "=== first boot $(date -Is) ==="

cat >/etc/galla.env <<'EOF'
GALLA_REPO=${repo}
GALLA_BRANCH=${branch}
GALLA_DOMAIN=${domain}
GALLA_REGION=${region}
GALLA_SECRETS="${secrets}"
EOF

# Some headroom for building the Next.js image.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo "/swapfile none swap sw 0 0" >>/etc/fstab
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git jq openssl
command -v docker >/dev/null || { curl -fsSL https://get.docker.com | sh; }
systemctl enable --now docker
command -v aws >/dev/null || snap install aws-cli --classic

APP_DIR=/opt/galla
if [ ! -d "$APP_DIR/.git" ]; then
  git clone --depth 1 --branch "${branch}" "${repo}" "$APP_DIR"
fi
chmod +x "$APP_DIR/deploy/aws/redeploy.sh"
bash "$APP_DIR/deploy/aws/redeploy.sh"
