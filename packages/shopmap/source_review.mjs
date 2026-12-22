// M20 · Kiểm chứng cứ M08 trước khi gợi ý kiểm tra nguồn điểm theo M11b.
import {check, finite} from './geometry.mjs';
import {coordinates, importScene, isId, scopeOf} from './index.mjs';

const hash = s => typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const unique = a => Array.isArray(a) && new Set(a).size===a.length && a.every(isId);
const equal = (a,b) => Array.isArray(a) && a.length===b.length && a.every((v,i)=>v===b[i]);

async function verify(text, pin) {
  check(typeof text==='string' && text.length<=10_000_000 && hash(pin),'SOURCE_FILE');
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  check(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')===pin,'SOURCE_HASH');
  return JSON.parse(text);
}

// pins phải do bên nạp cung cấp từ biên bản đã đối chiếu, độc lập với tệp đưa vào.
// Tạo lại map từ văn bản để không tin các giá trị map_version cũ trên đối tượng đã sửa.
export async function sourceReview(sceneText, evidenceText, pins, absent, {enabled=false,synthetic=false}={}) {
  if (enabled===false) return null;
  check(enabled===true && typeof synthetic==='boolean','SOURCE_ENABLED');
  check(pins && hash(pins.sceneCalibration) && hash(pins.manifest),'SOURCE_PINS');
  const {store_id, map_version, calibration_version, sceneCalibration, manifest, evidence} = pins;
  const map = await importScene(sceneText,store_id,{synthetic});
  check(map.map_version===map_version && map.calibration_version===calibration_version,'SOURCE_REVISION');
  const doc = await verify(evidenceText,evidence);
  check(doc?.experiment==='M08' && doc.site===store_id && doc.status==='MAP_ONLY'
    && doc.source===(synthetic?'synthetic':'real') && doc.provenance===map.provenance
    && doc.frameId===map.coordinate_system.frame_id && doc.manifest===manifest
    && doc.sceneCalibration===sceneCalibration && doc.physicalAccuracy===null
    && doc.scaleVerified===false && doc.physicalSyncVerified===false,'SOURCE_SCOPE');
  const p = doc.protocol;
  check(p?.fixedFloor===true && p.baselineObjectsVerified===true && p.omittedSource==='points_only'
    && p.sceneChanged===false && p.coordinateSystem===coordinates && p.lengthUnit==='nominal_m'
    && p.widthM===map.floor_geometry.width && p.depthM===map.floor_geometry.depth,'SOURCE_FLOOR');
  const cameras = map.cameras.map(c=>c.camera_id);
  const data = doc.results;
  check(data?.cameraCount===cameras.length && Array.isArray(data.leaveOneOut)
    && equal(data.leaveOneOut.map(r=>r?.omittedCamera),cameras),'SOURCE_CAMERAS');
  check(unique(absent) && absent.length<cameras.length && absent.every(id=>cameras.includes(id)),'SOURCE_ABSENT');
  check(data.objectCount===map.obstacles.length && Array.isArray(data.objects)
    && data.objects.length===data.objectCount && unique(data.objects.map(o=>o?.id)),'SOURCE_OBJECTS');
  const remaining = new Map(map.obstacles.map(o=>[o.id,o]));
  const forReview = [];
  for (const o of data.objects) {
    const obj = remaining.get(o.id);
    check(obj && obj.kind===o.kind && equal(o.rect,obj.rect) && obj.height===o.height
      && obj.assumed_depth===(o.assumed_depth!==false) && equal(o.views,obj.views)
      && o.views.length>0 && o.viewCount===o.views.length,'SOURCE_OBJECT');
    const checks = o.byOmittedCamera;
    check(checks && Object.keys(checks).length===cameras.length && cameras.every(id=>{
      const v = checks[id];
      return Object.hasOwn(checks,id) && (v===null || (v?.kind===obj.kind && finite(v.iou)
        && v.iou>=p.minIoU && v.iou<=1 && unique(v.views) && v.views.length>0
        && v.views.every(s=>s!==id && cameras.includes(s))));
    }) && p.minIoU===.5 && o.reproducedFolds===Object.values(checks).filter(v=>v!==null).length,'SOURCE_FOLDS');
    const criticalAbsent = absent.filter(id=>checks[id]===null).sort();
    const noSupportingSource = obj.views.every(id=>absent.includes(id));
    if (criticalAbsent.length || noSupportingSource) {
      forReview.push({objectId:obj.id,kind:obj.kind,criticalAbsent,noSupportingSource});
    }
  }
  return {scope:scopeOf(map),sceneCalibration,manifest,evidence,absent:[...absent],forReview,
    status:'MAP_ONLY',affectsTracking:false,physicalAccuracy:null,independentValidation:false,
    interpretation:'Kiểm tra độ bền của vật thể khi thiếu nguồn điểm. Chưa xác định vật thể biến mất.'};
}
