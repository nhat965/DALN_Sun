import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { buildModernData } from '../packages/retail_dashboard/modern_data.mjs';
import { createRetailActionHandler } from '../packages/retailaction_product/server.mjs';
import { handleStoreConfiguration, storeConfigurationPath, validateConfigurationPath } from '../packages/retail_dashboard/store_configuration_api.mjs';
import { createRetailContextQuery, retailContextPath } from '../packages/retail_dashboard/retail_context.mjs';
import { createStudioHandler, isStudioRoute } from '../packages/spatial_foundation/studio_api.mjs';
import { createDecisionContextQuery, decisionContextPath } from '../packages/retail_dashboard/decision_context.mjs';
import { createIntelligenceQuery, intelligenceBase } from '../packages/retail_dashboard/intelligence_api.mjs';
const inventoryBase = '/retail/inventory/v1/';
const spatialBase = '/retail/spatial/v1/';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const types = {'.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};

export function createModernFrontendServer(dataRoot = repoRoot, distRoot = dist, retailActionOptions = {}, { dt01Bundle, dt02, retailRoot, policyRoot, inventoryRoot, shopMapRoot, serialInventory = false } = {}) {
  const index = [types['.html'], readFileSync(path.join(distRoot, 'index.html'))];
  const routes = new Map([['/app/', index], ['/app/index.html', index]]);
  for (const entry of readdirSync(path.join(distRoot, 'assets'), {withFileTypes:true})) {
    const type = types[path.extname(entry.name)];
    if (entry.isFile() && type && /^[a-zA-Z0-9_.-]+$/u.test(entry.name))
      routes.set('/app/assets/'+entry.name, [type,readFileSync(path.join(distRoot,'assets',entry.name))]);
  }
  const modern = buildModernData();
  const studio = createStudioHandler(dataRoot);
  const retailContext = createRetailContextQuery(dataRoot);
  const decisionContext = createDecisionContextQuery(dataRoot);
  const server = createRetailProductServer(dataRoot, { nativeCITIC: true, dt01Bundle, dt02 });
  const intelligence = createIntelligenceQuery(retailRoot, policyRoot);
  let inventory;
  let spatial;
  server.once('close', () => spatial?.close());
  async function spatialRequest(request,response,route,query) {
    try {
      const api=await import('../packages/retail_dashboard/spatial_api.mjs');
      if(response.destroyed) return;
      if(inventoryRoot) spatial??=api.createSpatialApi(inventoryRoot,shopMapRoot);
      await api.serveSpatial(spatial,request,response,route,query);
    } catch {
      if(!response.headersSent && !response.destroyed) response.writeHead(503,{'Content-Type':'application/json'}).end(
        JSON.stringify({schemaVersion:'spatial.api.1',releaseState:'RESEARCH_ONLY',code:'UNAVAILABLE'}));
    }
  }
  // Local measurement only. No endpoint or counters identifying a store or product.
  if (inventoryRoot) server.inventoryStats = () => inventory?.stats();
  server.once('close', () => inventory?.close());
  async function inventoryRequest(request, response, route, query) {
    try {
      if (inventoryRoot) {
        const api = await import('../packages/retail_dashboard/inventory_api.mjs');
        if (response.destroyed) return;
        if (!inventory) {
          const { inventoryHttpQuery } = await import('../packages/retail_dashboard/inventory_http.mjs');
          if (response.destroyed) return;
          inventory ??= inventoryHttpQuery(inventoryRoot, serialInventory);
        }
        return await api.serveInventory(inventory, request, response, route, query);
      }
    } catch { /* Local source errors must not expose their paths or affect other workspaces. */ }
    if (!response.destroyed && !response.headersSent) {
      response.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({
        version: 'inventory.api.1', status: 'UNAVAILABLE', code: inventoryRoot ? 'INDEX_NOT_READY' : 'INVENTORY_DISABLED',
      }));
    }
  }
  server.once('close', () => intelligence.close());
  const retailAction = createRetailActionHandler(dataRoot, retailActionOptions);
  const [legacyRequest] = server.listeners('request');
  server.removeListener('request', legacyRequest);
  server.on('request', (request,response) => {
    if (retailAction(request,response)) return;
    const question=request.url.indexOf('?'),route=question<0?request.url:request.url.slice(0,question);
    const isApp=route==='/'||route==='/app'||route.startsWith('/app/');
    const isConfiguration=route===storeConfigurationPath||route===validateConfigurationPath;
    const isStudio=isStudioRoute(route);
    const isIntelligence = route.startsWith(intelligenceBase);
    const isModernData=isIntelligence||isStudio||isConfiguration||route===retailContextPath||route===decisionContextPath||modern.assets.has(route)||route==='/store/checkout.json'||route==='/store/scenario.json'||route==='/store/evidence-state.json';
    const isInventory = route.startsWith(inventoryBase);
    const isSpatial = route.startsWith(spatialBase);
    if (!isApp&&!isModernData&&!isInventory&&!isSpatial) {legacyRequest.call(server,request,response);return;}
    const {host,origin,'sec-fetch-site':site}=request.headers;
    const hosts=['127.0.0.1:'+request.socket.localPort,'localhost:'+request.socket.localPort];
    response.setHeader('Cache-Control','no-store');
    response.setHeader('X-Content-Type-Options','nosniff');
    response.setHeader('Cross-Origin-Resource-Policy','same-origin');
    response.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if(request.socket.remoteAddress!=='127.0.0.1'||!hosts.includes(host)||site==='cross-site'||(origin!==undefined&&origin!=='http://'+host)){
      response.writeHead(403).end();return;
    }
    const query=question<0?'':request.url.slice(question+1);
    if(isSpatial){void spatialRequest(request,response,route,query);return;}
    if(isInventory){void inventoryRequest(request,response,route,query);return;}
    if(isStudio){void studio(request,response,route,query);return;}
    if(isConfiguration){void handleStoreConfiguration(request,response,dataRoot,route,query);return;}
    if(request.method!=='GET'){response.writeHead(405,{Allow:'GET'}).end();return;}
    if(route==='/'||route==='/app'){response.writeHead(302,{Location:'/app/'}).end();return;}
    const dynamic=isIntelligence?intelligence.query(route,query):
      route===decisionContextPath?decisionContext(query):route===retailContextPath?retailContext(query):modern.handleQuery(route,query);
    if(dynamic){response.writeHead(dynamic.status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(dynamic.body));return;}
    const asset=isModernData?(query?undefined:modern.assets.get(route)):routes.get(route);
    if(!asset){response.writeHead(404).end();return;}
    const [type,bytes]=asset;response.writeHead(200,{'Content-Type':type}).end(bytes);
  });
  return server;
}

