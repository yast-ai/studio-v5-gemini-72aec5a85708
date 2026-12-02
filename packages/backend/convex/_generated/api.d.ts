/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as app from "../app.js";
import type * as auth from "../auth.js";
import type * as billing_index from "../billing/index.js";
import type * as http from "../http.js";
import type * as lib_requireUserId from "../lib/requireUserId.js";
import type * as mcp from "../mcp.js";
import type * as studio_creations from "../studio/creations.js";
import type * as studio_parser from "../studio/parser.js";
import type * as studio_shares from "../studio/shares.js";
import type * as studio_validators from "../studio/validators.js";
import type * as studio_workspace from "../studio/workspace.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  app: typeof app;
  auth: typeof auth;
  "billing/index": typeof billing_index;
  http: typeof http;
  "lib/requireUserId": typeof lib_requireUserId;
  mcp: typeof mcp;
  "studio/creations": typeof studio_creations;
  "studio/parser": typeof studio_parser;
  "studio/shares": typeof studio_shares;
  "studio/validators": typeof studio_validators;
  "studio/workspace": typeof studio_workspace;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  mcp: import("@convex-dev/mcp/_generated/component.js").ComponentApi<"mcp">;
};
