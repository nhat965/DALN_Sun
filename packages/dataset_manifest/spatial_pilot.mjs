// Fillable collection sheets for pilot-handoff-metadata-1.0.0. No source discovery or approval objects.
import { readFileSync } from 'node:fs';
import { availabilityStates } from '../contracts/shelf_observation.mjs';

export const pilotSchema=JSON.parse(readFileSync(
  new URL('../../schemas/pilot-handoff-metadata-1.0.0.schema.json',import.meta.url),'utf8'));
export const pilotSchemaId=pilotSchema.properties.schemaVersion.const;

// Keep required fields visible. Evidence-dependent literals, including privacy and clock claims, start empty.
function empty(node) {
  if(node.$ref) return empty(pilotSchema.$defs[node.$ref.split('/').at(-1)]);
  if(node.type==='array') return [empty(node.items)];
  if(node.type!=='object') return null;
  return Object.assign({},...(node.allOf??[]).map(empty),
    Object.fromEntries(Object.entries(node.properties??{}).map(([k,v])=>[k,empty(v)])));
}
export function blankManifest(){
  const template=empty(pilotSchema);
  template.schemaVersion=pilotSchemaId;
  template.scope.mode='RETAIL_PILOT';
  template.scope.unit='metre';
  return template;
}

export const planTemplate={
  schemaVersion:'spatial.collection.1',storeId:null,floorId:null,geometryVersion:null,clockId:null,
  imageCount:null,distinctImageCount:null,registeredImageCount:null,metricReferences:null,
  checkReferences:null,shelfCount:null,skuCount:null,mappedSkuCount:null,inventoryDays:null,posDays:null,
  zones:[{zoneId:null,images:null,linkedViews:null}],
};

