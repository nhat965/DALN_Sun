// A self-issued JSON checksum cannot establish the size of the encoded raster.
// Examine container headers before passing any bytes to a browser image decoder.
type Pair=[number,number];
type Photo={originalSize?:Pair;orientation?:number;sourceChecksum:string;resolution:Pair};
const fail=():never=>{throw Error('PHOTO_HEADER');};
const valid=([w,h]:Pair):Pair=>w>=64&&h>=64&&w*h<=32_000_000?[w,h]:fail();
export function encodedSize(bytes:ArrayBuffer,type:string):Pair{
  const data=new DataView(bytes),n=data.byteLength;
  if(n<16||n>33_554_432)return fail();
  const byte=(i:number)=>data.getUint8(i);
  const be=(i:number)=>data.getUint32(i);
  const le=(i:number)=>data.getUint32(i,true);
  if(type==='image/png'&&be(0)===0x89504e47&&be(4)===0x0d0a1a0a){
    if(n<45||be(8)!==13||be(12)!==0x49484452)return fail();
    const size=valid([be(16),be(20)]);
    for(let i=33,j=0;i+12<=n&&j<4096;i+=be(i)+12,j++){
      const code=be(i+4);
      if(i+12+be(i)>n||code===0x6163544c||code===0x49484452)return fail(); // acTL or second IHDR
      if(code===0x49444154)return size; // IDAT
    }
  }
  if(type==='image/jpeg'&&data.getUint16(0)===0xffd8){
    // Skip length-prefixed APP, EXIF, DQT and comment segments. Accept 8-bit still SOF only.
    let i=2;
    for(let j=0;j<4096&&i+4<=n;j++){
      if(byte(i++)!==255)return fail();
      const marker=byte(i++);
      if(marker===255){i--;continue;}
      if(marker===0||marker===0xd9||marker===0xda||marker===0xd8)return fail();
      const length=data.getUint16(i);
      if(length<2||i+length>n)return fail();
      if(marker>=0xc0&&marker<=0xc3){
        if(length<11||byte(i+2)!==8)return fail();
        return valid([data.getUint16(i+5),data.getUint16(i+3)]);
      }
      i+=length;
    }
  }
  if(type==='image/webp'&&be(0)===0x52494646&&le(4)+8===n&&be(8)===0x57454250){
    let canvas:Pair|undefined;
    for(let i=12,j=0;i+8<=n&&j<4096;j++){
      const code=be(i),size=le(i+4),p=i+8;
      if(p+size>n||code===0x414e494d||code===0x414e4d46)return fail(); // ANIM or ANMF
      let raster:Pair|undefined;
      if(code===0x56503858){ // VP8X
        if(i!==12||size!==10||(byte(p)&2))return fail();
        const u24=(k:number)=>byte(k)+256*byte(k+1)+65536*byte(k+2);
        canvas=valid([1+u24(p+4),1+u24(p+7)]);
      }else if(code===0x5650384c){ // VP8L
        if(size<5||byte(p)!==47)return fail();
        const bits=le(p+1);
        raster=valid([(bits&16383)+1,((bits>>>14)&16383)+1]);
      }else if(code===0x56503820){ // VP8
        if(size<10||(byte(p)&1)||(be(p+3)>>>8)!==0x9d012a)return fail();
        raster=valid([data.getUint16(p+6,true)&16383,data.getUint16(p+8,true)&16383]);
      }
      if(raster){
        if(canvas&&raster.some((v,k)=>v!==canvas![k]))return fail();
        return raster;
      }
      i=p+size+(size&1);
    }
  }
  return fail();
}

// One active read/hash/decode across both panes. Discard stale requests before allocating.
let pending=Promise.resolve();
export function paintPhoto(file:File,photo:Photo,isCurrent:()=>boolean,draw:(bitmap:ImageBitmap)=>void){
  const work=pending.then(async()=>{
    if(!isCurrent())return;
    const {originalSize,orientation,resolution}=photo;
    if(!originalSize||!orientation||file.size<16||file.size>33_554_432)return fail();
    const bytes=await file.arrayBuffer();
    if(!isCurrent())return;
    const size=encodedSize(bytes,file.type);
    if(size.some((v,i)=>v!==originalSize[i]))return fail();
    const [w,h]=orientation>=5?[size[1],size[0]]:size;
    const scale=Math.min(1,1280/Math.max(w,h));
    if([w,h].some((v,i)=>Math.abs(v*scale-resolution[i])>1))return fail();
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    if(!isCurrent())return;
    const pin=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    if(pin!==photo.sourceChecksum)throw Error('CHECKSUM');
    const bitmap=await createImageBitmap(new Blob([bytes],{type:file.type}),{imageOrientation:'from-image'});
    try{
      if(!isCurrent())return;
      if(w!==bitmap.width||h!==bitmap.height)throw Error('IMAGE_ORIENTATION');
      draw(bitmap);
    }finally{bitmap.close();}
  });
  pending=work.catch(()=>{});
  return work;
}
