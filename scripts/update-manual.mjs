import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const API_URL = 'https://xservice.xiaopeng.com/api/xdragon/tis/app/tis/getJsonp';

export function validateManual(manual) {
  if (!manual || typeof manual.name !== 'string' || !manual.name.trim() ||
      !Array.isArray(manual.pageList) || !manual.pageList.length) {
    throw new Error('The download is not a nonempty manual.');
  }
  const pages = new Map();
  const numbers = new Set();
  for (const page of manual.pageList) {
    if (!page || !Number.isInteger(page.id) || page.id <= 0 ||
        !Number.isInteger(page.parentId) || page.parentId < 0 ||
        !Number.isFinite(page.order) ||
        ['number', 'version', 'title'].some(key => typeof page[key] !== 'string' || !page[key].trim()) ||
        typeof page.content !== 'string' || pages.has(page.id) || numbers.has(page.number)) {
      throw new Error('The manual has invalid pages or duplicate page IDs/document numbers.');
    }
    pages.set(page.id, page);
    numbers.add(page.number);
  }
  if (manual.pageList.filter(page => page.parentId === 0).length !== 1 ||
      !manual.pageList.some(page => page.content.trim())) {
    throw new Error('The manual must have one root and nonempty content.');
  }
  for (const page of manual.pageList) {
    const seen = new Set([page.id]);
    let parentId = page.parentId;
    while (parentId !== 0) {
      if (!pages.has(parentId) || seen.has(parentId)) {
        throw new Error('The manual has a missing parent or a cycle.');
      }
      seen.add(parentId);
      parentId = pages.get(parentId).parentId;
    }
  }
  return manual;
}

export function parseManual(text) {
  const source = text.replace(/^\uFEFF/, '').trim();
  const wrapped = /^search_results\s*\(([\s\S]*)\)\s*;?$/.exec(source);
  // Parse data only; never evaluate JavaScript from the remote server.
  let manual;
  try { manual = JSON.parse(wrapped ? wrapped[1] : source); }
  catch { throw new Error('The downloaded file is not valid JSON or search_results JSONP.'); }
  return validateManual(manual);
}

function jsonpUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('The API returned an invalid JSONP URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'asl.xiaopeng.com' ||
      url.port || url.username || url.password || !url.pathname.endsWith('/data.jsonp')) {
    throw new Error('Expected an HTTPS data.jsonp URL hosted on asl.xiaopeng.com.');
  }
  return url.href;
}

async function request(fetchImpl, url, options = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    const code = error.cause?.code || error.code || error.name;
    const safeCode = /^[A-Za-z0-9_]+$/.test(String(code)) ? code : 'UNKNOWN';
    throw new Error(`Could not connect to ${new URL(url).hostname} (${safeCode}).`);
  }
  if (!response.ok) {
    throw new Error(`XPeng request failed (HTTP ${response.status}). Check API access and refresh XPENG_API_HEADERS if authentication expired.`);
  }
  return response;
}

export async function downloadManual({ env = process.env, fetchImpl = fetch } = {}) {
  let extraHeaders;
  try { extraHeaders = JSON.parse(env.XPENG_API_HEADERS || '{}'); }
  catch { throw new Error('XPENG_API_HEADERS must be a JSON object of request headers.'); }
  if (!extraHeaders || Array.isArray(extraHeaders) || typeof extraHeaders !== 'object' ||
      Object.values(extraHeaders).some(value => typeof value !== 'string')) {
    throw new Error('XPENG_API_HEADERS must contain string header values.');
  }
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'application/json',
    'XP-Brand': 'xiaopeng',
    'XP-Appid': 'xp_xmart_ios',
    'XP-Client-Type': '2',
    'XP-Encryption-Type': '2',
    'XP-Client-Encoding': 'None',
    'XP-Tee-Version': '2',
  });
  try {
    for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  } catch {
    throw new Error('XPENG_API_HEADERS contains an invalid HTTP header.');
  }
  const uid = env.XPENG_UID || headers.get('XP-Uid') || '';
  if (uid) headers.set('XP-Uid', uid);
  const response = await request(fetchImpl, API_URL, {
    method: 'POST', headers,
    body: JSON.stringify({ engineeringCode: '', uid, manualId: '33' }),
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error('XPeng returned a non-JSON API response.'); }
  if (result?.code !== 200 || !result.data?.url) {
    // The API can return HTTP 200 with an authentication error. Do not log its body.
    throw new Error('XPeng did not return a manual URL. Refresh the signed request headers in XPENG_API_HEADERS; captured signatures/nonces may expire.');
  }
  const source = jsonpUrl(result.data.url);
  // Authentication headers belong only to the API, not the public download host.
  const download = await request(fetchImpl, source);
  return { manual: parseManual(await download.text()), source };
}

