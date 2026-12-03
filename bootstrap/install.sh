#!/usr/bin/env bash
# Harness Cloud bootstrap v0
# 目标系统：Ubuntu 22.04 / 24.04
# 用法：sudo bash install.sh [--domain example.com] [--dry-run]
# 注意：v0 为骨架，尚未在雨云实机验证。

set -euo pipefail

DOMAIN=""
DRY_RUN=0
HARNESS_IMAGE="${HARNESS_IMAGE:-ghcr.io/CHANGE_ME/harness-cloud-dsh:latest}"
INSTALL_DIR="/opt/harness-cloud"

log()  { printf '\033[1;34m[harness]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
用法: sudo bash install.sh [选项]
  --domain <域名>   使用自有域名（默认 <ip>.sslip.io）
  --dry-run         只检查，不安装
  -h, --help        显示帮助
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "请用 root 运行：sudo bash install.sh"

log "检查系统"
source /etc/os-release
case "${ID:-}" in
  ubuntu) ;;
  *) die "仅支持 Ubuntu 22.04/24.04，当前：${PRETTY_NAME:-unknown}" ;;
esac
case "${VERSION_ID:-}" in
  22.04|24.04) ;;
  *) die "仅支持 Ubuntu 22.04/24.04，当前：${VERSION_ID:-unknown}" ;;
esac

PUBLIC_IP="$(curl -fsS --max-time 8 https://api.ipify.org || true)"
[[ -n "$PUBLIC_IP" ]] || die "无法获取公网 IP，请检查网络"
log "公网 IP: $PUBLIC_IP"

if [[ -z "$DOMAIN" ]]; then
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  log "未指定域名，使用: $DOMAIN"
fi

log "检查端口 80/443"
if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq ':(80|443)$'; then
  die "80 或 443 已被占用，请先停止占用进程"
fi

if [[ $DRY_RUN -eq 1 ]]; then
  log "dry-run 完成：系统与端口检查通过"
  exit 0
fi

log "安装基础依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl openssl >/dev/null

log "安装 Docker"
if ! command -v docker >/dev/null 2>&1; then
  apt-get install -y -qq docker.io docker-compose-v2 >/dev/null
  systemctl enable --now docker
fi
docker compose version >/dev/null || die "docker compose 不可用"

log "准备目录"
mkdir -p "$INSTALL_DIR"/{data,workspace,caddy}
PASSWORD="$(openssl rand -base64 18)"
PASSWORD_HASH="$(docker run --rm caddy:2 caddy hash-password --plaintext "$PASSWORD")"

log "写入 compose 与 Caddyfile"
cat > "$INSTALL_DIR/compose.yml" <<EOF
services:
  dsh:
    image: $HARNESS_IMAGE
    restart: unless-stopped
    volumes:
      - ./data:/data
      - ./workspace:/workspace
    expose:
      - "3080"
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - ./caddy:/data
    depends_on:
      - dsh
EOF

cat > "$INSTALL_DIR/Caddyfile" <<EOF
$DOMAIN {
    basic_auth {
        admin $PASSWORD_HASH
    }
    reverse_proxy dsh:3080
}
EOF

log "启动服务"
cd "$INSTALL_DIR"
docker compose up -d

log "等待证书与健康检查（最多 90 秒）"
for i in $(seq 1 30); do
  if curl -fsSk --max-time 3 "https://$DOMAIN/" >/dev/null 2>&1; then
    break
  fi
  sleep 3
done

curl -fsSk --max-time 5 "https://$DOMAIN/" >/dev/null 2>&1 \
  || warn "健康检查未通过，请查看：docker compose -f $INSTALL_DIR/compose.yml logs"

cat <<EOF

========================================
 部署完成
 地址：https://$DOMAIN
 用户：admin
 密码：$PASSWORD

 下一步：
 1. 手机/电脑浏览器打开上面的地址
 2. 在 DSH 设置里填入你的大模型 API Key
 3. 建议在云厂商控制台限制 22 端口来源
========================================
EOF
