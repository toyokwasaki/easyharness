# 部署脚本

## 一键部署

在全新 Ubuntu 24.04 上：

```bash
sudo bash install.sh
```

默认使用 `<公网IP>.sslip.io` 自动 HTTPS，不需要域名、不需要备案。

自有域名：

```bash
sudo bash install.sh --domain ai.example.com
```

## 前置条件

- Ubuntu 22.04 / 24.04
- 内存 ≥ 2GB（2C4G 推荐）
- 磁盘 ≥ 8GB 可用
- 80 / 443 未被占用
- 能访问 npm 与 Docker Hub（国内网络可能需要镜像）

## 常用参数

| 参数 | 作用 |
|---|---|
| `--domain <域名>` | 使用自有域名 |
| `--dry-run` | 只检查，不安装 |
| `--reset-password` | 重新生成管理员密码 |
| `--uninstall` | 停止并删除容器与目录 |

## 部署后

- 配置文件：`/opt/easyharness/easyharness.env`
- 日志：`/var/log/easyharness-install.log`
- 查看容器：`cd /opt/easyharness && docker compose ps`
- 查看日志：`cd /opt/easyharness && docker compose logs -f`

## 排障

**证书签发失败**：确认 80/443 可达，域名 A 记录指向本机公网 IP。

**构建慢或失败**：国内网络可先配置 Docker 镜像加速与 npm 镜像，再重跑。

**端口被占用**：`ss -ltnp | grep -E ':(80|443)'` 找到进程并停止。

**想重来**：`sudo bash install.sh --uninstall`，再重新部署。
