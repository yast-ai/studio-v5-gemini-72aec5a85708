import type { CreationKind, CreationSpec } from "./validators";

const numberWords: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, dozen: 12,
};

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sentenceCase(text: string): string {
  const cleaned = cleanWhitespace(text).replace(/^[\s\-:–—,.!?]+|[\s\-:–—,.!?]+$/g, "");
  if (!cleaned) return "";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function extractNumber(text: string, fallback: number, min = 1, max = 500): number {
  const digitPatterns = [
    /\b(\d{1,3})\s+(?:seats?|spots?|guests?|neighbors?|neighbours?|people|persons?|tickets?|places?|slots?|chairs?|tables?|openings?|kids?|friends?|families|attendees?)\b/i,
    /\b(?:max|cap|limit|up\s+to|for|of)\s+(\d{1,3})\b/i,
    /\b(\d{1,3})\s+(?:miles?|km|kilometers?|pages?|books?|hours?|minutes?|workouts?|runs?|cups?|steps?)\b/i,
    /\b(\d{1,3})\b/,
  ];
  for (const pattern of digitPatterns) {
    const match = pattern.exec(text);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (!Number.isNaN(n) && n >= min && n <= max) return n;
    }
  }
  const lower = text.toLowerCase();
  for (const [word, value] of Object.entries(numberWords)) {
    const re = new RegExp(`\\b${word}\\b`, "i");
    if (re.test(lower) && value >= min && value <= max) return value;
  }
  return fallback;
}

