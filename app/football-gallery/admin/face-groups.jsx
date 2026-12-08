"use client";
import {useEffect,useRef,useState} from 'react';
import {oneTagField} from './tag-choices';
import QuickAddPlayer from './quick-add-player';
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
const n=value=>Number(value||0).toLocaleString('th-TH');
const SECONDS_PER_PHOTO=2.6;
// The biggest groups first (mostly the team); the rest open in steps, smallest last.
const INITIAL_GROUPS=12,MORE_GROUPS=24;
const minutes=seconds=>seconds<60?'ไม่ถึง 1 นาที':'ประมาณ '+n(Math.ceil(seconds/60))+' นาที';
const processed=s=>s.done+s.failed+s.skipped;
// Which groups were tagged is remembered on this device (player id and photo count only, no names)
// until the album is grouped again, so the badges survive a reload during a long tagging session.
const memoryKey=eventId=>'fga-face-tagged:'+eventId;
function recall(eventId,groupedAt){
 try{const d=JSON.parse(localStorage.getItem(memoryKey(eventId))||'null');return groupedAt&&d?.groupedAt===groupedAt&&d.tagged&&typeof d.tagged==='object'?d.tagged:{}}catch{return {}}
}
function remember(eventId,groupedAt,tagged){
 try{if(groupedAt)localStorage.setItem(memoryKey(eventId),JSON.stringify({groupedAt,tagged}));else localStorage.removeItem(memoryKey(eventId))}catch{}
}
const serverGroups=people=>(people||[]).map(p=>({id:p.person,portrait:null,cover:p.cover,photos:p.photos,similar:p.similar||[]}));
// added: photos that gained the tag now (the rest of the group already had it).
function tagMessage(name,count,added){
 if(added===count)return 'แท็ก '+name+' '+n(count)+' รูปแล้ว';
 if(!added)return 'ทั้ง '+n(count)+' รูปมีแท็ก '+name+' อยู่แล้ว';
 return 'แท็ก '+name+' เพิ่ม '+n(added)+' รูป (อีก '+n(count-added)+' รูปมีแท็กอยู่แล้ว)';
}

const Icon={
 back:<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
 forward:<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
 check:<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 10.5 3.2 3.2L15 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>,
 face:<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.6"/><circle cx="9.2" cy="10.5" r="1" fill="currentColor"/><circle cx="14.8" cy="10.5" r="1" fill="currentColor"/><path d="M9 14.6c1.6 1.4 4.4 1.4 6 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>,
 group:<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="9" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.6"/><circle cx="16.5" cy="10" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.6"/><path d="M3.5 19c.8-3 3-4.6 5.5-4.6s4.7 1.6 5.5 4.6M14.6 15.2c2.6-.5 4.9.9 5.9 3.8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>,
 tag:<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.6V5.2c0-.7.5-1.2 1.2-1.2h7.4L20 11.4 12.4 19 4 12.6Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/></svg>
};

