import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readProjectConfig } from "./platform-config.mjs";

export const CLAUDE_MARKETPLACE_SCHEMA = "https://anthropic.com/claude-code/marketplace.schema.json";
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const CODEX_CATEGORIES = Object.freeze([
  "Business & Operations",
  "Communication",
  "Creativity",
  "Data & Analytics",
  "Developer Tools",
  "Education & Research",
  "Finance",
  "Productivity",
  "Scientific Research",
  "Security",
]);

const CODEX_TO_CLAUDE_CATEGORY = {
  "Business & Operations": "operations",
  Communication: "communication",
  Creativity: "design",
  "Data & Analytics": "data",
  "Developer Tools": "development",
  "Education & Research": "learning",
  Finance: "finance",
  Productivity: "productivity",
  "Scientific Research": "learning",
  Security: "security",
};

/** @param {string} a @param {string} b */
export function compareSemver(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** @param {string} version */
export function bumpPatch(version) {
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(`Invalid semantic version: ${version}`);
  }
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** @param {string} value */
export function validateOrigin(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("A plugin origin URL is required.");
  }
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error(`Invalid plugin origin URL: ${value}`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/" ||
    (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:"))
  ) {
    throw new Error("Plugin origin must be an HTTPS origin (or HTTP localhost for local development).");
  }
  return parsed.origin;
}

/** @param {string | undefined} raw */
export function normalizeGitHubRepository(raw) {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  const match =
    /^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)?([a-z0-9-]+\/[a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      trimmed,
    );
  if (!match) return undefined;
  return {
    slug: match[1],
    url: `https://github.com/${match[1]}`,
  };
}

/** @param {string} root */
function detectGitRepository(root) {
  try {
    const remote = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return normalizeGitHubRepository(remote);
  } catch {
    return undefined;
  }
}

/** @param {string} value */
function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** @param {string} filePath */
function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return undefined;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

/**
 * Parse YAML frontmatter from a SKILL.md file and ensure name and description exist.
 * @param {string} markdown
 * @param {string} label
 */
export function parseSkillFrontmatter(markdown, label) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    throw new Error(`Skill ${label} is missing YAML frontmatter (--- ... ---).`);
  }
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    fields[kv[1]] = val.trim();
  }
  if (!fields.name) {
    throw new Error(`Skill ${label} frontmatter must include a non-empty "name".`);
  }
  if (!fields.description) {
    throw new Error(`Skill ${label} frontmatter must include a non-empty "description".`);
  }
  return { name: fields.name, description: fields.description };
}

/**
 * Recursively collect files in a directory, rejecting symlinks and skipping dotfiles like .DS_Store.
 * @param {string} dir
 * @param {string} prefix
 * @param {Map<string, Buffer>} out
 */
function walkRegularFiles(dir, prefix, out) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === ".DS_Store" || entry.name === ".gitkeep") continue;
    const full = join(dir, entry.name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      throw new Error(`Plugin resources cannot be symlinks: ${posix.join(prefix, entry.name)}`);
    }
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (stat.isDirectory()) {
      walkRegularFiles(full, rel, out);
    } else if (stat.isFile()) {
      out.set(rel, readFileSync(full));
    }
  }
}

/**
 * Collect skills for a specific plugin host ("claude-plugin" or "codex-plugin").
 * Merges shared skills from packages/skills and packages/plugins/skills with host-specific skills.
 * @param {string} root
 * @param {"claude-plugin" | "codex-plugin"} host
 */