const column=(type,example,hint)=>({type,example,hint});
const id=(value,label)=>column('ID',value,label);
const moment=(value,label)=>column('UTC',value,label);
const measure=(value,label)=>column('số, m',value,label);
const columns={
  classification:column('enum','synthetic','real cho thu thập thật. Không trộn hai loại.'),
  storeId:id('demo','Một cửa hàng duy nhất trong manifest'),
  floorId:id('F1','Tầng thuộc đúng cửa hàng'),
  zoneId:id('Z1','Khu vực đã đăng ký'),
  geometryVersion:id('G1','Phiên bản hình học có hiệu lực'),
  coordinateRef:id('frame1','Hệ trục theo manifest'),
  calibrationVersion:id('C1','Phiên bản hiệu chuẩn liên quan'),
  mappingVersion:id('M1','Phiên bản gắn vị trí'),
  cameraId:id('cam1','Mã camera tại cửa hàng'),
  width:column('nguyên, px',1920,'Chiều rộng ảnh sau xoay EXIF'),
  height:column('nguyên, px',1080,'Chiều cao ảnh sau xoay EXIF'),
  fps:column('số, Hz',15,'Tần số danh định lớn hơn 0'),
  timestampSource:column('enum','PRESENTATION_TIMESTAMP','PRESENTATION_TIMESTAMP hoặc HARDWARE_TIMESTAMP'),
  clockId:id('clock1','Đồng hồ nguồn. Cần ánh xạ riêng sang UTC'),
  measuredOffsetMs:column('số, ms',12,'UTC trừ thời gian nguồn sau quy đổi. Không mặc định bằng 0.'),
  evidenceId:id('proof1','Tham chiếu tới bằng chứng đã khử thông tin nhạy cảm'),
  planeId:id('floor1','Một mặt sàn hoặc một mặt kệ, không kết hợp'),
  planeType:column('enum','FLOOR','FLOOR hoặc SHELF_FACE. Ghi hệ trục riêng từng mặt phẳng.'),
  role:column('enum','CHECK','FIT dùng để khớp hoặc CHECK giữ riêng để kiểm tra'),
  pointId:id('P1','Mốc cố định. Không dùng người hay vật di động.'),
  imageId:id('photo-01','Ảnh đã sửa méo, đúng kích thước và phiên bản'),
  pixelU:column('số, px',480,'Tâm pixel, từ trái sang phải, 0 ≤ u < width'),
  pixelV:column('số, px',250,'Tâm pixel, từ trên xuống, 0 ≤ v < height'),
  planeX:measure(1.6,'Tọa độ ngang trên mặt phẳng khai báo'),
  planeY:measure(0.9,'Tọa độ trục thứ hai trên cùng mặt'),
  fromPoint:id('P1','Mốc đầu đoạn đo'),
  toPoint:id('P2','Mốc cuối khác mốc đầu'),
  length:measure(2.4,'Chiều dài đo lớn hơn 0, chưa tự xác minh tỷ lệ'),
  uncertainty:measure(0.01,'Độ bất định đo không âm'),
  method:column('văn bản','thước cuộn','Phương pháp đo, không ghi người thực hiện'),
  shelfId:id('S1','Mã kệ ổn định trên tầng'),
  compartmentId:id('B1','Ngăn thuộc đúng kệ'),
  polygon:column('JSON, m','[[1,1],[2,1],[2,1.4],[1,1.4]]','Đa giác XY đơn tối thiểu 3 đỉnh, ngược chiều kim đồng hồ'),
  baseZ:measure(0.5,'Cao độ đáy ngăn so với sàn'),
  topZ:measure(0.9,'Cao độ đỉnh ngăn lớn hơn đáy'),
  productId:id('sku1','Mã sản phẩm đã thay định danh, duy nhất trong catalog và nguồn'),
  channelId:id('shop','Kênh bán phù hợp với sổ'),
  categoryId:id('cat1','Nhóm hàng theo catalog'),
  unit:column('văn bản','cái','Đơn vị thống nhất giữa sổ, POS và điều chỉnh'),
  placementId:id('place1','Một vị trí tại một thời điểm. SKU nhiều kệ có nhiều mã.'),
  timestamp:moment('2026-12-01T10:00:00Z','Thời điểm quan sát hoặc nghiệp vụ'),
  availableAt:moment('2026-12-01T10:05:00Z','Thời điểm thông tin sẵn sàng. Không dùng trước mốc này.'),
  effectiveFrom:moment('2026-12-01T09:00:00Z','Bắt đầu hiệu lực, gồm thời điểm này'),
  effectiveTo:moment('2027-01-01T00:00:00Z','Kết thúc hiệu lực, loại thời điểm này. Trống nếu còn mở.'),
  businessDate:column('YYYY-MM-DD','2026-12-01','Theo múi giờ IANA của cửa hàng'),
  onHand:column('số, unit',20,'Số dư toàn cửa hàng, giữ dấu âm khi có. Trống là chưa biết.'),
  quantity:column('số, unit',3,'Lượng không âm theo đúng nghiệp vụ'),
  delta:column('số, unit',-1,'Lượng điều chỉnh có dấu, khác 0'),
  reason:column('enum','DAMAGE','DAMAGE, LOSS, COUNT hoặc OTHER'),
  restockable:column('boolean','false','true hoặc false. Trả hàng chưa đồng nghĩa nhập lại.'),
  eventId:id('evt1','Mã nghiệp vụ không chứa mã giao dịch cá nhân. Duy nhất theo nguồn.'),
  inspectionId:id('ins1','Mã lần kiểm tra, không chứa thông tin nhân viên'),
  visibility:column('enum','CLEAR','CLEAR, PARTIAL, FULL hoặc NOT_VISIBLE'),
  availability:column('enum','EMPTY_OBSERVED',availabilityStates.join(', ')),
  visibleObjectCount:column('nguyên',0,'Chỉ số nhìn thấy khi quan sát rõ. Chưa biết phải để trống.'),
  referenceCount:column('nguyên',8,'Sức chứa tham chiếu được xác nhận, lớn hơn 0'),
  roi:column('JSON, px','[50,100,560,390]','[u0,v0,u1,v1) trên mặt kệ. Cần camera và ảnh cùng phiên bản.'),
  observedCount:column('số, unit',19,'Kết quả kiểm kê trực tiếp, tách khỏi dự báo và POS'),
  independentSource:id('check2','Nguồn kiểm tra độc lập, không lấy từ mô hình hay nguồn đang được đánh giá'),
};