function extractWhen(text: string): string {
  const patterns = [
    /\b((?:this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:morning|afternoon|evening|night|dinner|lunch|brunch|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?)/i,
    /\b((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:morning|afternoon|evening|night|dinner|lunch|brunch|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?)/i,
    /\b((?:tonight|tomorrow|this\s+weekend|this\s+week|this\s+month)(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)/i,
    /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return sentenceCase(match[1]);
  }
  return "";
}

function extractListOptions(text: string): string[] {
  const colonIdx = text.indexOf(":");
  const candidate = colonIdx >= 0 ? text.slice(colonIdx + 1) : "";
  const source = candidate.trim().length > 2 ? candidate : "";
  if (source) {
    const parts = source
      .split(/,|;|\bor\b|\band\b/i)
      .map(s => sentenceCase(s))
      .filter(s => s.length >= 2 && s.length <= 48);
    if (parts.length >= 2) return parts.slice(0, 8);
  }
  const betweenMatch = /\bbetween\s+(.+)/i.exec(text);
  if (betweenMatch) {
    const parts = betweenMatch[1]
      .split(/,|;|\bor\b|\band\b/i)
      .map(s => sentenceCase(s))
      .filter(s => s.length >= 2 && s.length <= 48);
    if (parts.length >= 2) return parts.slice(0, 8);
  }
  return [];
}

function extractTitle(prompt: string, kind: CreationKind, when: string): string {
  const beforeColon = prompt.includes(":") ? prompt.slice(0, prompt.indexOf(":")) : prompt;
  let core = cleanWhitespace(beforeColon);

  // Extract event phrase after "at", "for", "on", "to" if present
  const eventMatch = /\b(?:at|for|to)\s+(?:a|an|the|my|our)?\s*([^.,!?]{3,48})$/i.exec(core);
  if (eventMatch && (kind === "booking" || kind === "signup" || kind === "schedule" || kind === "checklist")) {
    core = eventMatch[1];
  } else {
    core = core
      .replace(/^(?:please\s+)?(?:make|build|create|let|help|allow|start|run|organize|organise|set\s+up|collect|take|track|vote\s+on|poll\s+on)\s+/i, "")
      .replace(/^(?:my|our|the|a|an)\s+/i, "")
      .replace(/^(?:\d+\s+|two\s+|three\s+|four\s+|five\s+|six\s+|seven\s+|eight\s+|nine\s+|ten\s+|twelve\s+)?(?:neighbors?|neighbours?|friends?|guests?|parents?|families|people|volunteers?|team|group|club|students?|coworkers?)\s+(?:book|reserve|rsvp|claim|pick|choose|vote|bring|order|sign\s+up|log|share|submit|add)\s+(?:seats?|spots?|tickets?|places?|slots?|dishes?|items?|orders?)?\s*(?:at|for|to|on|in)?\s*(?:a|an|the|my|our)?\s*/i, "");
  }

  core = cleanWhitespace(core).replace(/^(?:a|an|the|my|our)\s+/i, "");
  const words = core.split(/\s+/).filter(Boolean).slice(0, 6);
  const title = sentenceCase(words.join(" "));
  if (title.length >= 3) return title;
  if (when) return when;
  switch (kind) {
    case "booking": return "Seat reservations";
    case "signup": return "Group sign-up";
    case "poll": return "Quick group vote";
    case "menu": return "Group order sheet";
    case "tracker": return "Shared goal tracker";
    case "schedule": return "Open time slots";
    case "checklist": return "Shared packing list";
    case "directory": return "Favorite recommendations";
  }
}

function detectKind(prompt: string): CreationKind {
  const lower = prompt.toLowerCase();
  if (/\b(vote|poll|survey|prefer|decide\s+where|pick\s+a\s+spot|choose\s+between)\b/.test(lower)) {
    return "poll";
  }
  if (/\b(potluck|bake\s+sale|volunteer|bring\s+(?:a\s+)?dish|sign[\s-]?up\s+(?:sheet|list)|shifts?)\b/.test(lower)) {
    return "signup";
  }
  if (/\b(lesson|lessons|office\s+hours|appointment|appointments|tutoring|consult|time\s+slots?|\d+[\s-]?min(?:ute)?\s+(?:slot|session|lesson))\b/.test(lower)) {
    return "schedule";
  }
  if (/\b(coffee|pastry|pastries|bakery|menu|lunch\s+order|orders?\s+for|pre[\s-]?order|sandwiches?|drinks?\s+order)\b/.test(lower)) {
    return "menu";
  }
  if (/\b(packing\s+list|checklist|grocer(?:y|ies)|shopping\s+list|supplies\s+list|to[\s-]?do\s+list)\b/.test(lower)) {
    return "checklist";
  }
  if (/\b(track|tracker|miles|steps|pages\s+read|workouts?|reading\s+challenge|water\s+goal|log\s+our)\b/.test(lower)) {
    return "tracker";
  }
  if (/\b(recommend|recommendations|guestbook|favorite\s+local|favourite\s+local|directory|collect\s+(?:ideas|tips|favorite|favourite|memories))\b/.test(lower)) {
    return "directory";
  }
  if (/\b(book|seat|seats|reserve|reservation|rsvp|dinner|supper|brunch|lunch|party|spot|spots|ticket|tickets|workshop|class|tasting|table|seats?)\b/.test(lower)) {
    return "booking";
  }
  return "booking";
}

function defaultOptionsForKind(kind: CreationKind, prompt: string): string[] {
  const lower = prompt.toLowerCase();
  if (kind === "poll") {
    if (lower.includes("book")) return ["Elm Cafe", "Park Bench", "Public Library"];
    if (lower.includes("movie") || lower.includes("film")) return ["Classic Comedy", "Sci-Fi Pick", "Documentary"];
    if (lower.includes("dinner") || lower.includes("food") || lower.includes("eat")) return ["Tacos", "Wood-Fired Pizza", "Ramen"];
    return ["Friday evening", "Saturday afternoon", "Sunday brunch"];
  }
  if (kind === "signup") {
    if (lower.includes("bake") || lower.includes("potluck") || lower.includes("dinner") || lower.includes("food")) {
      return ["Main dish", "Fresh salad", "Warm bread", "Dessert", "Cold drinks"];
    }
    return ["Setup crew", "Welcome table", "Refreshments", "Clean-up crew"];
  }
  if (kind === "schedule") {
    if (lower.includes("morning")) return ["9:00 AM", "9:30 AM", "10:00 AM", "10:30 AM", "11:00 AM"];
    if (lower.includes("evening") || lower.includes("night")) return ["5:30 PM", "6:00 PM", "6:30 PM", "7:00 PM"];
    return ["2:00 PM", "2:30 PM", "3:00 PM", "3:30 PM", "4:00 PM"];
  }
  if (kind === "menu") {
    if (lower.includes("coffee") || lower.includes("pastry") || lower.includes("cafe")) {
      return ["Oat Latte", "Cold Brew", "Butter Croissant", "Iced Matcha", "Almond Scone"];
    }
    return ["House Special", "Garden Bowl", "Sourdough Melt", "Sparkling Lemonade"];
  }
  if (kind === "checklist") {
    if (lower.includes("camp") || lower.includes("hike") || lower.includes("yosemite")) {
      return ["Tent & stakes", "Sleeping bags", "Headlamps", "Water jugs", "Warm jackets"];
    }
    return ["Essentials", "Snacks & drinks", "First aid kit", "Chargers"];
  }
  return [];
}

function extractItemLabel(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes("ticket")) return "ticket";
  if (lower.includes("table")) return "table";
  if (lower.includes("spot")) return "spot";
  if (lower.includes("seat") || lower.includes("dinner") || lower.includes("supper") || lower.includes("brunch")) return "seat";
  return "spot";
}

function extractUnit(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes("mile")) return "miles";
  if (lower.includes("km") || lower.includes("kilometer")) return "km";
  if (lower.includes("page")) return "pages";
  if (lower.includes("book")) return "books";
  if (lower.includes("hour")) return "hours";
  if (lower.includes("cup")) return "cups";
  if (lower.includes("workout") || lower.includes("run")) return "sessions";
  return "points";
}

export function parsePromptToSpec(rawPrompt: string): CreationSpec {
  const prompt = cleanWhitespace(rawPrompt);
  const kind = detectKind(prompt);
  const when = extractWhen(prompt);
  const title = extractTitle(prompt, kind, when);
  const explicitOptions = extractListOptions(prompt);
  const options = explicitOptions.length >= 2 ? explicitOptions : defaultOptionsForKind(kind, prompt);

  if (kind === "booking") {
    const capacity = extractNumber(prompt, 8, 1, 200);
    const itemLabel = extractItemLabel(prompt);
    const actionLabel = itemLabel === "seat" ? "Save my seat" : itemLabel === "ticket" ? "Claim ticket" : "Reserve spot";
    const subtitle = when ? `${when} · ${capacity} ${itemLabel}${capacity === 1 ? "" : "s"} total` : `${capacity} ${itemLabel}${capacity === 1 ? "" : "s"} available`;
    return { kind, title, subtitle, when, capacity, itemLabel, actionLabel, options: [], unit: "", goal: 0 };
  }

  if (kind === "signup") {
    const capacity = options.length;
    const subtitle = when ? `${when} · Pick one item to bring or help with` : "Pick an open slot to claim it";
    return { kind, title, subtitle, when, capacity, itemLabel: "slot", actionLabel: "Claim slot", options, unit: "", goal: 0 };
  }

  if (kind === "poll") {
    const subtitle = when ? `${when} · Cast your vote below` : "Pick your favorite option below";
    return { kind, title, subtitle, when, capacity: 500, itemLabel: "vote", actionLabel: "Cast vote", options, unit: "", goal: 0 };
  }

  if (kind === "menu") {
    const subtitle = when ? `${when} · Pick what you'd like` : "Choose an item and add your name";
    return { kind, title, subtitle, when, capacity: 500, itemLabel: "order", actionLabel: "Place order", options, unit: "", goal: 0 };
  }

  if (kind === "schedule") {
    const capacity = options.length;
    const subtitle = when ? `${when} · Choose an open time` : "Choose an available time slot";
    return { kind, title, subtitle, when, capacity, itemLabel: "slot", actionLabel: "Book time", options, unit: "", goal: 0 };
  }

  if (kind === "tracker") {
    const unit = extractUnit(prompt);
    const goal = extractNumber(prompt, 50, 1, 10000);
    const subtitle = when ? `${when} · Goal: ${goal} ${unit}` : `Shared goal: ${goal} ${unit}`;
    return { kind, title, subtitle, when, capacity: 500, itemLabel: "entry", actionLabel: "Log progress", options: [], unit, goal };
  }

  if (kind === "checklist") {
    const subtitle = when ? `${when} · Check off items as you pack` : "Check items off or add a new one";
    return { kind, title, subtitle, when, capacity: 500, itemLabel: "item", actionLabel: "Add item", options, unit: "", goal: 0 };
  }

  const subtitle = when ? `${when} · Add your favorite pick` : "Share a recommendation with the group";
  return { kind: "directory", title, subtitle, when, capacity: 500, itemLabel: "entry", actionLabel: "Add pick", options: [], unit: "", goal: 0 };
}

export function refineSpec(current: CreationSpec, rawInstruction: string): CreationSpec {
  const instruction = cleanWhitespace(rawInstruction);
  if (!instruction) return current;
  const next: CreationSpec = { ...current, options: [...current.options] };

  // 1. Explicit title rename: "rename to ...", "call it ...", "title: ..."
  const titleMatch = /(?:rename(?:\s+it)?\s+to|call\s+it|title(?:\s+is)?[:\s]+)\s*["']?(.+?)(?:["']|\s+and\s+(?:change|make|set|update|cap|limit|move|add)|[,.;!?]|$)/i.exec(instruction);
  if (titleMatch) {
    next.title = sentenceCase(titleMatch[1]);
  }

  // 2. Capacity or goal change
  const capMatch = /(?:change|make|set|update|cap|limit|expand|increase|reduce)?\s*(?:capacity|seats?|spots?|tickets?|guests?|limit|goal|to)?\s*(?:to\s+)?(\d{1,4})\s*(seats?|spots?|tickets?|guests?|miles?|pages?|hours?|km)?/i.exec(instruction);
  if (capMatch && (current.kind === "booking" || current.kind === "tracker" || /\b(seat|spot|ticket|guest|cap|limit|goal)\b/i.test(instruction))) {
    const value = Number.parseInt(capMatch[1], 10);
    if (!Number.isNaN(value) && value >= 1 && value <= 10000) {
      if (current.kind === "tracker") {
        next.goal = value;
      } else {
        next.capacity = Math.min(value, 500);
        if (capMatch[2]) {
          const rawUnit = capMatch[2].toLowerCase().replace(/s$/, "");
          if (["seat", "spot", "ticket"].includes(rawUnit)) {
            next.itemLabel = rawUnit;
            next.actionLabel = rawUnit === "seat" ? "Save my seat" : rawUnit === "ticket" ? "Claim ticket" : "Reserve spot";
          }
        }
      }
    }
  }

  // 3. Time/date change
  const extractedWhen = extractWhen(instruction);
  if (extractedWhen) {
    next.when = extractedWhen;
  }

  // 4. Add option/item/slot
  const addMatch = /\b(?:add|include)\s+([^.,!?]{2,45})/i.exec(instruction);
  if (addMatch && ["poll", "signup", "menu", "schedule", "checklist"].includes(next.kind)) {
    const additions = addMatch[1]
      .split(/,|;|\band\b/i)
      .map(s => sentenceCase(s))
      .filter(s => s.length >= 2 && !next.options.includes(s));
    if (additions.length > 0) {
      next.options = [...next.options, ...additions].slice(0, 12);
      if (next.kind === "signup" || next.kind === "schedule") {
        next.capacity = next.options.length;
      }
    }
  }

  // 5. Refresh subtitle cleanly
  if (next.kind === "booking") {
    next.subtitle = next.when
      ? `${next.when} · ${next.capacity} ${next.itemLabel}${next.capacity === 1 ? "" : "s"} total`
      : `${next.capacity} ${next.itemLabel}${next.capacity === 1 ? "" : "s"} available`;
  } else if (next.kind === "tracker") {
    next.subtitle = next.when ? `${next.when} · Goal: ${next.goal} ${next.unit}` : `Shared goal: ${next.goal} ${next.unit}`;
  } else if (next.when && next.when !== current.when) {
    next.subtitle = `${next.when} · ${current.subtitle.split("·").pop()?.trim() ?? ""}`;
  } else if (
    next.title === current.title &&
    next.capacity === current.capacity &&
    next.goal === current.goal &&
    next.when === current.when &&
    next.options.length === current.options.length
  ) {
    // Fallback: apply instruction cleanly as updated subtitle note
    next.subtitle = sentenceCase(instruction.slice(0, 72));
  }

  return next;
}
