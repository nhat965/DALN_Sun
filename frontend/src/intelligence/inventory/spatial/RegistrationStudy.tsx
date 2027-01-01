import { useState } from 'react';
import { Network } from 'lucide-react';
import { fmt } from '../contract';
import { methodNames, type Report } from './siteContract';

export function RegistrationStudy({r,selected,choose}:{
  r:Report['data'];selected:string;choose:(id:string)=>void;
}) {
  const [method,set]=useState<typeof methodNames[number]>('SIFT');
  const [size,resize]=useState(r.selection.prefixSizes.at(-1)!);
  const row=r.methods[method].prefixes.find(p=>p.attemptedImages===size)!;
  const prefix=r.coverage.prefixes.find(p=>p.images===size)!;
  const cameras=r.coverage.cameras.map(c=>c.cameraId);
  const label=(id:string)=>'C'+(cameras.indexOf(id)+1);
  const key=(id:string)=>{
    const a=2*Math.PI*cameras.indexOf(id)/cameras.length-Math.PI/2;
    return {x:140+97*Math.cos(a),y:112+83*Math.sin(a)};
  };
  const graph=r.stereoGraph;
  const joined=row.registeredImages.map(img=>r.inputs.find(i=>i.imageId===img)?.cameraId);
  const allowed=r.inputs.slice(0,size).map(i=>i.cameraId);
  const segments=graph.links.map(l=>[graph.anchor,l.to]);
  const error=(value:number|null)=>value===null?'Chưa đo':fmt(value,3)+' px';
  return <section className="iv-panel st-stack st-study" aria-label="Thí nghiệm dựng hình">
    <div className="st-row st-between">
      <h2><Network size={18}/> Từ ảnh đến vị trí camera</h2>
      <div className="st-row">
        <select aria-label="Phương pháp đặc trưng" value={method} onChange={e=>set(e.target.value as typeof method)}>
          {methodNames.map(name=><option key={name}>{name}</option>)}
        </select>
        <select aria-label="Số ảnh chính" value={size} onChange={e=>resize(+e.target.value)}>
          {r.selection.prefixSizes.map(v=><option key={v} value={v}>{v} ảnh</option>)}
        </select>
      </div>
    </div>
    <div className="st-study-grid">
      <div><svg viewBox="0 0 280 225" aria-label="Đồ thị ghép ảnh giữa các góc máy">
        {row.distinctEdges.map(([a,b])=><line key={a+b} x1={key(a).x} y1={key(a).y} x2={key(b).x} y2={key(b).y}
          stroke="#527895" strokeWidth="3"/>)}
        {size===r.selection.prefixSizes.at(-1) && segments.map(([a,b])=><line key={a+b} x1={key(a).x+5}
          x2={key(b).x+5} y1={key(a).y} y2={key(b).y} stroke="#b35c16" strokeWidth="3" strokeDasharray="5 3"/>)}
        {cameras.map(id=><g key={id} transform={'translate('+key(id).x+' '+key(id).y+')'} role="button" tabIndex={0}
          aria-label={'Xem camera '+label(id)} aria-pressed={selected===id} onClick={()=>choose(id)}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(id);}}}>
          <circle r={21} fill={joined.includes(id)?'#235897':allowed.includes(id)?'#52637b':'#dce2ed'}
            stroke={selected===id?'#de8318':'white'} strokeWidth={3}/>
          <text textAnchor="middle" y="5" fill={allowed.includes(id)?'white':'#25364a'} fontWeight={600}>{label(id)}</text>
        </g>)}
      </svg><p>Vòng tròn là sơ đồ liên kết, vị trí các nút chỉ để đọc đồ thị. Nút xanh đậm đã khớp tư thế.
        Nét liền là cặp ứng viên.{size===r.selection.prefixSizes.at(-1)?' Nét đứt là liên kết stereo riêng.':''}</p></div>
      <div className="st-stack">
        <h3>Ghép ảnh tự do · {method}</h3>
        <div className="st-facts">
          <span>Camera khớp / góc khác nhau</span><b>{row.registeredCameras} / {row.distinctViews}</b>
          <span>Điểm 3D giữ lại</span><b>{fmt(row.pointCount)}</b>
          <span>Đặc trưng tìm được</span><b>{fmt(row.featureCount)}</b>
          <span>Cặp điểm đạt kiểm tra E</span><b>{fmt(row.crossPoseEInliers)} / {fmt(row.crossPoseMatches)}</b>
          <span>Trung vị chiếu lại</span><b>{error(row.reprojectionPx.p50)}</b>
          <span>P95 chiếu lại</span><b>{error(row.reprojectionPx.p95)}</b>
          <span>Ảnh dùng ước lượng tư thế</span><b>{row.registeredImages.join(', ')||'Chưa đủ'}</b>
          <span>Thời gian các bước</span><b>{fmt(row.summedStageMs/1000)} giây</b>
        </div>
        <p>Các góc cố định lặp theo thời gian. Sai số chiếu lại chỉ đo độ khớp nội bộ của các điểm đã giữ.</p>
      </div>
      <div className="st-stack">
        <h3>Độ sâu stereo · {size} cặp</h3>
        <div className="st-facts">
          <span>Ô có độ sâu</span><b>{fmt(prefix.coverage.depthAssessedRatio*100)}%</b>
          <span>Ô gần mặt phẳng gốc</span><b>{fmt(prefix.coverage.floorCandidateCells)}</b>
          <span>Được từ hai góc hỗ trợ</span><b>{fmt(prefix.coverage.multiViewFloorCells)}</b>
          <span>Độ nghiêng mặt phẳng thử</span><b>{fmt(prefix.plane.tiltDeg)}°</b>
        </div>
        <h3>Thử nghiệm neo {label(graph.anchor)} · Khung {graph.frame}</h3>
        <p>Có {r.graphCameraCount}/{cameras.length} camera trong nhóm, {fmt(r.graphPointCount)} điểm cặp. Độ sâu từ một camera neo
          dùng để so sánh tỷ lệ. Chưa kiểm chứng bằng đo đạc độc lập.</p>
      </div>
    </div>
    <details><summary>So sánh tất cả kích thước đầu vào</summary>
      <p>Chọn lần lượt theo khung, sau đó theo thứ tự camera công bố. Mỗi ảnh chính có một ảnh stereo phụ.
        Số liệu lưu từ đợt xử lý ngoại tuyến {fmt(r.elapsedSeconds)} giây.</p>
      <div className="iv-scroll"><table><thead><tr>
        <th>Ảnh</th><th>Phương pháp</th><th>Góc khớp</th><th>Điểm 3D</th><th>Khớp E</th><th>Trung vị</th><th>P95</th>
      </tr></thead><tbody>{r.selection.prefixSizes.flatMap(i=>methodNames.map(k=>{
        const p=r.methods[k].prefixes.find(v=>v.attemptedImages===i)!;
        return <tr key={k+i}><td>{i}</td><th scope="row">{k}</th><td>{p.registeredCameras}/{p.distinctViews}</td>
          <td>{fmt(p.pointCount)}</td><td>{p.eInlierFraction===null?'—':fmt(p.eInlierFraction*100)+'%'}</td>
          <td>{error(p.reprojectionPx.p50)}</td><td>{error(p.reprojectionPx.p95)}</td></tr>;
      }))}</tbody></table></div>
    </details>
    <details><summary>Sai khác với tư thế công bố và kiểm trên khung khác</summary>
      {r.pairs.map(p=><div key={p.cameras.join('/')}>
        <p><b>{p.cameras.map(label).join(' – ')}</b> · Khớp {p.trainCount} điểm ở khung {p.trainFrame}.
          Xoay tương đối lệch {fmt(p.difference.rotationDeg)}°, hướng tịnh tiến lệch {fmt(p.difference.directionDeg)}°.</p>
        {p.tests.map(t=><p key={t.frame}>Khung {t.frame} · Trung vị khoảng cách đối xứng đến đường epipolar từ
          tư thế công bố {error(t.publisher.all.symmetricEpipolarPx.p50)}, tư thế thử {error(t.candidate.all.symmetricEpipolarPx.p50)}.
          P95 tư thế thử {error(t.candidate.all.symmetricEpipolarPx.p95)}.</p>)}
      </div>)}
      {graph.unusedPairDiagnostics.map(t=><p key={t.frame}>Cặp giữ riêng {t.cameras.map(label).join(' – ')} · Khung {t.frame}.
        Đạt kiểm tra hình học {t.candidate.accepted}/{t.candidate.symmetricEpipolarPx.n} với mô hình neo,
        {' '}{t.publisher.accepted}/{t.publisher.symmetricEpipolarPx.n} với tư thế công bố.</p>)}
      <p>Ảnh cùng cảnh ở thời điểm khác có thể lặp kết cấu. Đây là kiểm tra nhất quán, chưa đủ để sửa hiệu chuẩn gốc.</p>
    </details>
  </section>;
}
