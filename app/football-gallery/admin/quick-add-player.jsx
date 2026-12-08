'use client';
import {useRef,useState} from 'react';
const api='/api/football-gallery/admin';

// Adds a child to the central registry right where they are being tagged: a name and an optional
// shirt number. Profile photo, age group and team can be filled in later under "จัดการเด็ก".
// onAdded receives the new registry row (same shape as the registry list).
export default function QuickAddPlayer({choices=[],disabled=false,onAdded,submitLabel='บันทึกและเลือก'}){
 const [open,setOpen]=useState(false),[name,setName]=useState(''),[jersey,setJersey]=useState('');
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const nameRef=useRef(null);
 const reset=()=>{setOpen(false);setName('');setJersey('');setError('')};
 async function save(e){
  e.preventDefault();
  if(saving)return;
  const n=name.trim(),j=jersey.trim();
  if(!n)return setError('กรอกชื่อนักเตะ');
  if(j&&!/^[0-9]{1,3}$/.test(j))return setError('เลขเสื้อเป็นตัวเลขไม่เกิน 3 หลัก');
  // Same name and shirt number already listed: pick that one instead of creating a duplicate.
  if(choices.some(p=>(p.name||'').trim().toLowerCase()===n.toLowerCase()&&(p.jersey||'')===j))return setError('มีชื่อนี้อยู่แล้ว เลือกจากรายชื่อได้เลย');
  setSaving(true);setError('');
  try{
   const r=await fetch(api+'/player-registry',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:n,jersey:j})});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||!d.player)throw Error(d.message||'เพิ่มชื่อไม่สำเร็จ');
   reset();
   await onAdded?.(d.player);
  }catch(err){setError(err.message)}
  finally{setSaving(false)}
 }
 if(!open)return <button type="button" className="fga-quick-add-open" disabled={disabled}
  onClick={()=>{setOpen(true);requestAnimationFrame(()=>nameRef.current?.focus())}}>+ เพิ่มชื่อนักเตะ</button>;
 return <form className="fga-quick-add" onSubmit={save} noValidate aria-label="เพิ่มชื่อนักเตะใหม่">
  <div className="fga-quick-add-fields">
   <label>ชื่อ<input ref={nameRef} value={name} maxLength={100} autoComplete="off" enterKeyHint="next" disabled={saving} onChange={e=>setName(e.target.value)}/></label>
   <label>เลขเสื้อ<input value={jersey} inputMode="numeric" pattern="[0-9]*" maxLength={3} autoComplete="off" enterKeyHint="done" placeholder="ไม่บังคับ" disabled={saving} onChange={e=>setJersey(e.target.value.replace(/[^0-9]/g,''))}/></label>
  </div>
  {error&&<p className="fga-message" role="alert">{error}</p>}
  <div className="fga-quick-add-actions">
   <button type="submit" className="fga-primary" disabled={saving||disabled||!name.trim()}>{saving?'กำลังบันทึก…':submitLabel}</button>
   <button type="button" className="fga-quick-add-cancel" disabled={saving} onClick={reset}>ยกเลิก</button>
  </div>
  <p className="fga-quick-add-note">รูปโปรไฟล์ รุ่น และทีม เพิ่มทีหลังได้ในเมนู จัดการเด็ก</p>
 </form>;
}
