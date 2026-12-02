# Disposabl Exact

Starter kit for building apps and agents with Exact and Convex.

## Choose platforms and features

[disposabl.json](disposabl.json) controls which platforms deploy and which features the deployed app uses.

```json
{
  "platforms": ["web", "cli"],
  "features": ["authentication"]
}
```

- `web` is always enabled and cannot be disabled. Choose any additional combination of `android`, `ios`, `macos`, `linux`, `windows`, `api`, `mcp`, `cli`, `typescript-sdk`, `claude-plugin`, and `codex-plugin`. Selecting `cli` or `typescript-sdk` also enables the REST API. Selecting `claude-plugin` or `codex-plugin` automatically enables `mcp`, even if `mcp` is omitted. A merge to main deploys the backend and delivers updates for the selected apps and plugins. API, MCP, CLI and SDK have no separate deployment jobs.
- Choose `authentication` to enable app sign-in. Choose `payments` alongside `authentication` to enable account billing. Set `features` to `[]` to disable both. Payments also need the provider configuration below.
- Commit and deploy a configuration change to enable or disable optional platforms or features. Connected clients receive the updated feature settings. Deploy App always requires the Convex deployment key. Existing accounts, billing records, API keys, and installers are retained.

When upgrading a draft configuration that listed only `api` and `mcp`, add the client platforms you were shipping and list your enabled features explicitly. An app already using Autumn should include both `authentication` and `payments`.

`bun run dev` in `packages/backend` validates `disposabl.json` before starting Convex. The backend and CI share the validator in [platform.ts](packages/disposabl-kit/server/platform.ts). App clients subscribe to `app:features` for the active settings.

## First deployment from a new repository

Enable GitHub Actions on the repository provisioned by the generator. For web, enable Convex Static Hosting. The workflow uses `CONVEX_DEPLOY_KEY` for main and `CONVEX_DEPLOY_KEY_PREVIEW` for same-repository pull requests. Forks build with placeholder origins. Each preview uses its own Convex deployment named `pr-<number>`.

Generator setup calls `apps.create` after you sign in and connect GitHub and Convex. Push the generated files to your provisioned repository. The workflow uses the app's `DISPOSABL_PUBLISH_KEY` to record successful production publishes in Disposabl. Native CI reads `EXACT_UPDATE_SEED` and `ANDROID_APK_SIGNING` from the app's production Convex deployment using `CONVEX_DEPLOY_KEY`.

On the first deployment, CI builds every selected native app on a single Ubuntu runner and writes its install link to the job summary. Android produces a signed APK, iOS produces a device IPA for re-signing, macOS produces an ad-hoc-signed, non-notarized app ZIP (published via AppDrop), Linux produces a portable x64 `.tar.gz` archive, and Windows cross-compiles a portable x64 `.zip` archive (using `xwin` + `lld-link` + `clang-cl` + `fxc.exe` under Wine, both published via GitHub Releases). Subsequent deployments publish compatible app changes as signed over-the-air updates for Android, iOS, macOS, and Linux, and skip unchanged Windows builds via source fingerprinting. Changes that require a new native binary or include changed static assets produce a new installer link. Web and its backend share a Convex site URL. Pull requests preview web only.

## Exact updates

Production builds for Disposabl and generated apps enable signed updates on Android, iOS, macOS, and Linux. By default, Exact checks when the app comes to the foreground and periodically while it stays active, then applies a compatible update as soon as it can safely switch. In Disposabl on macOS, choose **Disposabl → Check for Updates** to check immediately. Apps can set `deploy.activate` or `deploy.check.interval` in `apps/apps/app.json` to override the defaults. The update policy is part of the installer, so older installations need the newer installer to pick it up. Windows currently ships binary-only releases (`deploy.store.windows: "0"`) cross-compiled on Ubuntu using the warm 6-hour Ubuntu Windows cache and source-fingerprint skipping for fast CI iteration.

Store-installed apps can offer a newer native build on the home screen through `@exact/store-update`. Apple opens the App Store listing. Google Play downloads the update in the background when supported and offers a restart once it is ready. The feature uses the installed app's store identity and needs no extra environment variables or credentials. AppDrop installs use the signed update flow above.

Generated repositories call Disposabl's shared deployment workflow on `main`. Every six hours, the central repository builds the latest upstream Exact commit and tests the caches on fresh Ubuntu runners. Once all four platforms pass, it publishes them together. Deployments use the newest complete set for new releases. Android keeps serving the current release when its app source and update policy are unchanged. During a failed or incomplete refresh, deployments continue using the previous complete set. If no verified set exists, deployment stops before building. The refresh also rebuilds the shared Boat development snapshot and tests a fresh restore.

### Run the app locally

Create the app and start its backend and web development server from the project root.

```sh
bunx create-disposabl-app@latest my-app
cd my-app
bun run dev
```

