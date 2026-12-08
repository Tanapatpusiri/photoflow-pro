import {db,isUuid} from '../../../../../lib/football-gallery-server';
import {adminGuard,adminReply as reply,audit} from '../../../../../lib/football-gallery-admin';
import {engineConfigured,ENGINE_BATCH,fetchSpec,detectPhotos,parseFaces} from '../../../../../lib/football-gallery-face-engine';
import {groupFaces,decodeEmbedding,similarGroups} from '../../../../../lib/football-gallery-face-groups';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;

// Server-side face grouping for the Studio. Photos are processed in small batches by the private
// face engine; groups are only suggestions that an admin checks before tagging a player.
// Face data never leaves this admin API: embeddings stay in the database, the browser only gets
// photo ids, face boxes and group numbers.
const ELIGIBLE="m.kind='photo' AND m.status IN ('review','published')";
const MAX_ATTEMPTS=2;
const fail=(message,status)=>reply({message},status);

async function readStatus(q,eventId){
 const [scan,counts,moved]=await Promise.all([
  q.query('SELECT basis_confirmed_at,groups,dirty,grouped_at,error FROM fg_face_scans WHERE event_id=$1',[eventId]),
  q.query(`SELECT COUNT(*)::int AS photos,
    COUNT(*) FILTER (WHERE p.state='done')::int AS done,
    COUNT(*) FILTER (WHERE p.state='failed' AND p.attempts>=${MAX_ATTEMPTS})::int AS failed,
    COUNT(*) FILTER (WHERE p.state='skipped')::int AS skipped,
    COUNT(*) FILTER (WHERE p.media_id IS NULL OR (p.state='failed' AND p.attempts<${MAX_ATTEMPTS}))::int AS pending,
    COALESCE(SUM(p.faces),0)::int AS faces
   FROM fg_media m LEFT JOIN fg_face_photos p ON p.media_id=m.id WHERE m.event_id=$1 AND ${ELIGIBLE}`,[eventId]),
  // Photos moved in from another album still carry that album's group numbers.
  q.query(`SELECT EXISTS(SELECT 1 FROM fg_faces f JOIN fg_media m ON m.id=f.media_id
   WHERE m.event_id=$1 AND ${ELIGIBLE} AND f.group_event IS DISTINCT FROM $1) AS moved`,[eventId])
 ]);
 const s=scan.rows[0],c=counts.rows[0],confirmed=!!s?.basis_confirmed_at;
 const regroup=!!s&&(s.dirty||moved.rows[0].moved);
 return {engine:true,confirmed,...c,groups:s?.groups||0,grouped:!!s?.grouped_at,groupedAt:s?.grouped_at||null,error:s?.error||null,
  needsWork:confirmed&&(c.pending>0||regroup)};
}

async function readGroups(eventId){
 const {rows}=await db().query(`SELECT f.person,f.media_id,f.cover,f.box_x,f.box_y,f.box_w,f.box_h,f.embedding,m.title,
   EXISTS(SELECT 1 FROM fg_media_files x WHERE x.media_id=m.id AND x.variant='THUMB' AND x.verified_bytes=true) AS has_thumb
  FROM fg_faces f JOIN fg_media m ON m.id=f.media_id
  WHERE m.event_id=$1 AND ${ELIGIBLE} AND f.group_event=$1 AND f.person IS NOT NULL
  ORDER BY f.person,m.captured_at NULLS LAST,m.id`,[eventId]);
 const groups=new Map(),faces=new Map();
 for(const r of rows){
  if(!groups.has(r.person)){groups.set(r.person,{person:r.person,cover:null,photos:[]});faces.set(r.person,{id:r.person,photos:new Set(),embeddings:[]})}
  const g=groups.get(r.person),box=[r.box_x,r.box_y,r.box_w,r.box_h].map(Number);
  if(r.cover||!g.cover)g.cover={media:r.media_id,box};
  // One face per person per photo (cannot-link rule), so its box marks this child in the photo.
  g.photos.push({id:r.media_id,title:r.title,box,thumb:r.has_thumb?'/api/football-gallery/admin/preview?media='+r.media_id:null});
  const f=faces.get(r.person);f.photos.add(r.media_id);
  try{f.embeddings.push(decodeEmbedding(r.embedding))}catch{}
 }
 // Only group numbers go to the browser: which other groups look like this one.
 const alike=similarGroups([...faces.values()]);
 return [...groups.values()].map(g=>({...g,similar:alike.get(g.person)||[]}));
}

