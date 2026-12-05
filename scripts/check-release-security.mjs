import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isMain } from './check-files.mjs';

const run = promisify(execFile);
const shaPattern = /^[a-f0-9]{40}$/;
const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;

// Do not substitute workflow success for the security product's aggregate result.
function trustedAggregate(check) {
  return (
    check?.name === 'CodeQL' &&
    check.app?.id === 57789 &&
    check.app.slug === 'github-advanced-security' &&
    check.app.owner?.login === 'github'
  );
}

async function githubJson(endpoint) {
  const { stdout } = await run(
    'gh',
    [
      'api',
      '--method',
      'GET',
      endpoint,
      '--header',
      'Accept: application/vnd.github+json',
      '--header',
      'X-GitHub-Api-Version: 2022-11-28'
    ],
    { timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }
  );
  return JSON.parse(stdout);
}

export async function checkReleaseSecurity({ repository, sourceSha, fetchJson = githubJson }) {
  if (!repositoryPattern.test(repository ?? '') || !shaPattern.test(sourceSha ?? '')) {
    throw new Error(
      'Release security requires an explicit repository and full lowercase source SHA.'
    );
  }
  const base = `repos/${repository}`;
  async function commit(sha) {
    if (!shaPattern.test(sha ?? '')) throw new Error('Invalid security evidence commit.');
    const result = await fetchJson(`${base}/commits/${sha}`);
    if (result?.sha !== sha || !shaPattern.test(result.commit?.tree?.sha ?? '')) {
      throw new Error('Security evidence commit identity could not be verified.');
    }
    return result;
  }
  async function aggregate(sha) {
    const checks = [];
    let expectedCount;
    const seenIds = new Set();
    // Fail closed rather than accepting a truncated list or following unbounded pages.
    for (let page = 1; page <= 5; page++) {
      const result = await fetchJson(
        `${base}/commits/${sha}/check-runs?filter=all&per_page=100&page=${page}`
      );
      if (
        !Number.isSafeInteger(result?.total_count) ||
        result.total_count < 0 ||
        result.total_count > 500 ||
        !Array.isArray(result.check_runs) ||
        result.check_runs.length > 100
      ) {
        throw new Error('Security check inventory is invalid or exceeds its inspection limit.');
      }
      expectedCount ??= result.total_count;
      if (result.total_count !== expectedCount)
        throw new Error('Security check inventory changed during inspection.');
      for (const check of result.check_runs) {
        if (!Number.isSafeInteger(check?.id) || check.id <= 0 || seenIds.has(check.id)) {
          throw new Error('Security check inventory has an invalid or repeated identity.');
        }
        seenIds.add(check.id);
      }
      checks.push(...result.check_runs);
      if (checks.length >= result.total_count) {
        if (checks.length !== result.total_count)
          throw new Error('Security check inventory changed during inspection.');
        const trusted = checks.filter(trustedAggregate);
        if (trusted.some((check) => check.head_sha !== sha)) {
          throw new Error('Security aggregate belongs to a different commit.');
        }
        if (!trusted.length) return null;
        if (
          trusted.some((check) => !Number.isSafeInteger(check.id) || check.id <= 0) ||
          new Set(trusted.map((check) => check.id)).size !== trusted.length
        ) {
          throw new Error('Security aggregate identity is ambiguous.');
        }
        const latest = trusted.sort((a, b) => b.id - a.id)[0];
        if (latest.status !== 'completed' || latest.conclusion !== 'success') {
          throw new Error('The latest trusted CodeQL aggregate has not succeeded.');
        }
        return latest.id;
      }
      if (result.check_runs.length !== 100)
        throw new Error('Security check inventory is incomplete.');
    }
    throw new Error('Security check inventory exceeds its inspection limit.');
  }

  const source = await commit(sourceSha);
  const direct = await aggregate(sourceSha);
  if (direct !== null) return { sourceSha, evidenceSha: sourceSha, checkRunId: direct };

  // Default setup may analyze the PR head but not create an aggregate for its merge
  // commit. Accept that head only with a unique merged-PR and exact Git tree proof.
  const pulls = await fetchJson(`${base}/commits/${sourceSha}/pulls?per_page=100`);
  if (!Array.isArray(pulls) || pulls.length >= 100)
    throw new Error('Associated pull request evidence is incomplete.');
  const matches = pulls.filter((pr) => pr?.merged_at && pr.merge_commit_sha === sourceSha);
  if (matches.length !== 1)
    throw new Error('A unique merged pull request is required for security evidence.');
  const pr = matches[0];
  const repo = await fetchJson(base);
  if (
    repo?.full_name?.toLowerCase() !== repository.toLowerCase() ||
    typeof repo.default_branch !== 'string' ||
    !repo.default_branch.trim()
  ) {
    throw new Error('Repository default branch identity could not be verified.');
  }
  if (
    !Number.isSafeInteger(pr.number) ||
    pr.number <= 0 ||
    pr.base?.repo?.full_name?.toLowerCase() !== repository.toLowerCase() ||
    pr.base.ref !== repo.default_branch
  ) {
    throw new Error('Merged pull request repository identity could not be verified.');
  }
  const head = await commit(pr.head?.sha);
  if (head.commit.tree.sha !== source.commit.tree.sha) {
    throw new Error('The analyzed pull request tree differs from the release source.');
  }
  const checkRunId = await aggregate(head.sha);
  if (checkRunId === null)
    throw new Error('No trusted CodeQL aggregate exists for the release source tree.');
  return { sourceSha, evidenceSha: head.sha, pullRequest: pr.number, checkRunId };
}

if (isMain(import.meta.url)) {
  const [repository, sourceSha, ...extra] = process.argv.slice(2);
  try {
    if (extra.length) throw new Error('Unexpected release security arguments.');
    const result = await checkReleaseSecurity({ repository, sourceSha });
    console.log(
      `PASS CodeQL aggregate ${result.checkRunId} verifies release ${result.sourceSha} (evidence ${result.evidenceSha}).`
    );
  } catch {
    // gh stderr may contain account or repository diagnostics; never echo it.
    console.error(
      'Release security verification failed. Require the latest trusted CodeQL aggregate for the exact source tree.'
    );
    process.exitCode = 1;
  }
}
