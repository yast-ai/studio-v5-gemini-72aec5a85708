import { Autumn, AutumnError, type GetCustomerResponse, type GetPlanResponse } from "autumn-js";
import { v, type Infer } from "convex/values";
import { platform } from "../platform";
import type { Id } from "../../../backend/convex/_generated/dataModel";
import { env, internalAction } from "../../../backend/convex/_generated/server";

const plans = {
  lite: "studio_lite_monthly",
  factory: "studio_factory_monthly",
  monthly: "studio_lite_monthly",
};
const offers = {
  currency: "USD",
  liteAmount: 5,
  factoryAmount: 99,
};

function matchesPlan(plan: GetPlanResponse, expectedAmount: number) {
  if (plan.active === false || plan.autoEnable) return false;
  return !plan.addOn && plan.price?.interval === "month" && plan.price.amount === expectedAmount;
}

const operation = v.union(v.literal("status"), v.literal("checkout"), v.literal("portal"));
const offer = v.union(v.literal("lite"), v.literal("factory"), v.literal("monthly"));

export const statusResult = v.object({
  mode: v.union(v.literal("off"), v.literal("test"), v.literal("live")),
  plan: v.union(v.literal("free"), v.literal("lite"), v.literal("factory")),
  liteActive: v.boolean(),
  factoryActive: v.boolean(),
  planId: v.union(v.string(), v.null()),
  managedOnWeb: v.boolean(),
  currency: v.string(),
  liteAmount: v.number(),
  factoryAmount: v.number(),
});

const result = v.union(statusResult, v.object({ url: v.string() }));

function billingMode(secretKey?: string) {
  return secretKey?.startsWith("am_sk_test_") ? "test" : secretKey?.startsWith("am_sk_live_") ? "live" : "off";
}

export function billingAvailable() {
  return platform.payments && billingMode(env.AUTUMN_SECRET_KEY?.trim()) !== "off";
}

function billingProvider() {
  if (!platform.payments) throw new Error("Enable payments in disposabl.json");
  const secretKey = env.AUTUMN_SECRET_KEY?.trim();
  const mode = billingMode(secretKey);
  return { mode, client: mode === "off" ? null : new Autumn({ secretKey }) } as const;
}

function accountStatus(
  mode: Infer<typeof statusResult>["mode"],
  customer: Pick<GetCustomerResponse, "subscriptions" | "invoices" | "balances"> | null,
): Infer<typeof statusResult> {
  const subs = customer?.subscriptions ?? [];
  const activeFactory = subs.find(p => p.planId === plans.factory && p.status === "active");
  const activeLite = subs.find(p => p.planId === plans.lite && p.status === "active");
  const active = activeFactory ?? activeLite;
  const latestInvoice = active && customer?.invoices
    ?.filter(invoice => invoice.planIds.includes(active.planId) && invoice.createdAt >= active.startedAt)
    .sort((left, right) => right.createdAt - left.createdAt)[0];
  const plan = activeFactory ? "factory" : activeLite ? "lite" : "free";
  return {
    ...offers,
    mode,
    plan,
    liteActive: Boolean(activeLite),
    factoryActive: Boolean(activeFactory),
    planId: active?.planId ?? null,
    managedOnWeb: latestInvoice?.processorType === "stripe",
  };
}

export async function readBillingStatus(userId: Id<"users">) {
  const { client, mode } = billingProvider();
  if (!client) return accountStatus(mode, null);
  const customer = await client.customers.get({ customerId: `exact-${userId}`, expand: ["invoices"] })
    .catch(error => {
      if (error instanceof AutumnError && error.statusCode === 404) return null;
      throw new Error("Billing unavailable");
    });
  return accountStatus(mode, customer);
}

export const request = internalAction({
  args: { userId: v.union(v.id("users"), v.null()), operation, offer: v.optional(offer), requestId: v.optional(v.string()) },
  returns: result,
  handler: async (_ctx, { userId, operation, offer, requestId }): Promise<Infer<typeof result>> => {
    const { client, mode } = billingProvider();
    const customerId = userId ? `exact-${userId}` : null;
    const customer = client && customerId ? await client.customers.getOrCreate({
      customerId,
      ...(operation === "status" ? { expand: ["invoices"] } : {}),
    }) : null;
    if (operation === "status") return accountStatus(mode, customer);
    if (!client || !customerId) throw new Error("Billing unavailable");
    const returnUrl = new URL("/dashboard/billing", env.CONVEX_SITE_URL).href;

    if (operation === "portal") {
      return { url: (await client.billing.openCustomerPortal({ customerId, returnUrl })).url };
    }

    if (!offer || !requestId) throw new Error("Checkout unavailable");
    const normalized = offer === "factory" ? "factory" : "lite";
    const planId = plans[normalized];
    const expectedAmount = normalized === "factory" ? offers.factoryAmount : offers.liteAmount;
    if (!matchesPlan(await client.plans.get({ planId }), expectedAmount)) {
      throw new Error("Autumn plan differs from the configured offer");
    }
    const checkout = await client.billing.attach({
      customerId,
      planId,
      redirectMode: "always",
      enablePlan: "on_payment",
      successUrl: returnUrl,
    }, { headers: { "Idempotency-Key": `${customerId}:${normalized}:${requestId}` } });
    if (!checkout.paymentUrl) throw new Error("No checkout URL");
    return { url: checkout.paymentUrl };
  },
});
