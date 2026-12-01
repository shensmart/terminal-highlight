import { createElement, type ReactNode } from "react";
import { Platform } from "react-native";

export function systemColorPicker(value: string, onChange: (value: string) => void): ReactNode {
  if (Platform.OS !== "web") return null;
  return createElement("input", {
    type: "color", value,
    "aria-label": "系统取色器",
    onChange: (event: { target: { value: string } }) => onChange(event.target.value.toUpperCase()),
    style: { width: 52, height: 34, padding: 2, border: 0, background: "transparent", cursor: "pointer" },
  });
}
