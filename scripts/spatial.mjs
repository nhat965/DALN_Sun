// Existing loopback runtime. Opening a workspace never creates indexes or runs image processing.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installLauncher, launch, requireDashboard } from './inventory_launch.mjs';
import { verifyBuild } from '../frontend/spatial-build.mjs';

const root = resolve(fileURLToPath(new URL('../',import.meta.url)));
const options = {cwd:root, windowsHide:true};
const taskModules = {
  prepare:'scripts.spatial_prepare', reconstruct:'scripts.spatial_reconstruct',
  rigs:'scripts.spatial_refine', surface:'scripts.spatial_surface', images:'scripts.spatial_images',
  retail0:'scripts.spatial_retail0',
  centres:'scripts.spatial_conditional',
  floor:'scripts.spatial_floor',
  screen:'scripts.spatial_screen',
  display:'scripts.spatial_display',
  walk:'scripts.spatial_walk',
  motion:'scripts.spatial_motion',
  focus:'scripts.spatial_focus',
  shelf:'packages.dataset_validation.shelf_count_audit',
  transfer:'packages.dataset_validation.shelf_category_transfer', storage:'packages.dataset_manifest.inventory_storage',
};
const pages = {twin:'twin',spatial:'twin',shopmap:'shopmap',motion:'motion',shelf:'shelf',collect:'collect',capture:'capture'};
const assert = (ok,message) => { if (!ok) throw Error(message); };
const git = (...args) => {
  const r = spawnSync('git',args,{...options,encoding:'utf8',timeout:5000});
  return r.status === 0 ? r.stdout.trim() : null;
};

export function pythonCommand(inventory=false, env=process.env) {
  const requested=env[inventory?'SMARTSTORE_INVENTORY_PYTHON':'SMARTSTORE_SPATIAL_PYTHON'];
  if (requested) return [requested];
  const windows=process.platform==='win32';
  const local=join(root,inventory?'.venv':'.venv-spatial',windows?'Scripts/python.exe':'bin/python');
  if (existsSync(local)) return [local];
  return windows ? ['py','-3.12'] : ['python3.12'];
}

function research(task,args) {
  if (['shelf','transfer','storage'].includes(task)) assert(!args.length,'Lệnh nghiên cứu này không nhận tham số.');
  const [binary,...prefix]=pythonCommand(task==='shelf'||task==='transfer');
  const env={OMP_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'1',...process.env,PYTHONUTF8:'1'};
  if (!env.SMARTSTORE_STORAGE_WORKSPACE && !args.includes('--capture')) {
    const shared=git('rev-parse','--path-format=absolute','--git-common-dir');
    if (shared && existsSync(join(dirname(shared),'configs/storage/project-datasets.json')))
      env.SMARTSTORE_STORAGE_WORKSPACE=dirname(shared);
  }
  const result=spawnSync(binary,[...prefix,'-B','-m',taskModules[task],...args],{...options,stdio:'inherit',env});
  if (result.error) throw Error('Không tìm thấy Python cho tác vụ. Xem hướng dẫn về môi trường Python 3.12.');
  if (result.status!==0) process.exitCode=result.status??1;
}

export function destination(base,name) {
  assert(Object.hasOwn(pages,name),'Chọn twin, shopmap, motion, shelf, capture hoặc collect.');
  const url=new URL(base);
  assert(url.protocol==='http:' && url.hostname==='127.0.0.1' && url.pathname==='/app/' &&
    url.searchParams.get('source')==='RESEARCH' && url.hash==='#inventory-twin','Địa chỉ SmartStore chưa đúng.');
  url.searchParams.set('iv.tab',pages[name]);
  if (name==='shelf') url.searchParams.set('iv.photo','tray-apple');
  return url;
}

