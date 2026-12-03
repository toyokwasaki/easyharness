# EasyHarness · 轻松上云 Harness

> 轻松上云，随处可用。一个 Windows 客户端：把 DeepSeek Harness 装到你自己的云服务器上，连接本地文件和域名，任何设备打开浏览器就能继续用。

**状态：v0 骨架，尚未发布可用版本。**

## 它解决什么问题

- 电脑不固定（公司 / 家里 / 宿舍），Agent 没法 7×24 在线；
- 不会 Linux，看到 SSH、Docker、证书就劝退；
- 云上的 Agent 碰不到本地文件，本地电脑又带不走。

## 三个能力

1. **一键部署**：输入服务器 IP + root 密码，自动装 Docker、DSH、Caddy、HTTPS，给出网址和二维码。
2. **双模式客户端**：本地模式（内置运行时）/ 远程模式（加载云端同一个 Web UI，界面与原版一致）。
3. **连接器**：出站 WSS，按目录授权，高危操作弹窗，全程审计。

## 架构

```
Windows 客户端（Tauri / Electron）
├─ 部署向导：SSH → bootstrap → 健康检查
├─ 双模式：本地模式 / 远程模式
├─ 连接器：目录授权 + 审批 + 审计
└─ 凭据保险箱：DPAPI 加密，不上传

用户的云服务器（Ubuntu 24.04）
└─ Caddy（TLS + 登录）→ DSH 容器 → workspace / data
```

详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始

尚未发布。开发阶段可先看：

- [部署脚本骨架](bootstrap/install.sh)
- [客户端说明](client/README.md)
- [路线图](docs/ROADMAP.md)

## 文档

- [架构](docs/ARCHITECTURE.md)
- [路线图](docs/ROADMAP.md)
- [隐私政策](docs/PRIVACY.md)
- [用户协议](docs/TERMS.md)
- [推广披露](docs/DISCLOSURE.md)
- [安全策略](SECURITY.md)

## 许可

客户端与脚本以 **MIT** 发布，允许商业与非商业使用、修改与再分发，保留版权与许可声明。
文档以 **CC BY 4.0** 发布，允许商用，署名即可。
项目名称与 Logo 不在许可范围内。

本项目基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT），与其权利人无隶属或授权关系。

## 推广披露

文档与站点中可能包含雨云（Rainyun）的推广链接。通过链接购买，作者可能获得佣金，不影响你的购买价格。详见 [docs/DISCLOSURE.md](docs/DISCLOSURE.md)。

<!-- TODO: 拿到推广链接后，替换下面的占位地址 -->
雨云推广链接（含推广链接）：<https://www.rainyun.com/MESH_?s=github>

## 免责

本软件按“现状”提供，不提供任何担保。部署、数据备份与服务器安全由使用者自行负责。请勿用于违法用途。
