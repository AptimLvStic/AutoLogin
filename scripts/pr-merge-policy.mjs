import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const repository = '/repos/AptimLvStic/AutoLogin';
const repositoryId = 1450272281;
const ownerId = 66471327;

export function evaluatePullRequest(pull, reviews) {
  const validSource = pull.base.repo.id === repositoryId && (
    (pull.base.ref === 'dev' && /^feature\/.+$/.test(pull.head.ref)) ||
    (pull.base.ref === 'main' && pull.head.ref === 'dev' && pull.head.repo?.id === repositoryId)
  );
  if (!validSource) return 'The source branch is not allowed for this target.';
  if (pull.user.id === ownerId && pull.head.repo?.id === repositoryId) return null;

  const latestDecision = reviews.findLast((review) =>
    review.user?.id === ownerId &&
    ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)
  );
  if (latestDecision?.state === 'APPROVED' && latestDecision.commit_id === pull.head.sha) return null;
  return 'AptimLvStic must approve the current PR head in GitHub.';
}

async function request(path, token, payload, method = payload ? 'POST' : 'GET') {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`);
  return response.json();
}

async function* paginate(path, token) {
  for (let page = 1; ; page += 1) {
    const items = await request(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token);
    yield* items;
    if (items.length < 100) return;
  }
}

async function reconcile(pullNumber, token, appId) {
  const pullPath = `${repository}/pulls/${pullNumber}`;
  const pull = await request(pullPath, token);
  if (pull.state !== 'open' || !['dev', 'main'].includes(pull.base.ref)) return;
  if (pull.mergeable !== true || !pull.merge_commit_sha || pull.merge_commit_sha === pull.head.sha) return;

  const reviews = [];
  for await (const review of paginate(`${pullPath}/reviews`, token)) reviews.push(review);
  const failure = evaluatePullRequest(pull, reviews);
  const current = await request(pullPath, token);
  if (current.state !== 'open' || current.mergeable !== true ||
      current.head.sha !== pull.head.sha || current.base.ref !== pull.base.ref ||
      current.head.ref !== pull.head.ref || current.merge_commit_sha !== pull.merge_commit_sha) return;

  const name = `Trusted PR policy for ${pull.base.ref}`;
  const externalId = `${pullNumber}:${pull.head.sha}:${pull.base.ref}`;
  const query = new URLSearchParams({ check_name: name, app_id: appId, filter: 'latest' });
  const { check_runs: runs } = await request(
    `${repository}/commits/${pull.merge_commit_sha}/check-runs?${query}`, token
  );
  const run = runs.find((entry) => entry.external_id === externalId);
  const conclusion = failure ? 'failure' : 'success';
  if (run?.conclusion === conclusion) return;
  const result = {
    status: 'completed',
    conclusion,
    output: {
      title: failure ? 'Merge policy blocked' : 'Merge policy passed',
      summary: failure ?? 'The PR source and approval meet the repository policy.'
    }
  };
  if (run) {
    await request(`${repository}/check-runs/${run.id}`, token, result, 'PATCH');
  } else {
    await request(`${repository}/check-runs`, token, {
      ...result,
      name,
      head_sha: pull.merge_commit_sha,
      external_id: externalId
    });
  }
}

async function main() {
  const { PR_POLICY_APP_ID: appId, PR_POLICY_INSTALLATION_ID: installationId,
    PR_POLICY_KEY_PATH: keyPath } = process.env;
  if (!/^\d+$/.test(appId ?? '') || !/^\d+$/.test(installationId ?? '') || !keyPath) {
    throw new Error('Set PR_POLICY_APP_ID, PR_POLICY_INSTALLATION_ID and PR_POLICY_KEY_PATH.');
  }
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: appId })}`;
  const privateKey = await readFile(keyPath);
  const signature = createSign('RSA-SHA256').update(claims).sign(privateKey, 'base64url');
  const { token } = await request(`/app/installations/${installationId}/access_tokens`,
    `${claims}.${signature}`, { repository_ids: [repositoryId] });
  for await (const pull of paginate(`${repository}/pulls?state=open`, token)) {
    try {
      await reconcile(pull.number, token, appId);
    } catch (error) {
      console.error(`PR #${pull.number}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
