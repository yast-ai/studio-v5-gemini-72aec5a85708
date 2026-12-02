import { toJsonSchema } from "@convex-dev/mcp";
import { asObjectValidator, v } from "convex/values";

/**
 * Extract a deterministic contract snapshot of all `platforms: true` Convex operations.
 * Strips the server-supplied `userId` field from input schemas just like `operations.ts`.
 * @param {Record<string, unknown>} definitions
 */
export function extractContract(definitions) {
  /** @type {Record<string, { kind: string, readOnly: boolean, args: unknown, returns: unknown }>} */
  const operations = {};
  for (const id of Object.keys(definitions).sort()) {
    const def = definitions[id];
    const exposed = /** @type {{ platform?: { args: any, returns: any, kind: string, readOnly?: true } }} */ (def)?.platform;
    if (!exposed) throw new Error(`${id}: use an internal builder from @disposabl-kit/server`);
    const validator = asObjectValidator(exposed.args);
    if (validator.kind !== "object") throw new Error(`${id}: platform arguments must use an object validator`);
    const { userId: _userId, ...publicArgs } = validator.fields;
    const readOnly = exposed.kind === "query" || exposed.readOnly === true;
    operations[id] = {
      kind: exposed.kind,
      readOnly,
      args: normalizeSchema(toJsonSchema(v.object(publicArgs))),
      returns: normalizeSchema(toJsonSchema(exposed.returns)),
    };
  }
  return { version: 1, operations };
}

/** @param {unknown} value @returns {unknown} */
function normalizeSchema(value) {
  if (Array.isArray(value)) return value.map(normalizeSchema);
  if (value !== null && typeof value === "object") {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const val = /** @type {Record<string, unknown>} */ (value)[key];
      if (val === undefined) continue;
      out[key] = key === "required" && Array.isArray(val) ? [...val].sort() : normalizeSchema(val);
    }
    return out;
  }
  return value;
}

/** @param {unknown} a @param {unknown} b */
function deepEqual(a, b) {
  return JSON.stringify(normalizeSchema(a)) === JSON.stringify(normalizeSchema(b));
}

/** @param {any} schema */
function unionBranches(schema) {
  if (!schema || typeof schema !== "object") return [schema];
  if (Array.isArray(schema.anyOf)) return schema.anyOf;
  if (Array.isArray(schema.oneOf)) return schema.oneOf;
  return [schema];
}

/**
 * Check whether every value accepted by `prev` is still accepted by `next` (contravariant input check).
 * @param {any} prev
 * @param {any} next
 * @param {string} opId
 * @param {string} path
 * @param {string[]} issues
 */
function checkInputCompatible(prev, next, opId, path, issues) {
  if (deepEqual(prev, next)) return;
  if (!prev || typeof prev !== "object" || !next || typeof next !== "object") {
    issues.push(`Operation "${opId}": argument ${path} schema changed incompatibly.`);
    return;
  }

  // Empty schema `{}` (e.g. v.any()) accepts everything; widening to `{}` is safe, narrowing from `{}` is breaking.
  const prevIsAny = Object.keys(prev).length === 0;
  const nextIsAny = Object.keys(next).length === 0;
  if (nextIsAny) return;
  if (prevIsAny) {
    issues.push(`Operation "${opId}": argument ${path} was narrowed from any.`);
    return;
  }

  const prevBranches = unionBranches(prev);
  const nextBranches = unionBranches(next);
  if (prevBranches.length > 1 || nextBranches.length > 1) {
    for (const prevBranch of prevBranches) {
      const supported = nextBranches.some(nextBranch => {
        /** @type {string[]} */
        const sub = [];
        checkInputCompatible(prevBranch, nextBranch, opId, path, sub);
        return sub.length === 0;
      });
      if (!supported) {
        issues.push(`Operation "${opId}": argument ${path} removed or narrowed an accepted type (${JSON.stringify(prevBranch)}).`);
      }
    }
    return;
  }

  const prevEnum = Array.isArray(prev.enum) ? prev.enum : prev.const !== undefined ? [prev.const] : null;
  const nextEnum = Array.isArray(next.enum) ? next.enum : next.const !== undefined ? [next.const] : null;
  if (prevEnum || nextEnum) {
    if (!prevEnum && nextEnum) {
      issues.push(`Operation "${opId}": argument ${path} was restricted to enum ${JSON.stringify(nextEnum)}.`);
      return;
    }
    if (prevEnum && nextEnum) {
      for (const value of prevEnum) {
        if (!nextEnum.some(candidate => deepEqual(candidate, value))) {
          issues.push(`Operation "${opId}": argument ${path} removed allowed enum value ${JSON.stringify(value)}.`);
        }
      }
      return;
    }
    // Widening an enum/const to a broader matching primitive type (e.g. "fast" -> string) is non-breaking.
    if (prevEnum && !nextEnum && next.type && prevEnum.every(value => typeof value === next.type)) {
      return;
    }
  }

  if (prev.type !== next.type) {
    issues.push(`Operation "${opId}": argument ${path} type changed from ${JSON.stringify(prev.type)} to ${JSON.stringify(next.type)}.`);
    return;
  }

  if (prev.type === "array") {
    checkInputCompatible(prev.items ?? {}, next.items ?? {}, opId, `${path}[]`, issues);
    return;
  }

  if (prev.type === "object") {
    const prevProps = prev.properties ?? {};
    const nextProps = next.properties ?? {};
    const prevReq = new Set(Array.isArray(prev.required) ? prev.required : []);
    const nextReq = new Set(Array.isArray(next.required) ? next.required : []);

    for (const field of Object.keys(prevProps).sort()) {
      const fieldPath = path === "args" ? `"${field}"` : `${path}.${field}`;
      if (!(field in nextProps)) {
        issues.push(`Operation "${opId}": removed argument ${fieldPath}.`);
        continue;
      }
      if (!prevReq.has(field) && nextReq.has(field)) {
        issues.push(`Operation "${opId}": argument ${fieldPath} became required.`);
      }
      checkInputCompatible(prevProps[field], nextProps[field], opId, fieldPath, issues);
    }

    for (const field of [...nextReq].sort()) {
      if (!(field in prevProps)) {
        const fieldPath = path === "args" ? `"${field}"` : `${path}.${field}`;
        issues.push(`Operation "${opId}": added required argument ${fieldPath}.`);
      }
    }

    if (prev.additionalProperties !== false && next.additionalProperties === false) {
      issues.push(`Operation "${opId}": argument ${path} no longer allows additional properties.`);
    } else if (
      prev.additionalProperties &&
      typeof prev.additionalProperties === "object" &&
      next.additionalProperties &&
      typeof next.additionalProperties === "object"
    ) {
      checkInputCompatible(prev.additionalProperties, next.additionalProperties, opId, `${path}.*`, issues);
    }
  }
}

