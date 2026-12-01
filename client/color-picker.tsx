import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { systemColorPicker } from "./web";

type Theme = PluginSurfaceProps["theme"];
export function normalizeColor(text: string): string | null {
  const value = text.trim();
  if (/^#?[a-f\d]{6}$/i.test(value)) return '#' + value.replace('#', '').toUpperCase();
  if (/^#?[a-f\d]{3}$/i.test(value)) return '#' + [...value.replace('#', '')].map(char => char + char).join('').toUpperCase();
  const match = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(value);
  return match && match.slice(1).every(channel => Number(channel) <= 255)
    ? '#' + match.slice(1).map(channel => Number(channel).toString(16).padStart(2, '0')).join('').toUpperCase()
    : null;
}
function paletteColor(hue: number, light: number) {
  const a = 0.85 * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0');
  };
  return '#' + channel(0) + channel(8) + channel(4);
}
const palette = [...Array.from({ length: 60 }, (_, i) => paletteColor((i % 12) * 30, 0.2 + Math.floor(i / 12) * 0.15)),
  ...Array.from({ length: 12 }, (_, i) => '#' + Math.round(i * 255 / 11).toString(16).padStart(2, '0').repeat(3))];

export function Swatch({ value, theme, small = false }: { value: string | null; theme: Theme; small?: boolean }) {
  return <View style={{ width: small ? 18 : 30, height: small ? 16 : 24, borderRadius: 3, overflow: "hidden",
    backgroundColor: (value && normalizeColor(value)) || theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border }}>
    {!value && <View style={{ height: 1, width: 40, backgroundColor: theme.colors.foregroundMuted,
      position: "absolute", top: small ? 7 : 11, left: -5, transform: [{ rotate: "-35deg" }] }} />}
  </View>;
}

export function ColorPicker({ label, value, onChange, theme }: {
  label: string; value: string | null; onChange: (color: string | null) => void; theme: Theme;
}) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value ?? "#22D3EE");
  const [rgb, setRgb] = useState(["34", "211", "238"]);
  const [invalid, setInvalid] = useState(false);
  const editing = useRef("");
  const syncFields = (color: string) => {
    if (editing.current !== "hex") setHex(color);
    if (editing.current !== "rgb") setRgb([1, 3, 5].map(index => String(parseInt(color.slice(index, index + 2), 16))));
  };
  useEffect(() => {
    if (value) syncFields(value);
  }, [value]);
  const choose = (color: string) => {
    editing.current = ""; setInvalid(false); syncFields(color); onChange(color);
  };
  const inputStyle = { color: theme.colors.foreground, backgroundColor: theme.colors.surface1,
    paddingHorizontal: 10, paddingVertical: 8, minHeight: 36, borderRadius: 5, borderWidth: 1, borderColor: theme.colors.border };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`设置${label}`} onPress={() => {
      editing.current = ""; syncFields(value ?? "#22D3EE"); setInvalid(false); setOpen(true);
    }} style={{ flexDirection: "row", gap: 7, alignItems: "center", padding: 6, borderRadius: 5,
      borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{label}</Text>
      <Swatch value={value} theme={theme} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{value ?? "原色"}</Text>
    </Pressable>
    <Modal title={`设置${label}`} open={open} onOpenChange={setOpen}>
      <Modal.Content contentContainerStyle={{ padding: 18, gap: 14 }}>
        <View style={{ maxWidth: 330, width: "100%", alignSelf: "center", gap: 14 }}>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            <Swatch value={value} theme={theme} />
            {systemColorPicker(value ?? "#22D3EE", choose)}
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>取色器 / 预设颜色</Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            {palette.map(color => <Pressable key={color} accessibilityRole="button" accessibilityLabel={`选择颜色 ${color}`}
              onPress={() => choose(color.toUpperCase())} style={{ width: 23, height: 25, borderRadius: 2, backgroundColor: color,
                borderWidth: value?.toLowerCase() === color.toLowerCase() ? 2 : 1, borderColor: theme.colors.border }} />)}
          </View>
          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>HEX / RGB 色值</Text>
            <TextInput accessibilityLabel="HEX / RGB 色值" value={hex} autoCapitalize="none" autoCorrect={false}
              placeholder="#22D3EE 或 rgb(34, 211, 238)" placeholderTextColor={theme.colors.foregroundMuted} style={inputStyle}
              onChangeText={text => {
                editing.current = "hex"; setHex(text);
                const color = normalizeColor(text); setInvalid(!color);
                if (color) { syncFields(color); onChange(color); }
              }} />
          </View>
          <View style={{ flexDirection: "row", gap: 10 }}>
            {["R", "G", "B"].map((channel, index) => <View key={channel} style={{ flex: 1, gap: 5 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{channel}</Text>
              <TextInput accessibilityLabel={channel} keyboardType="number-pad" value={rgb[index]} style={inputStyle}
                onChangeText={text => {
                  editing.current = "rgb";
                  const next = rgb.map((old, i) => i === index ? text : old); setRgb(next);
                  const valid = next.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255); setInvalid(!valid);
                  if (valid) {
                    const color = '#' + next.map(part => Number(part).toString(16).padStart(2, '0')).join('').toUpperCase();
                    syncFields(color); onChange(color);
                  }
                }} />
            </View>)}
          </View>
          {invalid && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>请输入有效的 HEX 色值或 0–255 的 RGB 分量；当前保留最后一个有效颜色。</Text>}
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
            <Pressable accessibilityRole="button" onPress={() => { onChange(null); setOpen(false); }} style={{ padding: 10 }}>
              <Text style={{ color: theme.colors.foreground }}>不改变原色</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={{ padding: 10, backgroundColor: theme.colors.surface2, borderRadius: 5 }}>
              <Text style={{ color: theme.colors.foreground }}>完成</Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  </>;
}
