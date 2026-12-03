#!/usr/bin/env node
/**
 * EasyHarness local runtime launcher
 *
 * 作用：找到内置的 Node 与 DSH，选一个空闲端口，启动 dsh web，
 * 等健康检查通过后打印 READY <url>。供客户端壳或命令行使用。
 *
 * 用法：
 *   node launcher.mjs [--portable] [--data DIR] [--workspace DIR] [--port N]
 *   node launcher.mjs --stop        # 停止上次启动的实例
 *   node launcher.mjs --check       # 只检查运行时是否完整
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, openSync, closeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import os from "node:os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const args = parseArgs(process.argv.slice(2));

const portable = args.portable || process.env.EASYHARNESS_PORTABLE === "1";
const rootDir = portable ? __dirname : appDataDir();
const dataDir = resolve(args.data || join(rootDir, "data"));
const workspace = resolve(args.workspace || join(dataDir, "workspace"));
const dshHome = join(dataDir, "home");
const stateFile = join(dataDir, "runtime.json");
const logFile = join(dataDir, "launcher.log");

function appDataDir() {
  if (process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, "EasyHarness");
  if (process.env.XDG_DATA_HOME) return join(process.env.XDG_DATA_HOME, "EasyHarness");
  return join(os.homedir(), ".easyharness");
}

function parseArgs(argv) {
  const out = { portable: false, stop: false, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--portable") out.portable = true;
    else if (a === "--stop") out.stop = true;
    else if (a === "--check") out.check = true;
    else if (a === "--data") out.data = argv[++i];
    else if (a === "--workspace") out.workspace = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--help" || a === "-h") printHelpAndExit();
    else {
      console.error("未知参数:", a);
      printHelpAndExit(1);
    }
  }
  return out;
}

function printHelpAndExit(code = 0) {
  console.log(`用法: node launcher.mjs [选项]
  --portable        绿色版：数据放程序目录
  --data DIR        指定数据目录
  --workspace DIR   指定工作目录
  --port N          指定端口（默认随机）
  --stop            停止上次启动的实例
  --check           检查运行时完整性`);
  process.exit(code);
}

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(logFile, line + "\n", { flag: "a" });
  } catch {}
}

function findDshBin() {
  const candidates = [
    process.env.EASYHARNESS_DSH_BIN,
    join(__dirname, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    join(__dirname, "runtime", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    join(__dirname, "..", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    "/usr/lib/node_modules/@deepseek-ai/dsh/lib/bin.js",
    "/usr/local/lib/node_modules/@deepseek-ai/dsh/lib/bin.js",
    process.env.APPDATA ? join(process.env.APPDATA, "npm", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js") : ""
  ].filter(Boolean);
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  try {
    return require.resolve("@deepseek-ai/dsh/lib/bin.js");
  } catch {
    return null;
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
  });
}

function waitReady(url, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolveReady) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolveReady(true);
        else retry();
      });
      req.on("error", retry);
      req.setTimeout(2000, () => req.destroy(new Error("timeout")));
    };
    const retry = () => {
      if (Date.now() > deadline) return resolveReady(false);
      setTimeout(tick, 800);
    };
    tick();
  });
}

async function stop() {
  if (!existsSync(stateFile)) {
    console.log("没有找到运行记录");
    return 0;
  }
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  if (state.pid) {
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(state.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        process.kill(state.pid, "SIGTERM");
      }
      console.log("已停止:", state.pid);
    } catch (error) {
      console.log("停止失败（可能已退出）:", error.message);
    }
  }
  rmSync(stateFile, { force: true });
  return 0;
}

async function main() {
  if (args.stop) return stop();
  if (args.check) {
    const bin = findDshBin();
    console.log("node:", process.execPath);
    console.log("dsh:", bin || "未找到");
    return bin ? 0 : 1;
  }

  const dshBin = findDshBin();
  if (!dshBin) {
    console.error("未找到 @deepseek-ai/dsh，请确认运行时已随包分发");
    return 1;
  }

  mkdirSync(workspace, { recursive: true });
  mkdirSync(dshHome, { recursive: true });

  const port = args.port || (await freePort());
  const url = `http://127.0.0.1:${port}/`;
  const logFd = openSync(logFile, "a");

  log(`启动 dsh web，端口 ${port}`);
  const child = spawn(process.execPath, [
    dshBin, "web",
    "--host", "127.0.0.1",
    "--port", String(port),
    "--no-open",
    "--public-url", url.replace(/\/$/, "")
  ], {
    cwd: workspace,
    env: { ...process.env, DSH_HOME: dshHome, EASYHARNESS_DATA: dataDir },
    stdio: ["ignore", logFd, logFd],
    detached: false
  });

  writeFileSync(stateFile, JSON.stringify({ pid: child.pid, port, url, startedAt: new Date().toISOString() }, null, 2));
  closeSync(logFd);

  const ready = await waitReady(url);
  if (!ready) {
    console.error("启动超时，日志：", logFile);
    try { child.kill(); } catch {}
    return 1;
  }

  // DSH 首次启动会打印带 token 的地址，直接用它免登录
  let readyUrl = url;
  try {
    const text = readFileSync(logFile, "utf8");
    const lines = text.split(/\r?\n/).filter((line) => line.includes(`:${port}/?token=`));
    if (lines.length) {
      const match = lines[lines.length - 1].match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/);
      if (match) readyUrl = match[0];
    }
  } catch {}
  writeFileSync(stateFile, JSON.stringify({ pid: child.pid, port, url: readyUrl, startedAt: new Date().toISOString() }, null, 2));

  console.log(`READY ${readyUrl}`);

  const shutdown = () => {
    try { child.kill(); } catch {}
    rmSync(stateFile, { force: true });
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  child.on("exit", (code) => {
    log(`dsh 退出，code=${code}`);
    rmSync(stateFile, { force: true });
    process.exit(code ?? 0);
  });
  return null;
}

main().then((code) => { if (typeof code === "number") process.exit(code); }).catch((error) => {
  console.error(error);
  process.exit(1);
});
