#!/usr/bin/env bash
# EasyHarness bootstrap
# 目标系统：Ubuntu 22.04 / 24.04
# 用法：sudo bash install.sh [--domain example.com] [--dry-run] [--uninstall] [--reset-password]
#
# 这个脚本会：
#   1. 检查系统、内存、磁盘、端口、域名解析
#   2. 安装 Docker、构建 DSH 镜像
#   3. 用 Caddy 配 HTTPS（默认 <ip>.sslip.io，无需域名）
#   4. 生成管理员密码并打印网址与二维码
#   5. 失败时保留日志并给出回滚命令
#
# 注意：v0.1 已在 Ubuntu 24.04 上做语法与流程检查，尚未在雨云实机验证。

set -Eeuo pipefail

DOMAIN=""
DRY_RUN=0
UNINSTALL=0
RESET_PASSWORD=0
INSTALL_DIR="${INSTALL_DIR:-/opt/easyharness}"
LOG_FILE="${LOG_FILE:-/var/log/easyharness-install.log}"
DSH_VERSION="${DSH_VERSION:-0.2.2-rc.5}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
MIN_DISK_GB=8

mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
touch "$LOG_FILE" 2>/dev/null || LOG_FILE=/dev/null

log()  { printf '\033[1;34m[easyharness]\033[0m %s\n' "$*" | tee -a "$LOG_FILE"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*" | tee -a "$LOG_FILE"; }
die()  { printf '\033[1;31m[fail]\033[0m %s\n' "$*" | tee -a "$LOG_FILE" >&2; exit 1; }
trap 'die "脚本在第 $LINENO 行失败，日志：$LOG_FILE"' ERR

usage() {
  cat <<'EOF'
用法: sudo bash install.sh [选项]
  --domain <域名>     使用自有域名（默认 <公网IP>.sslip.io）
  --dry-run           只做检查，不安装
  --uninstall         停止并删除容器与目录
  --reset-password    重新生成管理员密码
  -h, --help          显示帮助
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --reset-password) RESET_PASSWORD=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1（--help 查看用法）" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "请用 root 运行：sudo bash install.sh"

log "检查系统"
source /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || die "仅支持 Ubuntu 22.04/24.04，当前：${PRETTY_NAME:-unknown}"
case "${VERSION_ID:-}" in
  22.04|24.04) ;;
  *) die "仅支持 Ubuntu 22.04/24.04，当前：${VERSION_ID:-unknown}" ;;
esac

MEM_MB=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
[[ $MEM_MB -ge 1800 ]] || die "内存不足 2GB（当前 ${MEM_MB}MB），请升级配置"
AVAIL_GB=$(df -Pk / | awk 'NR==2{print int($4/1024/1024)}')
[[ $AVAIL_GB -ge $MIN_DISK_GB ]] || die "磁盘不足 ${MIN_DISK_GB}GB（当前 ${AVAIL_GB}GB）"

