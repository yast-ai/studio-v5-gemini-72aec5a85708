import { createHttp } from "@disposabl-kit/server/http.ts";
import { publicOrigin } from "./studio/workspace";
import { api, components } from "./_generated/api";
import { httpAction } from "./_generated/server";

const textHeaders = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=300",
};

const robots = httpAction(async () => {
  const origin = publicOrigin();
  const body = `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(body, { status: 200, headers: textHeaders });
});

const sitemap = httpAction(async () => {
  const origin = publicOrigin();
  const urls = ["/", "/pricing", "/developers"];
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(path => `  <url><loc>${origin}${path}</loc></url>`),
    "</urlset>\n",
  ].join("\n");
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
});

const llms = httpAction(async () => {
  const origin = publicOrigin();
  const body = [
    "# Disposabl Studio",
    "",
    "Turn any plain-English idea into a real working app you can share immediately.",
    "",
    "## Live Routes",
    `- ${origin}/ — Create a working interactive app from one plain sentence`,
    `- ${origin}/apps — Manage your private apps and live guest responses`,
    `- ${origin}/pricing — Simple monthly plans (Lite $5/mo, Factory $99/mo)`,
    `- ${origin}/developers — API, CLI, TypeScript SDK, and agent plugin documentation`,
    `- ${origin}/c/{slug} — Immutable public share view for a published app`,
    "",
    "## Capabilities",
    "- Converts plain sentences into interactive booking, sign-up, poll, menu, schedule, tracker, checklist, and directory apps.",
    "- Atomic server-side capacity checks prevent overbooking even under concurrent guest requests.",
    "- Immutable share snapshots preserve published links when the creator edits their draft.",
    "- Per-workspace isolation ensures private drafts and host notes stay strictly private.",
    "",
    "## Plans",
    "- Lite ($5/mo): Up to 10 live apps with instant sharing.",
    "- Factory ($99/mo): Unlimited live apps with always-on autonomous updates across all 12 platforms.",
    "",
  ].join("\n");
  return new Response(body, { status: 200, headers: textHeaders });
});

const publicShareApi = httpAction(async (ctx, request) => {
  const slug = new URL(request.url).searchParams.get("slug")?.trim() ?? "";
  if (!slug) {
    return new Response(JSON.stringify({ error: "NOT_FOUND" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const data = await ctx.runQuery(api.studio.shares.getShareBySlug, { slug });
  if (!data) {
    return new Response(JSON.stringify({ error: "NOT_FOUND" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
});

const sharePage = httpAction(async (ctx, request) => {
  const pathname = new URL(request.url).pathname;
  const slug = decodeURIComponent(pathname.slice("/c/".length).split("/")[0] ?? "").trim();
  const share = slug ? await ctx.runQuery(api.studio.shares.getShareBySlug, { slug }) : null;
  const status = share ? 200 : 404;

  const asset = await ctx.runQuery(components.staticHosting.lib.resolveAssetForHttp, {
    path: "/index.html",
    spaFallback: true,
  });
  if (!asset?.storageUrl) {
    return new Response(share ? share.spec.title : "App link not found", {
      status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const file = await fetch(asset.storageUrl);
  if (!file.ok) {
    return new Response(share ? share.spec.title : "App link not found", {
      status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const html = await file.text();
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
});

const http = createHttp(undefined, undefined, router => {
  router.route({ path: "/robots.txt", method: "GET", handler: robots });
  router.route({ path: "/sitemap.xml", method: "GET", handler: sitemap });
  router.route({ path: "/llms.txt", method: "GET", handler: llms });
  router.route({ path: "/api/public/share", method: "GET", handler: publicShareApi });
  router.route({ pathPrefix: "/c/", method: "GET", handler: sharePage });
});

export default http;
