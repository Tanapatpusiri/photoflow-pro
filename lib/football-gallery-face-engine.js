import {createHmac} from 'node:crypto';
import {presignInline} from './football-gallery-server';
import {accessToken,DRIVE_API} from './football-gallery-drive';

// Client for the private Python face engine (Vercel Service "face-engine"). The binding injects
// FG_FACE_ENGINE_URL at runtime; without it the Studio keeps the older in-browser grouping.
export const engineConfigured=()=>typeof process.env.FG_FACE_ENGINE_URL==='string'&&/^https?:\/\//.test(process.env.FG_FACE_ENGINE_URL)&&(process.env.FG_SESSION_SECRET||'').length>=32;
export const ENGINE_BATCH=6;

// Short-lived token the engine checks: HMAC(HMAC(FG_SESSION_SECRET,'fg-face-engine-v1'), unix seconds).
export function engineToken(secret=process.env.FG_SESSION_SECRET,now=Date.now()){
 const stamp=String(Math.floor(now/1000));
 const key=createHmac('sha256',secret).update('fg-face-engine-v1').digest();
 return 'FG-Face '+stamp+'.'+createHmac('sha256',key).update(stamp).digest('hex');
}

// Where the engine downloads one photo from: a 90-second R2 link, or the Drive API with a
// short-lived access token (the same token the download Worker receives).
export async function fetchSpec(id,file,cache={}){
 if(file.storage==='drive'){
  cache.drive??=await accessToken();
  return {id,url:DRIVE_API()+'/drive/v3/files/'+encodeURIComponent(file.key)+'?alt=media',bearer:cache.drive.token};
 }
 return {id,url:await presignInline(file.key)};
}

// Engine output is checked before it reaches the database: boxes inside the photo, 128 floats.
export function parseFaces(faces){
 if(!Array.isArray(faces))return [];
 const out=[];
 for(const f of faces.slice(0,200)){
  const b=f?.box,e=typeof f?.embedding==='string'?Buffer.from(f.embedding,'base64'):null;
  if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||!e||e.length!==512)continue;
  const [x,y,w,h]=b;
  if(x<0||y<0||w<=0||h<=0||x>=1||y>=1)continue;
  if(!Number.isFinite(f.score)||!Number.isFinite(f.sizePx))continue;
  out.push({box:[x,y,Math.min(w,1-x),Math.min(h,1-y)],score:f.score,sizePx:f.sizePx,core:f.core===true,embedding:e});
 }
 return out;
}

export async function detectPhotos(photos){
 const response=await fetch(new URL('/detect',process.env.FG_FACE_ENGINE_URL),{
  method:'POST',cache:'no-store',
  headers:{'Content-Type':'application/json',Authorization:engineToken()},
  body:JSON.stringify({photos}),
  signal:AbortSignal.timeout(50_000)
 });
 if(!response.ok)throw Error('ENGINE_'+response.status);
 const data=await response.json();
 if(!Array.isArray(data?.results))throw Error('ENGINE_BAD_RESPONSE');
 return data;
}
