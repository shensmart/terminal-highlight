import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readdir, readFile, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { highlightSource } from "./server/highlight-source";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { diagnosticsRpc, previewRpc, preferences, type Config } from "./shared/settings";

// User-provisioned, hash-locked runtime; no downloads occur during plugin activation.
const python = join(homedir(), ".local", "share", "paseo-terminal-highlight", "venv", "bin", "python");
const statsDirectory = join(homedir(), ".cache", "paseo-terminal-highlight");
const exec = promisify(execFile);

async function check(config: Config, text = "", terminalName = "") {
  // stdin is used for rule text, never shell interpolation.
  const child = exec(python, ["-I", "-c", highlightSource, "--preview"], { timeout: 5000, maxBuffer: 256 * 1024 });
  child.child.stdin?.on("error", () => {});
  child.child.stdin?.end(JSON.stringify({ config, text, terminalName }));
  const { stdout } = await child;
  return previewRpc.output.parse(JSON.parse(stdout));
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  server.handle(previewRpc, ({ config, text, terminalName }) => check(config, text, terminalName));
  server.handle(diagnosticsRpc, async () => {
    const totals = { sessions: 0, lineLimits: 0, matchLimits: 0, degraded: 0 };
    const directory = statsDirectory;
    const files = await readdir(directory).catch(() => [] as string[]);
    for (const file of files.filter(file => /^\d+\.json$/.test(file)).slice(0, 256)) {
      const path = `${directory}/${file}`;
      try {
        process.kill(Number(file.slice(0, -5)), 0);
      } catch { await unlink(path).catch(() => {}); continue; }
      try {
        const stats = JSON.parse(await readFile(path, "utf8"));
        totals.sessions++;
        totals.lineLimits += Number(stats.lineLimits) || 0;
        totals.matchLimits += Number(stats.matchLimits) || 0;
        totals.degraded += stats.degraded ? 1 : 0;
      } catch { /* An incomplete diagnostic must not break settings. */ }
    }
    return totals;
  });
  return server.addHook("terminal.create.before", async ({ request }) => {
    if (request.source !== "client" || request.wrap) return;
    try {
      const state = await settings.read();
      if (state.status !== "ready" || !state.values.enabled || !state.values.rules.some(rule => rule.enabled)) return;
      const result = await check(state.values, "", request.name ?? "");
      if (result.error || !result.nameMatches) return;
      return {
        ...request,
        env: { ...request.env, PASEO_HIGHLIGHT_CONFIG: Buffer.from(JSON.stringify(state.values)).toString("base64"), PASEO_HIGHLIGHT_STATS_DIRECTORY: statsDirectory },
        wrap: [python, "-I", "-c", highlightSource],
      };
    } catch (error) {
      // A broken highlighter must never prevent a terminal from opening.
      console.error("终端高亮已跳过：", error instanceof Error ? error.message : "配置或运行时错误");
      return;
    }
  });
}
