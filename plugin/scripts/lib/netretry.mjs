// A session that ends because the connection dropped is not a failure of the work: the state file says where to go on,
// so the runner waits a little and starts a fresh session. After three cuts in a row it stops and asks the owner.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const RETRY_PAUSES_MS = [15_000, 30_000, 45_000];

const CONNECTION = /connection closed|connection (?:was )?(?:reset|lost|terminated)|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network error|API Error:?\s*(?:5\d\d|Overloaded)|overloaded_error|\b52[0-9]\b.*(?:error|server)/i;
export const isConnectionError = (text) => CONNECTION.test(String(text ?? ''));

// Did the session leave notes or results in the work folder? (a long step that needs several sessions is not stuck)
const WORK_FOLDERS = ['progress', 'qa', 'ui', 'summary'];
export function wroteWork(work, sinceMs) {
  const walk = (dir, depth) => {
    if (!existsSync(dir) || depth > 3) return false;
    for (const name of readdirSync(dir)) {
      const f = join(dir, name);
      const st = statSync(f);
      if (st.isDirectory() ? walk(f, depth + 1) : st.mtimeMs >= sinceMs) return true;
    }
    return false;
  };
  return WORK_FOLDERS.some((d) => walk(join(work, d), 0));
}
export const MAX_SOFT_STALLS = 6;
