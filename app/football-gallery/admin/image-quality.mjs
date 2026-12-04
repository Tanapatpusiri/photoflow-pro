// Non-biometric image quality diagnostics. Thresholds are advisory, not identity scores.
export function assessImageQuality(data,width,height,sourceWidth=width,sourceHeight=height){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<3||height<3||data.length!==width*height*4)throw new Error('Invalid image pixels');
 const gray=new Float32Array(width*height);let dark=0,bright=0,total=0;
 for(let i=0;i<gray.length;i++){const j=i*4;const v=.2126*data[j]+.7152*data[j+1]+.0722*data[j+2];gray[i]=v;total+=v;if(v<24)dark++;if(v>245)bright++}
 let sum=0,sq=0,n=0;
 for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){const i=y*width+x;const v=gray[i-1]+gray[i+1]+gray[i-width]+gray[i+width]-4*gray[i];sum+=v;sq+=v*v;n++}
 const sharpness=Math.max(0,sq/n-(sum/n)**2),mean=total/gray.length;
 const flags=[];if(Math.min(sourceWidth,sourceHeight)<480)flags.push('resolution');if(sharpness<35)flags.push('soft');if(mean<45||dark/gray.length>.65)flags.push('dark');if(mean>220||bright/gray.length>.65)flags.push('bright');
 return {width:sourceWidth,height:sourceHeight,sharpness:Math.round(sharpness),brightness:Math.round(mean),flags};
}
export function summarizeQuality(rows){
 const success=rows.filter(r=>r.quality);
 return {total:rows.length,passed:success.filter(r=>!r.quality.flags.length).length,review:success.filter(r=>r.quality.flags.length).length,failed:rows.length-success.length};
}