The generator installs dependencies. After cloning an existing app, run `bun install` at its root first. Convex starts the configured development deployment (or a local deployment with `--skip-setup`), then starts Exact with the development URLs. The first web build prepares the Exact SDK and compiler tools. Use `EXACT` to select an existing SDK checkout.

To launch Android on a connected device or running emulator, run `bun run android` at the project root. For desktop builds, run `bun run linux` on Linux or `bun run windows` on Windows. On a fresh installation with Bun's bin directory on PATH, `exact run android`, `exact run linux`, and `exact run windows` also work. If you already have another global Exact CLI, `bun run <platform>` selects this project's launcher.

The shared Boat sandbox includes web, Android and Apple cross-build tools on 4 vCPU and 8 GB. The same share code follows future refreshes of `exact-dev`. Create a sandbox with the command below. A login shell loads the toolchain automatically.

```sh
boat new --type default --no-env --from bsh_hvAwp0phMPSKIjvJPxpHipEdJCa3iQQ1wyXzS465pzi
```

From an Exact app directory, build an unsigned iPhone IPA or an ad-hoc-signed macOS app.

```sh
exact ios --device --release --unsigned --archive app.ipa
exact mac --release
```

The snapshot includes both SDKs. On a fresh restore, the commands above wait for Boat to finish loading the compiler cache. Once `boat info <sandbox-id> --json` reports `.sandbox.hydrated` as `true`, app-local commands such as `bun exact.mjs ios --device --release --unsigned --archive app.ipa` and `EXACT_IDENTITY=- bun exact.mjs mac --release` use them directly. The Boat image omits emulator and simulator runtimes. An unsigned iPhone IPA still needs signing before installation.

Build the web app with `bun run build` from `apps/apps`. From `packages/backend`, run `bun run static-hosting upload --dist ../../apps/apps/dist` and open the HTTP actions origin. The web app and auth endpoints share that origin so the browser can use an HttpOnly cookie. Keep the generated `/.exact/auth/callback` and its script in the upload.

### Project skills and agent plugins

Add a `SKILL.md` in `.agents/skills/<name>/` for Codex or `.claude/skills/<name>/` for Claude Code. Give it a `name`, a `description`, and the instructions for the agent to follow. To use it with both agents, put a copy in each folder.

Select `claude-plugin`, `codex-plugin`, or both in [disposabl.json](disposabl.json) to package your app's MCP server and skills as installable Claude Code and Codex plugins. Selecting either plugin platform enables `mcp` automatically.

- **Local generation**: `bun run generate:platforms` (from `packages/backend`) or `bun packages/disposabl-kit/server/plugins-build.mjs` builds and validates `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`, `plugins/claude-code/<slug>/`, and `plugins/codex/<slug>/`. Customize metadata optionally in `packages/plugins/plugin.json`.
- **Automatic updates in CI**: On pushes to `main`, `.github/workflows/deploy.yml` rebuilds and validates the enabled plugins against the deployed MCP origin, bumps the patch version whenever plugin content changes, pushes the updated marketplace to the repository's `agent-plugins` branch, and publishes downloadable archives on a `plugins-v<version>` GitHub Release.
- **Installing and updating**:
  - Claude Code: `claude plugin marketplace add https://github.com/<owner>/<repo>.git#agent-plugins` then `claude plugin install <slug>@<slug>` (update with `claude plugin marketplace update <slug> && claude plugin update <slug>@<slug>`).
  - Codex: `codex plugin marketplace add <owner>/<repo> --ref agent-plugins` then `codex plugin add <slug>@<slug>` (update with `codex plugin marketplace upgrade <slug> && codex plugin add <slug>@<slug>`).
- **Submitting to Codex / Claude Code teams**: Trigger `.github/workflows/submit-plugins.yml` from GitHub Actions (`dry_run=true` by default to generate validated submission patches and bundles). For Codex (`openai/plugins`), run with `dry_run=false` and a `SUBMISSION_GITHUB_TOKEN` secret to automatically fork and open/update a PR. For Claude Code, upload the generated `claude-directory-submission.json` metadata and archive at `https://claude.ai/directory/manage` (or pass `claude_marketplace_repo` to open a PR against a custom marketplace).

### Authentication

Exact uses Convex Auth `2.1.0` on web, Android, and iOS. Username and password work on a fresh deployment. Google appears after both `AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_CLIENT_SECRET` are set on that Convex deployment and the backend is redeployed. Use a Google **web application** client and register `<Convex HTTP actions origin>/oauth/google/callback` as its authorized redirect URI. Set the values through Convex, where the Google component can read them through environment bindings. To disable Google on a configured deployment, blank either value and redeploy before removing the variables. Keep the same Google OAuth client for each deployment's existing accounts.

Android and iOS use the system browser for Google. The Convex callback returns through a fixed app URL scheme, and the app must hold the separate Convex state to redeem the one-time ticket. The web session lives in a Secure, HttpOnly cookie. Native sessions live in the Keychain or Android Keystore-backed storage. Sign-out revokes the backing Convex session before the app clears its session. Queries for account data verify the session server-side.

