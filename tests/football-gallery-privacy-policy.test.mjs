import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// A public privacy policy at /football-gallery/privacy (needed for the Google OAuth Branding page
// before the app can be published). Its statements are tied to the code here, so a change in what
// the system stores or for how long fails this test until the policy is updated too.
const page=await readFile('app/football-gallery/privacy/page.jsx','utf8');
const text=page.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');

// Reachable without an album code, and indexable (Google and parents must be able to open it).
assert.match(page,/export const metadata=\{title:'นโยบายความเป็นส่วนตัว · Football Gallery'/);
assert.doesNotMatch(page,/index:false/,'the policy page is public');
assert.doesNotMatch(page,/cookies\(|grantFor|db\(\)/,'a static page: no album access or database needed');
assert.match(page,/import '\.\.\/gallery\.css';/);
assert.match(text,/มีผลตั้งแต่ 7 ธันวาคม 2569/);

// What is stored: tagging data of players, consent records, removal requests, no viewer accounts or trackers.
const {readdir}=await import('node:fs/promises');
const registry=(await Promise.all((await readdir('db')).filter(f=>f.endsWith('.sql')).map(f=>readFile('db/'+f,'utf8')))).join('\n');
for(const column of ['name text','nickname text','age_group text','jersey text','team text','profile_jpeg bytea'])assert.ok(registry.includes(column),'schema still has '+column);
assert.match(text,/ชื่อ ชื่อเล่น รุ่นอายุ เบอร์เสื้อ ทีม และรูปโปรไฟล์/);
assert.match(text,/บันทึกความยินยอม/);
assert.match(text,/คำขอถอดภาพ/);
assert.match(text,/ไม่มีระบบโฆษณาหรือเครื่องมือวิเคราะห์ที่ติดตามผู้ใช้/);
const pkg=JSON.parse(await readFile('package.json','utf8'));
for(const name of Object.keys({...pkg.dependencies,...pkg.devDependencies}))assert.doesNotMatch(name,/analytics|gtag|posthog|mixpanel|hotjar|plausible|segment/,'no tracker package: '+name);

// IP addresses: only a keyed hash, for rate limits.
const server=await readFile('lib/football-gallery-server.js','utf8');
assert.match(server,/const key=sha256\(process\.env\.FG_SESSION_SECRET\+':'\+scope\+':'\+identity\);/);
assert.match(server,/DELETE FROM fg_rate_limits WHERE reset_at<NOW\(\)-INTERVAL '1 day'/);
assert.match(text,/เก็บเป็นค่า hash/);

// Cookies and browser storage, with the real lifetimes.
assert.match(server,/export const GRANT_MAX_AGE=12\*3600;/);
assert.match(text,/อายุ 12 ชั่วโมง/);
assert.match(await readFile('lib/football-gallery-admin.js','utf8'),/export const ADMIN_COOKIE='fg_admin';/);
assert.match(text,/fg_admin/);assert.match(text,/fg_oauth/);
assert.match(await readFile('app/football-gallery/[slug]/event-client.jsx','utf8'),/localStorage\.getItem\('fg_fav_'\+slug\)/);
assert.match(text,/localStorage/);

// Where data lives: Drive originals, Neon + Vercel in Singapore, Cloudflare edge cache at most 1 hour.
const worker=await readFile('workers/football-gallery-download/src/index.js','utf8');
assert.match(worker,/'cache-control':'public, max-age=3600'/);
assert.match(text,/ไม่เกิน 1 ชั่วโมง/);
for(const provider of ['Google Drive','Neon','Vercel','Cloudflare'])assert.ok(text.includes(provider),provider);
assert.match(text,/สิงคโปร์/);

// Admin passwords and the Google token are protected the way the policy says.
assert.match(await readFile('lib/football-gallery-admin.js','utf8'),/scryptSync\(password,salt,64\)/);
assert.match(text,/scrypt/);
const drive=await readFile('lib/football-gallery-drive.js','utf8');
assert.match(drive,/export const DRIVE_SCOPE='https:\/\/www\.googleapis\.com\/auth\/drive\.file';/);
assert.match(drive,/createCipheriv\('aes-256-gcm'/);
assert.match(text,/drive\.file/);assert.match(text,/AES-256-GCM/);

// Google user data disclosure (Google API Services User Data Policy, Limited Use), in English too.
assert.match(text,/use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements/);
assert.match(page,/href="https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy"/);

// Rights and contact: the existing in-album removal request and the album administrator.
assert.match(await readFile('app/football-gallery/[slug]/event-client.jsx','utf8'),/ขอถอดภาพ/);
assert.match(text,/กด "ขอถอดภาพ" ในอัลบั้ม/);
assert.match(text,/ผู้ดูแลอัลบั้ม/);
assert.match(text,/เปิดให้เข้าถึงถึง/,'points to the end date each album shows');

// The front page links to it.
const home=await readFile('app/football-gallery/home-client.jsx','utf8');
assert.match(home,/<footer className="fg-footer fg-policy-link"><a href="\/football-gallery\/privacy">นโยบายความเป็นส่วนตัว<\/a><\/footer>/);
console.log('PASS: public privacy policy matches what the code stores, and the front page links to it');