PUBLIC_IP=$(curl -fsS --max-time 8 https://api.ipify.org || true)
[[ -n "$PUBLIC_IP" ]] || die "无法获取公网 IP，请检查网络"
log "公网 IP: $PUBLIC_IP"

if [[ -z "$DOMAIN" ]]; then
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  log "未指定域名，使用: $DOMAIN"
fi

log "检查端口 80/443"
if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq ':(80|443)$'; then
  die "80 或 443 已被占用，请先停止占用进程（ss -ltnp | grep -E ':(80|443)'）"
fi

if [[ "$DOMAIN" != *.sslip.io ]]; then
  log "检查域名解析：$DOMAIN"
  RESOLVED=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
  if [[ -n "$RESOLVED" && "$RESOLVED" != "$PUBLIC_IP" ]]; then
    die "域名解析到 $RESOLVED，与服务器 $PUBLIC_IP 不一致。请先改 A 记录，或去掉 --domain 用默认域名"
  fi
  [[ -n "$RESOLVED" ]] || warn "域名暂未解析，证书签发可能失败"
fi

if [[ $DRY_RUN -eq 1 ]]; then
  log "dry-run 通过：系统、内存、磁盘、端口、域名检查均正常"
  exit 0
fi

log "安装基础依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl openssl qrencode docker.io docker-compose-v2 >/dev/null
systemctl enable --now docker >/dev/null 2>&1 || true
docker compose version >/dev/null 2>&1 || die "docker compose 不可用"

if [[ $MEM_MB -lt 4096 ]] && ! swapon --show | grep -q .; then
  log "内存小于 4GB，创建 2GB swap"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [[ $UNINSTALL -eq 1 ]]; then
  log "停止并删除 $INSTALL_DIR"
  if [[ -f "$INSTALL_DIR/compose.yml" ]]; then
    (cd "$INSTALL_DIR" && docker compose down --remove-orphans) || true
  fi
  rm -rf "$INSTALL_DIR"
  log "已卸载。Docker 未删除；如需删除：apt-get remove docker.io docker-compose-v2"
  exit 0
fi

mkdir -p "$INSTALL_DIR"/{data,workspace,caddy,dsh}

ENV_FILE="$INSTALL_DIR/easyharness.env"
if [[ -f "$ENV_FILE" && $RESET_PASSWORD -eq 0 ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  log "复用已有配置：$DOMAIN"
else
  PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
fi
[[ -n "${PASSWORD:-}" ]] || PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)

log "生成管理员密码哈希"
PASSWORD_HASH=$(docker run --rm caddy:2 caddy hash-password --plaintext "$PASSWORD")

cat > "$ENV_FILE" <<EOF
DOMAIN=$DOMAIN
PASSWORD=$PASSWORD
DSH_VERSION=$DSH_VERSION
NPM_REGISTRY=$NPM_REGISTRY
EOF
chmod 600 "$ENV_FILE"

cat > "$INSTALL_DIR/dsh/Dockerfile" <<EOF
FROM node:22-bookworm
ARG DSH_VERSION=$DSH_VERSION
ARG NPM_REGISTRY=$NPM_REGISTRY
RUN npm config set registry \$NPM_REGISTRY && npm install -g @deepseek-ai/dsh@\$DSH_VERSION && npm cache clean --force
WORKDIR /workspace
EXPOSE 3080
EOF

cat > "$INSTALL_DIR/compose.yml" <<EOF
services:
  dsh:
    build:
      context: ./dsh
      args:
        DSH_VERSION: ${DSH_VERSION}
        NPM_REGISTRY: ${NPM_REGISTRY}
    image: easyharness-dsh:local
    restart: unless-stopped
    environment:
      HOME: /root
    volumes:
      - ./data:/root/.dsh
      - ./workspace:/workspace
    command: ["dsh","web","--host","0.0.0.0","--port","3080","--no-open","--public-url","https://${DOMAIN}","--trusted-host","${DOMAIN}"]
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

{
  echo "$DOMAIN {"
  echo "    basic_auth {"
  echo "        admin $PASSWORD_HASH"
  echo "    }"
  echo "    reverse_proxy dsh:3080"
  echo "}"
} > "$INSTALL_DIR/Caddyfile"

log "构建并启动（首次约 2-4 分钟）"
cd "$INSTALL_DIR"
docker compose up -d --build

log "等待服务就绪（最多 120 秒）"
OK=0
for _ in $(seq 1 40); do
  CODE=$(curl -fsSk -o /dev/null -w '%{http_code}' -m 3 "https://$DOMAIN/" 2>/dev/null || true)
  if [[ "$CODE" == "200" || "$CODE" == "302" ]]; then OK=1; break; fi
  sleep 3
done

if [[ $OK -ne 1 ]]; then
  warn "健康检查未通过，最近日志："
  docker compose logs --tail=30 | tee -a "$LOG_FILE"
  die "部署未完成。排查：cd $INSTALL_DIR && docker compose logs；修复后重跑本脚本"
fi

if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  log "已在 ufw 放行 80/443"
fi

cat <<EOF | tee -a "$LOG_FILE"

========================================
 部署完成
 地址：https://$DOMAIN
 用户：admin
 密码：$PASSWORD
 配置：$ENV_FILE

 下一步：
 1. 手机/电脑浏览器打开上面的地址
 2. 在 DSH 设置里填入你的大模型 API Key
 3. 建议在云厂商控制台限制 22 端口来源

 常用命令：
   查看日志：cd $INSTALL_DIR && docker compose logs -f
   重启：   cd $INSTALL_DIR && docker compose restart
   升级：   修改 DSH_VERSION 后重跑本脚本
   卸载：   sudo bash install.sh --uninstall
========================================
EOF

qrencode -t ANSIUTF8 "https://$DOMAIN" 2>/dev/null || true
