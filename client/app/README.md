# EasyHarness Desktop（Tauri v2）

## 目录

```
client/app/
├─ ui/                  # 前端（纯 HTML/CSS/JS）
└─ src-tauri/           # Rust 壳
   ├─ runtime/          # 构建时拷入（node.exe + dsh + launcher.mjs）
   └─ src/lib.rs        # start_local / open_harness / stop_local
```

## 本地开发

1. 准备运行时：

```bash
cd client/runtime
npm init -y
npm install --omit=dev @deepseek-ai/dsh@0.2.2-rc.5
mkdir -p node && cp "$(command -v node)" node/
```

2. 拷入壳：

```bash
mkdir -p client/app/src-tauri/runtime
cp -r client/runtime/* client/app/src-tauri/runtime/
```

3. 安装 Tauri CLI 并运行：

```bash
npm install -g @tauri-apps/cli@^2
cd client/app/src-tauri
tauri dev
```

## 打包（Windows）

```powershell
cd client/app/src-tauri
tauri build --no-bundle
```

产物：`target/release/easyharness.exe`。把 `runtime/` 放在 exe 旁边，即为绿色版。

## 说明

- 本机模式由 Rust 启动 `runtime/node/node.exe runtime/launcher.mjs`，读取 `READY <url>` 后开新窗口加载；
- 只监听 `127.0.0.1`，token 由 launcher 从 DSH 输出里解析；
- 关闭子窗口不停止运行时；托盘与退出清理在 v0.2 补。
