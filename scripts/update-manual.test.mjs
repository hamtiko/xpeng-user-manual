import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeChanges, downloadManual, parseManual, updateManual } from './update-manual.mjs';

const sourceUrl = 'https://asl.xiaopeng.com/cms/prod/zip/destination/release/data.jsonp';
const fixture = () => ({
  name: 'P7+ manual',
  pageList: [
    { id: 1, number: 'UM33', version: 'V1.0', title: 'Manual', parentId: 0, content: '', order: 0 },
    { id: 2, number: 'PG1', version: 'V1.0', title: 'Page', parentId: 1, content: '<p>Original</p>', order: 1 },
  ],
});

async function files(t) {
  const dir = await mkdtemp(join(tmpdir(), 'xpeng-manual-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const target = join(dir, 'data.json');
  const source = join(dir, 'data.jsonp');
  const original = JSON.stringify(fixture(), null, 4);
  await writeFile(target, original);
  return { dir, target, source, original };
}

test('parses JSON and the real JSONP wrapper, without evaluating JavaScript', () => {
  const data = fixture();
  assert.deepEqual(parseManual(JSON.stringify(data)), data);
  assert.deepEqual(parseManual(`\uFEFFsearch_results(${JSON.stringify(data)});\n`), data);
  assert.throws(() => parseManual(`search_results(${JSON.stringify(data)}); process.exit()`));
  assert.throws(() => parseManual('search_results({"code":401})'));
});

test('rejects empty, duplicate, orphaned, and cyclic manual trees', () => {
  const invalid = [];
  invalid.push({ name: 'Empty', pageList: [] });
  let data = fixture();
  data.pageList[1].id = 1;
  invalid.push(data);
  data = fixture();
  data.pageList[1].number = 'UM33';
  invalid.push(data);
  data = fixture();
  data.pageList[1].parentId = 999;
  invalid.push(data);
  data = fixture();
  data.pageList.push({ ...data.pageList[1], id: 3, number: 'PG2', parentId: 2 });
  data.pageList[1].parentId = 3;
  invalid.push(data);
  for (const manual of invalid) assert.throws(() => parseManual(JSON.stringify(manual)));
});

test('uses the supplied API response shape and sends credentials only to the API', async () => {
  const calls = [];
  const result = await downloadManual({
    env: { XPENG_API_HEADERS: JSON.stringify({ 'XP-Uid': 'test-user', 'XP-Authorization': 'test-secret' }) },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return calls.length === 1
        ? Response.json({ code: 200, data: { engineeringCode: 'F57', url: sourceUrl } })
        : new Response(`search_results(${JSON.stringify(fixture())})`);
    },
  });
  assert.deepEqual(result.manual, fixture());
  assert.equal(calls[0].url, 'https://xservice.xiaopeng.com/api/xdragon/tis/app/tis/getJsonp');
  assert.deepEqual(JSON.parse(calls[0].options.body), { engineeringCode: '', uid: 'test-user', manualId: '33' });
  assert.equal(calls[0].options.headers.get('XP-Authorization'), 'test-secret');
  assert.equal(calls[1].options.headers, undefined);
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[1].options.redirect, 'error');
});

test('supports unsigned discovery and rejects API-level errors and unexpected URLs', async () => {
  for (const response of [
    { code: 401, msg: 'do not log this secret' },
    { code: 200, data: {} },
    { code: 200, data: { url: 'https://other.example/data.jsonp' } },
    { code: 200, data: { url: 'http://asl.xiaopeng.com/data.jsonp' } },
  ]) {
    let calls = 0;
    await assert.rejects(downloadManual({ env: {}, fetchImpl: async (_url, options) => {
      calls++;
      assert.equal(JSON.parse(options.body).uid, '');
      return Response.json(response);
    } }), error => !error.message.includes('do not log this secret'));
    assert.equal(calls, 1);
  }
  await assert.rejects(downloadManual({ env: {}, fetchImpl: async () => new Response('', { status: 503 }) }), /HTTP 503/);
});

