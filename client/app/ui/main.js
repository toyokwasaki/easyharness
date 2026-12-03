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

const deployForm = document.getElementById("deployForm");
const deployLog = document.getElementById("deployLog");
const appendDeploy = (line) => { deployLog.textContent += "\n" + line; deployLog.scrollTop = deployLog.scrollHeight; };

document.getElementById("deploy").addEventListener("click", () => {
  deployForm.hidden = false;
  deployLog.textContent = "等待开始。";
});
document.getElementById("cancel").addEventListener("click", () => { deployForm.hidden = true; });

if (window.__TAURI__?.event) {
  window.__TAURI__.event.listen("deploy-log", (event) => appendDeploy(String(event.payload)));
}

deployForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!(await ensureTauri())) return;
  const host = document.getElementById("ip").value.trim();
  const password = document.getElementById("pwd").value;
  const domain = document.getElementById("domain").value.trim();
  if (!host || !password) { appendDeploy("请填写 IP 和密码"); return; }
  appendDeploy("开始部署，约 3–5 分钟…");
  try {
    const url = await invoke("deploy_cloud", { host, password, domain });
    appendDeploy("部署完成：" + url);
    await invoke("open_harness", { url });
  } catch (e) {
    appendDeploy("部署失败：" + e);
  }
});

document.getElementById("check").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  try { log(await invoke("check_runtime")); } catch (e) { log("检查失败：" + e); }
});

document.getElementById("stop").addEventListener("click", async () => {
  if (!(await ensureTauri())) return;
  try { await invoke("stop_local"); log("已停止本机运行时。"); } catch (e) { log("停止失败：" + e); }
});