export async function GET(request){
 const {error}=await adminGuard(request);if(error)return error;
 const eventId=request.nextUrl.searchParams.get('event');
 if(!isUuid(eventId))return fail('ข้อมูลไม่ถูกต้อง',400);
 if(!engineConfigured())return reply({engine:false});
 try{
  const status=await readStatus(db(),eventId);
  return reply({...status,people:status.grouped?await readGroups(eventId):[]});
 }catch(e){console.error('fg face groups',e?.code||e?.message||'unknown');return fail('โหลดกลุ่มใบหน้าไม่สำเร็จ',503)}
}

// Locks the scan row inside a write transaction; false when the admin purged the data meanwhile.
async function lockScan(client,eventId){
 return (await client.query('SELECT 1 FROM fg_face_scans WHERE event_id=$1 AND basis_confirmed_at IS NOT NULL FOR UPDATE',[eventId])).rowCount>0;
}

async function processBatch(eventId){
 const {rows}=await db().query(`SELECT m.id,COALESCE(p.attempts,0) AS attempts,
   (SELECT json_build_object('storage',f.storage,'key',f.r2_key) FROM fg_media_files f WHERE f.media_id=m.id
     AND ((f.variant='JPEG' AND f.verified_hash=true) OR (f.variant='THUMB' AND f.verified_bytes=true))
     ORDER BY (f.variant='JPEG') DESC LIMIT 1) AS file
  FROM fg_media m LEFT JOIN fg_face_photos p ON p.media_id=m.id
  WHERE m.event_id=$1 AND ${ELIGIBLE} AND (p.media_id IS NULL OR (p.state='failed' AND p.attempts<${MAX_ATTEMPTS}))
  ORDER BY m.created_at,m.id LIMIT ${ENGINE_BATCH}`,[eventId]);
 if(!rows.length)return false;
 const cache={},withFile=rows.filter(r=>r.file);
 const specs=await Promise.all(withFile.map(r=>fetchSpec(r.id,r.file,cache)));
 const result=specs.length?await detectPhotos(specs):{results:[],model:null};
 const byId=new Map(result.results.map(r=>[r.id,r]));
 const client=await db().connect();
 try{
  await client.query('BEGIN');
  if(!await lockScan(client,eventId)){await client.query('ROLLBACK');return false}
  for(const row of rows){
   const r=byId.get(row.id);
   if(!row.file||r?.ok){
    const faces=row.file?parseFaces(r.faces):[];
    await client.query('DELETE FROM fg_faces WHERE media_id=$1',[row.id]);
    if(faces.length)await client.query(`INSERT INTO fg_faces(media_id,box_x,box_y,box_w,box_h,score,size_px,core,embedding)
     SELECT $1,* FROM unnest($2::real[],$3::real[],$4::real[],$5::real[],$6::real[],$7::real[],$8::bool[],$9::bytea[])`,
     [row.id,...[0,1,2,3].map(k=>faces.map(f=>f.box[k])),faces.map(f=>f.score),faces.map(f=>f.sizePx),faces.map(f=>f.core),faces.map(f=>f.embedding)]);
    await client.query(`INSERT INTO fg_face_photos(media_id,state,faces,attempts) VALUES($1,$2,$3,$4)
     ON CONFLICT(media_id) DO UPDATE SET state=EXCLUDED.state,faces=EXCLUDED.faces,attempts=EXCLUDED.attempts,processed_at=now()`,
     [row.id,row.file?'done':'skipped',faces.length,row.attempts+1]);
   }else{
    await client.query(`INSERT INTO fg_face_photos(media_id,state,faces,attempts) VALUES($1,'failed',0,$2)
     ON CONFLICT(media_id) DO UPDATE SET state='failed',faces=0,attempts=EXCLUDED.attempts,processed_at=now()`,[row.id,row.attempts+1]);
   }
  }
  await client.query('UPDATE fg_face_scans SET dirty=true,model=COALESCE($2,model),error=NULL,updated_at=now() WHERE event_id=$1',[eventId,result.model||null]);
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
 finally{client.release()}
 return true;
}

async function regroup(eventId,adminId){
 const {rows}=await db().query(`SELECT f.id,f.media_id,f.core,f.size_px,f.embedding FROM fg_faces f JOIN fg_media m ON m.id=f.media_id
  WHERE m.event_id=$1 AND ${ELIGIBLE} ORDER BY f.media_id,f.id`,[eventId]);
 const faces=rows.map(r=>({photo:r.media_id,core:r.core,sizePx:Number(r.size_px),embedding:decodeEmbedding(r.embedding)}));
 const {groups}=groupFaces(faces);
 const ids=[],persons=[],covers=[];
 groups.forEach((g,n)=>{for(const i of g.faces){ids.push(rows[i].id);persons.push(n+1);covers.push(i===g.cover)}});
 const client=await db().connect();
 try{
  await client.query('BEGIN');
  if(!await lockScan(client,eventId)){await client.query('ROLLBACK');return}
  await client.query('UPDATE fg_faces f SET group_event=$1,person=NULL,cover=false FROM fg_media m WHERE m.id=f.media_id AND m.event_id=$1',[eventId]);
  if(ids.length)await client.query(`UPDATE fg_faces f SET person=v.person,cover=v.cover FROM unnest($1::uuid[],$2::int[],$3::bool[]) AS v(id,person,cover) WHERE f.id=v.id`,[ids,persons,covers]);
  await client.query('UPDATE fg_face_scans SET groups=$2,dirty=false,grouped_at=now(),error=NULL,updated_at=now() WHERE event_id=$1',[eventId,groups.length]);
  await audit(client,{adminId,eventId,action:'face.grouped',detail:{faces:faces.length,groups:groups.length}});
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
 finally{client.release()}
}

async function deleteFaceData(client,eventId){
 const faces=(await client.query('DELETE FROM fg_faces f USING fg_media m WHERE m.id=f.media_id AND m.event_id=$1',[eventId])).rowCount;
 const photos=(await client.query('DELETE FROM fg_face_photos p USING fg_media m WHERE m.id=p.media_id AND m.event_id=$1',[eventId])).rowCount;
 return {faces,photos};
}

export async function POST(request){
 const {admin,error}=await adminGuard(request,{mutation:true});if(error)return error;
 let d;try{d=await request.json()}catch{return fail('ข้อมูลไม่ถูกต้อง',400)}
 const eventId=d?.eventId,action=d?.action;
 if(!isUuid(eventId)||!['confirm','step','restart','purge'].includes(action))return fail('ข้อมูลไม่ถูกต้อง',400);
 try{
  const {rows:[event]}=await db().query('SELECT status FROM fg_events WHERE id=$1',[eventId]);
  if(!event)return fail('ไม่พบอัลบั้ม',404);
  if(action==='purge'){
   // Deleting face data is always allowed, whatever the album state or engine configuration.
   const client=await db().connect();
   try{
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM fg_face_scans WHERE event_id=$1 FOR UPDATE',[eventId]);
    const counts=await deleteFaceData(client,eventId);
    await client.query('DELETE FROM fg_face_scans WHERE event_id=$1',[eventId]);
    await audit(client,{adminId:admin.id,eventId,action:'face.purge',detail:counts});
    await client.query('COMMIT');
    return reply({purged:true,...counts});
   }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
   finally{client.release()}
  }
  if(!engineConfigured())return fail('ระบบจัดกลุ่มใบหน้าฝั่งเซิร์ฟเวอร์ยังไม่ได้ตั้งค่า',503);
  if(!['draft','published'].includes(event.status))return fail('อัลบั้มนี้จัดกลุ่มใบหน้าไม่ได้',409);
  if(action==='confirm'){
   if(d.confirmed!==true)return fail('กรุณายืนยันความยินยอมก่อนเริ่มจัดกลุ่มใบหน้า',400);
   const client=await db().connect();
   try{
    await client.query('BEGIN');
    await client.query(`INSERT INTO fg_face_scans(event_id,basis_confirmed_at,basis_admin_id) VALUES($1,now(),$2)
     ON CONFLICT(event_id) DO UPDATE SET basis_confirmed_at=COALESCE(fg_face_scans.basis_confirmed_at,now()),
      basis_admin_id=COALESCE(fg_face_scans.basis_admin_id,EXCLUDED.basis_admin_id),updated_at=now()`,[eventId,admin.id]);
    await audit(client,{adminId:admin.id,eventId,action:'face.basis-confirm'});
    await client.query('COMMIT');
   }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
   finally{client.release()}
   return reply(await readStatus(db(),eventId));
  }
  // step and restart: one worker per album at a time (lease on the scan row).
  const lease=await db().query(`UPDATE fg_face_scans SET lease_until=now()+interval '90 seconds'
   WHERE event_id=$1 AND basis_confirmed_at IS NOT NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING event_id`,[eventId]);
  if(!lease.rowCount){
   const s=await readStatus(db(),eventId);
   return s.confirmed?fail('กำลังจัดกลุ่มใบหน้าอัลบั้มนี้อยู่ในอีกหน้าต่างหนึ่ง',409):fail('กรุณายืนยันความยินยอมก่อนเริ่มจัดกลุ่มใบหน้า',409);
  }
  try{
   if(action==='restart'){
    const client=await db().connect();
    try{
     await client.query('BEGIN');
     const counts=await deleteFaceData(client,eventId);
     await client.query('UPDATE fg_face_scans SET dirty=true,groups=0,grouped_at=NULL,error=NULL,updated_at=now() WHERE event_id=$1',[eventId]);
     await audit(client,{adminId:admin.id,eventId,action:'face.restart',detail:counts});
     await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e}
    finally{client.release()}
   }else if(!await processBatch(eventId)){
    const s=await readStatus(db(),eventId);
    if(s.needsWork&&s.pending===0){
     try{await regroup(eventId,admin.id)}
     catch(e){
      if(e?.message!=='TOO_MANY_FACES')throw e;
      await db().query("UPDATE fg_face_scans SET error='TOO_MANY_FACES',updated_at=now() WHERE event_id=$1",[eventId]);
      return fail('อัลบั้มนี้มีใบหน้ามากเกินกว่าจะจัดกลุ่มในครั้งเดียว กรุณาแยกเป็นวันแข่งขัน',422);
     }
    }
   }
  }finally{await db().query('UPDATE fg_face_scans SET lease_until=NULL WHERE event_id=$1',[eventId]).catch(()=>{})}
  return reply(await readStatus(db(),eventId));
 }catch(e){
  console.error('fg face groups',action,e?.code||e?.message||'unknown');
  const engineDown=String(e?.message||'').startsWith('ENGINE_')||e?.name==='TimeoutError';
  return fail(engineDown?'ระบบจัดกลุ่มใบหน้าไม่ตอบสนอง กรุณาลองใหม่':'จัดกลุ่มใบหน้าไม่สำเร็จ กรุณาลองใหม่',503);
 }
}
