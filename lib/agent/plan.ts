import { readSlots, setSlot } from "@/lib/agent/slots";
import {
  countdownCard,
  habitCard,
  invoiceCard,
  pulseCard,
} from "@/lib/agent/templates";
import type { Step } from "@/lib/types";

export type Write = { relativePath: string; contents: string };

export type Plan = {
  steps: Step[];
  reply: string;
  writes: Write[];
  note?: { file: string; title: string; markdown: string };
  card?: { file: string; title: string; html: string };
  newAgent?: { title: string };
  terminal?: string;
  /** True when the local worker had nothing to do, so a signed-in model's answer can stand alone. */
  idle?: boolean;
};

const SLOTS: { key: string; label: string; aliases: string[] }[] = [
  { key: "hero-title", label: "hero headline", aliases: ["hero headline", "hero title", "headline"] },
  { key: "hero-dek", label: "hero subtitle", aliases: ["hero subtitle", "subtitle", "subhead", "dek"] },
  { key: "hero-cta", label: "button", aliases: ["call to action", "cta", "button label"] },
  { key: "hero-kicker", label: "kicker", aliases: ["kicker", "eyebrow"] },
  { key: "pro-price", label: "Pro price", aliases: ["pro price", "price"] },
  { key: "pro-blurb", label: "Pro description", aliases: ["pro description", "pro blurb", "pro copy"] },
  { key: "faq-a", label: "FAQ", aliases: ["faq answer", "faq"] },
  { key: "changelog-body", label: "changelog", aliases: ["changelog", "release notes"] },
  { key: "onboarding-title", label: "onboarding", aliases: ["onboarding title", "onboarding"] },
];

const TERMINAL: Record<string, string> = {
  ls: "ls",
  "list files": "ls",
  "git status": "git status",
  "git diff --stat": "git diff --stat",
  "npm test": "npm test",
  "run tests": "npm test",
  "npm run lint": "npm run lint",
};

export function planTurn(input: {
  prompt: string;
  projectName: string;
  html: string | null;
  htmlRelativePath: string | null;
}): Plan {
  const prompt = input.prompt.trim();
  const lower = prompt.toLowerCase();
  const slots = input.html ? readSlots(input.html) : {};

  const terminal = TERMINAL[lower.replace(/[.?!]$/, "")];
  if (terminal) {
    return {
      steps: [{ label: "Run in the project", detail: terminal }],
      reply: `Running \`${terminal}\` in ${input.projectName}.`,
      writes: [],
      terminal,
    };
  }

  if (/^from\s+\S+/i.test(prompt) && input.html && input.htmlRelativePath) {
    const body = prompt.replace(/^from\s+[^\n:]+:?\s*/i, "").trim();
    const line = body.split("\n").map((part) => part.trim()).find(Boolean) || "Passed work";
    const short = line.slice(0, 180);
    return {
      steps: [
        { label: "Read the handoff", detail: short.slice(0, 90) },
        { label: "Update the changelog", detail: input.htmlRelativePath },
      ],
      reply: `Logged it in the changelog: “${short}”`,
      writes: [
        {
          relativePath: input.htmlRelativePath,
          contents: setSlot(input.html, "changelog-body", short),
        },
      ],
    };
  }

  const asksToChange = /\b(change|set|make|add|swap|update|write|replace)\b/i.test(prompt);
  if (!asksToChange && input.html && /^(what|where|who|why|how|summarize|explain|show)\b/i.test(prompt)) {
    const hero = slots["hero-title"] || "an empty headline";
    const price = slots["pro-price"] || "an unset price";
    return {
      steps: [{ label: `Read ${input.projectName}`, detail: input.htmlRelativePath || "no page yet" }],
      reply: `The hero says “${hero}”. Pro is ${price}.`,
      writes: [],
    };
  }

  // "How do I add an agent?" is a question, not an order. Only a command may open windows,
  // make notes or cards, or edit the page. Questions fall through to the model, or to a hint.
  if (isHowQuestion(prompt)) return aware(input.projectName, slots, capabilities(input.projectName, Boolean(input.html)));

  if (/\b(card|tracker|dashboard|countdown|widget)\b/i.test(prompt)) {
    return cardPlan(prompt, slots);
  }

  if (/\bnote\b/i.test(prompt) && /\b(add|make|write|take|draft)\b/i.test(prompt)) {
    const title = titled(prompt) || "Canvas note";
    const file = `notes/${slug(title)}.md`;
    return {
      steps: [
        { label: "Draft the note", detail: title },
        { label: "Save it in the vault", detail: file },
      ],
      reply: `Saved “${title}” in the vault and put it on the canvas.`,
      writes: [],
      note: {
        file,
        title,
        markdown: `# ${title}\n\n${prompt}\n`,
      },
    };
  }

  if (/\b(agent|chat)\b/i.test(prompt) && /\b(add|new|start|open|make)\b/i.test(prompt)) {
    const title = titled(prompt) || "New agent";
    return {
      steps: [{ label: "Open an agent", detail: title }],
      reply: `${title} is on the canvas, aimed at ${input.projectName}.`,
      writes: [],
      newAgent: { title },
    };
  }

  const replacement = prompt.match(/replace\s+[“"]([^”"]+)[”"]\s+with\s+[“"]([^”"]+)[”"]/i);
  if (replacement && input.html && input.htmlRelativePath) {
    const from = replacement[1];
    const to = replacement[2];
    if (!input.html.includes(from)) {
      return aware(input.projectName, slots, `I could not find “${from}” on the page.`);
    }
    return {
      steps: [
        { label: "Find the old copy", detail: from },
        { label: "Write the page", detail: input.htmlRelativePath },
      ],
      reply: `Replaced “${from}” with “${to}”.`,
      writes: [
        {
          relativePath: input.htmlRelativePath,
          contents: input.html.split(from).join(escapeLoose(to)),
        },
      ],
    };
  }

  const slot = findSlot(lower);
  if (slot && input.html && input.htmlRelativePath) {
    const value = findValue(prompt, slot.key);
    if (!value) {
      return aware(
        input.projectName,
        slots,
        `Tell me the new ${slot.label} after “to”.`,
      );
    }
    let html = setSlot(input.html, slot.key, value);
    const steps: Step[] = [
      { label: `Read ${input.projectName}`, detail: input.htmlRelativePath },
      { label: `Edit the ${slot.label}`, detail: value },
    ];
    let reply = `Updated the ${slot.label} to “${value}”. The preview will refresh.`;
    if (slot.key === "pro-price" && /\bflows?\b/i.test(prompt)) {
      const blurb = "Sync, maps, and flows between the phone and the desk.";
      html = setSlot(html, "pro-blurb", blurb);
      steps.push({ label: "Mention flows", detail: blurb });
      reply = `Pro is now “${value}”, and the description mentions flows.`;
    }
    return {
      steps,
      reply,
      writes: [{ relativePath: input.htmlRelativePath, contents: html }],
    };
  }

  return aware(input.projectName, slots, capabilities(input.projectName, Boolean(input.html)));
}

