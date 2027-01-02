import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {encodedSize,paintPhoto} from '../src/intelligence/inventory/spatial/localPhoto.ts';

const png=(w,h,code='IDAT')=>{
  const buf=Buffer.alloc(45);
  buf.write('89504e470d0a1a0a0000000d49484452',0,'hex');
  buf.writeUInt32BE(w,16);buf.writeUInt32BE(h,20);
  buf.write(code,37);
  return buf;
};
const webp=(w,h)=>{
  const buf=Buffer.alloc(30);
  buf.write('RIFF');
  buf.writeUInt32LE(22,4);buf.write('WEBPVP8 ',8);buf.writeUInt32LE(10,16);
  buf.write('9d012a',23,'hex');buf.writeUInt16LE(w,26);buf.writeUInt16LE(h,28);
  return buf;
};
const bytes=buf=>new Uint8Array(buf).buffer;
test('read actual pixel bounds before decoding JPEG, PNG and WebP containers',()=>{
  const jpg=Buffer.from('ffd8ffe10008000000000000ffc2000b0801e0028001011100','hex');
  assert.deepEqual(encodedSize(bytes(jpg),'image/jpeg'),[640,480]);
  assert.deepEqual(encodedSize(bytes(png(768,432)),'image/png'),[768,432]);
  assert.deepEqual(encodedSize(bytes(webp(640,480)),'image/webp'),[640,480]);
  for(const [type,payload] of [['png',png(8001,4000)],['png',png(200,300,'acTL')],
    ['webp',webp(8192,4096)],['png',jpg],['jpeg',jpg.subarray(0,18)]])
    assert.throws(()=>encodedSize(bytes(payload),'image/'+type));
  const wrapped=Buffer.concat([webp(640,480).subarray(0,12),Buffer.alloc(18),webp(640,480).subarray(12)]);
  wrapped.writeUInt32LE(wrapped.length-8,4);wrapped.write('VP8X',12);wrapped.writeUInt32LE(10,16);
  wrapped.writeUIntLE(639,24,3);wrapped.writeUIntLE(479,27,3);
  assert.deepEqual(encodedSize(bytes(wrapped),'image/webp'),[640,480]);
  wrapped.writeUIntLE(14999,24,3);
  assert.throws(()=>encodedSize(bytes(wrapped),'image/webp'));
});
test('one in-flight bitmap, no allocations after cancellation and no draw from a superseded photo',async t=>{
  const blob=png(640,480);
  const original=globalThis.createImageBitmap;
  const open=Promise.withResolvers(),close=Promise.withResolvers();
  let active=0,created=0,discard=false;
  globalThis.createImageBitmap=async()=>{
    active++;created++;
    open.resolve();
    await close.promise;
    return {width:480,height:640,close(){active--;}};
  };
  t.after(()=>{if(original)globalThis.createImageBitmap=original;else delete globalThis.createImageBitmap;});
  const run=(isCurrent,draw,payload=blob)=>paintPhoto(new File([payload],'a.png',{type:'image/png'}),
    {originalSize:[640,480],orientation:6,resolution:[480,640],sourceChecksum:createHash('sha256').update(payload).digest('hex')},
    isCurrent,draw);
  await assert.rejects(run(()=>true,assert.fail,png(8001,4000)),/PHOTO_HEADER/);
  await assert.rejects(run(()=>true,assert.fail,png(640,490)),/PHOTO_HEADER/);
  const first=run(()=>!discard,assert.fail);
  await open.promise;
  discard=true;
  const second=run(()=>false,assert.fail);
  let painted=0;
  const last=run(()=>true,()=>{assert.equal(active,1);painted++;});
  assert.equal(created,1);
  close.resolve();
  await Promise.all([first,second,last]);
  assert.deepEqual([created,active,painted],[2,0,1]);
});