export function stopModernFrontendServer(server, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => server.closeAllConnections(), timeoutMs);
    timer.unref();
    server.close(error => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    });
  });
}

export async function startModernFrontend({ env = process.env, args = process.argv.slice(2), distRoot = dist } = {}) {
  if (args.length && !(args.length === 1 && ['--citic', '--public-retail', '--public-morning', '--public-inventory'].includes(args[0]))) {
    throw new Error('Usage: node frontend/start.mjs [--citic|--public-retail|--public-morning|--public-inventory]');
  }
  const morning = args[0] === '--public-morning';
  const inventory = args[0] === '--public-inventory';
  const retail = morning || inventory || args[0] === '--public-retail';
  const requested = env.SMARTSTORE_FRONTEND_PORT ?? (inventory ? '18809' : morning ? '18789' : retail ? '18769' : '18767');
  const port = Number(requested);
  if (!/^(?:0|[1-9][0-9]{0,4})$/u.test(requested) || port > 65535) {
    throw new Error('Invalid SMARTSTORE_FRONTEND_PORT; expected 0–65535');
  }
  let server;
  try {
    server = createModernFrontendServer(retail ? repoRoot : env.SMARTSTORE_DATA_ROOT ?? repoRoot, distRoot, {}, retail ? {
      retailRoot: env.SMARTSTORE_PUBLIC_RETAIL_ROOT ?? 'D:/SmartStore_Datasets/FreshRetailNet-50K',
      policyRoot: env.SMARTSTORE_POLICY_ROOT,
      serialInventory: env.SMARTSTORE_INVENTORY_SERIAL === '1',
      shopMapRoot: inventory ? env.SMARTSTORE_SHOPMAP_ROOT : undefined,
      inventoryRoot: inventory ? env.SMARTSTORE_INVENTORY_ROOT ?? 'D:/SmartStore_Runs/inventory-digital-twin-v1/study' : undefined,
    } : {
      dt01Bundle: env.SMARTSTORE_DT01_BUNDLE,
      dt02: { bundle: env.SMARTSTORE_DT02_BUNDLE, candidates: env.SMARTSTORE_DT02_CANDIDATES,
        multiviewDiagnostic: env.SMARTSTORE_SITE03_MULTIVIEW_DIAGNOSTIC,
        python: env.SMARTSTORE_PYTHON, policy: {
          minimumStopSeconds: Number(env.SMARTSTORE_DT02_STOP_SECONDS ?? '2'),
          maximumApproachMetres: Number(env.SMARTSTORE_DT02_APPROACH_METRES ?? '0.75'),
        } },
    });
  } catch (error) {
    if (error.code === 'ENOENT' && typeof error.path === 'string'
        && path.resolve(error.path).startsWith(path.resolve(distRoot) + path.sep)) {
      throw new Error('Frontend build missing; run npm --prefix frontend run build first.');
    }
    throw error;
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  }).catch(error => {
    if (error.code === 'EADDRINUSE') {
      throw Object.assign(new Error('Local port ' + port +
        ' is already in use. Set SMARTSTORE_FRONTEND_PORT to a free port.'), { code: error.code });
    }
    throw error;
  });
  const route = inventory ? '/app/?source=RESEARCH#inventory-twin' :
    morning ? '/app/?source=RESEARCH&morning=v3#intelligence' : retail ? '/app/?source=RESEARCH#intelligence' :
    args[0] === '--citic' ? '/app/?source=RESEARCH&dataset=citic#twin' : '/app/';
  return { server, url: 'http://127.0.0.1:' + server.address().port + route };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { server, url } = await startModernFrontend();
    const shutdown = () => {
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      stopModernFrontendServer(server).catch(error => {
        console.error('SmartStore shutdown failed: ' + error.message);
        process.exitCode = 1;
      });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    console.log('SmartStore at ' + url);
  } catch (error) {
    console.error('SmartStore startup failed: ' + error.message);
    process.exitCode = 1;
  }
}
