import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { configSchema, diagnosticsRpc, preferences, previewRpc, type Config, type Rule } from "../shared/settings";
import type { RpcOutput } from "@getpaseo/plugin";
import { ColorPicker, Swatch } from "./color-picker";

type Theme = PluginSurfaceProps["theme"];
function Button({ label, onPress, theme, disabled = false, selected = false, icon }: {
  label: string; onPress: () => void; theme: Theme; disabled?: boolean; selected?: boolean; icon?: string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected }} disabled={disabled}
    onPress={onPress} style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 5, opacity: disabled ? 0.4 : 1,
      flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
      borderWidth: 1, borderColor: theme.colors.border }}>
    {icon ? <Icon name={icon} size={15} color={theme.colors.foreground} /> : <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{label}</Text>}
  </Pressable>;
}
function Check({ label, value, onChange, theme }: { label: string; value: boolean; onChange: () => void; theme: Theme }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={onChange}
    style={{ paddingVertical: 6 }}><Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{value ? "☑" : "☐"} {label}</Text></Pressable>;
}
function Field({ label, value, onChange, theme, multiline = false, placeholder = "", maxLength }: {
  label: string; value: string; onChange: (text: string) => void; theme: Theme; multiline?: boolean; placeholder?: string; maxLength?: number;
}) {
  return <View style={{ gap: 4 }}><Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false}
      multiline={multiline} maxLength={maxLength} placeholder={placeholder} placeholderTextColor={theme.colors.foregroundMuted}
      style={{ color: theme.colors.foreground, backgroundColor: theme.colors.surface1, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1,
        borderColor: theme.colors.border, borderRadius: 5, minHeight: multiline ? 56 : 34, textAlignVertical: "top", fontSize: 13 }} />
  </View>;
}

