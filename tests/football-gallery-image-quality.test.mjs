import test from 'node:test';
import assert from 'node:assert/strict';
import {assessImageQuality,summarizeQuality} from '../app/football-gallery/admin/image-quality.mjs';
function pixels(fn){const a=new Uint8ClampedArray(64*64*4);for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*64+x)*4;a[i]=a[i+1]=a[i+2]=fn(x,y);a[i+3]=255}return a}
test('sharp pattern has no warnings',()=>assert.deepEqual(assessImageQuality(pixels((x,y)=>(x+y)%2?70:190),64,64,640,480).flags,[]));
test('flat, dark, bright and small input warnings',()=>{for(const [value,flags] of [[128,['soft']],[8,['soft','dark']],[250,['soft','bright']]])assert.deepEqual(assessImageQuality(pixels(()=>value),64,64,640,480).flags,flags);assert.ok(assessImageQuality(pixels(()=>128),64,64,320,240).flags.includes('resolution'))});
test('quality totals distinguish failed reads',()=>assert.deepEqual(summarizeQuality([{quality:{flags:[]}},{quality:{flags:['soft']}},{quality:null}]),{total:3,passed:1,review:1,failed:1}));
test('invalid buffers rejected',()=>assert.throws(()=>assessImageQuality(new Uint8Array(1),64,64)));
