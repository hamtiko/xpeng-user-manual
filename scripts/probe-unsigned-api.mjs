import { parseManual } from './update-manual.mjs';

const endpoint = 'https://xservice.xiaopeng.com/api/xdragon/tis/app/tis/getJsonp';
const captured = new Headers(JSON.parse(process.env.XPENG_API_HEADERS || '{}'));
const uid = captured.get('XP-Uid') || '';
const minimal = { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' };
const app = {
  ...minimal,
  'XP-Brand': 'xiaopeng', 'XP-Appid': 'xp_xmart_ios', 'XP-Client-Type': '2',
  'XP-Encryption-Type': '2', 'XP-Client-Encoding': 'None', 'XP-Tee-Version': '2',
};
// Copy only these non-authentication headers. Never send tokens or cookies.
const metadata = new Headers(app);
for (const name of [
  'Content-Type', 'Accept', 'XP-Brand', 'XP-Appid', 'XP-Client-Type',
  'XP-Encryption-Type', 'XP-Client-Encoding', 'XP-Tee-Version',
  'Accept-Language', 'XP-Uid', 'XP-Client', 'User-Agent',
]) {
  if (captured.has(name)) metadata.set(name, captured.get(name));
}
const profiles = [
  { name: 'Anonymous: basic JSON headers, empty UID', headers: new Headers(minimal), uid: '' },
  { name: 'Anonymous: app headers, empty UID', headers: new Headers(app), uid: '' },
  { name: 'Basic JSON headers plus UID in body only', headers: new Headers(minimal), uid },
  { name: 'Basic JSON plus XP-Uid header, no auth tokens', headers: new Headers({ ...minimal, 'XP-Uid': uid }), uid },
  { name: 'Core app identity plus XP-Uid header, no encryption or auth tokens', headers: new Headers({
    ...minimal, 'XP-Brand': 'xiaopeng', 'XP-Appid': 'xp_xmart_ios', 'XP-Client-Type': '2', 'XP-Uid': uid,
  }), uid },
  { name: 'Core app identity plus UID, no encryption flags or auth tokens', headers: new Headers({
    ...minimal, 'XP-Brand': 'xiaopeng', 'XP-Appid': 'xp_xmart_ios', 'XP-Client-Type': '2',
  }), uid },
  { name: 'App headers plus UID, no auth tokens', headers: new Headers(app), uid },
  { name: 'Captured app metadata, no auth tokens or cookies', headers: metadata, uid },
];
if (uid) profiles.find(profile => profile.name === 'App headers plus UID, no auth tokens').headers.set('XP-Uid', uid);
const checkedUrls = new Map();
for (const profile of profiles) {
  for (const name of ['XP-Authorization', 'XP-Signature', 'XP-Nonce', 'Cookie', 'Authorization']) {
    if (profile.headers.has(name)) throw new Error('Unsigned probe unexpectedly contains authentication.');
  }
  const output = {
    profile: profile.name, uidPresent: Boolean(profile.uid),
    authTokensSent: false, cookiesSent: false,
    headerNames: [...profile.headers.keys()],
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: profile.headers, redirect: 'error',
        body: JSON.stringify({ engineeringCode: '', uid: profile.uid, manualId: '33' }),
        signal: AbortSignal.timeout(30_000),
      });
      output.httpStatus = response.status;
      let result;
      try { result = JSON.parse(await response.text()); } catch {
        output.result = 'Non-JSON response';
        break;
      }
      for (const key of ['code', 'serverCode', 'msg']) {
        if (['string', 'number', 'boolean'].includes(typeof result?.[key])) {
          output[key] = String(result[key]).replace(/[\r\n]/g, ' ').slice(0, 250);
        }
      }
      output.manualUrlReturned = Boolean(result?.data?.url);
      if (result?.code === 200 && result?.data?.url) {
        const url = new URL(result.data.url);
        if (url.protocol !== 'https:' || url.hostname !== 'asl.xiaopeng.com' ||
            url.username || url.password || url.port || !url.pathname.endsWith('/data.jsonp')) {
          output.result = 'Unexpected download URL';
          break;
        }
        if (!checkedUrls.has(url.href)) {
          const download = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
          if (!download.ok) throw new Error('Download failed');
          const manual = parseManual(await download.text());
          checkedUrls.set(url.href, {
            version: manual.pageList.find(page => page.parentId === 0).version,
            pageCount: manual.pageList.length,
          });
        }
        output.downloadVerified = checkedUrls.get(url.href);
      }
      break;
    } catch (error) {
      if (attempt === 2) {
        const code = error.cause?.code || error.code || error.name;
        output.transportError = /^[A-Za-z0-9_]+$/.test(String(code)) ? code : 'UNKNOWN';
      }
    }
  }
  console.log(JSON.stringify(output));
}