function capabilities(projectName: string, hasPage: boolean): string {
  return hasPage
    ? `I can change the ${projectName} page, make a card, write a note, or start another agent.`
    : "The local worker can write a note, make a card, start another agent, or run ls, git status, or npm test in the project. Pick a signed-in account in this window's header for a model to answer.";
}

/** True for "how do I…", "what does…", "why…" and similar: asking about something, not asking for it. */
export function isHowQuestion(prompt: string): boolean {
  const text = prompt.trim().toLowerCase();
  return (
    /^(how|what|whats|what's|why|where|which|who|when)\b/.test(text) ||
    /\bhow\s+(do|does|can|could|would|should|to|did|is|are)\b/.test(text) ||
    /\b(is it possible|is there a way|any way|explain how|tell me how|show me how)\b/.test(text)
  );
}

function cardPlan(prompt: string, slots: Record<string, string>): Plan {
  const title = titled(prompt) || defaultCardTitle(prompt);
  const file = `cards/${slug(title)}.html`;
  let html: string;
  if (/\b(countdown|friday|launch)\b/i.test(prompt)) {
    html = countdownCard(title);
  } else if (/\b(invoice|bill)\b/i.test(prompt)) {
    html = invoiceCard(title);
  } else if (/\bhabit\b/i.test(prompt)) {
    html = habitCard(title);
  } else {
    html = pulseCard(title, [
      slots["hero-title"] ? `Hero: ${slots["hero-title"]}` : "No page copy yet",
      slots["pro-price"] ? `Pro: ${slots["pro-price"]}` : "Price not set",
    ]);
  }
  return {
    steps: [
      { label: "Build the card", detail: title },
      { label: "Place it on the canvas", detail: file },
    ],
    reply: `“${title}” is on the canvas. It is a file in the vault, so it is still there after a restart.`,
    writes: [],
    card: { file, title, html },
  };
}

function aware(projectName: string, slots: Record<string, string>, lead: string): Plan {
  const hero = slots["hero-title"];
  const extra = hero ? ` The hero currently says “${hero}”.` : "";
  return {
    steps: [{ label: `Look at ${projectName}`, detail: "No file edit" }],
    reply: `${lead}${extra}`,
    writes: [],
    idle: true,
  };
}

function findSlot(lower: string): (typeof SLOTS)[number] | null {
  const ranked = SLOTS.flatMap((slot) => slot.aliases.map((alias) => ({ slot, alias })));
  ranked.sort((a, b) => b.alias.length - a.alias.length);
  return ranked.find((item) => lower.includes(item.alias))?.slot ?? null;
}

function findValue(prompt: string, key: string): string | null {
  const quoted = prompt.match(/[“"]([^”"]+)[”"]/);
  if (quoted) return quoted[1].trim();
  if (key === "pro-price") {
    const money = prompt.match(/\$\d+(?:\.\d+)?(?:\s*\/?\s*(?:a\s+)?(?:month|mo|year))?/i);
    if (money) return money[0].replace(/\s+/g, " ").trim();
  }
  const assigned = prompt.match(/\b(?:to|as)\s+(.+?)(?:[.!]|$)/i);
  if (assigned) return assigned[1].trim().replace(/^["']|["']$/g, "");
  return null;
}

function titled(prompt: string): string | null {
  const called = prompt.match(/\b(?:called|named|titled)\s+[“"]?([^”".!\n]+)[”"]?/i);
  if (called) return called[1].trim();
  return null;
}

function defaultCardTitle(prompt: string): string {
  if (/\binvoice|bill\b/i.test(prompt)) return "Invoice tracker";
  if (/\bhabit\b/i.test(prompt)) return "Habit week";
  if (/\bcountdown|friday|launch\b/i.test(prompt)) return "Friday launch";
  return "Project pulse";
}

function slug(value: string): string {
  const slugText = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return slugText || "note";
}

function escapeLoose(value: string): string {
  return value.replace(/</g, "");
}
