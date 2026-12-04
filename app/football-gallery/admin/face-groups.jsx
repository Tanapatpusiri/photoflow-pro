"use client";
import {useEffect,useRef,useState} from 'react';
import {addFaces,faceModel} from './face-model';
import {assessImageQuality,summarizeQuality} from './image-quality.mjs';

const api='/api/football-gallery/admin';
const flagLabels={resolution:'ความละเอียดต่ำ',soft:'รายละเอียดน้อย / อาจเบลอ',dark:'มืด',bright:'สว่างเกินไป'};
function measurePreview(image){
 const scale=Math.min(1,320/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');canvas.width=Math.max(3,Math.round(image.width*scale));canvas.height=Math.max(3,Math.round(image.height*scale));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('ไม่สามารถอ่านภาพ');
 ctx.drawImage(image,0,0,canvas.width,canvas.height);
 return assessImageQuality(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,image.width,image.height);
}

async function read(path,options){
 const response=await fetch(api+path,{cache:'no-store',...options});
 if(!response.ok){
  const data=await response.json().catch(()=>({}));
  throw Error(data.message||'ดำเนินการไม่สำเร็จ');
 }
 return response;
}
function facePortrait(image,box){
 const [x,y,w,h]=box;
 const size=Math.min(Math.max(w,h)*1.35,image.width,image.height);
 const left=Math.min(Math.max(0,x+(w-size)/2),image.width-size);
 const top=Math.min(Math.max(0,y+(h-size)/2),image.height-size);
 const canvas=document.createElement('canvas');canvas.width=canvas.height=112;
 canvas.getContext('2d').drawImage(image,left,top,size,size,0,0,112,112);
 return canvas.toDataURL('image/jpeg',0.8);
}

export default function FaceGroups({eventId,players,autoStart,onStarted,onTagged}){
 const [groups,setGroups]=useState([]),[group,setGroup]=useState(null),[excluded,setExcluded]=useState(new Set()),[player,setPlayer]=useState('');
 const [status,setStatus]=useState(''),[error,setError]=useState(''),[scanning,setScanning]=useState(false),[saving,setSaving]=useState(false);
 const [qualityRows,setQualityRows]=useState([]),[qualityOnly,setQualityOnly]=useState(false),[qualityFilter,setQualityFilter]=useState('review'),[qualityOpen,setQualityOpen]=useState(false);
 const [confirmed,setConfirmed]=useState(new Set());
 const stats=summarizeQuality(qualityRows);
 const run=useRef(null);
 const processedRequest=useRef(0);
 const saveLock=useRef(false);
 useEffect(()=>()=>run.current?.abort(),[]);
 useEffect(()=>{
  if(autoStart&&autoStart!==processedRequest.current){processedRequest.current=autoStart;onStarted?.();scan()}
 },[autoStart]);

 async function scan(qualityAudit=false){
  if(run.current||saveLock.current)return;
  const controller=new AbortController(),signal=controller.signal;
  run.current=controller;
  setScanning(true);setError('');setGroup(null);setGroups([]);setQualityRows([]);setQualityOnly(qualityAudit);setQualityOpen(false);setStatus(qualityAudit?'กำลังเตรียมตรวจคุณภาพภาพ…':'กำลังเตรียมระบบจัดกลุ่มใบหน้า…');
  let checked=0,failed=0;
  const working=[],quality=[];
  try{
   const model=qualityAudit?null:await faceModel();
   let cursor=null;
   do{
    signal.throwIfAborted();
    const query=new URLSearchParams({event:eventId});
    if(cursor)query.set('cursor',cursor);
    const data=await (await read('/media?'+query,{signal})).json();
    for(const photo of data.items){
     if(photo.kind!=='photo'||!photo.thumb||!['review','published'].includes(photo.status))continue;
     signal.throwIfAborted();
     let image;
     try{
      const path='/face-preview?'+new URLSearchParams({event:eventId,media:photo.id});
      image=await createImageBitmap(await (await read(path,{signal})).blob());
      let measured=null;
      try{measured=measurePreview(image)}catch{}
      quality.push({id:photo.id,thumb:photo.thumb,title:photo.title,quality:measured});
      if(!qualityAudit){
       const result=await model.detect(image);
       const faces=result.face||[];
       addFaces(working,faces,{id:photo.id,thumb:photo.thumb,title:photo.title},model.match.similarity,box=>facePortrait(image,box));
      }
     }catch(err){if(signal.aborted)throw err;failed++;if(quality.at(-1)?.id!==photo.id)quality.push({id:photo.id,thumb:photo.thumb,title:photo.title,quality:null})}
     finally{image?.close()}
     checked++;
     if(checked%10===0)setQualityRows([...quality]);
     setStatus('ตรวจแล้ว '+checked.toLocaleString('th-TH')+' รูป'+(qualityAudit?'':' · พบ '+working.length.toLocaleString('th-TH')+' กลุ่ม'));
     await new Promise(resolve=>setTimeout(resolve,0));
    }
    cursor=data.nextCursor;
   }while(cursor);
   signal.throwIfAborted();
  }catch(err){if(!signal.aborted)setError(err.message)}
  finally{
   if(run.current===controller){
    run.current=null;setQualityRows([...quality]);
    if(!signal.aborted||checked){
     setGroups(working.map(({id,portrait,photos})=>({id,portrait,photos:[...photos.values()]})));
     setStatus((signal.aborted?'หยุดตรวจ · ':'')+'ตรวจ '+checked+' รูป'+(qualityAudit?'':' · พบ '+working.length+' กลุ่ม')+(failed?' · โหลดหรือตรวจไม่สำเร็จ '+failed+' รูป':''));
    }else setStatus('หยุดตรวจแล้ว');
    setScanning(false);
   }
  }
 }
 function openGroup(next){
  setGroup(next);setExcluded(new Set());setConfirmed(new Set());setPlayer('');setError('');
 }
 async function apply(){
  if(saveLock.current||!group||!player)return;
  const ids=group.photos.filter(photo=>confirmed.has(photo.id)&&!excluded.has(photo.id)).map(photo=>photo.id);
  if(!ids.length)return;
  saveLock.current=true;setSaving(true);setError('');
  let tagged=0;
  try{
   for(let index=0;index<ids.length;index+=500){
    const mediaIds=ids.slice(index,index+500);
    await read('/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'tag-many',eventId,playerId:player,mediaIds})});
    tagged+=mediaIds.length;
   }
   setStatus('บันทึกแท็กแล้ว '+tagged+' รูป');setGroup(null);
   await onTagged?.();
  }catch(err){setError(err.message+(tagged?' · บันทึกแล้ว '+tagged+' รูป':''))}
  finally{saveLock.current=false;setSaving(false)}
 }
 return <section className="fga-face-groups" aria-label="จัดกลุ่มใบหน้า">
  <h3>จัดกลุ่มใบหน้า</h3>
  <p>ระบบเสนอรูปที่น่าจะเป็นคนเดียวกัน เปิดกลุ่มเพื่อตรวจรูป แล้วเลือกนักเตะก่อนบันทึกแท็ก</p>
  <div className="fga-actions">
   {scanning?<button className="fga-chip" type="button" onClick={()=>run.current?.abort()}>หยุดจัดกลุ่ม</button>
    :<button className="fga-chip" type="button" disabled={saving} onClick={()=>scan(false)}>{groups.length?'จัดกลุ่มใหม่':'เริ่มจัดกลุ่มใบหน้า'}</button>}
   {!scanning&&<button className="fga-chip" type="button" disabled={saving} onClick={()=>scan(true)}>ตรวจคุณภาพภาพเท่านั้น</button>}
  </div>
  {qualityRows.length>0&&<section style={{margin:'12px 0',padding:14,borderRadius:16,background:'#f5f5f6',minWidth:0}} aria-label="ผลตรวจคุณภาพภาพ">
   <h4>คุณภาพภาพตัวอย่าง</h4>
   <p>ตรวจ {stats.total} รูป · ผ่าน {stats.passed} · ควรตรวจ {stats.review} · อ่านภาพไม่สำเร็จ {stats.failed}</p>
   <p>วัดจาก Thumbnail ที่ระบบใช้อยู่ ไม่ใช่ไฟล์ต้นฉบับ และไม่ใช่คะแนนความแม่นยำในการระบุตัวบุคคล</p>
   <button className="fga-chip" type="button" onClick={()=>setQualityOpen(v=>!v)} aria-expanded={qualityOpen}>{qualityOpen?'ซ่อนรายละเอียด':'ดูรายละเอียด'}</button>
   {qualityOpen&&<><label>แสดงผล<select value={qualityFilter} onChange={e=>setQualityFilter(e.target.value)}><option value="review">ควรตรวจสอบ</option><option value="failed">อ่านภาพไม่สำเร็จ</option><option value="all">ทั้งหมด</option></select></label>
    <div className="fga-face-grid">{qualityRows.filter(r=>qualityFilter==='all'||(qualityFilter==='failed'?!r.quality:!!r.quality?.flags.length)).map(r=><div key={r.id} style={{minWidth:0,overflowWrap:'anywhere'}}><img src={r.thumb} alt={r.title||'ภาพตัวอย่าง'} loading="lazy"/><small>{r.quality?r.quality.width+' × '+r.quality.height+' px · '+(r.quality.flags.map(f=>flagLabels[f]).join(', ')||'ผ่านเกณฑ์เบื้องต้น'):'อ่านภาพไม่สำเร็จ'}</small></div>)}</div></>}
  </section>}
  {status&&<p role="status">{status}</p>}
  {error&&<p className="fga-message" role="alert">{error}</p>}
  {!group&&groups.length>0&&<div className="fga-face-grid">{groups.map(item=>
   <button key={item.id} type="button" onClick={()=>openGroup(item)}><img src={item.portrait} alt="" loading="lazy"/><strong>บุคคลที่ {item.id}</strong><span>{item.photos.length} รูป</span></button>
  )}</div>}
  {group&&<>
   <button className="fga-link" type="button" disabled={saving} onClick={()=>setGroup(null)}>‹ ทุกบุคคล</button>
   <h4>บุคคลที่ {group.id}</h4><p>เลือกยืนยันเฉพาะรูปที่ตรวจแล้วด้วยตนเอง ({confirmed.size}/{group.photos.length})</p>
   <div className="fga-face-grid">{group.photos.map(photo=>
    <label key={photo.id}><img src={photo.thumb} alt={photo.title||'รูปในกลุ่ม'} loading="lazy"/><span><input type="checkbox" checked={confirmed.has(photo.id)&&!excluded.has(photo.id)} disabled={saving} onChange={e=>{const checked=e.target.checked;setConfirmed(previous=>{const next=new Set(previous);if(checked)next.add(photo.id);else next.delete(photo.id);return next});setExcluded(previous=>{const next=new Set(previous);next.delete(photo.id);return next})}}/>ยืนยันรูปนี้</span></label>
   )}</div>
   <label>เลือกนักเตะ<select value={player} onChange={e=>setPlayer(e.target.value)} disabled={saving||!players.length}>
    <option value="">เลือกชื่อ</option>{players.map(p=><option key={p.id} value={p.id}>{p.name}{p.jersey?' #'+p.jersey:''}</option>)}
   </select></label>
   {!players.length&&<p>เพิ่มรายชื่อนักเตะในอัลบั้มก่อนบันทึกแท็ก</p>}
   <button className="fga-primary" type="button" disabled={saving||!player||confirmed.size===0} onClick={apply}>{saving?'กำลังบันทึก…':'บันทึกแท็ก '+confirmed.size+' รูป'}</button>
  </>}
 </section>;
}