### API and MCP

Select `api` for REST, `mcp` for MCP, or both in [disposabl.json](disposabl.json). Import `internalQuery`, `internalMutation` or `internalAction` from `@disposabl-kit/server`, then add `platforms: true` to an exported function. Add `userId: v.id("users")` if the function uses account data. The server supplies the verified user ID.

`bun run dev` and deployment discover marked functions automatically. For a Node-only action, expose a default-runtime internal action that calls it. In any Exact app data source, call the same function with `callPlatform("module:function", args, store)` from [auth.ts](apps/apps/auth.ts). The call uses the signed-in app session on web, Android, iOS and macOS.

Sign in on the Exact web app at `/dashboard/api-keys` to create or revoke a key or disconnect an MCP client. Send it as `Authorization: Bearer <key>` to REST or MCP. An OAuth-capable MCP client can connect to `/mcp`, send you to the consent page, and receive a token for that MCP server after you approve. Read access allows queries and explicitly read-only actions. Write access allows mutations and other actions.

REST read operations use GET with URL parameters. Write operations take a JSON body with POST. `/openapi.json` describes the available operations and their scopes.

With web and authentication enabled, Exact web serves `/dashboard/api-keys` and OAuth consent. CLI-only apps with authentication have their own sign-in page. A deployment operator can issue a bearer API key for automation. Create a service identity once from `packages/backend`, then use its ID when issuing or rotating a scoped key.

```sh
bun run convex run mcp:createServiceUser '{"name":"My integration"}'
bun run convex run mcp:createApiKeyForUser '{"userId":"<service user ID>","scopes":["read"]}'
```

Use `["read","write"]` for an integration that needs write access. Revoke the key with `mcp:revokeServiceKey`, passing the `id` and `userId` returned on creation. Use `--prod` for the production deployment.

### CLI and TypeScript SDK

Choose `cli` or `typescript-sdk` to enable the corresponding client. The SDK uses the app’s OpenAPI contract.

Run `bun run disposabl status` from the project directory to use the CLI installed by `bun install`. For a `disposabl` command available from any directory, run `bun add --global @disposabl/cli@latest` or `npm install --global @disposabl/cli@latest` once.

Use `bun run disposabl login` to sign in and `bun run disposabl list` to discover functions marked `platforms: true`. The CLI skips sign-in when the app disables authentication. Both clients accept scoped API keys for automation. When payments are enabled and an Autumn key is configured, `bun run disposabl billing status` reads the account’s plan and credits. Checkout and billing management are available in the web app.

See the [CLI](https://www.npmjs.com/package/@disposabl/cli) and [SDK](packages/sdk/README.md) for usage.

### Translations

Exact follows the browser or device language at launch and falls back to English. The language picker can override it locally and can return to the device language. Arabic inherits Exact's right-to-left layout.

Put app-authored copy in `apps/apps/strings/<locale>.json` and render it with `t("key")`. Write placeholders as `{name}` in the catalog and supply them with `t("key", name=value)`. Exact also accepts the MessageFormat 2 spelling `{$name}`. Pass error codes from the data module and map them to literal translation keys in `authErrorText` in Contract. Add a mapping there when an auth code needs its own message.

To add a language, add `strings/<locale>.json` with the same keys and placeholders as the base catalog. Exact defaults to English. The build checks coverage and populates the dropdown from the catalog filenames. Single-language apps hide the dropdown. Switching works offline. The installed app name comes from `app.json` and uses the same name across locales at this Exact version.

Exact validates translation calls and catalog syntax when it compiles the app.

## Tests

Run from the repository root in a clean checkout. The access tests use a local Convex deployment without provider secrets.

```sh
bun test packages/backend/tests/config.test.ts
CONVEX_AGENT_MODE=anonymous bun run --cwd packages/backend dev --once --start 'bun --env-file=.env.local test ./tests/access.e2e.ts'
```

With a local backend running, use `bun exact.mjs test web` from `apps/apps` to verify that the web app renders live Convex data.

## Monorepo layout

- `apps/apps` for the Exact app
- `packages/backend` for the Convex backend

## Optional billing

Enable `payments` and `authentication` in `disposabl.json` and set `AUTUMN_SECRET_KEY` in Convex to show `/dashboard/billing`. Web checkout uses Stripe Sandbox with a test key and Stripe live with a live key. Native apps show the Autumn plan and balance and tell web subscribers their billing is managed on the website. Native store purchases and restore require a store integration that syncs into Autumn.

Removing `payments` hides pricing and disables the app’s billing endpoints. Existing subscriptions continue in the billing provider. Manage renewals and cancellations there before removing the app’s customer portal.

In Autumn, create a consumable metered feature named `disposabl_credits`, a USD 5 monthly plan `disposabl_monthly` with 750 credits resetting each month, and a prepaid add-on `disposabl_topup` priced at USD 5 per 500 credits. The [billing action](packages/backend/convex/billing/index.ts) checks the configured offer before sending a signed-in user to checkout.
