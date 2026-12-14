// Closes duplicate pull requests and deletes their branches.
// Used by .github/workflows/close-duplicate-prs.yml.
// Set DRY_RUN=true to print the plan without changing anything.

const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const dryRun = String(process.env.DRY_RUN || 'false').toLowerCase() === 'true';
// Off by default: one comment per closed pull request also sends one
// notification per pull request.
const commentOnClose = String(process.env.COMMENT_ON_CLOSE || 'false').toLowerCase() === 'true';

// Pull requests that still need a decision. All other old bot pull requests
// are duplicates of a change that is already merged.
const KEEP = new Set([159, 189, 200, 221, 222, 255]);

// Pull requests newer than this date are not touched.
const CUTOFF = new Date('2026-06-01T00:00:00Z');

const PROTECTED_BRANCHES = new Set(['main', 'master', 'gh-pages']);

if (!repo) throw new Error('GITHUB_REPOSITORY is not set.');
if (!token) throw new Error('GITHUB_TOKEN is not set.');

const [owner, name] = repo.split('/');

async function api(path, method = 'GET', body) {
  const response = await fetch(`https://api.github.com/repos/${owner}/${name}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok && response.status !== 404) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed: ${response.status} ${text.slice(0, 200)}`);
  }
  return response.status === 204 ? null : response.json().catch(() => null);
}

async function listOpenPulls() {
  const pulls = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await api(`/pulls?state=open&per_page=100&page=${page}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    pulls.push(...batch);
    if (batch.length < 100) break;
  }
  return pulls;
}

function shouldClose(pull) {
  if (KEEP.has(pull.number)) return false;
  if (pull.head.ref.startsWith('freebuff/')) return false;
  if (PROTECTED_BRANCHES.has(pull.head.ref)) return false;
  if (new Date(pull.created_at) >= CUTOFF) return false;
  return true;
}

const COMMENT = [
  'Closing this pull request to keep the queue usable.',
  '',
  'The repository keeps one pull request per change. This one repeats work that is',
  'already in `main`, or it conflicts with later changes on the same lines.',
  'The content stays in the git history if it is needed again.',
].join('\n');

const pulls = await listOpenPulls();
const targets = pulls.filter(shouldClose);

console.log(`Open pull requests: ${pulls.length}`);
console.log(`To close: ${targets.length}`);
console.log(`Kept: ${pulls.filter((pull) => !shouldClose(pull)).map((pull) => `#${pull.number}`).join(' ')}`);

let closed = 0;
let deleted = 0;

for (const pull of targets) {
  console.log(`${dryRun ? '[dry run] ' : ''}close #${pull.number} ${pull.head.ref}`);
  if (dryRun) continue;

  try {
    if (commentOnClose) {
      await api(`/issues/${pull.number}/comments`, 'POST', { body: COMMENT });
    }
    await api(`/pulls/${pull.number}`, 'PATCH', { state: 'closed' });
    closed += 1;
  } catch (error) {
    console.error(`Could not close #${pull.number}: ${error.message}`);
    continue;
  }

  try {
    await api(`/git/refs/heads/${encodeURI(pull.head.ref)}`, 'DELETE');
    deleted += 1;
  } catch (error) {
    console.error(`Could not delete branch ${pull.head.ref}: ${error.message}`);
  }
}

console.log(`${dryRun ? 'Would close' : 'Closed'} ${dryRun ? targets.length : closed} pull requests.`);
if (!dryRun) console.log(`Deleted ${deleted} branches.`);