export function Settings({ theme, layout }: PluginSurfaceProps) {
  const saved = useSettings(preferences);
  const preview = useRpc(previewRpc);
  const diagnostics = useRpc(diagnosticsRpc);
  const [stats, setStats] = useState<RpcOutput<typeof diagnosticsRpc> | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  useEffect(() => {
    if (!showInfo) return;
    let cancelled = false;
    const refresh = () => { void diagnostics({}).then(value => { if (!cancelled) setStats(value); }).catch(() => { if (!cancelled) setStats(null); }); };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [showInfo]);
  const [draft, setDraft] = useState<Config | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(layout.compact);
  const [editSample, setEditSample] = useState(false);
  const [sample, setSample] = useState("客户端 192.168.10.25:8080\nERROR 请求失败；耗时 1250ms\n来自 10.0.0.1 的连接已关闭");
  const [terminalName, setTerminalName] = useState("生产 API 日志");
  const [result, setResult] = useState<RpcOutput<typeof previewRpc> | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const draftRef = useRef(draft); draftRef.current = draft;
  useEffect(() => {
    if (saved.status === "ready" && draft === null) { setDraft(saved.values); setRevision(saved.revision); }
  }, [saved.status, saved.status === "ready" ? saved.revision : "", draft]);
  const key = JSON.stringify({ draft, sample, terminalName });
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!draft) return;
      const checked = configSchema.safeParse(draft);
      if (!checked.success) {
        setResult({ error: checked.error.issues.map(issue => `${issue.path.join('.')}：${issue.message}`).join('\n'), nameMatches: false, spans: [], truncated: false });
        setResultKey(key); return;
      }
      preview({ config: checked.data, text: sample, terminalName }).then(value => {
        if (!cancelled) { setResult(value); setResultKey(key); }
      }).catch(() => {
        if (!cancelled) { setResult({ error: "预览服务不可用，请检查插件日志", nameMatches: false, spans: [], truncated: false }); setResultKey(key); }
      });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [key]);
  if (saved.status !== "ready" || !draft) return <View style={{ padding: 20, gap: 10 }}><Text style={{ color: theme.colors.foreground }}>
    {saved.status === "loading" ? "正在读取配置…" : saved.status === "ready" ? "正在初始化…" : saved.error}
  </Text><Button label="重新加载" onPress={() => void saved.reload()} theme={theme} /></View>;
  const current = draft.rules.find(rule => rule.id === selected) ?? (!narrow ? draft.rules[0] : undefined);
  const currentIndex = current ? draft.rules.indexOf(current) : -1;
  const patch = (change: Partial<Config>) => { setDraft({ ...draft, ...change }); setMessage(""); };
  const updateRule = (change: Partial<Rule>) => patch({ rules: draft.rules.map(rule => rule.id === current?.id ? { ...rule, ...change } : rule) });
  const move = (offset: number) => {
    if (currentIndex < 0 || currentIndex + offset < 0 || currentIndex + offset >= draft.rules.length) return;
    const rules = [...draft.rules];
    [rules[currentIndex], rules[currentIndex + offset]] = [rules[currentIndex + offset], rules[currentIndex]];
    setSelected(current!.id); patch({ rules });
  };
  const add = () => {
    const id = `rule-${Date.now()}`;
    patch({ rules: [...draft.rules, { id, name: "新规则", description: "", enabled: true, pattern: "ERROR", ignoreCase: false, group: 0,
      foreground: "#FFFFFF", background: "#B91C1C", bold: false, underline: false }] }); setSelected(id);
  };
  const remove = () => {
    if (!current) return;
    const rules = draft.rules.filter(rule => rule.id !== current.id);
    patch({ rules });
    setSelected(narrow ? null : rules[Math.min(currentIndex, rules.length - 1)]?.id ?? null);
  };
  const save = async () => {
    const checked = configSchema.safeParse(draft);
    if (!checked.success || !revision) { setMessage("请修正配置后保存"); return; }
    const snapshot = JSON.stringify(draft);
    setBusy(true); setMessage("");
    try {
      const validation = await preview({ config: checked.data, text: "", terminalName });
      if (validation.error) { setMessage(validation.error); return; }
      if (JSON.stringify(draftRef.current) !== snapshot) { setMessage("配置已变更，请再次保存"); return; }
      if (await saved.save(checked.data, revision)) { setRevision(null); setDraft(null); setMessage("已保存，新建终端生效。"); }
    } catch { setMessage("保存前校验失败，请检查插件日志"); }
    finally { setBusy(false); }
  };
  const pieces = [];
  let position = 0;
  if (resultKey === key && result && !result.error) {
    for (const [index, span] of result.spans.entries()) {
      if (span.start > position) pieces.push(<Text key={`plain-${index}`}>{sample.slice(position, span.start)}</Text>);
      const rule = draft.rules[span.rule];
      pieces.push(<Text key={`match-${index}`} style={{ color: rule.foreground ?? undefined, backgroundColor: rule.background ?? undefined,
        fontWeight: rule.bold ? "bold" : undefined, textDecorationLine: rule.underline ? "underline" : undefined }}>{sample.slice(span.start, span.end)}</Text>);
      position = span.end;
    }
  }
  pieces.push(<Text key="tail">{sample.slice(position)}</Text>);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.values);
  return <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} onLayout={event => setNarrow(event.nativeEvent.layout.width < 760)}
    contentContainerStyle={{ padding: layout.compact ? 12 : 18, gap: 12, maxWidth: 1200 }}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "bold" }}>高亮规则</Text>
      <Check label="启用终端高亮" value={draft.enabled} onChange={() => patch({ enabled: !draft.enabled })} theme={theme} />
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>生效范围</Text>
      <Button label="所有手动创建的终端" selected={draft.scope === "all"} onPress={() => patch({ scope: "all" })} theme={theme} />
      <Button label="按终端名称匹配" selected={draft.scope === "name"} onPress={() => patch({ scope: "name" })} theme={theme} />
    </View>
    {draft.scope === "name" && <View style={{ gap: 7 }}>
      <View style={{ flexDirection: narrow ? "column" : "row", gap: 12 }}>
        <View style={{ flex: narrow ? undefined : 1 }}><Field label="终端名称正则" value={draft.namePattern} onChange={namePattern => patch({ namePattern })} placeholder="例如：生产|日志|API" theme={theme} /></View>
        <View style={{ flex: narrow ? undefined : 1 }}><Field label="测试终端名称" value={terminalName} onChange={setTerminalName} theme={theme} /></View>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{resultKey !== key ? "检查中…" : result?.nameMatches ? "✓ 名称匹配" : "名称不匹配"}；改名不追溯生效。</Text>
    </View>}
    <View testID="rules-split" style={{ flexDirection: narrow ? "column" : "row", gap: 14, alignItems: "stretch" }}>
      {(!narrow || !current) && <View testID="rule-list" style={{ width: narrow ? "100%" : 238, borderWidth: 1, borderColor: theme.colors.border,
        borderRadius: 7, overflow: "hidden", backgroundColor: theme.colors.surface1 }}>
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderColor: theme.colors.border }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{draft.rules.length} / 32 条规则 · 从上到下优先</Text>
        </View>
        <ScrollView style={{ maxHeight: 390, minHeight: narrow ? 150 : 260 }}>
          {draft.rules.length === 0 && <Text style={{ padding: 14, color: theme.colors.foregroundMuted, fontSize: 13 }}>还没有规则，点击下方 ＋ 添加。</Text>}
          {draft.rules.map(rule => <Pressable key={rule.id} accessibilityRole="button" accessibilityLabel={`选择规则 ${rule.name || "未命名规则"}`}
            accessibilityState={{ selected: current?.id === rule.id }} onPress={() => setSelected(rule.id)}
            style={{ padding: 11, gap: 5, borderBottomWidth: 1, borderColor: theme.colors.border,
              backgroundColor: current?.id === rule.id ? theme.colors.surface2 : theme.colors.surface1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: rule.enabled ? theme.colors.foreground : theme.colors.foregroundMuted, opacity: rule.enabled ? 1 : 0.35 }} />
              <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "600", opacity: rule.enabled ? 1 : 0.5 }}>{rule.name || "未命名规则"}</Text>
              <Swatch value={rule.foreground} theme={theme} small /><Swatch value={rule.background} theme={theme} small />
            </View>
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{rule.description || rule.pattern || "未填写表达式"}</Text>
          </Pressable>)}
        </ScrollView>
        <View style={{ flexDirection: "row", gap: 6, padding: 8, borderTopWidth: 1, borderColor: theme.colors.border }}>
          <Button label="添加规则" icon="Plus" disabled={draft.rules.length >= 32} theme={theme} onPress={add} />
          <Button label="删除规则" icon="Minus" disabled={!current} theme={theme} onPress={remove} />
          <View style={{ flex: 1 }} />
          <Button label="上移规则" icon="ArrowUp" disabled={currentIndex <= 0} theme={theme} onPress={() => move(-1)} />
          <Button label="下移规则" icon="ArrowDown" disabled={currentIndex < 0 || currentIndex === draft.rules.length - 1} theme={theme} onPress={() => move(1)} />
        </View>
      </View>}
      {current ? <View key={current.id} testID="rule-detail" style={{ flex: narrow ? undefined : 1, minWidth: 0, gap: 10,
        borderWidth: 1, borderColor: theme.colors.border, borderRadius: 7, padding: 13 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          {narrow ? <Button label="返回规则列表" theme={theme} onPress={() => setSelected(null)} />
            : <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>规则详情</Text>}
          <Check label="启用此规则" value={current.enabled} onChange={() => updateRule({ enabled: !current.enabled })} theme={theme} />
        </View>
        <Field label="名称" value={current.name} onChange={name => updateRule({ name })} maxLength={80} theme={theme} />
        <Field label="说明" value={current.description} onChange={description => updateRule({ description })} placeholder="这条规则的用途（可选）" maxLength={500} theme={theme} />
        <Field label="正则表达式" value={current.pattern} onChange={pattern => updateRule({ pattern })} maxLength={2048} multiline theme={theme} />
        <View style={{ flexDirection: "row", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <Check label="忽略大小写" value={current.ignoreCase} onChange={() => updateRule({ ignoreCase: !current.ignoreCase })} theme={theme} />
          <View style={{ width: 150 }}><Field label="捕获组（0 = 整个匹配）" value={current.group < 0 ? "" : String(current.group)} theme={theme} onChange={value => updateRule({ group: /^\d+$/.test(value) ? Number(value) : -1 })} /></View>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <ColorPicker label="字体颜色" value={current.foreground} onChange={foreground => updateRule({ foreground })} theme={theme} />
          <ColorPicker label="背景颜色" value={current.background} onChange={background => updateRule({ background })} theme={theme} />
        </View>
        <View style={{ flexDirection: "row", gap: 18, alignItems: "center" }}>
          <Check label="粗体" value={current.bold} onChange={() => updateRule({ bold: !current.bold })} theme={theme} />
          <Check label="下划线" value={current.underline} onChange={() => updateRule({ underline: !current.underline })} theme={theme} />
          {narrow && <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 5 }}>
            <Button label="上移规则" icon="ArrowUp" disabled={currentIndex <= 0} theme={theme} onPress={() => move(-1)} />
            <Button label="下移规则" icon="ArrowDown" disabled={currentIndex === draft.rules.length - 1} theme={theme} onPress={() => move(1)} />
            <Button label="删除规则" icon="Trash2" theme={theme} onPress={remove} />
          </View>}
        </View>
      </View> : !narrow && <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 20, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 7 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>添加或选择一条规则以编辑。</Text>
      </View>}
    </View>
    <View style={{ gap: 7 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>效果预览 · {resultKey !== key ? "校验中…" : result?.error ? "请修正规则" : `${result?.spans.length ?? 0} 处高亮${result?.truncated ? "（已达上限）" : ""}`}</Text>
        <Button label={editSample ? "收起测试文本" : "编辑测试文本"} onPress={() => setEditSample(!editSample)} theme={theme} />
      </View>
      {editSample && <Field label="测试文本" value={sample} onChange={setSample} maxLength={8192} multiline theme={theme} />}
      <View style={{ padding: 10, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6 }}>
        <Text selectable style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 20 }}>{pieces}</Text>
      </View>
      {resultKey === key && !!result?.error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground, fontSize: 12 }}>{result.error}</Text>}
    </View>
    {saved.revision !== revision && revision !== null && <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>其他客户端已修改配置，请重新读取后编辑。</Text>}
    {!!(message || saved.saveError) && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foreground, fontSize: 12 }}>{message || saved.saveError}</Text>}
    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <Button label={busy || saved.saving ? "保存中…" : "保存配置"} onPress={() => void save()} theme={theme}
        disabled={busy || saved.saving || resultKey !== key || !!result?.error || saved.revision !== revision} />
      <Button label="放弃草稿" onPress={() => { setDraft(null); setRevision(null); setSelected(null); setMessage(""); void saved.reload(); }} theme={theme} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{dirty ? "有未保存的更改" : "仅对新建终端生效"}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="使用说明与运行状态" accessibilityState={{ expanded: showInfo }} onPress={() => setShowInfo(!showInfo)} style={{ paddingVertical: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{showInfo ? "▾" : "▸"} 使用说明与运行状态</Text>
    </Pressable>
    {showInfo && <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>按列表顺序匹配，重叠时保留优先规则的整个匹配。使用 RE2，不支持前后查找和回溯引用。颜色可输入 HEX / RGB；斜线色块表示保留原色。</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>最多 32 条规则，每段约 16 KiB、256 次匹配；未换行输出通常最多缓冲 20ms。跨行、跨刷新边界的匹配不保证命中。备用屏幕直接透传，包装终端不启用 Paseo shell integration；脚本、服务及 Agent 工具终端不包装。</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{stats ? `当前活跃会话：${stats.sessions}；长行分段：${stats.lineLimits}；匹配上限：${stats.matchLimits}；降级透传：${stats.degraded}（会话关闭后清除）` : "正在读取运行统计…"}</Text>
    </View>}
  </ScrollView>;
}
