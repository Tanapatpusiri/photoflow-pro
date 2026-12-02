// What the Google Drive status (GET /api/football-gallery/admin/google) means for the owner in Studio.
// null = nothing to show. 'reconnect' = Drive no longer accepts the saved connection (revoked or
// expired token): previews and downloads are down until the owner connects again.
const RECONNECT=new Set(['DRIVE_TOKEN_REVOKED','DRIVE_NOT_CONNECTED','DRIVE_NO_REFRESH_TOKEN','DRIVE_SCOPE_MISSING']);
const DOWN='ผู้ปกครองจะไม่เห็นรูปและดาวน์โหลดไม่ได้ และอัปโหลดไม่ได้ จนกว่าเจ้าของระบบจะกด "เชื่อม Google Drive ใหม่"';
export function driveHealth(state){
 if(!state||state.driver!=='drive')return null;
 if(!state.connected)return {level:'disconnected',title:'ยังไม่ได้เชื่อม Google Drive',detail:DOWN};
 if(!state.error)return null;
 if(RECONNECT.has(state.error))return {level:'reconnect',title:'การเชื่อม Google Drive หลุด ต้องเชื่อมใหม่',detail:DOWN+` (${state.error})`};
 return {level:'temporary',title:'ติดต่อ Google Drive ไม่ได้ชั่วคราว',detail:`ระบบจะลองใหม่เอง ถ้ายังเป็นเกิน 10 นาทีให้เชื่อมใหม่ (${state.error})`};
}
