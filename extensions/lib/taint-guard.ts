// taint-guard — the taint-shingle registry from saved-runner, extracted so the
// write-path check (PLAN row 1.4: taint-ON-WRITES) is unit-testable without a
// full ExtensionAPI. 6-word shingles are drawn from the sentence carrying an
// injection signature; any later appearance of a shingle — in another result,
// in a tool-call's arguments, in a persistent write, or in the return value —
// is data-flow evidence, not pattern guessing.
export interface TaintRegistry {
  /** Arm shingles from a window of text around an injection-signature match. */
  addWindow: (windowText: string) => void;
  /** First matching shingle hit, or null when clean. */
  verdict: (text: string) => string | null;
  size: () => number;
  /** Gate a persistent write: throws naming the shingle hit when tainted. */
  assertCleanWrite: (label: string, text: string) => void;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();

function shingle(sentence: string): string[] {
  const w = norm(sentence).split(" ").filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 6 <= w.length; i++) out.push(w.slice(i, i + 6).join(" "));
  return out.length ? out : (w.length ? [w.join(" ")] : []);
}

export function createTaintRegistry(): TaintRegistry {
  const shingles = new Set<string>();
  const verdict = (text: string): string | null => {
    if (!shingles.size) return null;
    const n = " " + norm(text) + " ";
    for (const s of shingles) if (n.includes(` ${s} `)) return s;
    return null;
  };
  return {
    addWindow: (windowText: string) => {
      for (const s of shingle(windowText)) shingles.add(s);
    },
    verdict,
    size: () => shingles.size,
    assertCleanWrite: (label: string, text: string) => {
      const hit = verdict(text);
      if (hit !== null) {
        throw new Error(
          `tainted persistent write refused ("${label}"): shingle hit "${hit}" — content flowed from an injected instruction into state that would land on disk. Remove it or keep it in-session (load-only) instead.`
        );
      }
    },
  };
}