function normalizeAssets(content) {
  return content.replace(/https:\/\/asl\.xiaopeng\.com\/cms\/prod\/zip\/destination\/[^/]+\//g, 'ASSET/');
}

function normalizeLinks(content) {
  return normalizeAssets(content).replace(/(#\/detail\/[^/"\s]+\/)V[\d.]+/g, '$1VERSION');
}

export function describeChanges(previous, next) {
  const before = new Map(previous.pageList.map(page => [page.number, page]));
  const after = new Map(next.pageList.map(page => [page.number, page]));
  const added = [...after.keys()].filter(number => !before.has(number));
  const removed = [...before.keys()].filter(number => !after.has(number));
  const counts = { content: 0, links: 0, assets: 0, versions: 0, ids: 0 };
  for (const [number, page] of after) {
    const old = before.get(number);
    if (!old) continue;
    if (old.version !== page.version) counts.versions++;
    if (old.id !== page.id) counts.ids++;
    if (old.content === page.content) continue;
    if (normalizeAssets(old.content) === normalizeAssets(page.content)) counts.assets++;
    else if (normalizeLinks(old.content) === normalizeLinks(page.content)) counts.links++;
    else counts.content++;
  }
  const rootVersion = manual => manual.pageList.find(page => page.parentId === 0).version;
  return [
    '# XPeng manual update', '',
    `Manual version: ${rootVersion(previous)} → ${rootVersion(next)}`,
    `Pages: ${before.size} → ${after.size} (${added.length} added, ${removed.length} removed)`, '',
    `- Text/image changes: ${counts.content} pages`,
    `- Internal-link changes only (apart from asset base URLs): ${counts.links} pages`,
    `- Asset base URL changes only: ${counts.assets} pages`,
    `- Page version changes: ${counts.versions}`,
    `- Page ID changes: ${counts.ids}`, '',
    'Generated by the scheduled manual checker. The update also preserves upstream ordering and metadata.',
    'Review the data diff before merging; merging triggers the existing GitHub Pages deployment.', '',
  ].join('\n');
}

export async function updateManual({
  source, target = 'public/data.json', summary, env = process.env, fetchImpl = fetch,
} = {}) {
  const previousText = await readFile(target, 'utf8');
  const previous = parseManual(previousText);
  let next;
  if (source) {
    const text = /^https?:/.test(source)
      ? await (await request(fetchImpl, jsonpUrl(source))).text()
      : await readFile(source, 'utf8');
    next = parseManual(text);
  } else {
    next = (await downloadManual({ env, fetchImpl })).manual;
  }
  const rootNumber = manual => manual.pageList.find(page => page.parentId === 0).number;
  if (previous.name !== next.name || rootNumber(previous) !== rootNumber(next)) {
    throw new Error('Downloaded manual identity does not match the repository manual.');
  }
  const changed = !isDeepStrictEqual(previous, next);
  const report = changed ? describeChanges(previous, next) : 'The manual is up to date.\n';
  if (summary) await writeFile(summary, report);
  if (changed) {
    await writeFile(target, JSON.stringify(next, null, 4) + (previousText.endsWith('\n') ? '\n' : ''));
  }
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, `changed=${changed}\n`);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, report);
  return { changed, report };
}

async function main() {
  const options = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    if (!['--source', '--target', '--summary'].includes(args[i]) || !args[i + 1]) {
      throw new Error('Usage: node scripts/update-manual.mjs [--source FILE_OR_URL] [--target FILE] [--summary FILE]');
    }
    options[args[i].slice(2)] = args[i + 1];
  }
  const { report } = await updateManual(options);
  console.log(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`Manual check failed: ${error.message}`);
    process.exitCode = 1;
  });
}
