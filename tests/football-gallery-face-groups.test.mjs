import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Server-side face grouping: clustering rules (lib) and the privacy/retention wiring around it.
const {groupFaces,decodeEmbedding,similarGroups,FACE_SETTINGS}=await import('data:text/javascript;base64,'+Buffer.from(await readFile('lib/football-gallery-face-groups.js','utf8')).toString('base64'));

// Deterministic synthetic embeddings: same person ~0.7 cosine (above linkSim 0.55), different people ~0.
let seed=7;
const rand=()=>{seed=(seed+0x6D2B79F5)|0;let t=Math.imul(seed^(seed>>>15),1|seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};
const gauss=()=>Math.sqrt(-2*Math.log(rand()||1e-12))*Math.cos(2*Math.PI*rand());
const unit=v=>{const n=Math.hypot(...v);return Float32Array.from(v,x=>x/n)};
const noisy=(c,sigma)=>unit(Array.from(c,x=>x+sigma*gauss()/Math.sqrt(128)));
function people(count,perPerson,sigma=0.65){
 const centers=Array.from({length:count},()=>unit(Array.from({length:128},gauss)));
 const faces=[],truth=[];
 centers.forEach((c,p)=>{for(let k=0;k<perPerson;k++){faces.push({photo:`p${p}-${k}`,core:true,sizePx:60,embedding:noisy(c,sigma)});truth.push(p)}});
 return {faces,truth,centers};
}
const partition=(faces,r)=>r.groups.map(g=>g.faces.map(i=>faces[i].photo).sort().join(',')).sort();

{
 const {faces,truth}=people(15,6);
 const r=groupFaces(faces);
 assert.equal(r.groups.length,15,'one group per person');
 for(const g of r.groups)assert.equal(new Set(g.faces.map(i=>truth[i])).size,1,'no mixed group');
 assert.equal(r.unassigned.length,0);
 for(const g of r.groups)assert.ok(g.faces.includes(g.cover),'cover face belongs to its group');
}
{
 const {faces}=people(10,5);
 const shuffled=[...faces].sort(()=>rand()-0.5);
 assert.deepEqual(partition(shuffled,groupFaces(shuffled)),partition(faces,groupFaces(faces)),'photo order does not change the result');
}
{
 const c=unit(Array.from({length:128},gauss)),near=()=>({core:true,sizePx:60,embedding:noisy(c,0.1)});
 const faces=[{...near(),photo:'same'},{...near(),photo:'same'},{...near(),photo:'a'},{...near(),photo:'b'}];
 for(const g of groupFaces(faces).groups){const photos=g.faces.map(i=>faces[i].photo);assert.equal(new Set(photos).size,photos.length,'two faces of one photo are never one person')}
}
{
 const {faces,centers}=people(2,4);
 const cent=k=>unit(faces.slice(k*4,k*4+4).reduce((s,f)=>s.map((x,i)=>x+f.embedding[i]),new Array(128).fill(0)));
 faces.push({photo:'clear',core:false,sizePx:30,embedding:noisy(centers[0],0.3)});
 faces.push({photo:'between',core:false,sizePx:30,embedding:unit(cent(0).map((x,i)=>x+cent(1)[i]))});
 const grouped=new Set(groupFaces(faces).groups.flatMap(g=>g.faces.map(i=>faces[i].photo)));
 assert.ok(grouped.has('clear'),'a small face joins a clear match');
 assert.ok(!grouped.has('between'),'an unclear small face stays unassigned');
}
{
 const {faces}=people(3,4);
 faces.push({photo:'stranger',core:true,sizePx:60,embedding:unit(Array.from({length:128},gauss))});
 const r=groupFaces(faces,{minPhotos:2});
 assert.equal(r.groups.length,3);
 assert.deepEqual(r.unassigned.map(i=>faces[i].photo),['stranger'],'people seen once are not offered as a group');
}
{
 const v=new Float32Array(128).map((_,i)=>i/128),bytes=Buffer.from(v.buffer);
 assert.deepEqual([...decodeEmbedding(new Uint8Array(bytes))],[...v]);
 assert.throws(()=>decodeEmbedding(Buffer.alloc(10)),/BAD_EMBEDDING/);
 assert.throws(()=>groupFaces(people(2,3).faces,{maxCoreFaces:5}),/TOO_MANY_FACES/);
 assert.equal(FACE_SETTINGS.minPhotos,2);
 assert.equal(FACE_SETTINGS.linkSim,0.55,"tuned on a real album: precision over recall");
}
{
 const {faces,truth}=people(150,20);
 const t=performance.now(),r=groupFaces(faces),ms=performance.now()-t;
 assert.equal(r.groups.length,150);
 for(const g of r.groups)assert.equal(new Set(g.faces.map(i=>truth[i])).size,1);
 assert.ok(ms<20000,'3,000 faces group in under 20 s (took '+Math.round(ms)+' ms)');
}

// Look-alike groups: one child split over two groups is offered; a different child, or a group
// sharing a photo with it (cannot-link), is not.
{
 const c=unit(Array.from({length:128},gauss)),d=unit(Array.from({length:128},gauss));
 const group=(id,center,photos)=>({id,photos:new Set(photos),embeddings:photos.map(()=>noisy(center,0.65))});
 const r=similarGroups([group(1,c,['a1','a2','a3']),group(2,c,['b1','b2']),group(3,d,['c1','c2']),group(4,c,['a1','x2'])]);
 assert.deepEqual(r.get(1),[2],'a split child is offered, a group sharing a photo is not');
 assert.deepEqual(r.get(3),[],'a different child is not offered');
 assert.equal(FACE_SETTINGS.suggestSim,0.45);
}

// Wiring: biometric data is deleted with its photo/album, kept off parent pages, covered by the
// retention inventory and the privacy policy, and needs a recorded admin confirmation first.
const sql=await readFile('db/football_gallery_011_face_groups.sql','utf8');
assert.match(sql,/media_id uuid NOT NULL REFERENCES fg_media\(id\) ON DELETE CASCADE/);
assert.match(sql,/event_id uuid PRIMARY KEY REFERENCES fg_events\(id\) ON DELETE CASCADE/);
assert.match(sql,/octet_length\(embedding\)=512/);
assert.ok((await readFile('scripts/migrate-football-gallery.mjs','utf8')).includes("'db/football_gallery_011_face_groups.sql'"));
const route=await readFile('app/api/football-gallery/admin/face-groups/route.js','utf8');
assert.match(route,/adminGuard\(request\)/);
assert.match(route,/adminGuard\(request,\{mutation:true\}\)/);
assert.match(route,/basis_confirmed_at IS NOT NULL/,'no scan before the admin confirms the consent basis');
assert.match(route,/action==='purge'/);
for(const action of ['face.basis-confirm','face.restart','face.purge'])assert.ok(route.includes(`'${action}'`),action);
assert.doesNotMatch(route,/embedding[^\n]*reply\(/,'embeddings are never sent to the browser');
assert.match(route,/g\.photos\.push\(\{id:r\.media_id,title:r\.title,box,/,'each grouped photo carries its face box for the review tiles');
const studio=await readFile('app/football-gallery/admin/face-groups.jsx','utf8');
assert.match(studio,/onClick=\{\(\)=>runServer\(server\)\}>ทำต่อ</,'an unfinished run resumes instead of starting over');
assert.match(studio,/confirm\('จัดกลุ่มใหม่ทั้งหมด\?/,'starting over asks first');
assert.match(studio,/disabled=\{busy\|\|!basis\|\|!server\.photos\}/,'grouping starts only after the consent box is ticked');
assert.match(studio,/const next=\{\.\.\.tagged,\[group\.id\]:\{player:who,count\}\}/,'the device remembers tagged groups by player id only, never names');
assert.match(route,/groupedAt:s\?\.grouped_at/,'remembered tags expire when the album is grouped again');
// Undo of a group tag, look-alike groups and the Studio flow around them.
const review=await readFile('app/api/football-gallery/admin/review/route.js','utf8');
assert.match(review,/ON CONFLICT DO NOTHING RETURNING media_id/,'tag-many reports which photos gained the tag');
assert.match(review,/action==='untag-many'/);
assert.match(review,/DELETE FROM fg_media_players mp USING fg_media m\s+WHERE mp\.media_id=m\.id AND m\.event_id=\$1 AND mp\.player_id=\$2/,'undo removes only this child, only in this album');
assert.match(studio,/action:'untag-many'/);
assert.match(route,/similar:alike\.get\(g\.person\)\|\|\[\]/,'look-alikes reach the browser as group numbers only');
assert.match(studio,/navigator\.wakeLock\.request\('screen'\)/);
assert.match(studio,/openGroup\(upcoming,\{suggest:alike\?who:null,preset:''\}\)/,'a look-alike group offers the name, never fills it in');
for(const file of ['app/football-gallery/[slug]/event-client.jsx','app/api/football-gallery/events/[slug]/route.js'])assert.doesNotMatch(await readFile(file,'utf8'),/fg_faces|face-groups/,'parents never see face data: '+file);
assert.match(await readFile('app/api/football-gallery/admin/retention-data-inventory/route.js','utf8'),/FROM fg_faces/);
const policy=(await readFile('app/football-gallery/privacy/page.jsx','utf8')).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
assert.match(policy,/จัดกลุ่มใบหน้า/);
assert.match(policy,/ลบข้อมูลใบหน้า/);
const engine=await readFile('services/face-engine/engine.py','utf8');
assert.match(engine,/MODEL_ID = "yunet-2023mar\+sface-2021dec"/,'commercial-use models only (MIT/Apache 2.0)');
const {readdir:list}=await import('node:fs/promises');
assert.deepEqual((await list('services/face-engine/models')).filter(f=>f.endsWith('.onnx')).sort(),['sface_2021dec.onnx','yunet_2023mar.onnx']);
assert.doesNotMatch(engine,/^\s*(import|from) insightface/m);
console.log('football gallery face groups: ok');
