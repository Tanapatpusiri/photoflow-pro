import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto,randomUUID} from 'node:crypto';

// When the owner's Google Drive connection dies (2026-12-02: refresh token expired), every preview made
// the Worker ask the app for a Drive token again (308 failed /internal/drive-token calls in 30 minutes),
// and Studio still said "เชื่อมกับ … แล้ว". The Worker now shares one token request and waits 30 seconds
// after a failure; Studio says plainly that Drive must be reconnected, on every Studio page.
if(!globalThis.crypto)Object.defineProperty(globalThis,'crypto',{value:webcrypto});
process.env.FG_DOWNLOAD_SECRET='test-only-secret-that-is-long-enough-for-signing';
process.env.FG_DOWNLOAD_BASE='https://worker.example';
let fresh=0;
const load=async source=>import('data:text/javascript;base64,'+Buffer.from(source+`\n//${fresh++}`).toString('base64'));
const tickets=await load(await readFile('lib/football-gallery-tickets.js','utf8'));
const event=randomUUID(),grant=randomUUID(),files=Array.from({length:40},()=>randomUUID());
const workerSource=(await readFile('workers/football-gallery-download/src/index.js','utf8')).replace(/^import .*;\n/m,'const parseRange=()=>null,buildZipLayout=()=>null;\n');
const env={FG_DOWNLOAD_SECRET:process.env.FG_DOWNLOAD_SECRET,FG_APP_ORIGIN:'https://app.example'};
let tokenOk=false,tokenCalls=0,driveCalls=0,now=Date.now();
const realNow=Date.now;Date.now=()=>now;
globalThis.fetch=async(url,options={})=>{
 url=String(url);
 if(url.endsWith('/internal/stream')){const t=tickets.verifyTicket(JSON.parse(options.body).ticket);return Response.json({preview:{driveId:t.d},allowed:files})}
 if(url.endsWith('/internal/drive-token')){tokenCalls++;await new Promise(r=>setTimeout(r,5));return tokenOk?Response.json({accessToken:'tok',expiresAt:now+3600000}):Response.json({error:'DRIVE_TOKEN_REVOKED'},{status:503})}
 if(url.startsWith('https://www.googleapis.com/drive/v3/files/')){driveCalls++;return new Response('jpeg',{headers:{'content-length':'4'}})}
 throw Error('Unexpected request '+url);
};
const thumb=f=>tickets.thumbUrl(f,grant,event,'drive-'+f.slice(0,8));
const statuses=async(service,list)=>(await Promise.all(list.map(f=>service.fetch(new Request(thumb(f)),env,{waitUntil(){}})))).map(r=>r.status);

// 1. Drive token refused: 36 previews at once make ONE token request, and nothing more for 30 seconds.
let service=(await load(workerSource)).default;
let s=await statuses(service,files.slice(0,36));
assert.deepEqual([...new Set(s)],[503],'previews fail while Drive is disconnected');
assert.equal(tokenCalls,1,'concurrent previews share one token request');
now+=10000;s=await statuses(service,files.slice(0,10));
assert.deepEqual([...new Set(s)],[503]);assert.equal(tokenCalls,1,'no new token request inside the 30-second wait');
now+=21000;s=await statuses(service,files.slice(0,10));
assert.equal(tokenCalls,2,'asks again once the wait is over');

// 2. The owner reconnects: the next request after the wait gets a token and previews work again.
tokenOk=true;now+=31000;
s=await statuses(service,files.slice(0,36));
assert.deepEqual([...new Set(s)],[200],'previews recover by themselves within 30 seconds');
assert.equal(tokenCalls,3);assert.equal(driveCalls,36);
s=await statuses(service,files.slice(0,5));assert.equal(tokenCalls,3,'the token is reused while valid');

// 3. A healthy cold isolate also makes only one token request for a burst of previews.
service=(await load(workerSource)).default;tokenCalls=0;
s=await statuses(service,files.slice(0,36));
assert.deepEqual([...new Set(s)],[200]);assert.equal(tokenCalls,1);
Date.now=realNow;

// 4. Studio: what the Drive status means for the owner.
const {driveHealth}=await load(await readFile('lib/football-gallery-drive-health.js','utf8'));
assert.equal(driveHealth(null),null);
assert.equal(driveHealth({driver:'r2'}),null,'only the Drive storage driver');
assert.equal(driveHealth({driver:'drive',connected:true,account:'owner@example.com'}),null,'healthy: nothing to show');
for(const code of ['DRIVE_TOKEN_REVOKED','DRIVE_NOT_CONNECTED','DRIVE_NO_REFRESH_TOKEN','DRIVE_SCOPE_MISSING']){
 const h=driveHealth({driver:'drive',connected:true,error:code});
 assert.equal(h.level,'reconnect',code);
 assert.match(h.title,/การเชื่อม Google Drive หลุด/);
 assert.match(h.detail,/ผู้ปกครองจะไม่เห็นรูป/);
}
const temp=driveHealth({driver:'drive',connected:true,error:'DRIVE_ERROR'});
assert.equal(temp.level,'temporary');assert.match(temp.title,/ติดต่อ Google Drive ไม่ได้ชั่วคราว/);
const off=driveHealth({driver:'drive',connected:false});
assert.equal(off.level,'disconnected');assert.match(off.title,/ยังไม่ได้เชื่อม Google Drive/);

// 5. Studio wiring: the settings card uses it, and every Studio page shows the alert at the top.
const card=await readFile('app/football-gallery/admin/storage-client.jsx','utf8');
assert.match(card,/import \{driveHealth\} from '\.\.\/\.\.\/\.\.\/lib\/football-gallery-drive-health';/);
assert.match(card,/const health=driveHealth\(state\);/);
assert.match(card,/\{health\?\.level==='reconnect'\?<p className="fga-message" role="alert"><b>\{health\.title\}<\/b> \{health\.detail\}<\/p>/);
assert.match(card,/<a className=\{health\?\.level==='reconnect'\?'fga-button':'fga-quiet-btn'\} href=\{api\+'\/connect'\}>/);
assert.match(card,/export function DriveAlert\(\)\{/);
const page=await readFile('app/football-gallery/admin/page.jsx','utf8');
assert.match(page,/import StorageCard,\{DriveAlert\} from '\.\/storage-client';/);
assert.match(page,/<DriveAlert\/>/);
console.log('PASS: the Worker backs off when Drive tokens fail, and Studio says when Drive must be reconnected');
