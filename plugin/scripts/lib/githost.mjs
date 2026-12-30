import { spawnSync } from 'node:child_process';

// owner/repo (GitHub) or group/sub/repo (GitLab) from any common remote form.
export function parseRemote(url) {
  const s = String(url).trim();
  let m = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(s);
  if (!m) m = /^(?:[^@\s]+@)?([^:\s/]+):(?!\/)(.+?)(?:\.git)?\/?$/.exec(s);
  if (!m || !m[2].includes('/')) return null;
  return { hostname: m[1].toLowerCase(), repo: m[2] };
}

// Is this hostname known to a logged-in CLI? (gh for GitHub Enterprise, glab for self-hosted GitLab)
function cliKnows(cli, hostname) {
  const r = spawnSync(cli, ['auth', 'status', '--hostname', hostname], { encoding: 'utf8', shell: false });
  return r.status === 0;
}

export function detectHost(remoteUrl, { probe = cliKnows } = {}) {
  const parsed = parseRemote(remoteUrl);
  if (!parsed) return { host: 'unknown', reason: 'cannot parse remote' };
  const { hostname, repo } = parsed;
  if (hostname === 'github.com') return { host: 'github', hostname, repo, detectedBy: 'hostname' };
  if (hostname === 'gitlab.com') return { host: 'gitlab', hostname, repo, detectedBy: 'hostname' };
  if (probe('glab', hostname)) return { host: 'gitlab', hostname, repo, detectedBy: 'glab auth' };
  if (probe('gh', hostname)) return { host: 'github', hostname, repo, detectedBy: 'gh auth' };
  return { host: 'unknown', hostname, repo, reason: 'self-hosted name not known to gh/glab; ask the owner' };
}

export function parseTicketRef(ref) {
  const s = String(ref).trim();
  const url = /\/(?:-\/)?issues\/(\d+)/.exec(s);
  if (url) return url[1];
  const n = /^#?(\d+)$/.exec(s);
  return n ? n[1] : null;
}

const failure = (cmd, r) => (r.error?.code === 'ENOENT'
  ? `${cmd} is not installed (install it and log in once: ${cmd} auth login)`
  : (r.stderr || r.error?.message || `${cmd} failed`).trim());

const defaultRun = (cmd, args, env) => spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 24 });

function githubMarkdown(j) {
  const lines = [`# ${j.title}`, '', `Source: ${j.url}`];
  if (j.labels?.length) lines.push(`Labels: ${j.labels.map((l) => l.name).join(', ')}`);
  lines.push('', '## Description', '', j.body || '(empty)', '', '## Comments', '');
  for (const c of j.comments ?? []) lines.push(`- ${c.author?.login ?? 'unknown'}: ${c.body}`);
  if (!j.comments?.length) lines.push('(none)');
  return lines.join('\n');
}

// Fetches a ticket with the owner's own logged-in CLI. Never stores tokens.
// open / closed from the tracker's word for it; anything else is unknown.
const ticketState = (s) => (/^(open|opened)$/i.test(s ?? '') ? 'open' : /^closed$/i.test(s ?? '') ? 'closed' : null);

export function fetchTicket(hostInfo, ref, { run = defaultRun } = {}) {
  const id = parseTicketRef(ref);
  if (!id) return { ok: false, reason: `ticket reference "${ref}" is not an issue number or issue URL` };
  if (hostInfo.host === 'github') {
    const env = hostInfo.hostname && hostInfo.hostname !== 'github.com' ? { GH_HOST: hostInfo.hostname } : {};
    const r = run('gh', ['issue', 'view', id, '--repo', hostInfo.repo, '--json', 'title,body,labels,comments,url,state'], env);
    if (r.status !== 0) return { ok: false, reason: failure('gh', r) };
    const j = JSON.parse(r.stdout);
    return { ok: true, id, markdown: githubMarkdown(j), state: ticketState(j.state) };
  }
  if (hostInfo.host === 'gitlab') {
    const env = hostInfo.hostname ? { GITLAB_HOST: hostInfo.hostname } : {};
    const r = run('glab', ['issue', 'view', id, '--comments', '--repo', hostInfo.repo], env);
    if (r.status !== 0) return { ok: false, reason: failure('glab', r) };
    const url = `https://${hostInfo.hostname ?? 'gitlab.com'}/${hostInfo.repo}/-/issues/${id}`;
    return { ok: true, id, markdown: `Source: ${url}\n\n${r.stdout.trim()}`, state: ticketState(/^state:\s*(\w+)/mi.exec(r.stdout)?.[1]) };
  }
  return { ok: false, reason: 'unknown ticket host: ask the owner to paste the ticket' };
}

// Somebody may be on this ticket already: an open merge request that refers to it, or an assignee who is
// not the owner. Read only, and warnings only: a tracker that cannot be asked says nothing.
export function takenBy(hostInfo, id, { run = defaultRun } = {}) {
  const hub = hostInfo.host === 'github';
  if (!hub && hostInfo.host !== 'gitlab') return [];
  const cli = hub ? 'gh' : 'glab';
  const env = hostInfo.hostname ? (hub ? (hostInfo.hostname === 'github.com' ? {} : { GH_HOST: hostInfo.hostname }) : { GITLAB_HOST: hostInfo.hostname }) : {};
  const get = (path) => {
    const r = run(cli, ['api', path], env);
    if (r.status !== 0) return null;
    try { return JSON.parse(r.stdout); } catch { return null; }
  };
  const issue = hub ? `repos/${hostInfo.repo}/issues/${id}` : `projects/${encodeURIComponent(hostInfo.repo)}/issues/${id}`;
  const linked = get(hub ? `${issue}/timeline?per_page=100` : `${issue}/related_merge_requests`);
  const open = [].concat(linked ?? []).flatMap((x) => {
    const mr = hub ? (x?.event === 'cross-referenced' && x.source?.issue?.pull_request ? x.source.issue : null) : x;
    const n = Number(hub ? mr?.number : mr?.iid);
    return n && /^open(ed)?$/i.test(mr.state ?? '') ? [n] : [];
  });
  const out = [...new Set(open)].map((n) => `open ${hub ? 'pull request #' : 'merge request !'}${n} refers to this ticket`);
  // A user name comes from the tracker: only its name characters are printed.
  const name = (u) => String((hub ? u?.login : u?.username) ?? '').replace(/[^\w.-]/g, '').slice(0, 40);
  const others = [].concat(get(issue)?.assignees ?? []).map(name).filter(Boolean);
  const me = others.length ? name(get('user')) : '';
  if (me && !others.includes(me)) out.push(`assigned to ${others.join(', ')}, not to you`);
  return out;
}
