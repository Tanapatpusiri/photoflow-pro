import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Tagging picks from the whole player registry; a child joins an album with the first tag.
const {tagChoices,tagFields,oneTagField,isRegistryChoice,matchesChoice}=await import('../app/football-gallery/admin/tag-choices.js');
const album=[{id:'p1',name:'นะโม',registry_id:'r1'}];
const registry=[{id:'r1',name:'นะโม',active:true},{id:'r2',name:'ปาล์ม',jersey:'7',team:'Evolution',active:true},{id:'r3',name:'ออกไปแล้ว',active:false}];
const choices=tagChoices(album,registry);
assert.deepEqual(choices.map(c=>c.id),['p1','r:r2'],'album children first, then active registry children not in the album');
assert.ok(isRegistryChoice('r:r2')&&!isRegistryChoice('p1'));
assert.deepEqual(tagFields(['p1','r:r2']),{players:['p1'],registries:['r2']});
assert.deepEqual(oneTagField('r:r2'),{registryId:'r2'});
assert.deepEqual(oneTagField('p1'),{playerId:'p1'});
assert.ok(matchesChoice(choices[1],'#7')&&matchesChoice(choices[1],'evo')&&!matchesChoice(choices[1],'นะ'));

const review=await readFile('app/api/football-gallery/admin/review/route.js','utf8');
assert.match(review,/INSERT INTO fg_players\(event_id,registry_id,name,jersey,team,age_group,visible\)\n\s+SELECT \$1,r\.id,r\.name,r\.jersey,r\.team,r\.age_group,false FROM fg_player_registry r WHERE r\.id=ANY\(\$2::uuid\[\]\) AND r\.active=true\n\s+ON CONFLICT \(event_id,registry_id\) WHERE registry_id IS NOT NULL DO NOTHING/,'a registry child joins the album hidden, once');
assert.match(review,/if\(!\['draft','published'\]\.includes\(event\.status\)\)throw new ReviewError\('EVENT_CLOSED'\)/,'closed albums take no new children');
assert.match(review,/action:'player\.registry-link',resourceId:row\.id,detail:\{auto:'tag'\}/,'joining by tag is audited');
assert.match(review,/const players=\[\.\.\.new Set\(\[\.\.\.d\.players,\.\.\.await albumPlayersFor\(client,ev\.rows\[0\],registries,admin\.id\)\]\)\];/);
assert.match(review,/if\(!isUuid\(d\.playerId\)&&isUuid\(d\.registryId\)\)\[d\.playerId\]=await albumPlayersFor/);
// Consent checks still run on the resolved album child (after joining).
assert.ok(review.indexOf("albumPlayersFor(client,ev.rows[0],[d.registryId]")<review.indexOf("if(forbidden.rowCount)throw new ReviewError('PLAYER_CONSENT_REVOKED')"));

// Parents see a child's circle only once a tagged photo or video of them is published.
const visibility=await readFile('lib/football-gallery-player-visibility.js','utf8');
assert.match(visibility,/PLAYER_HAS_PUBLISHED_SQL=`EXISTS\(SELECT 1 FROM fg_media_players pmp JOIN fg_media pm ON pm\.id=pmp\.media_id\n\s+WHERE pmp\.player_id=p\.id AND pm\.event_id=p\.event_id AND pm\.status='published' AND pm\.publish_allowed=true AND pm\.metadata_reviewed=true\)`/);
const albumApi=await readFile('app/api/football-gallery/events/[slug]/route.js','utf8');
assert.match(albumApi,/WHERE p\.event_id=\$1 AND \$\{VISIBLE_PLAYER_SQL\} AND \$\{PLAYER_HAS_PUBLISHED_SQL\}/);
const photoApi=await readFile('app/api/football-gallery/events/[slug]/player-photo/route.js','utf8');
assert.match(photoApi,/AND \$\{VISIBLE_PLAYER_SQL\} AND \$\{PLAYER_HAS_PUBLISHED_SQL\} AND r\.profile_jpeg IS NOT NULL/,'no profile photo for a child without published photos');

// Studio: every tag picker offers the registry; the per-album add step is gone from the review tab.
const studio=await readFile('app/football-gallery/admin/review-client.jsx','utf8');
assert.match(studio,/const choices=useMemo\(\(\)=>tagChoices\(players,registry\),\[players,registry\]\)/);
assert.match(studio,/action:'tag',eventId:event\.id,mediaId:active\.id,\.\.\.tagFields\(next\)/);
assert.match(studio,/action:'tag-many',eventId:event\.id,\.\.\.oneTagField\(bulkPlayer\)/);
assert.match(studio,/players=\{players\} choices=\{choices\}/);
const faces=await readFile('app/football-gallery/admin/face-groups.jsx','utf8');
assert.match(faces,/action:'tag-many',eventId,\.\.\.oneTagField\(who\),mediaIds/);
const page=await readFile('app/football-gallery/admin/page.jsx','utf8');
assert.doesNotMatch(page,/<summary>เพิ่มนักฟุตบอลจากทะเบียน<\/summary>/);
assert.match(page,/registry=\{registry\}/);
console.log('tag-from-registry: ok');

// Quick add while tagging: name plus optional shirt number, created in the registry, then used.
const quick=await readFile('app/football-gallery/admin/quick-add-player.jsx','utf8');
assert.match(quick,/fetch\(api\+'\/player-registry',\{method:'POST',headers:\{'content-type':'application\/json'\},body:JSON\.stringify\(\{name:n,jersey:j\}\)\}\)/,'only name and shirt number are sent');
assert.match(quick,/if\(j&&!\/\^\[0-9\]\{1,3\}\$\/\.test\(j\)\)/,'shirt number optional, digits only (as the registry API)');
assert.match(quick,/inputMode="numeric"/);
assert.match(studio,/<QuickAddPlayer choices=\{choices\} disabled=\{busy\} submitLabel="บันทึกและแท็กรูปนี้" onAdded=\{row=>\{onRegistryAdded\?\.\(row\);savePhotoTags\(\[\.\.\.tags,'r:'\+row\.id\]\)\}\}\/>/);
assert.match(studio,/onAdded=\{row=>\{onRegistryAdded\?\.\(row\);setBulkPlayer\('r:'\+row\.id\)\}\}/,'bulk tag selects the new child, the admin still confirms');
assert.match(faces,/onAdded=\{row=>\{onRegistryAdded\?\.\(row\);setPlayer\('r:'\+row\.id\)\}\}/,'face groups select the new child, the admin still confirms');
assert.match(page,/onRegistryAdded=\{row=>setRegistry\(list=>list\.some\(x=>x\.id===row\.id\)\?list:\[\.\.\.list,row\]\)\}/);
console.log('quick add: ok');