const place='floorId zoneId shelfId compartmentId geometryVersion coordinateRef';
const product='productId channelId? unit';
const event='eventId clockId timestamp availableAt evidenceId';
const definitions=[
  ['cameras','camera_registry','Camera phải khớp phạm vi và đồng hồ. Ghi độ lệch khi đã đo.',
    'floorId cameraId width height fps timestampSource clockId calibrationVersion measuredOffsetMs? evidenceId'],
  ['calibration','calibration_points','Mỗi camera và mặt phẳng cần bốn mốc FIT trải rộng, kèm mốc CHECK tách riêng.',
    'floorId cameraId calibrationVersion geometryVersion coordinateRef planeType planeId imageId pointId pixelU pixelV planeX planeY role evidenceId'],
  ['geometry','store_measurements','Giữ ít nhất một đoạn đo riêng, không dùng lại đoạn FIT làm CHECK.',
    'floorId coordinateRef geometryVersion fromPoint toPoint length uncertainty method role timestamp evidenceId'],
  ['shelves','shelf_registry','Ngăn nằm trong đúng vùng. Không dùng kích thước mặc định.',
    place+' polygon baseZ? topZ? effectiveFrom effectiveTo? availableAt evidenceId'],
  ['catalog','product_catalog','Giữ nhất quán mã đã thay định danh và đơn vị.',product+' categoryId? availableAt evidenceId'],
  ['product-placements','product_placement','Kiểm tra khoảng [effectiveFrom,effectiveTo) và từng phiên bản. Không phân bổ tồn tự động.',
    'placementId '+place+' productId channelId? calibrationVersion mappingVersion effectiveFrom effectiveTo? availableAt evidenceId'],
  ['inventory','daily_inventory','Một số dư theo cửa hàng, SKU, kênh và ngày. Không gán số dư cho từng kệ.',
    product+' businessDate onHand? '+event],
  ['sales','sales_aggregates','Tổng lượng đã thanh toán theo ngày. Tách trả hàng và tương tác.',product+' businessDate quantity '+event],
  ['receipts','receipts','Chỉ ghi lượng đã nhận. Không tính đơn đang giao.',product+' quantity '+event],
  ['returns','returns','Phân biệt hàng trả có thể nhập lại hay chưa rõ.',product+' quantity restockable? '+event],
  ['adjustments','stock_adjustments','Không ghi trùng nhập hàng, bán hàng hoặc trả hàng.',product+' delta reason '+event],
  ['inspections','shelf_inspections','Kệ trống cần bằng chứng nhìn rõ cả ngăn. Khi khuất không suy ra số 0.',
    'inspectionId '+place+' placementId productId mappingVersion cameraId? imageId? calibrationVersion? roi? visibility availability visibleObjectCount? referenceCount? clockId timestamp availableAt evidenceId'],
  ['evidence','independent_observations','Giữ riêng nguồn kiểm kê và thời điểm có thể dùng cho hậu kiểm.',
    product+' independentSource observedCount '+event],
];

export const sheets=definitions.map(([directory,name,rule,list])=>({
  file:directory+'/'+name+'.csv',rule,
  columns:('classification storeId '+list).split(' ').map(field=>{
    const key=field.replace(/\?$/,'');
    if(!Object.hasOwn(columns,key))throw Error('PILOT_COLUMN');
    return {key,required:!field.endsWith('?'),...columns[key]};
  }),
}));

export const headerOf=sheet=>sheet.columns.map(c=>c.key).join(',')+'\r\n';
export function dictionary(){
  const intro=['# Sổ tay nhập dữ liệu pilot','',
    'Chỉ điền vào tệp trắng. Cột ví dụ dưới đây là dữ liệu **synthetic**. Không sao chép vào hồ sơ thật.',
    'CSV UTF-8, dấu phẩy, số thập phân dùng dấu chấm. Đặt JSON trong dấu nháy kép. Không ghi công thức, tên, điện thoại hay dữ liệu định danh.',
    'Dùng ID gồm chữ ASCII, chữ số, gạch ngang, dấu chấm hoặc gạch dưới. UTC dùng ISO 8601 kết thúc bằng Z. Ngày kinh doanh dùng múi giờ của cửa hàng.',
    'Các tệp phải thống nhất nguồn, cửa hàng và hệ tọa độ. Chỉ thay đổi trường khi có bằng chứng. Không dùng 0 cho trường thiếu.',
    'Lỗi thường gặp gồm nhầm hướng trục, gộp nhiều phiên bản kệ, dùng quan sát khuất làm nhãn và nhầm thời gian phát sinh với thời gian sẵn sàng.',
    '','## store_manifest.json','',
    'Điền theo schemas/'+pilotSchemaId+'.schema.json. Các trường null là chỗ trống. Thêm từng camera vào cameras. Dùng cùng storeId, floorId, organizationId, geometryVersion, layoutVersion, coordinateRef, clockId và cửa sổ UTC.',
    'Mỗi bằng chứng có mã evidenceId và SHA-256 64 ký tự hex thường của đúng tài sản. Khai báo real chỉ khi đúng dữ liệu thực. Bằng chứng quyền và xử lý riêng tư do người có thẩm quyền kiểm tra độc lập.',
    '','## capture_plan.json','',
    'Chỉ nhập số tổng hợp không nhạy cảm. Điền số ảnh, ảnh không trùng, ảnh đã đăng ký, đoạn đo và đoạn đối chứng, số kệ, SKU, SKU có vị trí, số ngày POS và tồn. Mỗi vùng có mã, số ảnh và số góc đã nối. Số góc không vượt số ảnh. Một ảnh có thể phủ nhiều vùng.',
    'Các tệp CSV chưa được phép đọc ở bước preflight. Công cụ chỉ kiểm tra hai tệp mô tả. Không đặt phiếu phê duyệt trong gói.'];
  return [...intro,...sheets.flatMap(s=>['','## '+s.file,'',s.rule,'',
    '| Cột | Kiểu và đơn vị | Bắt buộc | Ví dụ synthetic | Quy tắc |','|---|---|---|---|---|',
    ...s.columns.map(c=>'| '+[c.key,c.type,c.required?'Có':'Tùy chọn',c.example,c.hint].join(' | ')+' |')]),''].join('\n');
}