export function collectSkills(root, host) {
  const hostDir = host === "claude-plugin" ? ".claude/skills" : ".agents/skills";
  const candidateRoots = ["packages/skills", "packages/plugins/skills", hostDir];
  /** @type {Map<string, { files: Map<string, Buffer>, name: string, description: string }>} */
  const bySkillDir = new Map();

  for (const relRoot of candidateRoots) {
    const absRoot = join(root, relRoot);
    if (!existsSync(absRoot)) continue;
    const entries = readdirSync(absRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const skillAbs = join(absRoot, entry.name);
      const stat = lstatSync(skillAbs);
      if (stat.isSymbolicLink()) {
        throw new Error(`Skill directory cannot be a symlink: ${relRoot}/${entry.name}`);
      }
      if (!stat.isDirectory()) continue;
      const skillMd = join(skillAbs, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      if (lstatSync(skillMd).isSymbolicLink()) {
        throw new Error(`Skill file cannot be a symlink: ${relRoot}/${entry.name}/SKILL.md`);
      }
      const frontmatter = parseSkillFrontmatter(readFileSync(skillMd, "utf8"), `${relRoot}/${entry.name}/SKILL.md`);
      /** @type {Map<string, Buffer>} */
      const files = new Map();
      walkRegularFiles(skillAbs, "", files);
      bySkillDir.set(entry.name, { files, ...frontmatter });
    }
  }

  /** @type {Map<string, Buffer>} */
  const allFiles = new Map();
  /** @type {Array<{ dir: string, name: string, description: string }>} */
  const skills = [];
  for (const dirName of [...bySkillDir.keys()].sort()) {
    const skill = bySkillDir.get(dirName);
    if (!skill) continue;
    skills.push({ dir: dirName, name: skill.name, description: skill.description });
    for (const [relPath, buf] of skill.files) {
      allFiles.set(`${dirName}/${relPath}`, buf);
    }
  }
  return { files: allFiles, skills };
}

/**
 * Determine the public origin for MCP endpoints inside plugins.
 * @param {Record<string, unknown>} disposablConfig
 * @param {{ origin?: string }} options
 */
export function resolvePluginOrigin(disposablConfig, options = {}) {
  const candidates = [
    options.origin,
    typeof disposablConfig.apiOrigin === "string" ? disposablConfig.apiOrigin : undefined,
    disposablConfig.appSlug === "disposabl" && typeof disposablConfig.serviceOrigin === "string"
      ? disposablConfig.serviceOrigin
      : undefined,
    process.env.PLUGIN_ORIGIN,
    process.env.PUBLIC_SITE_URL,
    process.env.CONVEX_SITE_URL,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return validateOrigin(candidate);
    }
  }
  return undefined;
}

/**
 * Read previous published plugin version from an existing plugin tree (e.g., the `plugins` branch).
 * @param {string | undefined} previousDir
 * @param {string} slug
 */
function readPreviousVersion(previousDir, slug) {
  if (!previousDir || !existsSync(previousDir)) return undefined;
  const candidates = [
    join(previousDir, `plugins/claude-code/${slug}/.claude-plugin/plugin.json`),
    join(previousDir, `plugins/codex/${slug}/.codex-plugin/plugin.json`),
  ];
  for (const file of candidates) {
    const data = readJsonIfExists(file);
    if (typeof data?.version === "string" && SEMVER_PATTERN.test(data.version)) {
      return data.version;
    }
  }
  return undefined;
}

/**
 * Compute a deterministic content hash over a plugin file map, ignoring manifest version strings
 * so we only bump versions when substantive plugin content actually changes.
 * @param {Map<string, Buffer>} files
 */
