#!/usr/bin/env node
/**
 * EasyHarness cloud deploy helper
 *
 * 通过 SSH 在用户服务器上执行 install.sh，输出 JSON 行供客户端解析：
 *   {"type":"log","line":"..."}
 *   {"type":"url","url":"https://..."}
 *   {"type":"error","message":"..."}
 *   {"type":"done","code":0}
 *
 * 用法：
 *   EH_SSH_PASSWORD=... node deploy.mjs --host 1.2.3.4 [--user root] [--port 22] [--domain ai.example.com]
 *
 * 密码只从环境变量读取，不出现在命令行参数里。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Client } from "ssh2";

const __dirname = dirname(fileURLToPath(import.meta.url));

function arg(name, fallback = "") {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const host = arg("host");
const user = arg("user", "root");
const port = Number(arg("port", "22"));
const domain = arg("domain", "");
const scriptPath = arg("script", join(__dirname, "install.sh"));
const timeoutMs = Number(arg("timeout-ms", "600000"));

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

if (!host) {
  emit({ type: "error", message: "缺少 --host" });
  process.exit(2);
}

const password = process.env.EH_SSH_PASSWORD || "";
if (!password) {
  emit({ type: "error", message: "缺少 SSH 密码（环境变量 EH_SSH_PASSWORD）" });
  process.exit(2);
}

let script;
try {
  script = readFileSync(scriptPath, "utf8");
} catch (error) {
  emit({ type: "error", message: `读取部署脚本失败：${error.message}` });
  process.exit(2);
}

const remoteCommand = domain ? `bash -s -- --domain '${domain.replace(/'/g, "")}'` : "bash -s";
const conn = new Client();
let output = "";
let finished = false;

function finish(code, extra = {}) {
  if (finished) return;
  finished = true;
  const match = [...output.matchAll(/https:\/\/[^\s"'<>]+/g)].pop();
  if (match) emit({ type: "url", url: match[0] });
  emit({ type: "done", code, ...extra });
  try { conn.end(); } catch {}
  setTimeout(() => process.exit(code === 0 ? 0 : 1), 50);
}

const timer = setTimeout(() => {
  emit({ type: "error", message: `部署超时（${Math.round(timeoutMs / 1000)} 秒）` });
  finish(1);
}, timeoutMs);

conn.on("ready", () => {
  emit({ type: "log", line: `已连接 ${user}@${host}:${port}，开始部署…` });
  conn.exec(remoteCommand, (error, stream) => {
    if (error) {
      emit({ type: "error", message: error.message });
      return finish(1);
    }
    stream.on("data", (data) => {
      const text = data.toString();
      output += text;
      for (const line of text.split(/\r?\n/)) if (line.trim()) emit({ type: "log", line });
    });
    stream.stderr.on("data", (data) => {
      const text = data.toString();
      output += text;
      for (const line of text.split(/\r?\n/)) if (line.trim()) emit({ type: "log", line });
    });
    stream.on("close", (code) => {
      clearTimeout(timer);
      emit({ type: "log", line: `远程命令结束，退出码 ${code}` });
      finish(code === 0 ? 0 : 1);
    });
    stream.end(script);
  });
});

conn.on("error", (error) => {
  clearTimeout(timer);
  emit({ type: "error", message: `SSH 连接失败：${error.message}` });
  finish(1);
});

emit({ type: "log", line: `连接 ${host}:${port}…` });
conn.connect({
  host,
  port,
  username: user,
  password,
  readyTimeout: 20000,
  hostVerifier: () => true
});
