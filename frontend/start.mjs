import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { buildModernData } from '../packages/retail_dashboard/modern_data.mjs';
import { createRetailActionHandler } from '../packages/retailaction_product/server.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const types = {'.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};

export function createModernFrontendServer(dataRoot = repoRoot, distRoot = dist) {
  const index = [types['.html'], readFileSync(path.join(distRoot, 'index.html'))];
  const routes = new Map([['/app/', index], ['/app/index.html', index]]);
  for (const entry of readdirSync(path.join(distRoot, 'assets'), {withFileTypes:true})) {
    const type = types[path.extname(entry.name)];
    if (entry.isFile() && type && /^[a-zA-Z0-9_.-]+$/u.test(entry.name))
      routes.set('/app/assets/'+entry.name, [type,readFileSync(path.join(distRoot,'assets',entry.name))]);
  }
  const modern = buildModernData();
  const server = createRetailProductServer(dataRoot);
  const retailAction = createRetailActionHandler(dataRoot);
  const [legacyRequest] = server.listeners('request');
  server.removeListener('request', legacyRequest);
  server.on('request', (request,response) => {
    if (retailAction(request,response)) return;
    const question=request.url.indexOf('?'),route=question<0?request.url:request.url.slice(0,question);
    const isApp=route==='/'||route==='/app'||route.startsWith('/app/');
    const isModernData=modern.assets.has(route)||route==='/store/checkout.json'||route==='/store/scenario.json';
    if (!isApp&&!isModernData) {legacyRequest.call(server,request,response);return;}
    const {host,origin,'sec-fetch-site':site}=request.headers;
    const hosts=['127.0.0.1:'+request.socket.localPort,'localhost:'+request.socket.localPort];
    response.setHeader('Cache-Control','no-store');
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Cross-Origin-Resource-Policy','same-origin');
    response.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if(request.socket.remoteAddress!=='127.0.0.1'||!hosts.includes(host)||site==='cross-site'||(origin!==undefined&&origin!=='http://'+host)){
      response.writeHead(403).end();return;
    }
    if(request.method!=='GET'){response.writeHead(405,{Allow:'GET'}).end();return;}
    if(route==='/'||route==='/app'){response.writeHead(302,{Location:'/app/'}).end();return;}
    const query=question<0?'':request.url.slice(question+1);
    const dynamic=modern.handleQuery(route,query);
    if(dynamic){response.writeHead(dynamic.status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(dynamic.body));return;}
    const asset=isModernData?(query?undefined:modern.assets.get(route)):routes.get(route);
    if(!asset){response.writeHead(404).end();return;}
    const [type,bytes]=asset;response.writeHead(200,{'Content-Type':type}).end(bytes);
  });
  return server;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const args=process.argv.slice(2);if(args.length&&!(args.length===1&&args[0]==='--citic'))throw new Error('Usage: node frontend/start.mjs [--citic]');
  const port=Number(process.env.SMARTSTORE_FRONTEND_PORT??18767);
  if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Invalid local port');
  const server=createModernFrontendServer(process.env.SMARTSTORE_DATA_ROOT??repoRoot);
  const route=args[0]==='--citic'?'/app/?source=RESEARCH&dataset=citic#twin':'/app/';
  server.listen(port,'127.0.0.1',()=>console.log('SmartStore at http://127.0.0.1:'+server.address().port+route));
}
