// Deterministic plan check: every acceptance criterion has a task, every
// must-patch file is in the plan, no do-not-touch file is changed by it. Regression checks
// belong to QA's scenarios, not to the plan, so they are not required here.
export const CODE_EXT = 'tsx?|jsx?|mjs|cjs|vue|svelte|cs|cshtml|razor|sql|py|java|kt|go|rb|php|html|scss|css';
// A path with a folder (any extension), or a bare code file name.
const FILE_RE = new RegExp(`([\\w.-]+(?:/[\\w.-]+)+\\.[A-Za-z]{1,6}|\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:${CODE_EXT}))\\b`, 'g');
// Labels may be written with spaces, hyphens or underscores; briefs may also
// carry the Vietnamese labels.
export const MUST = /must[\s_-]?patch|phải vá/i;
export const FORBID = /do[\s_-]?not[\s_-]?touch|không (được )?đụng/i;
// TC7 also counts as covered by TC7a / TC7b.
export const tcPattern = (id) => new RegExp(`\\b${id}[a-z]?\\b`);

const DROPPED = /^\s*(?:[-*+]|\d+[.)])?\s*[*_`[]*(TC\d+)[*_`\]]*\s*[·:.—–-]?\s*\(\s*(?:dropped|deferred|removed|bỏ|hoãn)(?!\p{L})/gimu;
export function criteriaIds(brief) {
  const section = /##[^\n]*(acceptance criteria|tiêu chí)[^\n]*\n([\s\S]*?)(?=\n## |\s*$)/i.exec(brief)?.[2] ?? brief;
  // A criterion the owner dropped or deferred keeps its id, "TC4 · (dropped: ba-Q1)", and no check asks for it.
  const dropped = new Set([...section.matchAll(DROPPED)].map((m) => m[1]));
  return [...new Set([...section.matchAll(/\bTC\d+\b/g)].map((m) => m[0]))].filter((id) => !dropped.has(id));
}

// A table quoted in an owner's answer is not a change point.
const OWNER_ANSWERS = /^##[^\n]*Owner answers[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/im;

export function changePointFiles(brief, re) {
  const out = [];
  for (const line of brief.replace(OWNER_ANSWERS, '').split(/\r?\n/)) {
    if (!line.trim().startsWith('|') || !re.test(line)) continue;
    for (const m of line.matchAll(FILE_RE)) out.push(m[1]);
  }
  return [...new Set(out)];
}

// A plan may name a do-not-touch file to say it is left alone, or that its output is used; that is not
// a change. A declared change ("Modify: …") always counts, whatever else its line says.
const DECLARED = /^[\s>*_-]*(?:\[[ x]\]\s*)?[*_]*(?:modify|create|delete|rename|move|sửa|tạo|xoá|xóa|thêm)(?!\p{L})[^:\n]{0,40}:/iu;
const USES = /^[\s>*_-]*(?:consumes|reads?|references?|tham chiếu|đọc)(?!\p{L})[^:\n]{0,40}:/iu;
const LEAVE = /(?:do[\s_-]?not|don['’]t|never|must not)[\s_-]+(?:be[\s_-]+)?(?:touch|chang|modif|edit)\p{L}*|not (?:touched|changed|modified|edited)|unchanged|left (?:alone|as is)|không (?:được )?(?:đụng|sửa|đổi|thay đổi|chạm)|giữ nguyên/iu;
const CHANGE = /(?<!\p{L})(?:modify|change|edit|update|add|rewrite|sửa|thêm|đổi)(?!\p{L})/iu;

function positions(text, file) {
  const name = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...text.matchAll(new RegExp(file.includes('/') ? name : `\\b${name}\\b`, 'g'))].map((m) => m.index);
}

// The lines of a plan, each with whether it stands under a "do not touch" title.
function planLines(plan) {
  let underHeading = false, underLead = false;
  return plan.split(/\r?\n/).map((line) => {
    const bullet = /^\s*(?:[-*+]|\d+\.)\s/.test(line);
    if (/^#{1,6}\s/.test(line)) {
      underHeading = LEAVE.test(line);
      underLead = false;
    } else if (line.trim() && !bullet) {
      underLead = LEAVE.test(line) && /:[\s*_]*$/.test(line);
    }
    return { line, leave: underHeading || underLead };
  });
}

// Does the plan change this file, as far as its text says?
export function planChanges(plan, file) {
  return planLines(plan).some(({ line, leave }) => {
    if (!positions(line, file).length) return false;
    if (DECLARED.test(line)) return true;
    if (leave || USES.test(line)) return false;
    return line.split(/(?<=[.;!?])\s+/).some((sentence) => {
      const said = LEAVE.exec(sentence);
      return positions(sentence, file).some((at) => {
        if (!said) return true;
        // "Change A, do not touch B": only B is left alone.
        const end = said.index + said[0].length;
        return CHANGE.test(at < said.index ? sentence.slice(0, said.index) : sentence.slice(end, at));
      });
    });
  });
}

// Unit tests, lint and type checks run only in the final checks: a plan step that runs one is sent back.
const RUNS = /\b(vitest|jest|mocha|pytest|eslint|tsc|ng test|npm (?:run )?(?:test|lint|typecheck)|yarn (?:test|lint)|pnpm (?:test|lint)|dotnet test|go test|mvn test|gradle test)\b/i;
const NOT_A_RUN = /\b(do not|don't|never|not run|no need|without|skip|không (?:chạy|được)|đừng)\b/i;
export function stepsThatRunChecks(plan) {
  const out = [];
  let task = null;
  for (const line of String(plan).split(/\r?\n/)) {
    const h = line.match(/^#{2,3}\s+Task\s+(\d+)/);
    if (h) { task = h[1]; continue; }
    if (!task || !RUNS.test(line) || NOT_A_RUN.test(line)) continue;
    // only a line that tells the dev to do something: a step, a bullet or a command in a code block / backticks
    if (/^\s*(?:[-*]\s+(?:\[[ x]\]\s*)?|\d+[.)]\s+|\$\s*|>\s*)/.test(line) || /`[^`]*\b(vitest|jest|mocha|pytest|eslint|tsc|npm|yarn|pnpm|npx|dotnet|go|mvn|gradle)\b[^`]*`/i.test(line)) {
      out.push(`Task ${task}: ${line.trim().replace(/\s+/g, ' ').slice(0, 120)}`);
    }
  }
  return out;
}

export function planCheck({ brief, plan, outOfScopeCriteria = [] }) {
  const inPlan = (s) => plan.includes(s) || plan.includes(s.split('/').pop());
  const uncoveredCriteria = criteriaIds(brief).filter((id) => !outOfScopeCriteria.includes(id) && !tcPattern(id).test(plan));
  // A link gives the same file twice, by name and by path: keep the path.
  const paths = (list) => list.filter((f) => f.includes('/') || !list.some((o) => o.endsWith(`/${f}`)));
  const must = paths(changePointFiles(brief, MUST));
  const forbidden = paths(changePointFiles(brief, FORBID));
  const missingMustPatch = must.filter((f) => !inPlan(f));
  // Change points are places, not files: a file with both kinds is changed only at its must-patch lines.
  const touchesForbidden = forbidden.filter((f) => !must.includes(f) && planChanges(plan, f));
  const sharedFiles = forbidden.filter((f) => must.includes(f) && planChanges(plan, f));
  const runsChecks = stepsThatRunChecks(plan);
  const verdict = uncoveredCriteria.length || missingMustPatch.length || touchesForbidden.length || runsChecks.length ? 'revise' : 'pass';
  return { verdict, uncoveredCriteria, missingMustPatch, touchesForbidden, sharedFiles, runsChecks };
}
