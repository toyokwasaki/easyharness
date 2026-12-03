const invoke = window.__TAURI__?.core?.invoke;
const log = (m) => { document.getElementById("log").textContent = m; };

async function ensureTauri() {
  if (!invoke) { log("当前不在 Tauri 窗口中运行。请用 npm run dev 或打包后的 exe。"); return false; }
  return true;
}

document.getElementById("local").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  log("正在启动本机运行时（首次约 10–20 秒）…");
  try {
    const url = await invoke("start_local", { portable: true });
    log("已启动：" + url);
    await invoke("open_harness", { url });
  } catch (e) { log("启动失败：" + e); }
});

document.getElementById("remote").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  const url = prompt("请输入云上地址（https://…）");
  if (!url) return;
  if (!/^https?:\/\//.test(url)) { log("地址必须以 http:// 或 https:// 开头"); return; }
  await invoke("open_harness", { url });
});

document.getElementById("deploy").addEventListener("click", () => {
  log("部署向导将在 v0.2 接入：输入 IP + root 密码 → 自动部署。\n现在可以先用命令行：sudo bash bootstrap/install.sh");
});

document.getElementById("check").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  try { log(await invoke("check_runtime")); } catch (e) { log("检查失败：" + e); }
});

document.getElementById("stop").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  try { await invoke("stop_local"); log("已停止本机运行时。"); } catch (e) { log("停止失败：" + e); }
});