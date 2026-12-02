import config from "../../../disposabl.json" with { type: "json" };
import { features, platforms, readProjectConfig } from "./platform-config.mjs";

function readPlatform(value: unknown) {
  const { selected, enabled } = readProjectConfig(value);
  const authentication = enabled.has("authentication");
  const payments = enabled.has("payments");
  const web = selected.has("web");
  const mobile: readonly ("android" | "ios")[] = (["android", "ios"] as const).filter(name => selected.has(name));
  const macos = selected.has("macos");
  const linux = selected.has("linux");
  const windows = selected.has("windows");
  const desktop: readonly ("macos" | "linux" | "windows")[] = (["macos", "linux", "windows"] as const).filter(name => selected.has(name));
  const packages = [
    ...(selected.has("cli") ? ["cli"] : []),
    ...(selected.has("typescript-sdk") ? ["sdk"] : []),
  ];
  const claudePlugin = selected.has("claude-plugin");
  const codexPlugin = selected.has("codex-plugin");
  const plugins: readonly ("claude-plugin" | "codex-plugin")[] = [
    ...(claudePlugin ? ["claude-plugin" as const] : []),
    ...(codexPlugin ? ["codex-plugin" as const] : []),
  ];
  const api = selected.has("api") || packages.length > 0;
  const mcp = selected.has("mcp") || plugins.length > 0;
  const native = mobile.length > 0 || desktop.length > 0;
  return {
    web, mobile, macos, linux, windows, desktop, api, mcp, claudePlugin, codexPlugin, plugins,
    authentication, payments, packages,
    frontend: web || native,
    native,
    credentials: web && authentication && (api || mcp),
    consent: web && authentication && (api || mcp),
    oauth: authentication && (api || mcp),
  };
}

export type PlatformSelection = ReturnType<typeof readPlatform>;

export const platform = {
  ...readPlatform(config),
  platforms,
  features,
  read: readPlatform,
} as const;

export function releaseMatrices<Entry extends { platform: string }>(entries: readonly Entry[], publicRepo: boolean) {
  const publicAndroid = (entry: Entry) => publicRepo && entry.platform === "android";
  return {
    matrix: entries.filter(entry => !publicAndroid(entry)),
    public_android: entries.filter(publicAndroid),
  };
}

export function deploymentOutputs(config: PlatformSelection, publicRepo: boolean) {
  const builds = [
    ...(config.web ? [{ platform: "web" }] : []),
    ...config.mobile.map(platform => ({ platform, channel: "base-1" })),
  ];
  return {
    web: config.web,
    frontend: config.frontend,
    mobile: config.mobile.length > 0,
    "mobile-platforms": config.mobile,
    macos: config.macos,
    linux: config.linux,
    windows: config.windows,
    ...releaseMatrices(builds, publicRepo),
  };
}
