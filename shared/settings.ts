import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable();
export const ruleSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  description: z.string().max(500).default(""),
  enabled: z.boolean(),
  pattern: z.string().min(1).max(2048),
  ignoreCase: z.boolean(),
  group: z.number().int().min(0).max(20),
  foreground: color,
  background: color,
  bold: z.boolean(),
  underline: z.boolean(),
});
export const configSchema = z.object({
  enabled: z.boolean().default(true),
  scope: z.enum(["all", "name"]).default("all"),
  namePattern: z.string().max(2048).default(""),
  rules: z.array(ruleSchema).max(32).default([{
    id: "ipv4", name: "IPv4 地址", description: "", enabled: true,
    pattern: "\\b(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}\\b",
    ignoreCase: false, group: 0, foreground: "#22D3EE", background: null,
    bold: false, underline: false,
  }]),
}).superRefine((config, ctx) => {
  // Conservative UTF-8 upper bound keeps the base64 launch environment below Linux's per-string limit.
  if (JSON.stringify(config).replace(/[^\x00-\x7f]/g, "xxx").length > 64 * 1024)
    ctx.addIssue({ code: "custom", message: "配置过大（上限约 64 KiB），请减少规则长度或数量" });
  if (config.scope === "name" && !config.namePattern.trim())
    ctx.addIssue({ code: "custom", path: ["namePattern"], message: "请输入终端名称正则" });
  if (new Set(config.rules.map(rule => rule.id)).size !== config.rules.length)
    ctx.addIssue({ code: "custom", path: ["rules"], message: "规则 ID 重复" });
});
export type Config = z.infer<typeof configSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export const preferences = defineSettings({ id: "highlight", scope: "host", version: 1, schema: configSchema });
export const diagnosticsRpc = defineRpc({
  name: "highlight.diagnostics",
  input: z.object({}),
  output: z.object({ sessions: z.number(), lineLimits: z.number(), matchLimits: z.number(), degraded: z.number() }),
});
export const previewRpc = defineRpc({
  name: "highlight.preview",
  input: z.object({ config: configSchema, text: z.string().max(8192), terminalName: z.string().max(256) }),
  output: z.object({
    error: z.string().nullable(),
    nameMatches: z.boolean(),
    spans: z.array(z.object({ start: z.number(), end: z.number(), rule: z.number() })),
    truncated: z.boolean(),
  }),
});
