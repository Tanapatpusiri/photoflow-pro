"use client";
import {useEffect,useRef,useState} from 'react';
import {addFaces,faceModel} from './face-model';

const api='/api/football-gallery/admin';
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

// Server-side grouping (private face engine): progress and groups are saved, so a refresh does not
// rescan. Without the engine (FG_FACE_ENGINE_URL not bound) the older in-browser scan is used.
const serverProgress=s=>'ตรวจแล้ว '+(s.done+s.failed+s.skipped).toLocaleString('th-TH')+' จาก '+s.photos.toLocaleString('th-TH')+' รูป · พบ '+s.groups.toLocaleString('th-TH')+' กลุ่ม'
 +(s.failed?' · ตรวจไม่สำเร็จ '+s.failed.toLocaleString('th-TH')+' รูป':'')
 +(s.error==='TOO_MANY_FACES'?' · ใบหน้ามากเกินไป กรุณาแยกเป็นวันแข่งขัน':'');
const serverGroups=people=>(people||[]).map(p=>({id:p.person,portrait:null,cover:p.cover,photos:p.photos}));

export default function FaceGroups({eventId,players,autoStart,onStarted,onTagged}){
 const [groups,setGroups]=useState([]),[group,setGroup]=useState(null),[excluded,setExcluded]=useState(new Set()),[player,setPlayer]=useState('');
 const [status,setStatus]=useState(''),[error,setError]=useState(''),[scanning,setScanning]=useState(false),[saving,setSaving]=useState(false);
 const [server,setServer]=useState(null),[basis,setBasis]=useState(false);
 const run=useRef(null);
 const processedRequest=useRef(0);
 const pendingStart=useRef(false);
 const triedPortraits=useRef(new Set());
 const saveLock=useRef(false);
 useEffect(()=>()=>run.current?.abort(),[]);
 useEffect(()=>{
  let live=true;
  setServer(null);
  const browserMode=()=>{setServer(false);if(pendingStart.current){pendingStart.current=false;scan()}};
  read('/face-groups?'+new URLSearchParams({event:eventId})).then(r=>r.json()).then(d=>{
   if(!live)return;
   if(!d.engine)return browserMode();
   setServer(d);setGroups(serverGroups(d.people));
   if(d.grouped||d.done)setStatus(serverProgress(d));
   const requested=pendingStart.current;pendingStart.current=false;
   if(d.needsWork||(requested&&d.confirmed))runServer(d);
  }).catch(()=>{if(live)browserMode()});
  return ()=>{live=false};
 },[eventId]);
 useEffect(()=>{
  if(!autoStart||autoStart===processedRequest.current)return;
  processedRequest.current=autoStart;onStarted?.();
  if(server===null)pendingStart.current=true;
  else if(server){if(server.confirmed)runServer(server)}
  else scan();
 },[autoStart]);
 // Portraits for saved groups: cropped in the browser from the admin THUMB with the stored face box.
 useEffect(()=>{
  const todo=groups.filter(g=>!g.portrait&&g.cover&&!triedPortraits.current.has(g.cover.media+':'+g.cover.box));
  if(!server||!todo.length)return;
  const controller=new AbortController(),signal=controller.signal;
  (async()=>{
   for(const g of todo){
    let image;
    try{
     const path='/face-preview?'+new URLSearchParams({event:eventId,media:g.cover.media});
     image=await createImageBitmap(await (await read(path,{signal})).blob());
     const [x,y,w,h]=g.cover.box,portrait=facePortrait(image,[x*image.width,y*image.height,w*image.width,h*image.height]);
     if(!signal.aborted)setGroups(prev=>prev.map(p=>p.id===g.id&&p.cover===g.cover?{...p,portrait}:p));
    }catch{if(signal.aborted)return;triedPortraits.current.add(g.cover.media+':'+g.cover.box)}
    finally{image?.close()}
   }
  })();
  return ()=>controller.abort();
 },[server,groups.map(g=>g.id+':'+(g.portrait?1:0)).join()]);

 async function post(body,signal){
  return (await read('/face-groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventId,...body}),signal})).json();
 }
 async function runServer(current,restart=false){
  if(run.current||saveLock.current)return;
  pendingStart.current=false;
  const controller=new AbortController(),signal=controller.signal;
  run.current=controller;
  setScanning(true);setError('');setGroup(null);
  try{
   let s=current;
   if(!s.confirmed)s=await post({action:'confirm',confirmed:true},signal);
   if(restart){setGroups([]);s=await post({action:'restart'},signal)}
   setStatus('กำลังจัดกลุ่มใบหน้า…');
   while(s.needsWork){
    signal.throwIfAborted();
    s=await post({action:'step'},signal);
    setServer(s);setStatus(serverProgress(s));
   }
   const d=await (await read('/face-groups?'+new URLSearchParams({event:eventId}),{signal})).json();
   if(d.engine){setServer(d);setGroups(serverGroups(d.people));setStatus(serverProgress(d))}
  }catch(err){if(!signal.aborted)setError(err.message)}
  finally{
   if(run.current===controller){
    run.current=null;setScanning(false);
    if(signal.aborted)setStatus('หยุดจัดกลุ่มแล้ว · ส่วนที่ตรวจแล้วถูกบันทึกไว้');
   }
  }
 }
 async function purge(){
  if(run.current||saveLock.current)return;
  if(!confirm('ลบข้อมูลใบหน้าทั้งหมดของอัลบั้มนี้? แท็กนักเตะที่บันทึกแล้วจะยังอยู่'))return;
  saveLock.current=true;setSaving(true);setError('');
  try{
   await post({action:'purge'});
   setGroups([]);setGroup(null);setBasis(false);
   const d=await (await read('/face-groups?'+new URLSearchParams({event:eventId}))).json();
   setServer(d.engine?d:false);setStatus('ลบข้อมูลใบหน้าของอัลบั้มนี้แล้ว');
  }catch(err){setError(err.message)}
  finally{saveLock.current=false;setSaving(false)}
 }

 async function scan(){
  if(run.current||saveLock.current)return;
  const controller=new AbortController(),signal=controller.signal;
  run.current=controller;
  setScanning(true);setError('');setGroup(null);setGroups([]);setStatus('กำลังเตรียมระบบจัดกลุ่มใบหน้า…');
  let checked=0,failed=0;
  const working=[];
  try{
   const model=await faceModel();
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
      const result=await model.detect(image);
      const faces=result.face||[];
      addFaces(working,faces,{id:photo.id,thumb:photo.thumb,title:photo.title},model.match.similarity,box=>facePortrait(image,box));
     }catch(err){if(signal.aborted)throw err;failed++}
     finally{image?.close()}
     checked++;
     setStatus('ตรวจแล้ว '+checked.toLocaleString('th-TH')+' รูป · พบ '+working.length.toLocaleString('th-TH')+' กลุ่ม');
     await new Promise(resolve=>setTimeout(resolve,0));
    }
    cursor=data.nextCursor;
   }while(cursor);
   signal.throwIfAborted();
  }catch(err){if(!signal.aborted)setError(err.message)}
  finally{
   if(run.current===controller){
    run.current=null;
    if(!signal.aborted||checked){
     setGroups(working.map(({id,portrait,photos})=>({id,portrait,photos:[...photos.values()]})));
     setStatus((signal.aborted?'หยุดตรวจ · ':'')+'ตรวจ '+checked+' รูป · พบ '+working.length+' กลุ่ม'+(failed?' · โหลดหรือตรวจไม่สำเร็จ '+failed+' รูป':''));
    }else setStatus('หยุดตรวจแล้ว');
    setScanning(false);
   }
  }
 }
 function openGroup(next){
  setGroup(next);setExcluded(new Set());setPlayer('');setError('');
 }
 async function apply(){
  if(saveLock.current||!group||!player)return;
  const ids=group.photos.filter(photo=>!excluded.has(photo.id)).map(photo=>photo.id);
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
  {server&&!server.confirmed&&<label className="fga-check"><input type="checkbox" checked={basis} disabled={scanning||saving} onChange={e=>setBasis(e.target.checked)}/>ผู้ปกครองของนักเตะในอัลบั้มนี้ยินยอมให้ระบบประมวลผลใบหน้าเพื่อจัดกลุ่มรูป ข้อมูลใบหน้าใช้เฉพาะในหน้านี้และลบได้ทุกเมื่อ</label>}
  <div className="fga-actions">
   {scanning?<button className="fga-chip" type="button" onClick={()=>run.current?.abort()}>หยุดจัดกลุ่ม</button>
    :server===null?<button className="fga-chip" type="button" disabled>เริ่มจัดกลุ่มใบหน้า</button>
    :server?<>
     <button className="fga-chip" type="button" disabled={saving||(!server.confirmed&&!basis)} onClick={()=>runServer(server,server.grouped||server.done>0)}>{server.grouped||server.done>0?'จัดกลุ่มใหม่':'เริ่มจัดกลุ่มใบหน้า'}</button>
     {server.confirmed&&<button className="fga-link" type="button" disabled={saving} onClick={purge}>ลบข้อมูลใบหน้า</button>}
    </>
    :<button className="fga-chip" type="button" disabled={saving} onClick={scan}>{groups.length?'จัดกลุ่มใหม่':'เริ่มจัดกลุ่มใบหน้า'}</button>}
  </div>
  {status&&<p role="status">{status}</p>}
  {error&&<p className="fga-message" role="alert">{error}</p>}
  {!group&&groups.length>0&&<div className="fga-face-grid">{groups.map(item=>
   <button key={item.id} type="button" onClick={()=>openGroup(item)}><img src={item.portrait||item.photos[0]?.thumb||undefined} alt="" loading="lazy"/><strong>บุคคลที่ {item.id}</strong><span>{item.photos.length} รูป</span></button>
  )}</div>}
  {group&&<>
   <button className="fga-link" type="button" disabled={saving} onClick={()=>setGroup(null)}>‹ ทุกบุคคล</button>
   <h4>บุคคลที่ {group.id}</h4>
   <div className="fga-face-grid">{group.photos.map(photo=>
    <label key={photo.id}><img src={photo.thumb} alt={photo.title||'รูปในกลุ่ม'} loading="lazy"/><span><input type="checkbox" checked={!excluded.has(photo.id)} disabled={saving} onChange={()=>setExcluded(previous=>{const next=new Set(previous);if(next.has(photo.id))next.delete(photo.id);else next.add(photo.id);return next})}/>ใช้รูปนี้</span></label>
   )}</div>
   <label>เลือกนักเตะ<select value={player} onChange={e=>setPlayer(e.target.value)} disabled={saving||!players.length}>
    <option value="">เลือกชื่อ</option>{players.map(p=><option key={p.id} value={p.id}>{p.name}{p.jersey?' #'+p.jersey:''}</option>)}
   </select></label>
   {!players.length&&<p>เพิ่มรายชื่อนักเตะในอัลบั้มก่อนบันทึกแท็ก</p>}
   <button className="fga-primary" type="button" disabled={saving||!player||excluded.size===group.photos.length} onClick={apply}>{saving?'กำลังบันทึก…':'บันทึกแท็ก '+(group.photos.length-excluded.size)+' รูป'}</button>
  </>}
 </section>;
}