// One photo in a group: the face is zoomed to the middle of a square tile (CSS only, so it works for
// any photo shape), or the whole photo is shown with a ring around the face.
function PhotoTile({photo,out,whole,disabled,onToggle}){
 const [x,y,w,h]=photo.box||[];
 const zoom=photo.box?Math.min(8,Math.max(1,0.42/Math.max(w,h*0.75))):1;
 return <button type="button" className={'fga-fg-photo'+(out?' is-out':'')} aria-pressed={!out} disabled={disabled} onClick={onToggle}>
  <span className={'fga-fg-frame'+(!photo.box?' is-cover':whole?' is-whole':'')}>
   {photo.thumb?<img src={photo.thumb} alt={photo.title||'รูปในกลุ่ม'} loading="lazy" decoding="async"
     style={!whole&&photo.box?{width:zoom*100+'%',transform:`translate(${-(x+w/2)*100}%,${-(y+h/2)*100}%)`}:undefined}/>
    :<span className="fga-fg-nophoto">ไม่มีภาพตัวอย่าง</span>}
   {whole&&photo.box&&photo.thumb&&<i className="fga-fg-ring" style={{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'}}/>}
  </span>
  {out&&<span className="fga-fg-mark">ไม่ใช่</span>}
 </button>;
}

// players: children in this album (for the roster); choices: who can be tagged (the whole registry).
export default function FaceGroups({eventId,players,choices,onRegistryAdded,autoStart,onStarted,onTagged}){
 const options=choices||players;
 const nameOf=id=>(options.find(p=>p.id===id)||players.find(p=>p.id===id))?.name;
 const [groups,setGroups]=useState([]),[group,setGroup]=useState(null),[excluded,setExcluded]=useState(new Set()),[player,setPlayer]=useState('');
 const [status,setStatus]=useState(''),[error,setError]=useState(''),[scanning,setScanning]=useState(false),[saving,setSaving]=useState(false);
 const [server,setServer]=useState(null),[basis,setBasis]=useState(false);
 const [eta,setEta]=useState(null),[whole,setWhole]=useState(false),[tagged,setTagged]=useState({}),[limit,setLimit]=useState(INITIAL_GROUPS);
 // undo: the last tag (photos it added, the group's earlier tag); awake: the screen is kept on
 // during grouping; suggested: a name the admin can apply in one tap.
 const [undo,setUndo]=useState(null),[awake,setAwake]=useState(false),[suggested,setSuggested]=useState(null);
 const run=useRef(null);
 const processedRequest=useRef(0);
 const pendingStart=useRef(false);
 const triedPortraits=useRef(new Set());
 const saveLock=useRef(false);
 const pace=useRef(null);
 const top=useRef(null);
 useEffect(()=>()=>run.current?.abort(),[]);
 useEffect(()=>{
  let live=true;
  setServer(null);setTagged({});setLimit(INITIAL_GROUPS);setUndo(null);
  const browserMode=()=>{setServer(false);if(pendingStart.current){pendingStart.current=false;scan()}};
  read('/face-groups?'+new URLSearchParams({event:eventId})).then(r=>r.json()).then(d=>{
   if(!live)return;
   if(!d.engine)return browserMode();
   setServer(d);setGroups(serverGroups(d.people));setTagged(recall(eventId,d.groupedAt));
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
 // Keeps the screen on while this page is grouping, so a locked phone does not stop the run
 // (Screen Wake Lock: Safari iOS 18.4+, Chrome). Released when the page is hidden; taken again on return.
 useEffect(()=>{
  if(!scanning||typeof navigator==='undefined'||!navigator.wakeLock)return;
  let lock=null,stopped=false;
  const acquire=async()=>{
   if(stopped||document.visibilityState!=='visible'||(lock&&!lock.released))return;
   try{
    const next=await navigator.wakeLock.request('screen');
    if(stopped){next.release().catch(()=>{});return}
    lock=next;setAwake(true);
    next.addEventListener('release',()=>{if(lock===next)setAwake(false)});
   }catch{setAwake(false)}
  };
  acquire();
  document.addEventListener('visibilitychange',acquire);
  return ()=>{stopped=true;document.removeEventListener('visibilitychange',acquire);lock?.release().catch(()=>{});setAwake(false)};
 },[scanning]);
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
 // Remaining time from the pace measured in this run (a fixed estimate until two steps are done).
 function trackPace(s){
  const now=Date.now();
  if(!pace.current)pace.current={t:now,done:processed(s),steps:0};
  else pace.current.steps++;
  const made=processed(s)-pace.current.done,secondsPerPhoto=pace.current.steps>=2&&made>0?(now-pace.current.t)/1000/made:SECONDS_PER_PHOTO;
  setEta(s.pending>0?s.pending*secondsPerPhoto:null);
 }
 async function runServer(current,restart=false){
  if(run.current||saveLock.current)return;
  pendingStart.current=false;
  const controller=new AbortController(),signal=controller.signal;
  run.current=controller;pace.current=null;
  setScanning(true);setError('');setGroup(null);setStatus('');setUndo(null);
  try{
   let s=current;
   if(!s.confirmed)s=await post({action:'confirm',confirmed:true},signal);
   if(restart){setGroups([]);setTagged({});setLimit(INITIAL_GROUPS);s=await post({action:'restart'},signal)}
   setServer(s);trackPace(s);
   while(s.needsWork){
    signal.throwIfAborted();
    s=await post({action:'step'},signal);
    setServer(s);trackPace(s);
   }
   const d=await (await read('/face-groups?'+new URLSearchParams({event:eventId}),{signal})).json();
   if(d.engine){setServer(d);setGroups(serverGroups(d.people));setTagged(recall(eventId,d.groupedAt))}
  }catch(err){if(!signal.aborted)setError(err.message)}
  finally{
   if(run.current===controller){
    run.current=null;setScanning(false);setEta(null);
    if(signal.aborted)setStatus('หยุดไว้ก่อน · รูปที่ตรวจแล้วถูกบันทึกไว้ กดทำต่อได้ทุกเมื่อ');
   }
  }
 }
 async function regroup(){
  if(!server||run.current||saveLock.current)return;
  if(!confirm('จัดกลุ่มใหม่ทั้งหมด? ระบบจะตรวจทุกรูปใหม่ ('+minutes(server.photos*SECONDS_PER_PHOTO)+') แท็กนักเตะที่บันทึกแล้วจะยังอยู่'))return;
  runServer(server,true);
 }
 async function purge(){
  if(run.current||saveLock.current)return;
  if(!confirm('ลบข้อมูลใบหน้าทั้งหมดของอัลบั้มนี้? แท็กนักเตะที่บันทึกแล้วจะยังอยู่'))return;
  saveLock.current=true;setSaving(true);setError('');
  try{
   await post({action:'purge'});
   setGroups([]);setGroup(null);setBasis(false);setTagged({});setUndo(null);setLimit(INITIAL_GROUPS);remember(eventId,null);
   const d=await (await read('/face-groups?'+new URLSearchParams({event:eventId}))).json();
   setServer(d.engine?d:false);setStatus('ลบข้อมูลใบหน้าของอัลบั้มนี้แล้ว');
  }catch(err){setError(err.message)}
  finally{saveLock.current=false;setSaving(false)}
 }

 async function scan(){
  if(run.current||saveLock.current)return;
  const controller=new AbortController(),signal=controller.signal;
  run.current=controller;
  setScanning(true);setError('');setGroup(null);setGroups([]);setTagged({});setUndo(null);setLimit(INITIAL_GROUPS);setStatus('กำลังเตรียมระบบจัดกลุ่มใบหน้า…');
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
     setStatus('ตรวจแล้ว '+n(checked)+' รูป · พบ '+n(working.length)+' คน');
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
     setStatus((signal.aborted?'หยุดตรวจ · ':'')+'ตรวจ '+n(checked)+' รูป · พบ '+n(working.length)+' คน'+(failed?' · โหลดหรือตรวจไม่สำเร็จ '+n(failed)+' รูป':''));
    }else setStatus('หยุดตรวจแล้ว');
    setScanning(false);
   }
  }
 }
 // Next group to look at after this one: the following untagged group, wrapping to the start.
 function nextGroup(id,marks){
  const i=groups.findIndex(g=>g.id===id);
  return groups.find((g,k)=>k>i&&!marks[g.id])||groups.find((g,k)=>k<i&&!marks[g.id])||null;
 }
 // Groups that look like this one (best first), as offered by the server.
 const alikeOf=g=>(g?.similar||[]).map(id=>groups.find(x=>x.id===id)).filter(Boolean);
 function openGroup(next,{suggest=null,preset}={}){
  setGroup(next);setExcluded(new Set());setPlayer(preset??tagged[next.id]?.player??'');setError('');setSuggested(suggest);
  const index=groups.findIndex(g=>g.id===next.id);
  if(index>=limit)setLimit(index+1);
  requestAnimationFrame(()=>top.current?.scrollIntoView({block:'start',behavior:'smooth'}));
 }
 function closeGroup(){
  const id=group?.id;setGroup(null);setSuggested(null);
  requestAnimationFrame(()=>document.getElementById('fga-fg-person-'+id)?.focus({preventScroll:false}));
 }
 function toggle(id){
  setExcluded(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next});
 }
 // Tags the group, then goes straight on: to a group that looks like the same child if the server
 // found one (the name is offered, not filled in), otherwise to the next untagged group.
 async function apply(){
  if(saveLock.current||!group||!player)return;
  const ids=group.photos.filter(photo=>!excluded.has(photo.id)).map(photo=>photo.id);
  if(!ids.length)return;
  saveLock.current=true;setSaving(true);setError('');
  const name=nameOf(player)||'',previous=tagged[group.id];
  // who: the child's id in this album. A registry child gets one with the first tag (r.tagged).
  let count=0,known=true,who=player;const added=[];
  try{
   for(let index=0;index<ids.length;index+=500){
    const mediaIds=ids.slice(index,index+500);
    const r=await (await read('/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'tag-many',eventId,...oneTagField(who),mediaIds})})).json();
    count+=mediaIds.length;
    if(r.tagged)who=r.tagged;
    if(Array.isArray(r.added))added.push(...r.added);else known=false;
   }
   const next={...tagged,[group.id]:{player:who,count}};
   setTagged(next);if(server)remember(eventId,server.groupedAt,next);
   setUndo(known?{group:group.id,player:who,name,added,previous}:null);
   const alike=alikeOf(group).find(g=>!next[g.id]),upcoming=alike||nextGroup(group.id,next);
   setStatus(tagMessage(name,count,known?added.length:count)+(alike?' · ต่อด้วยกลุ่มที่หน้าคล้าย '+name:upcoming?' · ต่อด้วยคนถัดไป':''));
   if(upcoming)openGroup(upcoming,{suggest:alike?who:null,preset:''});else closeGroup();
   await onTagged?.();
  }catch(err){
   setError(err.message+(count?' · บันทึกแล้ว '+n(count)+' รูป':''));
   if(known&&added.length){setUndo({group:group.id,player:who,name,added,previous});setStatus('แท็ก '+name+' ได้บางส่วน '+n(added.length)+' รูป')}
  }
  finally{saveLock.current=false;setSaving(false)}
 }
 // Takes back exactly the tags the last action added, restores the group's earlier tag and reopens it.
 async function undoTag(){
  if(saveLock.current||!undo)return;
  saveLock.current=true;setSaving(true);setError('');
  try{
   for(let index=0;index<undo.added.length;index+=500)
    await read('/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'untag-many',eventId,playerId:undo.player,mediaIds:undo.added.slice(index,index+500)})});
   const next={...tagged};
   if(undo.previous)next[undo.group]=undo.previous;else delete next[undo.group];
   setTagged(next);if(server)remember(eventId,server.groupedAt,next);
   setUndo(null);setStatus('เลิกแท็ก '+undo.name+' แล้ว ตรวจกลุ่มนี้ใหม่ได้เลย');
   const back=groups.find(g=>g.id===undo.group);
   if(back)openGroup(back,{preset:undo.previous?.player||''});
   await onTagged?.();
  }catch(err){setError(err.message)}
  finally{saveLock.current=false;setSaving(false)}
 }

 const busy=scanning||saving;
 const needConsent=!!server&&!server.confirmed&&!scanning;
 const unfinished=!!server&&server.confirmed&&!scanning&&(server.pending>0||server.needsWork);
 const done=server?processed(server):0;
 const percent=server&&server.photos?Math.min(100,Math.round(done/server.photos*100)):0;
 const taggedCount=Object.keys(tagged).length;
 const taggedName=id=>tagged[id]&&(nameOf(tagged[id].player)||'แท็กแล้ว');
 const label=g=>taggedName(g.id)||'คนที่ '+(groups.findIndex(x=>x.id===g.id)+1);
 // Groups are ordered by photo count; the first ones (mostly the team) show first, tagged ones always.
 const ranked=groups.map((item,index)=>({item,index}));
 const shown=ranked.filter(({item,index})=>index<limit||tagged[item.id]);
 const rest=ranked.filter(({item,index})=>!(index<limit||tagged[item.id])),more=rest.slice(0,MORE_GROUPS);
 const keep=group?group.photos.length-excluded.size:0;
 // Which children of the album already have tagged photos (from the album's player list).
 const roster=players.length&&players.every(p=>Number.isFinite(Number(p.photos)))?players.filter(p=>!(Number(p.photos)>0)):null;
 const alike=group?alikeOf(group):[];
 const upcoming=group?nextGroup(group.id,tagged):null;
 // A name to offer: from the group just tagged, or from a tagged group that looks like this one.
 const offer=group&&(suggested||alike.map(g=>tagged[g.id]?.player).find(Boolean));
 const offerName=offer&&nameOf(offer);
 const notice=status&&<div className="fga-fg-note" role="status"><p>{status}</p>
  {undo&&<button className="fga-fg-undo" type="button" disabled={busy} onClick={undoTag}>เลิกทำ</button>}</div>;

 return <section className="fga-face-groups" aria-label="จัดกลุ่มใบหน้า" ref={top}>
  {!group&&<header className="fga-fg-head">
   <span className="fga-fg-icon">{Icon.face}</span>
   <div><h3>จัดกลุ่มใบหน้า</h3><p>รวมรูปของเด็กคนเดียวกันไว้ด้วยกัน แล้วแท็กชื่อทีเดียวทั้งกลุ่ม</p></div>
  </header>}

  {server===null&&<p className="fga-fg-muted" role="status">กำลังโหลด…</p>}

  {needConsent&&<div className="fga-fg-start">
   <ol className="fga-fg-steps">
    <li><span>{Icon.face}</span>ระบบหาใบหน้าในทุกรูป</li>
    <li><span>{Icon.group}</span>รวมรูปที่เป็นคนเดียวกัน</li>
    <li><span>{Icon.tag}</span>คุณเลือกชื่อนักเตะให้แต่ละกลุ่ม</li>
   </ol>
   <p className="fga-fg-muted">{n(server.photos)} รูป · ใช้เวลา{minutes(server.photos*SECONDS_PER_PHOTO)} · เปิดหน้านี้ไว้จนเสร็จ</p>
   <label className="fga-check fga-fg-consent"><input type="checkbox" checked={basis} disabled={busy} onChange={e=>setBasis(e.target.checked)}/><span>ผู้ปกครองของนักเตะในอัลบั้มนี้ยินยอมให้ระบบประมวลผลใบหน้าเพื่อจัดกลุ่มรูป ข้อมูลใบหน้าใช้เฉพาะในหน้านี้และลบได้ทุกเมื่อ</span></label>
   <button className="fga-primary fga-fg-cta" type="button" disabled={busy||!basis||!server.photos} onClick={()=>runServer(server)}>เริ่มจัดกลุ่มใบหน้า</button>
   {!server.photos&&<p className="fga-fg-muted">ยังไม่มีรูปในอัลบั้มนี้ อัปโหลดรูปก่อนแล้วกลับมาที่นี่</p>}
  </div>}

  {server&&(scanning||unfinished)&&<div className="fga-fg-run">
   <div className="fga-fg-run-head"><strong>{scanning?'กำลังจัดกลุ่ม…':'จัดกลุ่มยังไม่เสร็จ'}</strong><span>{percent}%</span></div>
   <div className="fga-progress" role="progressbar" aria-label="ความคืบหน้าการจัดกลุ่มใบหน้า" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{width:percent+'%'}}/></div>
   <p className="fga-fg-muted" role="status">ตรวจแล้ว {n(done)} จาก {n(server.photos)} รูป · พบ {n(server.faces)} ใบหน้า{scanning&&eta?' · เหลือ'+minutes(eta):''}</p>
   {scanning?<>
    <p className="fga-fg-hint">{awake?'หน้าจอจะเปิดค้างไว้จนเสร็จ':'เปิดหน้านี้ไว้จนเสร็จ'} ถ้าออกจากหน้านี้ ระบบจะทำต่อจากเดิมเมื่อกลับมา</p>
    <button className="fga-chip" type="button" onClick={()=>run.current?.abort()}>หยุดไว้ก่อน</button>
   </>:<button className="fga-primary fga-fg-cta" type="button" disabled={busy} onClick={()=>runServer(server)}>ทำต่อ</button>}
  </div>}

  {server===false&&!group&&<div className="fga-fg-start">
   {scanning?<button className="fga-chip" type="button" onClick={()=>run.current?.abort()}>หยุดตรวจ</button>
    :<button className={groups.length?'fga-chip':'fga-primary fga-fg-cta'} type="button" disabled={saving} onClick={scan}>{groups.length?'ตรวจใหม่':'เริ่มจัดกลุ่มใบหน้า'}</button>}
   {scanning&&<div className="fga-progress is-busy" aria-hidden="true"><i/></div>}
  </div>}

  {!group&&notice}
  {error&&<p className="fga-message" role="alert">{error}</p>}

  {!group&&!scanning&&groups.length>0&&<>
   <div className="fga-fg-summary">
    <strong>พบ {n(groups.length)} คน</strong>
    {server&&<span>จาก {n(done)} รูป{server.failed?' · ตรวจไม่ได้ '+n(server.failed)+' รูป':''}</span>}
    {taggedCount>0&&<span className="fga-fg-done">{Icon.check}แท็กแล้ว {n(taggedCount)} กลุ่ม</span>}
   </div>
   {roster&&roster.length>0&&<div className="fga-fg-roster">
    <div className="fga-fg-run-head"><strong>นักเตะที่มีรูปแล้ว {n(players.length-roster.length)} จาก {n(players.length)} คน</strong></div>
    <div className="fga-progress" aria-hidden="true"><i style={{width:Math.round((players.length-roster.length)/players.length*100)+'%'}}/></div>
    <p className="fga-fg-muted">{roster.length?'ยังไม่มีรูป: '+roster.slice(0,4).map(p=>p.name).join(' · ')+(roster.length>4?' และอีก '+n(roster.length-4)+' คน':''):'นักเตะทุกคนมีรูปที่แท็กแล้ว'}</p>
   </div>}
   <p className="fga-fg-muted">แตะที่รูปหน้าเพื่อตรวจรูปและใส่ชื่อนักเตะ</p>
   <ul className="fga-fg-people">{shown.map(({item,index})=><li key={item.id}>
    <button id={'fga-fg-person-'+item.id} type="button" className={tagged[item.id]?'is-tagged':''} onClick={()=>openGroup(item)}>
     <span className="fga-fg-avatar">
      {item.portrait||(!server&&item.photos[0]?.thumb)?<img src={item.portrait||item.photos[0].thumb} alt="" loading="lazy"/>:<span className="fga-fg-avatar-empty">{Icon.face}</span>}
      {tagged[item.id]&&<span className="fga-fg-badge">{Icon.check}</span>}
     </span>
     <strong>{taggedName(item.id)||'คนที่ '+(index+1)}</strong>
     <span className="fga-fg-count">{n(item.photos.length)} รูป</span>
    </button>
   </li>)}</ul>
   {more.length>0&&<button className="fga-fg-few" type="button" onClick={()=>setLimit(more[more.length-1].index+1)}>แสดงอีก {n(more.length)} คน<span>ยังเหลือ {n(rest.length)} คน · กลุ่มท้าย ๆ รูปน้อย มักเป็นคนนอกทีม หรือคนเดียวกับกลุ่มด้านบน</span></button>}
  </>}

  {server&&server.confirmed&&!scanning&&!group&&<details className="fga-fg-more">
   <summary>ตัวเลือกเพิ่มเติม</summary>
   <div className="fga-actions">
    {(server.grouped||done>0)&&<button className="fga-chip" type="button" disabled={busy} onClick={regroup}>จัดกลุ่มใหม่ทั้งหมด</button>}
    <button className="fga-chip fga-chip-danger" type="button" disabled={busy} onClick={purge}>ลบข้อมูลใบหน้า</button>
   </div>
   <p className="fga-fg-muted">ลบข้อมูลใบหน้าแล้ว แท็กนักเตะที่บันทึกไว้ยังอยู่ และเริ่มจัดกลุ่มใหม่ได้เมื่อต้องการ</p>
  </details>}

  {group&&<div className="fga-fg-detail">
   <div className="fga-fg-nav">
    <button className="fga-fg-back" type="button" disabled={saving} onClick={closeGroup}>{Icon.back}ทุกคน</button>
    {upcoming&&<button className="fga-fg-back fga-fg-next" type="button" disabled={saving} onClick={()=>openGroup(upcoming)}>คนถัดไป{Icon.forward}</button>}
   </div>
   {notice}
   <div className="fga-fg-person">
    <span className="fga-fg-avatar">{group.portrait?<img src={group.portrait} alt=""/>:<span className="fga-fg-avatar-empty">{Icon.face}</span>}</span>
    <div><h4>{label(group)}</h4><p>{n(group.photos.length)} รูป · แตะรูปที่ไม่ใช่คนนี้เพื่อเอาออก</p></div>
   </div>
   {offerName&&offer!==player&&<div className="fga-fg-offer">
    <p>หน้าคล้าย <strong>{offerName}</strong> · ตรวจรูปก่อนแท็ก</p>
    <button type="button" disabled={saving} onClick={()=>setPlayer(offer)}>ใช้ชื่อนี้</button>
   </div>}
   {alike.length>0&&<div className="fga-fg-alike">
    <p>หน้าคล้ายกลุ่มนี้</p>
    <ul>{alike.map(g=><li key={g.id}><button type="button" disabled={saving} onClick={()=>openGroup(g,{suggest:tagged[group.id]?.player||null})}>
     <span className="fga-fg-avatar">{g.portrait?<img src={g.portrait} alt=""/>:<span className="fga-fg-avatar-empty">{Icon.face}</span>}{tagged[g.id]&&<span className="fga-fg-badge">{Icon.check}</span>}</span>
     <span><strong>{label(g)}</strong>{n(g.photos.length)} รูป</span>
    </button></li>)}</ul>
   </div>}
   {group.photos.some(photo=>photo.box)&&<div className="fga-fg-view" role="group" aria-label="มุมมองรูป">
    <button type="button" aria-pressed={!whole} onClick={()=>setWhole(false)}>เฉพาะใบหน้า</button>
    <button type="button" aria-pressed={whole} onClick={()=>setWhole(true)}>ทั้งรูป</button>
   </div>}
   <div className="fga-fg-photos">{group.photos.map(photo=><PhotoTile key={photo.id} photo={photo} out={excluded.has(photo.id)} whole={whole} disabled={saving} onToggle={()=>toggle(photo.id)}/>)}</div>
   <div className="fga-fg-bar">
    {options.length?<label><span>นักเตะในกลุ่มนี้</span><select value={player} onChange={e=>setPlayer(e.target.value)} disabled={saving}>
     <option value="">เลือกชื่อนักเตะ</option>{options.map(p=><option key={p.id} value={p.id}>{p.name}{p.jersey?' #'+p.jersey:''}</option>)}
    </select></label>:<p className="fga-fg-muted">ยังไม่มีรายชื่อนักเตะ กด "เพิ่มชื่อนักเตะ" ด้านล่าง</p>}
    <button className="fga-primary" type="button" disabled={saving||!player||!keep} onClick={apply}>{saving?'กำลังบันทึก…':'แท็ก '+n(keep)+' รูป'}</button>
    <QuickAddPlayer choices={options} disabled={saving} onAdded={row=>{onRegistryAdded?.(row);setPlayer('r:'+row.id)}}/>
   </div>
  </div>}
 </section>;
}
