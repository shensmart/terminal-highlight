import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Settings } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({ id: "highlight", title: "terminal-highlight", icon: "Highlighter", Component: Settings });
}
