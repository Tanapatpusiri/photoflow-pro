// Groups the faces of one album into people (suggestions for the admin to check before tagging).
// Pure functions, no imports, so tests can load this file directly.
//
// 1. Average-linkage clustering of "core" faces (large, sharp, frontal) with a cannot-link rule:
//    two faces in the same photo are never the same person. The result does not depend on photo
//    order, unlike the older in-browser single pass.
// 2. Other faces join the nearest group only on a clear match (similarity and margin).
// 3. People seen on fewer than minPhotos photos are left unassigned (spectators, referees).
// Thresholds are on the SFace cosine scale. Measured on 150 photos of a real album (7 Dec 2026),
// judged by a second model (AuraFace): at 0.40 eight groups mixed children (8.2% of pairs looked like
// different children), at 0.55 none did (0.7%), for 120 instead of 138 photos in groups. A child split
// over two groups is a quick merge for the admin; a mixed group risks a wrong tag, so precision wins.

export const FACE_SETTINGS=Object.freeze({linkSim:0.55,assignSim:0.60,assignMargin:0.05,minPhotos:2,maxCoreFaces:8000});
export const EMBEDDING_BYTES=512;

export function decodeEmbedding(bytes){
 if(!bytes||bytes.byteLength!==EMBEDDING_BYTES)throw Error('BAD_EMBEDDING');
 const out=new Float32Array(EMBEDDING_BYTES/4),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 for(let i=0;i<out.length;i++)out[i]=view.getFloat32(i*4,true);
 return out;
}

const dot=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s};
function centroid(vectors){
 const c=new Float32Array(vectors[0].length);
 for(const v of vectors)for(let i=0;i<c.length;i++)c[i]+=v[i];
 const n=Math.sqrt(dot(c,c))||1;
 for(let i=0;i<c.length;i++)c[i]/=n;
 return c;
}

// faces: [{embedding:Float32Array, photo:string}] -> arrays of indexes into faces.
export function agglomerate(faces,linkSim){
 const n=faces.length;if(!n)return [];
 const sim=new Float32Array(n*n);
 for(let i=0;i<n;i++){
  sim[i*n+i]=-Infinity;
  for(let j=i+1;j<n;j++){
   const s=faces[i].photo===faces[j].photo?-Infinity:dot(faces[i].embedding,faces[j].embedding);
   sim[i*n+j]=s;sim[j*n+i]=s;
  }
 }
 const size=new Float32Array(n).fill(1),members=faces.map((_,i)=>[i]);
 const bestIdx=new Int32Array(n),bestVal=new Float32Array(n);
 const rescan=k=>{let b=-Infinity,bi=0;const o=k*n;for(let j=0;j<n;j++)if(sim[o+j]>b){b=sim[o+j];bi=j}bestVal[k]=b;bestIdx[k]=bi};
 for(let k=0;k<n;k++)rescan(k);
 for(;;){
  let i=0;for(let k=1;k<n;k++)if(bestVal[k]>bestVal[i])i=k;
  const v=bestVal[i];if(!(v>=linkSim))break;
  const j=bestIdx[i],si=size[i],sj=size[j];
  // Lance-Williams update for average linkage; -Infinity (cannot-link) carries over by itself.
  for(let k=0;k<n;k++){
   const s=(si*sim[i*n+k]+sj*sim[j*n+k])/(si+sj);
   sim[i*n+k]=s;sim[k*n+i]=s;sim[j*n+k]=-Infinity;sim[k*n+j]=-Infinity;
  }
  sim[i*n+i]=-Infinity;
  size[i]=si+sj;members[i].push(...members[j]);members[j]=null;bestVal[j]=-Infinity;
  rescan(i);
  for(let k=0;k<n;k++){
   if(k===i||!members[k])continue;
   if(bestIdx[k]===i||bestIdx[k]===j)rescan(k);
   else if(sim[k*n+i]>bestVal[k]){bestVal[k]=sim[k*n+i];bestIdx[k]=i}
  }
 }
 return members.filter(Boolean);
}

// faces: [{embedding, photo, core, sizePx}] -> {groups:[{faces:[index], photos:Set, cover:index}], unassigned:[index]}
export function groupFaces(faces,settings=FACE_SETTINGS){
 const s={...FACE_SETTINGS,...settings};
 const core=[],rest=[];
 faces.forEach((f,i)=>(f.core?core:rest).push(i));
 if(core.length>s.maxCoreFaces)throw Error('TOO_MANY_FACES');
 const groups=agglomerate(core.map(i=>faces[i]),s.linkSim).map(m=>{
  const idx=m.map(k=>core[k]);
  return {faces:idx,photos:new Set(idx.map(i=>faces[i].photo)),centroid:centroid(idx.map(i=>faces[i].embedding))};
 });
 if(groups.length){
  const picks=new Map();
  for(const f of rest){
   let best=-Infinity,second=-Infinity,gi=-1;
   groups.forEach((g,k)=>{
    if(g.photos.has(faces[f].photo))return;
    const v=dot(faces[f].embedding,g.centroid);
    if(v>best){second=best;best=v;gi=k}else if(v>second)second=v;
   });
   if(gi<0||best<s.assignSim||best-second<s.assignMargin)continue;
   const key=faces[f].photo+'\u0000'+gi;  // one face per photo per group
   if(!picks.has(key)||best>picks.get(key).score)picks.set(key,{score:best,face:f,group:gi});
  }
  for(const {face,group} of picks.values()){groups[group].faces.push(face);groups[group].photos.add(faces[face].photo)}
 }
 const shown=groups.filter(g=>g.photos.size>=s.minPhotos)
  .sort((a,b)=>b.photos.size-a.photos.size||Math.min(...a.faces)-Math.min(...b.faces));
 const grouped=new Set();
 for(const g of shown){
  for(const i of g.faces)grouped.add(i);
  g.cover=g.faces.reduce((best,i)=>{
   const key=f=>[faces[f].core?1:0,dot(faces[f].embedding,g.centroid),faces[f].sizePx||0];
   const a=key(i),b=key(best);
   return a[0]>b[0]||(a[0]===b[0]&&(a[1]>b[1]||(a[1]===b[1]&&a[2]>b[2])))?i:best;
  },g.faces[0]);
  delete g.centroid;
 }
 return {groups:shown,unassigned:faces.map((_,i)=>i).filter(i=>!grouped.has(i))};
}
