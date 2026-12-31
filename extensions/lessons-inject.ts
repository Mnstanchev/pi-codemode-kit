// lessons-inject — Task U (2026-12-30, deep scan 5): make gate-verified lessons
// reach the agent prompt. Before this, lessons.jsonl was write-only: a lesson
// could pass the gate and still never change behaviour. Injected as in-prompt
// prose with its applicability condition (the family), versioned and small.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const MAX_LESSONS = 20;
const MAX_CHARS = 4000; // whole block; over either cap the oldest lessons are dropped
const HEADER = "## Proven lessons (gate-verified; apply when the family/situation matches)";
const DEFAULT_FILE = join(homedir(), ".pi", "agent", "lessons.jsonl");

type Lesson = {
  family?: unknown;
  text?: unknown;
  p?: unknown;
  verdict?: { p?: unknown };
  created?: unknown;
  review_by?: unknown;
  status?: unknown;
};

function todayISO(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function buildBlock(file: string, today = todayISO()): string {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return ""; // missing store -> inject nothing
  }
  const lessons: { family: string; text: string; p: unknown; created: string }[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let r: Lesson;
    try {
      r = JSON.parse(line) as Lesson;
    } catch {
      continue; // skip malformed line
    }
    if (r.status !== "active") continue; // retired / unknown status excluded
    const reviewBy = typeof r.review_by === "string" ? r.review_by.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewBy) || reviewBy < today) continue; // expired or undated
    const p = r.p ?? r.verdict?.p;
    if (typeof r.family !== "string" || typeof r.text !== "string" || p === undefined) continue;
    lessons.push({
      family: r.family.trim(),
      text: r.text.replace(/\s+/g, " ").trim(),
      p,
      created: typeof r.created === "string" ? r.created : "",
    });
  }
  if (lessons.length === 0) return "";
  // File order is chronological (lessons are appended); sort then take the newest.
  lessons.sort((a, b) => a.created.localeCompare(b.created));
  const lines = lessons.slice(-MAX_LESSONS).map((l) => `- [${l.family}] ${l.text} (p=${l.p})`);
  let used = HEADER.length;
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    if (used + 1 + lines[i].length > MAX_CHARS) break; // oldest dropped first
    kept.unshift(lines[i]);
    used += 1 + lines[i].length;
  }
  if (kept.length === 0) return "";
  return `${HEADER}\n${kept.join("\n")}`;
}

export default function lessonsInject(pi: ExtensionAPI): void {
  pi.on("before_agent_start", async (event) => {
    const block = buildBlock(process.env.LESSONS_FILE || DEFAULT_FILE);
    if (!block) return;
    // Mutate sections, never return systemPrompt: a returned prompt replaces the
    // whole prompt for the run and drops blocks other handlers append (verified:
    // ponytail + codemode tail vanished). Sections are diffed and cached by Pi.
    event.systemPromptOptions.sections.proven_lessons = block;
  });
}
