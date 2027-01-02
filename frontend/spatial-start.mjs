// Mount the spatial read API on the existing listener. The original inventory HTTP
// study identifies start.mjs by its bytes. Keep that measured entry point intact.
import {startModernFrontend as start,stopModernFrontendServer} from './start.mjs';
import {createSpatialApi,serveSpatial,spatialBase} from '../packages/retail_dashboard/spatial_api.mjs';

export {stopModernFrontendServer};

export async function startModernFrontend({env=process.env,args=process.argv.slice(2),...options}={}){
  const app=await start({...options,env,args});
  const {server}=app;
  try{
    const listeners=server.listeners('request');
    if(listeners.length!==1)throw Error('Unexpected SmartStore HTTP listener composition');
    const [serve]=listeners;
    const enabled=args.length===1 && args[0]==='--public-inventory' && typeof server.inventoryStats==='function';
    const api=enabled ? createSpatialApi(env.SMARTSTORE_INVENTORY_ROOT??'D:/SmartStore_Runs/inventory-digital-twin-v1/study',
      env.SMARTSTORE_SHOPMAP_ROOT) : undefined;
    server.once('close',()=>api?.close());
    server.removeListener('request',serve);
    server.on('request',(request,response)=>{
      if(!request.url?.startsWith(spatialBase))return serve.call(server,request,response);
      const {host,origin,'sec-fetch-site':site}=request.headers;
      const port=request.socket.localPort;
      response.setHeader('Cache-Control','no-store');
      response.setHeader('X-Content-Type-Options','nosniff');
      response.setHeader('Cross-Origin-Resource-Policy','same-origin');
      response.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
      if(request.socket.remoteAddress!=='127.0.0.1'||!['127.0.0.1:'+port,'localhost:'+port].includes(host)||
        site==='cross-site'||(origin!==undefined&&origin!=='http://'+host)){
        response.writeHead(403).end();
        return;
      }
      const q=request.url.indexOf('?');
      const route=q<0?request.url:request.url.slice(0,q);
      const query=q<0?'':request.url.slice(q+1);
      void serveSpatial(api,request,response,route,query).catch(()=>{
        if(!response.headersSent && !response.destroyed)
          response.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({
            schemaVersion:'spatial.api.1',releaseState:'RESEARCH_ONLY',code:'UNAVAILABLE'}));
      });
    });
    return app;
  }catch(error){
    await stopModernFrontendServer(server);
    throw error;
  }
}