export function computePluginFingerprint(files) {
  const hash = createHash("sha256");
  for (const path of [...files.keys()].sort()) {
    hash.update(path);
    hash.update("\0");
    const buf = files.get(path);
    if (!buf) continue;
    if (path.endsWith(".json")) {
      try {
        const parsed = JSON.parse(buf.toString("utf8"));
        const normalized = stripVersions(parsed);
        hash.update(JSON.stringify(normalized));
      } catch {
        hash.update(buf);
      }
    } else {
      hash.update(buf);
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** @param {unknown} value @returns {unknown} */
function stripVersions(value) {
  if (Array.isArray(value)) return value.map(stripVersions);
  if (value !== null && typeof value === "object") {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (key === "version") continue;
      out[key] = stripVersions(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Read all managed plugin files currently present in a directory.
 * @param {string} dir
 */
export function readManagedPluginFiles(dir) {
  /** @type {Map<string, Buffer>} */
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const file of [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) {
    const abs = join(dir, file);
    if (existsSync(abs) && lstatSync(abs).isFile()) {
      out.set(file, readFileSync(abs));
    }
  }
  for (const sub of ["plugins/claude-code", "plugins/codex"]) {
    const abs = join(dir, sub);
    if (existsSync(abs) && lstatSync(abs).isDirectory()) {
      walkRegularFiles(abs, sub, out);
    }
  }
  return out;
}

/**
 * Build README.md documentation for a generated plugin directory.
 * @param {{
 *   host: "claude-plugin" | "codex-plugin",
 *   slug: string,
 *   displayName: string,
 *   description: string,
 *   marketplaceName: string,
 *   mcpUrl: string,
 *   homepage: string,
 *   repository?: string,
 *   repositorySlug?: string,
 *   skills: Array<{ dir: string, name: string, description: string }>,
 * }} info
 */
function buildPluginReadme(info) {
  const isClaude = info.host === "claude-plugin";
  const hostTitle = isClaude ? "Claude Code" : "Codex";
  const repoRef = info.repositorySlug ?? "<owner>/<repo>";
  const installCommands = isClaude
    ? [
        `claude plugin marketplace add https://github.com/${repoRef}.git#agent-plugins`,
        `claude plugin install ${info.slug}@${info.marketplaceName}`,
      ]
    : [
        `codex plugin marketplace add ${repoRef} --ref agent-plugins`,
        `codex plugin add ${info.slug}@${info.marketplaceName}`,
      ];
  const updateCommands = isClaude
    ? [
        `claude plugin marketplace update ${info.marketplaceName}`,
        `claude plugin update ${info.slug}@${info.marketplaceName}`,
      ]
    : [
        `codex plugin marketplace upgrade ${info.marketplaceName}`,
        `codex plugin add ${info.slug}@${info.marketplaceName}`,
      ];

  const skillLines =
    info.skills.length > 0
      ? info.skills.map(skill => `- \`${skill.name}\`: ${skill.description}`).join("\n")
      : "- No additional skills bundled yet; connects directly to the MCP server.";

  return [
    `# ${info.displayName} (${hostTitle} Plugin)`,
    "",
    info.description,
    "",
    "## Included capabilities",
    "",
    `- **MCP Server**: \`${info.mcpUrl}\` (Streamable HTTP)`,
    `- **Homepage**: ${info.homepage}`,
    ...(info.repository ? [`- **Repository**: ${info.repository}`] : []),
    "",
    "### Skills",
    "",
    skillLines,
    "",
    "## Install",
    "",
    "```sh",
    ...installCommands,
    "```",
    "",
    "## Update",
    "",
    "```sh",
    ...updateCommands,
    "```",
    "",
  ].join("\n");
}

/**
 * Validate every generated plugin manifest, MCP config, skill frontmatter, and relative pointer.
 * @param {Map<string, Buffer>} files
 * @param {{ slug: string, claudeEnabled: boolean, codexEnabled: boolean }} meta
 */
export function validatePluginFiles(files, meta) {
  for (const path of files.keys()) {
    if (path.split("/").includes("..") || path.startsWith("/")) {
      throw new Error(`Invalid relative plugin path: ${path}`);
    }
  }

  /** @param {string} path */
  const readJson = path => {
    const buf = files.get(path);
    if (!buf) throw new Error(`Missing required generated plugin file: ${path}`);
    return JSON.parse(buf.toString("utf8"));
  };

  /** @param {string} mcpPath @param {string} serverKey */
  const checkMcp = (mcpPath, serverKey) => {
    const mcp = readJson(mcpPath);
    const server = mcp?.mcpServers?.[serverKey];
    if (!server || server.type !== "http" || typeof server.url !== "string") {
      throw new Error(`${mcpPath} must declare mcpServers.${serverKey} with type "http" and a valid URL.`);
    }
    const parsed = new URL(server.url);
    validateOrigin(parsed.origin);
    if (parsed.pathname !== "/mcp") {
      throw new Error(`${mcpPath} MCP server URL must end with /mcp.`);
    }
  };

  if (meta.claudeEnabled) {
    const marketplace = readJson(".claude-plugin/marketplace.json");
    if (!SLUG_PATTERN.test(marketplace.name ?? "")) {
      throw new Error("Claude marketplace.json name must be a lowercase slug.");
    }
    if (!marketplace.owner?.name) {
      throw new Error("Claude marketplace.json must specify owner.name.");
    }
    if (!Array.isArray(marketplace.plugins) || marketplace.plugins.length === 0) {
      throw new Error("Claude marketplace.json must list at least one plugin.");
    }
    for (const entry of marketplace.plugins) {
      if (typeof entry.source !== "string" || !entry.source.startsWith("./") || entry.source.includes("..")) {
        throw new Error(`Claude marketplace plugin source must be a safe ./ path: ${entry.source}`);
      }
      const pluginRoot = entry.source.slice(2).replace(/\/$/, "");
      const manifest = readJson(`${pluginRoot}/.claude-plugin/plugin.json`);
      if (manifest.name !== entry.name) {
        throw new Error(`Claude plugin manifest name (${manifest.name}) does not match marketplace entry (${entry.name}).`);
      }
      if (!SEMVER_PATTERN.test(manifest.version ?? "")) {
        throw new Error(`Claude plugin version must be valid semver: ${manifest.version}`);
      }
      if (manifest.version !== entry.version) {
        throw new Error(`Claude plugin version (${manifest.version}) does not match marketplace entry (${entry.version}).`);
      }
      checkMcp(`${pluginRoot}/.mcp.json`, meta.slug);
    }
  }

  if (meta.codexEnabled) {
    const marketplace = readJson(".agents/plugins/marketplace.json");
    if (!SLUG_PATTERN.test(marketplace.name ?? "")) {
      throw new Error("Codex marketplace.json name must be a lowercase slug.");
    }
    if (!Array.isArray(marketplace.plugins) || marketplace.plugins.length === 0) {
      throw new Error("Codex marketplace.json must list at least one plugin.");
    }
    for (const entry of marketplace.plugins) {
      const sourcePath = entry?.source?.path;
      if (
        entry?.source?.source !== "local" ||
        typeof sourcePath !== "string" ||
        !sourcePath.startsWith("./") ||
        sourcePath.includes("..")
      ) {
        throw new Error(`Codex marketplace plugin source must be a local ./ path: ${JSON.stringify(entry?.source)}`);
      }
      if (!CODEX_CATEGORIES.includes(entry.category)) {
        throw new Error(`Codex marketplace category is not supported: ${entry.category}`);
      }
      if (entry?.policy?.installation !== "AVAILABLE" || !["ON_INSTALL", "ON_USE"].includes(entry?.policy?.authentication)) {
        throw new Error(`Codex marketplace policy is invalid for ${entry.name}.`);
      }
      const pluginRoot = sourcePath.slice(2).replace(/\/$/, "");
      const manifest = readJson(`${pluginRoot}/.codex-plugin/plugin.json`);
      if (manifest.name !== entry.name) {
        throw new Error(`Codex plugin manifest name (${manifest.name}) does not match marketplace entry (${entry.name}).`);
      }
      if (!SEMVER_PATTERN.test(manifest.version ?? "")) {
        throw new Error(`Codex plugin version must be valid semver: ${manifest.version}`);
      }
      if (manifest.mcpServers !== "./.mcp.json") {
        throw new Error('Codex plugin manifest must declare "mcpServers": "./.mcp.json".');
      }
      checkMcp(`${pluginRoot}/.mcp.json`, meta.slug);
      if (manifest.skills !== undefined) {
        if (manifest.skills !== "./skills/") {
          throw new Error(`Codex plugin skills path must be "./skills/": ${manifest.skills}`);
        }
        const hasSkill = [...files.keys()].some(
          path => path.startsWith(`${pluginRoot}/skills/`) && path.endsWith("/SKILL.md"),
        );
        if (!hasSkill) {
          throw new Error("Codex plugin declares skills but no SKILL.md files were bundled.");
        }
      }
      for (const iconKey of ["logo", "composerIcon"]) {
        const iconRef = manifest?.interface?.[iconKey];
        if (iconRef !== undefined) {
          if (typeof iconRef !== "string" || !iconRef.startsWith("./") || iconRef.includes("..")) {
            throw new Error(`Codex plugin interface.${iconKey} must be a relative ./ path.`);
          }
          const resolvedIcon = `${pluginRoot}/${iconRef.slice(2)}`;
          if (!files.has(resolvedIcon)) {
            throw new Error(`Codex plugin interface.${iconKey} points to missing asset: ${resolvedIcon}`);
          }
        }
      }
    }
  }
}

/**
 * Generate Claude Code and/or Codex plugin files in memory from the repository's config, skills, and MCP origin.
 * @param {string} root
 * @param {{
 *   origin?: string,
 *   version?: string,
 *   repository?: string,
 *   previousDir?: string,
 * }} [options]
 */
export function buildPlugins(root, options = {}) {
  const disposablPath = join(root, "disposabl.json");
  if (!existsSync(disposablPath)) {
    throw new Error(`Missing disposabl.json at ${disposablPath}`);
  }
  const disposablConfig = JSON.parse(readFileSync(disposablPath, "utf8"));
  const { selected, enabled: features } = readProjectConfig(disposablConfig);
  const claudeEnabled = selected.has("claude-plugin");
  const codexEnabled = selected.has("codex-plugin");
  if (!claudeEnabled && !codexEnabled) {
    return {
      enabled: false,
      claudeEnabled: false,
      codexEnabled: false,
      changed: false,
      version: undefined,
      slug: undefined,
      marketplaceName: undefined,
      mcpUrl: undefined,
      files: /** @type {Map<string, Buffer>} */ (new Map()),
      skills: { claude: [], codex: [] },
    };
  }

  const origin = resolvePluginOrigin(disposablConfig, options);
  if (!origin) {
    throw new Error(
      "Could not determine plugin MCP origin. Pass --origin <https-url>, set apiOrigin in disposabl.json, or set PUBLIC_SITE_URL / CONVEX_SITE_URL.",
    );
  }
  const mcpUrl = new URL("/mcp", origin).href;
  const appJson = readJsonIfExists(join(root, "apps/apps/app.json")) ?? {};
  const override = readJsonIfExists(join(root, "packages/plugins/plugin.json")) ?? {};

  const rawSlug =
    (typeof override.name === "string" && override.name) ||
    (typeof disposablConfig.appSlug === "string" && disposablConfig.appSlug) ||
    (typeof appJson.name === "string" && slugify(appJson.name)) ||
    slugify(basename(resolve(root)));
  const slug = rawSlug.toLowerCase();
  if (!slug || slug.length > 63 || !SLUG_PATTERN.test(slug)) {
    throw new Error(`Invalid plugin slug: ${rawSlug}`);
  }

  const displayName =
    (typeof override.displayName === "string" && override.displayName.trim()) ||
    (typeof appJson.name === "string" && appJson.name.trim()) ||
    slug;

  const baseVersion =
    (typeof override.version === "string" && override.version.trim()) ||
    (typeof appJson.version === "string" && appJson.version.trim()) ||
    "0.1.0";
  if (!SEMVER_PATTERN.test(baseVersion)) {
    throw new Error(`Plugin base version must be semantic (X.Y.Z): ${baseVersion}`);
  }

  const repoInfo =
    normalizeGitHubRepository(options.repository) ??
    normalizeGitHubRepository(override.repository) ??
    detectGitRepository(root);

  const homepage =
    (typeof override.homepage === "string" && override.homepage.trim()) || origin;
  const description =
    (typeof override.description === "string" && override.description.trim()) ||
    `Connect to ${displayName} via MCP and bundled skills.`;
  const shortDescription =
    (typeof override.shortDescription === "string" && override.shortDescription.trim()) ||
    description.slice(0, 100);
  const longDescription =
    (typeof override.longDescription === "string" && override.longDescription.trim()) ||
    description;
  const authorName =
    (typeof override.author?.name === "string" && override.author.name.trim()) || displayName;
  /** @type {{ name: string, email?: string, url?: string }} */
  const author = {
    name: authorName,
    ...(typeof override.author?.email === "string" && override.author.email.trim()
      ? { email: override.author.email.trim() }
      : {}),
    ...(typeof override.author?.url === "string" && override.author.url.trim()
      ? { url: override.author.url.trim() }
      : { url: homepage }),
  };
  const license =
    (typeof override.license === "string" && override.license.trim()) || "MIT";
  const keywords = Array.isArray(override.keywords)
    ? override.keywords.filter(item => typeof item === "string" && item.trim())
    : [slug, "mcp", "disposabl"];
  const category =
    typeof override.category === "string" && CODEX_CATEGORIES.includes(override.category)
      ? override.category
      : "Developer Tools";
  const claudeCategory =
    (typeof override.claudeCategory === "string" && override.claudeCategory.trim()) ||
    CODEX_TO_CLAUDE_CATEGORY[category] ||
    "development";
  const capabilities = Array.isArray(override.capabilities)
    ? override.capabilities.filter(item => typeof item === "string" && item.trim())
    : ["Interactive", "Read", "Write"];
  const defaultPrompt = Array.isArray(override.defaultPrompt)
    ? override.defaultPrompt.filter(item => typeof item === "string" && item.trim())
    : typeof override.defaultPrompt === "string" && override.defaultPrompt.trim()
      ? [override.defaultPrompt.trim()]
      : [`Use ${displayName} to inspect and manage your app`];
  const marketplaceName =
    (typeof override.marketplaceName === "string" && SLUG_PATTERN.test(override.marketplaceName)
      ? override.marketplaceName
      : slug);
  const brandColor =
    typeof override.brandColor === "string" && /^#[0-9a-fA-F]{6}$/.test(override.brandColor)
      ? override.brandColor
      : undefined;
  const brandColorDark =
    typeof override.brandColorDark === "string" && /^#[0-9a-fA-F]{6}$/.test(override.brandColorDark)
      ? override.brandColorDark
      : undefined;

  const claudeSkills = claudeEnabled ? collectSkills(root, "claude-plugin") : { files: new Map(), skills: [] };
  const codexSkills = codexEnabled ? collectSkills(root, "codex-plugin") : { files: new Map(), skills: [] };

  let iconBuffer;
  let iconFilename;
  const candidateIcons = [
    typeof override.icon === "string" ? join(root, override.icon) : undefined,
    typeof appJson?.icons?.[0]?.src === "string" ? join(root, "apps/apps", appJson.icons[0].src) : undefined,
    join(root, "apps/apps/assets/icon.png"),
  ].filter(Boolean);
  for (const candidate of candidateIcons) {
    if (candidate && existsSync(candidate) && lstatSync(candidate).isFile()) {
      iconBuffer = readFileSync(candidate);
      const ext = extname(candidate).toLowerCase() || ".png";
      iconFilename = `icon${ext}`;
      break;
    }
  }

  /** @param {string} version */
  const render = version => {
    /** @type {Map<string, Buffer>} */
    const files = new Map();
    /** @param {string} path @param {unknown} value */
    const putJson = (path, value) => files.set(path, Buffer.from(JSON.stringify(value, null, 2) + "\n"));
    const mcpConfig = {
      mcpServers: {
        [slug]: {
          type: "http",
          url: mcpUrl,
        },
      },
    };

    if (claudeEnabled) {
      const pluginRoot = `plugins/claude-code/${slug}`;
      const claudeAuthor = {
        name: author.name,
        ...(author.email ? { email: author.email } : {}),
        ...(author.url ? { url: author.url } : {}),
      };
      putJson(`${pluginRoot}/.claude-plugin/plugin.json`, {
        name: slug,
        version,
        description,
        author: claudeAuthor,
        homepage,
        ...(repoInfo ? { repository: repoInfo.url } : {}),
        license,
        keywords,
      });
      putJson(`${pluginRoot}/.mcp.json`, mcpConfig);
      for (const [relPath, buf] of claudeSkills.files) {
        files.set(`${pluginRoot}/skills/${relPath}`, buf);
      }
      files.set(
        `${pluginRoot}/README.md`,
        Buffer.from(
          buildPluginReadme({
            host: "claude-plugin",
            slug,
            displayName,
            description,
            marketplaceName,
            mcpUrl,
            homepage,
            repository: repoInfo?.url,
            repositorySlug: repoInfo?.slug,
            skills: claudeSkills.skills,
          }),
        ),
      );
      putJson(".claude-plugin/marketplace.json", {
        $schema: CLAUDE_MARKETPLACE_SCHEMA,
        name: marketplaceName,
        owner: {
          name: author.name,
          ...(author.email ? { email: author.email } : {}),
        },
        metadata: {
          description,
          version,
        },
        plugins: [
          {
            name: slug,
            source: `./${pluginRoot}`,
            description,
            version,
            author: claudeAuthor,
            homepage,
            ...(repoInfo ? { repository: repoInfo.url } : {}),
            license,
            keywords,
            category: claudeCategory,
          },
        ],
      });
    }

    if (codexEnabled) {
      const pluginRoot = `plugins/codex/${slug}`;
      const interfaceBlock = {
        displayName,
        shortDescription,
        longDescription,
        developerName: author.name,
        category,
        capabilities,
        websiteURL: homepage,
        ...(typeof override.privacyPolicyURL === "string" ? { privacyPolicyURL: override.privacyPolicyURL } : {}),
        ...(typeof override.termsOfServiceURL === "string" ? { termsOfServiceURL: override.termsOfServiceURL } : {}),
        ...(typeof override.supportURL === "string" ? { supportURL: override.supportURL } : {}),
        defaultPrompt,
        ...(iconFilename ? { composerIcon: `./assets/${iconFilename}`, logo: `./assets/${iconFilename}` } : {}),
        screenshots: [],
        ...(brandColor ? { brandColor } : {}),
        ...(brandColorDark ? { brandColorDark } : {}),
      };
      putJson(`${pluginRoot}/.codex-plugin/plugin.json`, {
        name: slug,
        version,
        description,
        author,
        homepage,
        ...(repoInfo ? { repository: repoInfo.url } : {}),
        license,
        keywords,
        ...(codexSkills.skills.length > 0 ? { skills: "./skills/" } : {}),
        mcpServers: "./.mcp.json",
        interface: interfaceBlock,
      });
      putJson(`${pluginRoot}/.mcp.json`, mcpConfig);
      if (iconBuffer && iconFilename) {
        files.set(`${pluginRoot}/assets/${iconFilename}`, iconBuffer);
      }
      for (const [relPath, buf] of codexSkills.files) {
        files.set(`${pluginRoot}/skills/${relPath}`, buf);
      }
      files.set(
        `${pluginRoot}/README.md`,
        Buffer.from(
          buildPluginReadme({
            host: "codex-plugin",
            slug,
            displayName,
            description,
            marketplaceName,
            mcpUrl,
            homepage,
            repository: repoInfo?.url,
            repositorySlug: repoInfo?.slug,
            skills: codexSkills.skills,
          }),
        ),
      );
      putJson(".agents/plugins/marketplace.json", {
        name: marketplaceName,
        interface: {
          displayName,
        },
        plugins: [
          {
            name: slug,
            source: {
              source: "local",
              path: `./${pluginRoot}`,
            },
            policy: {
              installation: "AVAILABLE",
              authentication: features.has("authentication") ? "ON_INSTALL" : "ON_USE",
            },
            category,
          },
        ],
      });
    }

    return files;
  };

  let version = baseVersion;
  let changed = true;
  if (options.version) {
    if (!SEMVER_PATTERN.test(options.version)) {
      throw new Error(`Invalid explicit plugin version: ${options.version}`);
    }
    version = options.version;
  } else if (options.previousDir) {
    const previousVersion = readPreviousVersion(options.previousDir, slug);
    const previousFiles = readManagedPluginFiles(options.previousDir);
    if (previousVersion && previousFiles.size > 0) {
      const candidateFiles = render("0.0.0");
      const sameContent = computePluginFingerprint(candidateFiles) === computePluginFingerprint(previousFiles);
      if (sameContent && compareSemver(baseVersion, previousVersion) <= 0) {
        version = previousVersion;
        changed = false;
      } else {
        version = compareSemver(baseVersion, previousVersion) > 0 ? baseVersion : bumpPatch(previousVersion);
        changed = true;
      }
    }
  }

  const files = render(version);
  validatePluginFiles(files, { slug, claudeEnabled, codexEnabled });
  return {
    enabled: true,
    claudeEnabled,
    codexEnabled,
    changed,
    version,
    slug,
    displayName,
    description,
    author,
    homepage,
    repository: repoInfo?.url,
    repositorySlug: repoInfo?.slug,
    license,
    keywords,
    category,
    claudeCategory,
    authentication: features.has("authentication"),
    marketplaceName,
    mcpUrl,
    files,
    skills: {
      claude: claudeSkills.skills,
      codex: codexSkills.skills,
    },
  };
}

/**
 * Write generated plugin files atomically to outputDir, removing any stale managed plugin files.
 * Never touches authored skill folders (.agents/skills or .claude/skills).
 * @param {string} root
 * @param {{
 *   outputDir?: string,
 *   origin?: string,
 *   version?: string,
 *   repository?: string,
 *   previousDir?: string,
 *   check?: boolean,
 * }} [options]
 */
export function writePlugins(root, options = {}) {
  const outputDir = resolve(options.outputDir ?? root);
  const built = buildPlugins(root, options);
  const existing = readManagedPluginFiles(outputDir);

  const stale = [...existing.keys()].filter(path => !built.files.has(path));
  const modified = [...built.files].filter(([path, data]) => {
    const current = existing.get(path);
    return !current || !current.equals(data);
  });

  if (options.check) {
    if (stale.length > 0 || modified.length > 0) {
      throw new Error(
        `Generated plugin files are out of date (${modified.length} changed, ${stale.length} stale). Run bun packages/disposabl-kit/server/plugins-build.mjs to update.`,
      );
    }
    return { ...built, written: 0, removed: 0 };
  }

  for (const relPath of stale) {
    rmSync(join(outputDir, relPath), { force: true });
  }
  for (const dir of [
    join(outputDir, "plugins/claude-code"),
    join(outputDir, "plugins/codex"),
    join(outputDir, "plugins"),
    join(outputDir, ".claude-plugin"),
    join(outputDir, ".agents/plugins"),
  ]) {
    removeEmptyDirs(dir, outputDir);
  }

  for (const [relPath, data] of modified) {
    const target = join(outputDir, relPath);
    mkdirSync(dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, target);
  }

  return { ...built, written: modified.length, removed: stale.length };
}

/** @param {string} dir @param {string} stopAt */
function removeEmptyDirs(dir, stopAt) {
  if (!existsSync(dir) || resolve(dir) === resolve(stopAt)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyDirs(join(dir, entry.name), stopAt);
  }
  if (readdirSync(dir).length === 0) {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  let root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  let outputDir;
  let origin;
  let version;
  let repository;
  let previousDir;
  let check = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--root") root = resolve(args[++i]);
    else if (arg === "--out") outputDir = resolve(args[++i]);
    else if (arg === "--origin") origin = args[++i];
    else if (arg === "--version") version = args[++i];
    else if (arg === "--repository") repository = args[++i];
    else if (arg === "--previous") previousDir = resolve(args[++i]);
    else if (arg === "--check") check = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  const result = writePlugins(root, { outputDir, origin, version, repository, previousDir, check });
  if (!result.enabled) {
    console.log("No plugin platforms enabled in disposabl.json.");
  } else {
    console.log(
      `${check ? "Verified" : "Generated"} plugins (${[result.claudeEnabled && "claude-plugin", result.codexEnabled && "codex-plugin"].filter(Boolean).join(", ")}) v${result.version} -> ${result.mcpUrl}`,
    );
  }
}