export async function verifyRuntime(app, name='twin') {
  const {scenarioData}=await import('../packages/retail_dashboard/spatial_fixture.mjs');
  const {registry,checksum}=await scenarioData();
  const {authority}=registry;
  const url=destination(app.url,name);
  assert(app.server.address()?.address==='127.0.0.1' && +url.port===app.server.address().port,'Sai cổng loopback.');
  const get=async path=>{
    const response=await fetch(new URL(path,url),{signal:AbortSignal.timeout(12000),redirect:'error'});
    assert(response.ok,'Tài nguyên SmartStore chưa sẵn sàng. Kiểm tra chỉ mục và quyền đọc.');
    return response;
  };
  const body=async query=>{
    const data=await (await get('/retail/spatial/v1/'+query)).json();
    const {checksum:pin,...rest}=data;
    const {evidenceChecksum}=await import('../packages/contracts/evidence_state.mjs');
    assert(pin===evidenceChecksum(rest) && data.schemaVersion==='spatial.api.1' && data.releaseState==='RESEARCH_ONLY' &&
      data.physicalValidation==='NOT_EVALUATED','Sai phiên bản API hoặc phạm vi phát hành.');
    return data;
  };
  const html=Buffer.from(await (await get('/app/')).arrayBuffer());
  assert(html.equals(readFileSync(join(root,'frontend/dist/index.html'))),'Máy chủ trả về bản dựng khác.');
  const r=await body('readiness.json');
  const sample=await body('inventory.json?day=1');
  assert([r,sample].every(s=>s.evidenceStatus==='SIMULATION_ONLY' && ['datasetId','storeId','sessionId',
    'geometryVersion','mappingVersion','calibrationVersion','sourceRevision'].every(k=>s[k]===authority[k])) &&
    r.data.registry===authority.manifestChecksum && r.data.scenario===checksum &&
    sample.snapshotId===sample.data.snapshotId && sample.data.index===1,
    'Không khớp phiên bản cửa hàng, bố trí, kịch bản hoặc sổ.');
  if (name==='shelf') assert(r.data.capabilities.shelf,'Chưa có chỉ mục ảnh công khai AgriShelf trên máy này.');
  if (name==='shopmap') assert(r.data.capabilities.reports,'Thiếu báo cáo ShopMap hoặc sai phiên bản.');
  if (r.data.capabilities.reports) {
    const d=await body('display.json');
    assert(d.evidenceStatus==='MAP_ONLY' && d.storeId==='site03' && d.data.geometry.bindingStatus==='UNBOUND' &&
      d.data.geometry.geometryVersion===d.geometryVersion && d.data.geometry.scaleVerified===false &&
      d.data.geometry.cameras.length===3,'Thiếu bản dựng mặt tủ Site03 hoặc sai phiên bản.');
  }
  if (name==='motion') {
    const m=await body('motion.json?clip=endcap');
    assert(m.evidenceStatus==='MAP_ONLY' && m.storeId===null && m.geometryVersion &&
      m.sessionId==='endcap' && m.data.bindingStatus==='UNBOUND','Sai phiên bản nghiên cứu video.');
  }
  const pilot=await body('pilot.json');
  assert(pilot.data.gate.status==='BLOCKED' && !pilot.data.cameraUseAllowed && !pilot.data.inventoryJoinAllowed,
    'Kiểm tra lại quyền pilot.');
  return {url,ready:r.data};
}

async function runApp(name,doctor,open) {
  requireDashboard(root);
  const stamp=verifyBuild();
  const head=git('rev-parse','--verify','HEAD');
  console.log('SmartStore Spatial v1 · RESEARCH_ONLY · Node '+process.version+' · Git '+(head??'bản xuất không có Git'));
  console.log('Giao diện '+stamp.bundle.slice(0,12)+' · Nguồn '+stamp.source.slice(0,12));
  const [binary,...flags]=pythonCommand();
  const py=spawnSync(binary,[...flags,'-B','-c',
    'import sys,cv2,scipy,numpy,PIL,psutil,pyarrow; from packages.shopmap.experiment import capture_report; print(sys.version.split()[0], cv2.__version__)'],
    {...options,encoding:'utf8',timeout:8000});
  console.log(py.status===0?'Python và OpenCV · '+py.stdout.trim():
    'Thiếu môi trường hình học ngoại tuyến. Vẫn có thể xem kết quả đã dựng.');
  const {startModernFrontend,stopModernFrontendServer}=await import('../frontend/spatial-start.mjs');
  const app=await launch(startModernFrontend,{...process.env,...(doctor && {SMARTSTORE_FRONTEND_PORT:'0'})});
  let keep=false;
  try {
    const {url,ready}=await verifyRuntime(app,name);
    console.log('Đã kiểm tra máy chủ tại cổng '+url.port+' · R12 · '+ready.days+' ngày mô phỏng.');
    const caps=ready.capabilities;
    for (const [key,label] of Object.entries({reports:'Báo cáo Site03',photos:'Ảnh mẫu Site03',site03:'Mặt sàn stereo',
      cached:'Hai bản ShopMap lưu sẵn',affine:'Mặt kệ và cụm camera Site03',shelf:'Chỉ mục AgriShelf',counts:'Nghiên cứu đếm điểm'}))
      console.log(label+' · '+(caps[key]?'Sẵn sàng':'Chưa có dữ liệu cục bộ đúng phiên bản'));
    if (doctor) return;
    console.log('SmartStore · '+url.href);
    console.log('Nhấn Ctrl+C để đóng máy chủ này.');
    if (open) {
      const viewer=spawn(process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open',
        [url.href],{stdio:'ignore',windowsHide:true,detached:true});
      viewer.once('error',()=>console.warn('Không mở được trình duyệt mặc định. Dùng địa chỉ ở trên.'));
      viewer.unref();
    }
    const close=()=>stopModernFrontendServer(app.server).catch(()=>{process.exitCode=1;});
    process.once('SIGINT',close);
    process.once('SIGTERM',close);
    keep=true;
  } finally {
    if (!keep) await stopModernFrontendServer(app.server);
  }
}

export async function main([task,...args]) {
  if (Object.hasOwn(taskModules,task)) return research(task,args);
  if (task==='launcher' && !args.length) {
    await runApp('twin',true,false);
    return console.log(installLauncher(root,undefined,'spatial'));
  }
  if (task==='doctor' && !args.length) return runApp('twin',true,false);
  const names=args.filter(x=>x!=='--open'), open=args.includes('--open');
  const name=names[0]??'twin';
  assert(task==='dev' && names.length<=1 && args.length===names.length+Number(open) && Object.hasOwn(pages,name),
    'Dùng npm run retail:spatial:dev -- --open [twin|shopmap|motion|shelf|capture|collect].');
  await runApp(name,false,open);
}
if (import.meta.main) {
  try {await main(process.argv.slice(2));}
  catch (error) {console.error(error.message);process.exitCode=1;}
}
