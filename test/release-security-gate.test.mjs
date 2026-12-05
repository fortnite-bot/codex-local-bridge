import test from 'node:test';
import assert from 'node:assert/strict';
import {checkReleaseSecurity} from '../scripts/check-release-security.mjs';

const repository = 'example/phone-control';
const sourceSha = 'a'.repeat(40), headSha = 'b'.repeat(40), tree = 'c'.repeat(40);
function check(overrides = {}) {
  return {id: 10, name: 'CodeQL', head_sha: sourceSha, status: 'completed', conclusion: 'success',
    app: {id: 57789, slug: 'github-advanced-security', owner: {login: 'github'}}, ...overrides};
}
function fixture({sourceChecks = [check()], headChecks = [check({head_sha: headSha})],
  pulls, headTree = tree, sourceIdentity = sourceSha,
  repoMetadata = {full_name: repository, default_branch: 'main'}} = {}) {
  const calls = [];
  const fetchJson = async path => {
    calls.push(path);
    if (path === `repos/${repository}`) return repoMetadata;
    const root = `repos/${repository}/commits/`;
    if (path === root + sourceSha) return {sha: sourceIdentity, commit: {tree: {sha: tree}}};
    if (path === root + headSha) return {sha: headSha, commit: {tree: {sha: headTree}}};
    if (path === root + sourceSha + '/pulls?per_page=100') return pulls ?? [{number: 7,
      merged_at: '2026-12-05T00:00:00Z', merge_commit_sha: sourceSha,
      head: {sha: headSha}, base: {ref: 'main', repo: {full_name: repository}}}];
    for (const [sha, checks] of [[sourceSha, sourceChecks], [headSha, headChecks]]) {
      if (path.startsWith(root + sha + '/check-runs?')) {
        const page = Number(new URL('https://api.invalid/' + path).searchParams.get('page'));
        return {total_count: checks.length, check_runs: checks.slice((page - 1) * 100, page * 100)};
      }
    }
    throw new Error('Unexpected API request');
  };
  return {calls, run: () => checkReleaseSecurity({repository, sourceSha, fetchJson})};
}

test('exact source trusted aggregate success requires no PR fallback', async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), {sourceSha, evidenceSha: sourceSha, checkRunId: 10});
  assert.equal(f.calls.length, 2);
});

for (const state of [
  {name: 'analysis workflow alone', sourceChecks: [check({name: 'Analyze (javascript-typescript)'})], headChecks: []},
  {name: 'foreign app', sourceChecks: [check({app: {id: 1, slug: 'github-advanced-security', owner: {login: 'github'}}})], headChecks: []},
  {name: 'spoofed slug', sourceChecks: [check({app: {id: 57789, slug: 'foreign', owner: {login: 'github'}}})], headChecks: []},
  {name: 'spoofed owner', sourceChecks: [check({app: {id: 57789, slug: 'github-advanced-security', owner: {login: 'foreign'}}})], headChecks: []},
  {name: 'wrong source identity', sourceIdentity: headSha},
  {name: 'wrong check SHA', sourceChecks: [check({head_sha: headSha})]},
  {name: 'missing aggregates', sourceChecks: [], headChecks: []},
  {name: 'changed PR tree', sourceChecks: [], headTree: 'd'.repeat(40)},
  {name: 'missing merged PR', sourceChecks: [], pulls: []},
]) test(`publication refuses ${state.name}`, async () => {
  await assert.rejects(fixture(state).run());
});

for (const latest of [check({id: 11, conclusion: 'failure'}), check({id: 11, status: 'in_progress', conclusion: null}),
  check({id: 11, conclusion: 'neutral'}), check({id: 11, conclusion: 'cancelled'})]) {
  test(`newest aggregate ${latest.status}/${latest.conclusion} blocks despite old success and green PR`, async () => {
    const f = fixture({sourceChecks: [latest, check()]});
    await assert.rejects(f.run());
    assert.equal(f.calls.some(path => path.includes('/pulls')), false);
  });
}

test('newest trusted success supersedes an older failure regardless of response order', async () => {
  const f = fixture({sourceChecks: [check({id: 11}), check({id: 9, conclusion: 'failure'})]});
  assert.equal((await f.run()).checkRunId, 11);
});

test('merged PR fallback proves exact head tree and reports evidence SHA', async () => {
  assert.deepEqual(await fixture({sourceChecks: []}).run(),
    {sourceSha, evidenceSha: headSha, pullRequest: 7, checkRunId: 10});
});

test('ambiguous merged PR association is refused', async () => {
  const pr = {number: 7, merged_at: '2026-12-05', merge_commit_sha: sourceSha,
    head: {sha: headSha}, base: {ref: 'main', repo: {full_name: repository}}};
  await assert.rejects(fixture({sourceChecks: [], pulls: [pr, {...pr, number: 8}]}).run());
});

test('foreign repository merged PR is refused', async () => {
  await assert.rejects(fixture({sourceChecks: [], pulls: [{number: 7, merged_at: '2026-12-05',
    merge_commit_sha: sourceSha, head: {sha: headSha}, base: {ref: 'main', repo: {full_name: 'foreign/repo'}}}]}).run());
});

test('equal-tree PR merged into a nondefault branch cannot authorize publication', async () => {
  await assert.rejects(fixture({sourceChecks: [], pulls: [{number: 7, merged_at: '2026-12-05',
    merge_commit_sha: sourceSha, head: {sha: headSha},
    base: {ref: 'staging', repo: {full_name: repository}}}]}).run());
});

test('fallback refuses missing, empty, or foreign default-branch metadata', async () => {
  for (const repoMetadata of [null, {}, {full_name: repository, default_branch: ''},
    {full_name: repository, default_branch: ' '}, {full_name: 'foreign/repo', default_branch: 'main'}]) {
    await assert.rejects(fixture({sourceChecks: [], repoMetadata}).run());
  }
});

test('a later page failure cannot hide behind first-page success', async () => {
  const checks = [check(), ...Array.from({length: 99}, (_, i) => check({id: 100 + i, name: 'Other'})),
    check({id: 300, conclusion: 'failure'})];
  const f = fixture({sourceChecks: checks});
  await assert.rejects(f.run());
  assert.ok(f.calls.some(path => path.endsWith('page=2')));
});

test('truncated, changing, or oversized check inventories fail closed', async () => {
  for (const inventory of [{total_count: 101, check_runs: []}, {total_count: 501, check_runs: []},
    {total_count: 0, check_runs: [check()]}, {total_count: 1, check_runs: null}]) {
    await assert.rejects(checkReleaseSecurity({repository, sourceSha, fetchJson: async path =>
      path.endsWith(sourceSha) ? {sha: sourceSha, commit: {tree: {sha: tree}}} : inventory}));
  }
});

test('repository and full source SHA are validated before invoking GitHub', async () => {
  for (const values of [{repository: '../foreign', sourceSha}, {repository, sourceSha: 'main'},
    {repository, sourceSha: sourceSha.toUpperCase()}, {repository: 'owner/repo?x', sourceSha}]) {
    await assert.rejects(checkReleaseSecurity({...values, fetchJson: () => assert.fail('API must not run')}));
  }
});
