# 本机运行时

## 目录结构（发布时）

```
runtime/
├─ launcher.mjs
├─ node/node.exe          # 内置 Node 22
├─ node_modules/          # @deepseek-ai/dsh 及生产依赖
└─ data/                  # 绿色版数据目录（首次运行创建）
```

安装版数据目录：`%LOCALAPPDATA%\EasyHarness\`。

## 命令行

```bash
node launcher.mjs --check          # 检查运行时
node launcher.mjs                  # 安装版启动
node launcher.mjs --portable       # 绿色版启动
node launcher.mjs --stop           # 停止
```

启动成功会打印：

```
READY http://127.0.0.1:52341/
```

客户端壳解析这一行，把 WebView 指向该地址。

## 打包步骤（Windows 构建机）

1. 安装 Node 22；
2. 复制 `node.exe` 到 `runtime/node/`；
3. 在 `runtime/` 执行 `npm install --omit=dev`（安装 dsh 与 ssh2）；
4. 复制 `launcher.mjs`、`deploy.mjs` 与 `bootstrap/install.sh`；
5. 压缩为绿色版 zip，或交给安装器打包。

> 只监听 127.0.0.1；API Key 由 DSH 保存在本机数据目录，不经过厂商服务器。
