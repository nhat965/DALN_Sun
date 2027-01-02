// Shared browser harness. Only the ephemeral listener returned here will be stopped.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startModernFrontend,stopModernFrontendServer} from '../frontend/spatial-start.mjs';
import {verifyBuild} from '../frontend/spatial-build.mjs';
import {destination} from './spatial.mjs';

export async function withBrowser(task,options={}){
  const build=verifyBuild();
  const require=createRequire(import.meta.url);
  const pw=process.env.SMARTSTORE_PLAYWRIGHT_MODULE||'playwright';
  const {chromium}=require(pw);
  const app=await startModernFrontend({args:['--public-inventory'],env:{...process.env,SMARTSTORE_FRONTEND_PORT:'0'}});
  let browser,context;
  try{
    const chrome=process.env.SMARTSTORE_BROWSER_CHANNEL||'chrome';
    browser=await chromium.launch({channel:chrome,headless:true,args:['--enable-unsafe-swiftshader']});
    context=await browser.newContext({viewport:{width:1536,height:960},deviceScaleFactor:1,locale:'vi-VN',...options});
    const page=await context.newPage(),errors=[],failed=[],warnings=[];
    const url=name=>destination(app.url,name).href;
    const origin=new URL(app.url).origin;
    assert.equal(new URL(origin).hostname,'127.0.0.1');
    page.on('pageerror',e=>errors.push(e.name+': '+e.message.slice(0,170)));
    page.on('console',m=>{if(m.type()==='warning')warnings.push(m.text().slice(0,140));});
    page.on('response',r=>{if(r.status()>=400)failed.push([r.status(),new URL(r.url()).pathname]);});
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin===origin||['blob:','data:'].includes(u.protocol))return route.continue();
      errors.push('External request blocked');
      return route.abort();
    });
    page.setDefaultTimeout(10000);
    const target=page.getByRole.bind(page);
    const byRole=(role,name)=>target(role,{name,exact:true});
    const btn=name=>byRole('button',name);
    const select=name=>byRole('combobox',name);
    const label=name=>page.getByLabel(name,{exact:true});
    const draw=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const center=async element=>{
      await element.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await draw();
    };
    const meta={build,chrome:browser.version(),playwright:require(pw+'/package.json').version,
      viewport:page.viewportSize(),deviceScaleFactor:1,headless:true};
    const result=await task({page,context,url,btn,select,label,draw,center,meta,failed,errors,warnings});
    assert.deepEqual(errors,[]);
    assert.deepEqual(failed,[]);
    assert.ok(!warnings.some(s=>s.includes('Too many active WebGL contexts')));
    return result;
  }finally{
    try{await context?.close();}finally{
      try{await browser?.close();}finally{await stopModernFrontendServer(app.server);}
    }
  }
}
