---
name: disposabl-pricing-monetization
description: Clear value metrics, simple plan architecture (2 consumer / 3 pro max), money shown in exactly two places, and honest native StoreKit 2 / Play Billing and web checkout wiring.
---

# Disposabl Pricing & Monetization — Plain Prices & Honest Commerce

A good price is one number a person can repeat to a friend. Pricing should lower anxiety, not show off math.

## 1. Value Metric & Simple Packaging

Pick one value metric aligned with customer value (per seat, per active project, per hour running, or a one-time unlock):

- **Consumer products:** Free + **one** paid plan. A family or household option is a toggle inside that plan, not a third card.
- **Pro / B2B / developer products:** At most **3** tiers (e.g., Free/Starter · Pro · Team/Scale).
- **Games:** Free playable experience + **one** clear one-time unlock or optional pass. Never show upsells on the title screen.
- **Quiet numbers:** Show currency with **at most 2 decimals** (`$0.04/hr`, `$29/mo`). If compute bills per second, state that in one plain phrase (*"billed by the second; paused is free"*) — never display 6-decimal per-second rates or columns.
- Never invent ROI, hours saved, health %, DAU, or revenue figures unless computed directly from the user's own real recorded activity.

## 2. Dedicated `/pricing` Route (Keep `/` Clean)

- Create `/pricing` only for paid products. On `/`, mention pricing in at most one quiet line linking to `/pricing`.
- Follow the Calm Budget (`disposabl-taste-brand` §0): `≤ 220` words, short line items (`≤ 4` per plan) with real caps written naturally inside the items (*"Up to 3 active projects"*), one action per plan, and one optional Monthly/Annual toggle.
- Never create a separate boxed section for plan limitations or competitor comparisons unless explicitly requested.
- **Estimator restraint:** Only usage-billed developer infrastructure may include a simple estimator on `/pricing`: at most one or two clean controls (a slider or segmented choice) outputting **one plain sentence** (*"About $26 a month"*). No multi-button steppers, no sub-cards, no live ticking math.

## 3. Money Lives in Two Places (Law 5)

Money appears in exactly two places inside the app:
1. **Once, quietly, at the moment of commitment** — e.g., one muted footer line in a creation sheet (*"About $26/mo if left running"*).
2. **In a dedicated Plan / Usage view.**

Everywhere else in the app, money is omitted: no live hourly burn capsules in headers, no prices inside action button labels, no ticking spend counters, and no per-row cost columns unless that screen is the bill itself.

## 4. Honest Native & Web Commerce (P0 — Zero Fake Unlocks)

Never flip a local boolean, overwrite a backend plan tier without verified checkout, or claim purchases were synced without checking a real store receipt.

- **Native mobile & desktop IAP (`@exact/purchases`):**
  - Import `purchasesStatus`, `getDetails`, `listPurchases`, `purchase`, `restorePurchases`, `acknowledge`, `consume` from `@exact/purchases` (backed by real StoreKit 2 on Apple and Google Play Billing 9.1 on Android).
  - Gate purchase buttons on `purchasesStatus().available && canMakePayments` and render localized `displayPrice` from `getDetails()`.
  - Trigger `purchase()` only on explicit user action. Grant durable entitlements only from verified current entries in `listPurchases()`. Deliver consumables at most once per purchase token before finishing.
  - Wire **Restore Purchases** to `restorePurchases()` followed by `listPurchases()`. An empty restore shows **"No purchases to restore."** A failed restore shows **"Couldn't check purchases."** Neither changes the active tier.
- **Web billing (`POST /api/billing/web`):**
  - Support `status`, signed-in `checkout` (with supported `offer` and `requestId`), and signed-in `portal`. Follow the returned `https:` URL at top level. After returning, re-read server `status` before granting access or raising quotas. Abandoning checkout or opening a return URL directly must grant nothing.
  - Handle `401`, `503 BILLING_UNAVAILABLE`, and `mode: "off"` distinctly and truthfully.
- **Honest unavailable state:** When `purchasesStatus().available == false` (such as web preview) or billing returns `503`, show a calm truthful message (*"Purchases aren't available on this device yet"*) and leave the tier unchanged. An accurate unavailable notice is the right behavior, never a defect.