/**
 * Check whether every value produced by `next` is still valid for callers expecting `prev` (covariant output check).
 * @param {any} prev
 * @param {any} next
 * @param {string} opId
 * @param {string} path
 * @param {string[]} issues
 */
function checkOutputCompatible(prev, next, opId, path, issues) {
  if (deepEqual(prev, next)) return;
  if (!prev || typeof prev !== "object" || !next || typeof next !== "object") {
    issues.push(`Operation "${opId}": return value ${path} schema changed incompatibly.`);
    return;
  }

  const prevIsAny = Object.keys(prev).length === 0;
  const nextIsAny = Object.keys(next).length === 0;
  if (prevIsAny) return;
  if (nextIsAny) {
    issues.push(`Operation "${opId}": return value ${path} widened to untyped any.`);
    return;
  }

  const prevBranches = unionBranches(prev);
  const nextBranches = unionBranches(next);
  if (prevBranches.length > 1 || nextBranches.length > 1) {
    for (const nextBranch of nextBranches) {
      const supported = prevBranches.some(prevBranch => {
        /** @type {string[]} */
        const sub = [];
        checkOutputCompatible(prevBranch, nextBranch, opId, path, sub);
        return sub.length === 0;
      });
      if (!supported) {
        issues.push(`Operation "${opId}": return value ${path} added incompatible type (${JSON.stringify(nextBranch)}).`);
      }
    }
    return;
  }

  if (prev.const !== undefined || next.const !== undefined) {
    if (!deepEqual(prev.const, next.const)) {
      issues.push(`Operation "${opId}": return value ${path} literal changed from ${JSON.stringify(prev.const)} to ${JSON.stringify(next.const)}.`);
    }
    return;
  }

  if (prev.type !== next.type) {
    issues.push(`Operation "${opId}": return value ${path} type changed from ${JSON.stringify(prev.type)} to ${JSON.stringify(next.type)}.`);
    return;
  }

  if (prev.type === "array") {
    checkOutputCompatible(prev.items ?? {}, next.items ?? {}, opId, `${path}[]`, issues);
    return;
  }

  if (prev.type === "object") {
    const prevProps = prev.properties ?? {};
    const nextProps = next.properties ?? {};
    const prevReq = new Set(Array.isArray(prev.required) ? prev.required : []);
    const nextReq = new Set(Array.isArray(next.required) ? next.required : []);

    for (const field of Object.keys(prevProps).sort()) {
      const fieldPath = path === "returns" ? `"${field}"` : `${path}.${field}`;
      if (!(field in nextProps)) {
        issues.push(`Operation "${opId}": removed return field ${fieldPath}.`);
        continue;
      }
      if (prevReq.has(field) && !nextReq.has(field)) {
        issues.push(`Operation "${opId}": return field ${fieldPath} is no longer required.`);
      }
      checkOutputCompatible(prevProps[field], nextProps[field], opId, fieldPath, issues);
    }
  }
}

/**
 * Compare a previous accepted platform contract against a candidate contract and return
 * every breaking change.
 * @param {{ operations?: Record<string, { kind: string, readOnly: boolean, args: unknown, returns: unknown }> } | null | undefined} previous
 * @param {{ operations: Record<string, { kind: string, readOnly: boolean, args: unknown, returns: unknown }> }} next
 * @returns {string[]}
 */
export function detectBreakingChanges(previous, next) {
  if (!previous?.operations) return [];
  /** @type {string[]} */
  const issues = [];
  for (const id of Object.keys(previous.operations).sort()) {
    const prevOp = previous.operations[id];
    const nextOp = next.operations[id];
    if (!nextOp) {
      issues.push(`Removed platform operation "${id}".`);
      continue;
    }
    if (prevOp.readOnly && !nextOp.readOnly) {
      issues.push(`Operation "${id}" is no longer read-only (changed from GET/read to POST/write).`);
    } else if (!prevOp.readOnly && nextOp.readOnly) {
      issues.push(`Operation "${id}" changed HTTP method from POST/write to GET/read.`);
    }
    checkInputCompatible(prevOp.args, nextOp.args, id, "args", issues);
    checkOutputCompatible(prevOp.returns, nextOp.returns, id, "returns", issues);
  }
  return issues;
}