test('does not include header values or malformed API bodies in errors', async () => {
  await assert.rejects(downloadManual({
    env: { XPENG_API_HEADERS: JSON.stringify({ 'XP-Authorization': 'private-value\ninvalid' }) },
    fetchImpl: async () => { assert.fail('Invalid headers must fail before fetching'); },
  }), error => !error.message.includes('private-value'));
  await assert.rejects(downloadManual({
    env: {}, fetchImpl: async () => new Response('<html>private-response</html>'),
  }), error => !error.message.includes('private-response'));
  await assert.rejects(downloadManual({
    env: {}, fetchImpl: async () => {
      throw new TypeError('private transport details', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    },
  }), error => /xservice.xiaopeng.com \(UND_ERR_CONNECT_TIMEOUT\)/.test(error.message) &&
    !error.message.includes('private transport details'));
});

test('formatting/key-order-only changes leave the file byte-for-byte unchanged', async t => {
  const { target, source, original, dir } = await files(t);
  const data = fixture();
  const reordered = { pageList: data.pageList, name: data.name };
  await writeFile(source, `search_results(${JSON.stringify(reordered)});`);
  const output = join(dir, 'outputs');
  const { changed } = await updateManual({ source, target, env: { GITHUB_OUTPUT: output } });
  assert.equal(changed, false);
  assert.equal(await readFile(target, 'utf8'), original);
  assert.equal(await readFile(output, 'utf8'), 'changed=false\n');
});

test('updates valid data and writes the PR summary and Actions outputs', async t => {
  const { target, dir } = await files(t);
  const next = fixture();
  next.pageList[0].version = 'V1.1';
  next.pageList[1].content = '<p>Updated</p>';
  const summary = join(dir, 'summary.md');
  const output = join(dir, 'outputs');
  const stepSummary = join(dir, 'step-summary');
  let requests = 0;
  const { changed } = await updateManual({
    target, summary,
    env: { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: stepSummary },
    fetchImpl: async () => ++requests === 1
      ? Response.json({ code: 200, data: { url: sourceUrl } })
      : new Response(`search_results(${JSON.stringify(next)})`),
  });
  assert.equal(changed, true);
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), next);
  assert.match(await readFile(summary, 'utf8'), /V1.0 → V1.1/);
  assert.match(await readFile(stepSummary, 'utf8'), /Text\/image changes: 1/);
  assert.equal(await readFile(output, 'utf8'), 'changed=true\n');
});

test('invalid downloads and a different manual cannot overwrite existing data', async t => {
  const { target, source, original } = await files(t);
  const other = fixture();
  other.pageList[0].number = 'OTHER_MANUAL';
  for (const text of ['not JSONP', 'search_results({"error":"expired"})', JSON.stringify(other)]) {
    await writeFile(source, text);
    await assert.rejects(updateManual({ source, target, env: {} }));
    assert.equal(await readFile(target, 'utf8'), original);
  }
  await assert.rejects(updateManual({ target, env: {}, fetchImpl: async () => { throw new Error('Network unavailable'); } }));
  assert.equal(await readFile(target, 'utf8'), original);
});

test('matches document numbers across ID changes and separates URL noise', () => {
  const previous = fixture();
  previous.pageList[1].content = 'https://asl.xiaopeng.com/cms/prod/zip/destination/old/image/1.png';
  const next = structuredClone(previous);
  next.pageList[1].id = 3;
  next.pageList[1].content = previous.pageList[1].content.replace('/old/', '/new/');
  let report = describeChanges(previous, next);
  assert.match(report, /0 added, 0 removed/);
  assert.match(report, /Asset base URL changes only: 1/);
  assert.match(report, /Page ID changes: 1/);
  previous.pageList[1].content = '<a href="./g3.html#/detail/PG1/V1.0">Intro</a>';
  next.pageList[1].content = previous.pageList[1].content.replace('V1.0', 'V1.1');
  report = describeChanges(previous, next);
  assert.match(report, /Internal-link changes only \(apart from asset base URLs\): 1/);
  assert.match(report, /Text\/image changes: 0/);
});
