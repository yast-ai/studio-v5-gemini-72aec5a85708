import { expect, test } from "bun:test";
import { deploymentOutputs, platform } from "@disposabl-kit/server/platforms.ts";
import { normalizePlatforms } from "../../disposabl-kit/server/platform-config.mjs";

test("payments requires authentication", () => {
  for (const platforms of [["web"], ["cli"], ["typescript-sdk"], ["cli", "typescript-sdk"]]) {
    expect(() => platform.read({ platforms, features: ["payments"] }))
      .toThrow('Add "authentication" to "features" or remove "payments".');
  }
});

test("deploy only builds selected clients", () => {
  const entries = platform.read({ platforms: ["web", "android", "mcp"], features: [] });
  expect(deploymentOutputs(entries, true)).toEqual({
    web: true,
    frontend: true,
    mobile: true,
    "mobile-platforms": ["android"],
    macos: false,
    linux: false,
    windows: false,
    matrix: [{ platform: "web" }],
    public_android: [{ platform: "android", channel: "base-1" }],
  });

  const mcpOnly = platform.read({ platforms: ["mcp"], features: [] });
  expect(deploymentOutputs(mcpOnly, true)).toEqual({
    web: true,
    frontend: true,
    mobile: false,
    "mobile-platforms": [],
    macos: false,
    linux: false,
    windows: false,
    matrix: [{ platform: "web" }],
    public_android: [],
  });

  const desktop = platform.read({ platforms: ["web", "linux", "windows"], features: [] });
  expect(desktop.native).toBe(true);
  expect(desktop.desktop).toEqual(["linux", "windows"]);
  expect(deploymentOutputs(desktop, false)).toEqual({
    web: true,
    frontend: true,
    mobile: false,
    "mobile-platforms": [],
    macos: false,
    linux: true,
    windows: true,
    matrix: [{ platform: "web" }],
    public_android: [],
  });
});

test("CLI and TypeScript SDK enable their packages and the API while keeping web enabled", () => {
  for (const [platforms, packages] of [
    [["cli"], ["cli"]],
    [["typescript-sdk"], ["sdk"]],
    [["cli", "typescript-sdk"], ["cli", "sdk"]],
    [["api"], []],
  ] as const) {
    const selection = platform.read({ platforms, features: [] });
    expect(selection.packages).toEqual([...packages]);
    expect(selection.api).toBe(true);
    expect(selection.mcp).toBe(false);
    expect(selection.web).toBe(true);
    expect(selection.frontend).toBe(true);
    expect(deploymentOutputs(selection, false).matrix).toEqual([{ platform: "web" }]);
  }
});

test("web cannot be disabled and Claude Code / Codex plugins automatically enable MCP and OAuth", () => {
  const empty = platform.read({ platforms: [], features: [] });
  expect(empty.web).toBe(true);
  expect(empty.frontend).toBe(true);
  expect(normalizePlatforms([])).toEqual(["web"]);

  for (const [platforms, expectedPlugins] of [
    [["claude-plugin"], ["claude-plugin"]],
    [["codex-plugin"], ["codex-plugin"]],
    [["claude-plugin", "codex-plugin"], ["claude-plugin", "codex-plugin"]],
  ] as const) {
    const selection = platform.read({ platforms, features: ["authentication"] });
    expect(selection.web).toBe(true);
    expect(selection.plugins).toEqual([...expectedPlugins]);
    expect(selection.claudePlugin).toBe(platforms.includes("claude-plugin"));
    expect(selection.codexPlugin).toBe(platforms.includes("codex-plugin"));
    expect(selection.mcp).toBe(true);
    expect(selection.oauth).toBe(true);
    expect(normalizePlatforms(platforms)).toEqual(["web", ...platforms, "mcp"]);
  }
  expect(normalizePlatforms(["mcp", "claude-plugin"])).toEqual(["web", "mcp", "claude-plugin"]);
  expect(normalizePlatforms(["web", "cli"])).toEqual(["web", "cli"]);
});
