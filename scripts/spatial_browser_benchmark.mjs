// End-to-end presentation and frame metrics. Instrument this test page only, never ship timing hooks.
import assert from 'node:assert/strict';
import {withBrowser} from './spatial_browser.mjs';
import {clock,distribution,host,save} from './spatial_metrics.mjs';

function probe(){
  // Associate GL draws with the animation frame in which they were submitted.
  const frames=[];
  const proto=WebGL2RenderingContext.prototype;
  const serials=new WeakMap();
  let next=0;
  for(const operation of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
    const call=proto[operation];
    proto[operation]=function(...args){
      const time=document.timeline.currentTime;
      if(!serials.has(this))serials.set(this,++next);
      let current=frames.at(-1);
      if(!current||current.time!==time||current.id!==serials.get(this)){
        current={id:serials.get(this),time,draws:0};
        frames.push(current);
      }
      current.draws++;
      return call.apply(this,args);
    };
  }
  let created=0,deleted=0;
  for(const op of ['createBuffer','deleteBuffer']){
    const original=proto[op];
    proto[op]=function(...args){
      const value=original.apply(this,args);
      if(op==='createBuffer'&&value)created++;
      if(op==='deleteBuffer'&&args[0])deleted++;
      return value;
    };
  }
  // Use the DOM of the real page as the end condition. Locator polling can add
  // several hundred milliseconds of transport backoff to a 300 ms transition.
  const probe=window.spatialProbe={frames,context:()=>next,buffers:()=>({created,deleted})};
  probe.arm=({type,selector,newSnapshot,newContext})=>{
    if(probe.pending)throw Error('Overlapping timing probes');
    const snapshot=()=>document.querySelector('.st-root')?.dataset.snapshot;
    const prev=snapshot(),context=next;
    probe.pending=new Promise(resolve=>{
      const onEvent=()=>{
        const start=performance.now();
        const tick=()=>{
          if(performance.now()-start>9000)return resolve(null);
          const el=document.querySelector(selector);
          if(el&&el.getClientRects().length&&(!newSnapshot||(snapshot()&&prev!==snapshot()))&&
            (!newContext||next>context))requestAnimationFrame(()=>resolve(performance.now()-start));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      };
      addEventListener(type,onEvent,{capture:true,once:true});
    });
  };
}

async function retained(cdp){
  await cdp.send('HeapProfiler.collectGarbage');
  const {metrics}=await cdp.send('Performance.getMetrics');
  const get=key=>metrics.find(m=>m.name===key)?.value??null;
  return {usedBytes:get('JSHeapUsedSize'),nodes:get('Nodes'),listeners:get('JSEventListeners'),documents:get('Documents'),
    rendererCpuSeconds:get('ThreadTime'),layoutSeconds:get('LayoutDuration'),scriptSeconds:get('ScriptDuration')};
}

async function orbit(page,canvas,count){
  // A closed circular drag. Sample continuously during movement, exclude the initial render.
  const box=await canvas.boundingBox();
  const x=box.x+.5*box.width,y=box.y+.55*box.height;
  const radius=Math.min(box.width,box.height)*.155;
  await page.mouse.move(x+radius,y);
  await page.mouse.down();
  const before=await page.evaluate(()=>window.spatialProbe.frames.length);
  try{
    for(let i=1;i<=count;i++){
      const t=i*Math.PI*4/count;
      await page.mouse.move(x+radius*Math.cos(t),y+radius*Math.sin(t));
    }
  }finally{await page.mouse.up();}
  const frames=await page.evaluate(i=>window.spatialProbe.frames.slice(i),before);
  assert.ok(frames.length>=4,'No continuous 3D rotation');
  assert.equal(new Set(frames.map(f=>f.id)).size,1);
  const delta=frames.slice(1).map(({time},i)=>time-frames[i].time);
  const intervals=distribution(delta);
  return {inputMoves:count,submitted:frames.length,frameTimeMs:intervals,drawCalls:distribution(frames.map(f=>f.draws)),
    averageFps:1000/intervals.mean};
}

async function measure({page,context,url,draw,btn,label,center,meta,warnings}){
  const start=clock();
  const hostInfo=host();
  await page.addInitScript(probe);
  const cdp=await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const plan=label('Mặt bằng 2D theo đơn vị mô hình');
  const canvas=page.locator('canvas.sc-webgl');
  const ready=page.locator('.st-root[data-snapshot] .st-product');
  const timed=async (element,selector,options={})=>{
    await page.evaluate(args=>window.spatialProbe.arm(args),{type:'click',selector,...options});
    if(options.type==='keydown')await element.press('Enter');else await element.click();
    const duration=await page.evaluate(async()=>{
      const ms=await window.spatialProbe.pending;
      delete window.spatialProbe.pending;
      return ms;
    });
    assert.ok(duration>0,'No rendered target for '+selector);
    return duration;
  };
  const contextCount=()=>page.evaluate(()=>window.spatialProbe.context());
  const first=performance.now();
  await page.goto(url('twin'),{waitUntil:'domcontentloaded'});
  await ready.waitFor();await plan.waitFor();await draw();
  const cold2dMs=performance.now()-first;
  const result={schemaVersion:'spatial.performance.browser.2',releaseState:'RESEARCH_ONLY',host:hostInfo,meta,cold2dMs,
    scope:'R12 synthetic replay and separate Site03 MAP_ONLY. Playwright isolated browser with external requests blocked. Capture-phase click or keydown to second RAF with matching DOM. Time measured inside page, excluding locator polling. WebGL submissions during pointer drag grouped by document timeline. Not scan-out, GPU time or field throughput.',
    limits:'Index and OS caches intact. Browser heap after explicit collection, separate from driver and server RSS. No two physically bound stores. Site switches measure R12 and Site03 workspace changes. Single host, no GPU memory counter.',
    physicalStoreSwitchMs:null,gpuMemory:null,retained:[]};
  const count=async (n,fn)=>{
    const values=[];
    for(let i=0;i<n;i++)values.push(await fn(i));
    return distribution(values);
  };
  const options=['Kệ đặc sản','Kệ trưng bày nổi bật','Kệ hàng thiết yếu'];
  await center(plan);
  result.shelf2dMs=await count(30,async i=>{
    const name=options[i%3];
    const e=page.locator('.st-map [role=button][aria-label="'+name+'"]');
    const ms=await timed(e,'.st-map [aria-label="'+name+'"][aria-pressed=true]',{type:'keydown'});
    await ready.waitFor();
    return ms;
  });
  async function show3d(){
    return timed(btn('3D'),'canvas.sc-webgl',{newContext:true});
  }
  const hide3d=async()=>{
    const ms=await timed(btn('2D'),'[aria-label="Mặt bằng 2D theo đơn vị mô hình"]');
    assert.equal(await canvas.count(),0);
    return ms;
  };
  result.cold3dMs=await show3d();
  const gl=await canvas.evaluate(el=>{
    const ctx=el.getContext('webgl2'),ext=ctx.getExtension('WEBGL_debug_renderer_info');
    return {renderer:ext?ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL):ctx.getParameter(ctx.RENDERER),
      version:ctx.getParameter(ctx.VERSION),width:el.width,height:el.height};
  });
  result.webgl=gl;
  await center(canvas);
  result.orbit=await orbit(page,canvas,210);
  await btn('Vừa khung').click();
  const generation=await contextCount();
  const buffers=()=>page.evaluate(()=>window.spatialProbe.buffers());
  result.beforeSelection=await buffers();
  result.shelf3dMs=await count(21,async i=>{
    const id=['specialty-shelf','featured-display','essentials-shelf'][i%3];
    const marker=page.locator('button[data-marker="'+id+'"]');
    const ms=await timed(marker,'[data-marker="'+id+'"][aria-pressed=true]');
    await ready.waitFor();
    return ms;
  });
  result.stepMs=await count(20,i=>timed(btn(i%2?'Ngày trước':'Ngày sau'),'.st-root[data-snapshot]',{newSnapshot:true}));
  result.afterSelection=await buffers();
  assert.equal(await contextCount(),generation,'3D remounted on selection or replay');
  result.replayKeptContext=true;
  await hide3d();
  result.retained.push({cycles:0,...await retained(cdp)});
  const up=[],down=[];
  for(let i=1;i<=40;i++){
    up.push(await show3d());
    down.push(await hide3d());
    if(i%4===0)result.retained.push({cycles:i,...await retained(cdp)});
  }
  result.afterRemount=await buffers();
  result.mount3dMs=distribution(up);
  result.return2dMs=distribution(down);
  const toSite=[],toStore=[];
  for(let i=0;i<21;i++){
    toSite.push(await timed(btn('ShopMap · Site03'),'.st-site .st-display canvas',{newContext:true}));
    assert.equal(await ready.count(),0);
    toStore.push(await timed(btn('Bản sao số R12'),'.st-root[data-snapshot] .st-product'));
    assert.equal(await page.locator('.st-site').count(),0);
  }
  result.switchMs={firstToSite:toSite.shift(),firstToStore:toStore.shift(),
    toSite:distribution(toSite),toStore:distribution(toStore)};
  result.afterSwitch=await retained(cdp);
  result.buffersAfterSwitch=await buffers();
  result.siteTarget='Site03 three-view cabinet. First submitted 3D frame, excluding optional image download.';
  result.contextsCreated=await contextCount();
  result.consoleWarnings=warnings.length;
  result.webglWarnings=warnings.filter(s=>/webgl/i.test(s)).length;
  result.total=start();
  return result;
}

if(import.meta.main){
  assert.ok(process.argv.slice(2).every(a=>a==='--save'));
  const report=await withBrowser(measure);
  console.log(JSON.stringify(report,null,2));
  if(process.argv.includes('--save'))console.log(JSON.stringify(save(report,'browser')));
}
