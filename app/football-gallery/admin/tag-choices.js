// Who can be tagged in an album: the children already in it, then every other active child in the
// central registry. Tagging a registry child joins them to the album on the server, so children
// need not be added to each album first. Registry-only choices use the id "r:<registry id>".
export function tagChoices(players,registry){
 const inAlbum=new Set((players||[]).map(p=>p.registry_id).filter(Boolean));
 const extra=(registry||[]).filter(r=>r.active!==false&&!inAlbum.has(r.id)).map(r=>({
  id:'r:'+r.id,name:r.name,nickname:r.nickname,jersey:r.jersey,team:r.team,age_group:r.age_group,
  registry_id:r.id,registry_has_profile:r.has_profile,registry_updated_at:r.updated_at
 }));
 return [...(players||[]),...extra];
}
export const isRegistryChoice=id=>typeof id==='string'&&id.startsWith('r:');
// Request fields for tagging: album children by player id, registry children by registry id.
export const tagFields=ids=>({players:ids.filter(id=>!isRegistryChoice(id)),registries:ids.filter(isRegistryChoice).map(id=>id.slice(2))});
export const oneTagField=id=>isRegistryChoice(id)?{registryId:id.slice(2)}:{playerId:id};
// Name search over a choice (name, nickname, shirt number, team, age group).
export const matchesChoice=(p,q)=>!q||[p.name,p.nickname,p.jersey&&'#'+p.jersey,p.team,p.age_group].some(v=>v&&String(v).toLowerCase().includes(q.toLowerCase()));
