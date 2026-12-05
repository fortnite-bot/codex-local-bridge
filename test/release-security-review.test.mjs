import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReleaseSecurity } from '../scripts/check-release-security.mjs';

const repository = 'synthetic-owner/synthetic-project',
  sourceSha = 'a'.repeat(40),
  headSha = 'b'.repeat(40),
  treeSha = 'c'.repeat(40);
function aggregate(overrides = {}) {
  return {
    id: 102,
    name: 'CodeQL',
    head_sha: sourceSha,
    status: 'completed',
    conclusion: 'success',
    app: { id: 57789, slug: 'github-advanced-security', owner: { login: 'github' } },
    ...overrides
  };
}
function merged(number = 17) {
  return {
    number,
    state: 'closed',
    merged_at: '2026-12-05T12:00:00Z',
    merge_commit_sha: sourceSha,
    head: { sha: headSha, repo: { full_name: repository } },
    base: { ref: 'main', repo: { full_name: repository } }
  };
}
function api({
  sourceChecks = [aggregate()],
  headChecks = [aggregate({ head_sha: headSha })],
  pulls = [merged()],
  headTree = treeSha,
  sourceTotal
} = {}) {
  const requests = [];
  return {
    requests,
    fetchJson: async (path) => {
      requests.push(path);
      const parsed = new URL(path, 'https://api.github.com/'),
        route = parsed.pathname;
      if (route === `/repos/${repository}`)
        return { full_name: repository, default_branch: 'main' };
      if (route === `/repos/${repository}/commits/${sourceSha}`)
        return { sha: sourceSha, commit: { tree: { sha: treeSha } } };
      if (route === `/repos/${repository}/commits/${headSha}`)
        return { sha: headSha, commit: { tree: { sha: headTree } } };
      if (route === `/repos/${repository}/commits/${sourceSha}/check-runs`)
        return {
          total_count: sourceTotal ?? sourceChecks.length,
          check_runs: parsed.searchParams.get('page') === '2' ? [] : sourceChecks
        };
      if (route === `/repos/${repository}/commits/${headSha}/check-runs`)
        return { total_count: headChecks.length, check_runs: headChecks };
      if (route === `/repos/${repository}/commits/${sourceSha}/pulls`) return pulls;
      throw Error('Unexpected review fixture API route ' + route);
    }
  };
}
const check = (fixture) =>
  checkReleaseSecurity({ repository, sourceSha, fetchJson: fixture.fetchJson });

test('direct exact-head aggregate approval requires no merged-PR fallback', async () => {
  const f = api();
  await check(f);
  assert.equal(
    f.requests.some((path) => path.includes('/pulls')),
    false
  );
});
test('a newer exact-head failed or unfinished aggregate defeats older success and forbids fallback', async () => {
  for (const latest of [{ conclusion: 'failure' }, { status: 'in_progress', conclusion: null }]) {
    const f = api({ sourceChecks: [aggregate({ id: 101 }), aggregate({ id: 103, ...latest })] });
    await assert.rejects(check(f));
    assert.equal(
      f.requests.some((path) => path.includes('/pulls')),
      false
    );
  }
});
test('app spoofing cannot provide a release aggregate approval', async () => {
  for (const app of [
    { id: 57789, slug: 'github-advanced-security', owner: { login: 'imposter' } },
    { id: 57790, slug: 'github-advanced-security', owner: { login: 'github' } },
    { id: 57789, slug: 'imposter', owner: { login: 'github' } }
  ])
    await assert.rejects(check(api({ sourceChecks: [aggregate({ app })], pulls: [] })));
});
test('a trusted check for a different source commit is not an approval for this release', async () => {
  await assert.rejects(check(api({ sourceChecks: [aggregate({ head_sha: headSha })], pulls: [] })));
});
test('merge-only fallback requires the exact reviewed tree and a unique associated merged PR', async () => {
  await check(api({ sourceChecks: [] }));
  await assert.rejects(check(api({ sourceChecks: [], headTree: 'd'.repeat(40) })));
  await assert.rejects(check(api({ sourceChecks: [], pulls: [merged(17), merged(18)] })));
  await assert.rejects(
    check(api({ sourceChecks: [], pulls: [{ ...merged(), merge_commit_sha: 'e'.repeat(40) }] }))
  );
});
test('an incomplete check-run response cannot hide a later failing aggregate', async () => {
  await assert.rejects(check(api({ sourceChecks: [aggregate()], sourceTotal: 101 })));
});

test('changing pagination cannot omit a newly inserted failed aggregate while duplicating ordinary boundary rows', async () => {
  for (const firstTotal of [200, 201]) {
    const f = api(),
      fallback = f.fetchJson;
    const ordinary = (id) => ({
      id,
      name: 'Unrelated check',
      head_sha: sourceSha,
      status: 'completed',
      conclusion: 'success',
      app: { id: 123 }
    });
    f.fetchJson = async (path) => {
      const parsed = new URL(path, 'https://api.github.com/');
      if (parsed.pathname.endsWith('/check-runs')) {
        const page = Number(parsed.searchParams.get('page'));
        if (page === 1)
          return {
            total_count: firstTotal,
            check_runs: [
              aggregate({ id: 100 }),
              ...Array.from({ length: 99 }, (_, i) => ordinary(i + 1))
            ]
          };
        if (page === 2)
          return {
            total_count: 201,
            check_runs: [ordinary(99), ...Array.from({ length: 99 }, (_, i) => ordinary(i + 101))]
          };
        if (page === 3) return { total_count: 201, check_runs: [ordinary(200)] };
      }
      return fallback(path);
    };
    await assert.rejects(check(f));
  }
});

test('an identically reviewed tree merged into a nondefault branch cannot substitute for release security evidence', async () => {
  const pr = merged();
  pr.base.ref = 'preview';
  await assert.rejects(check(api({ sourceChecks: [], pulls: [pr] })));
});
