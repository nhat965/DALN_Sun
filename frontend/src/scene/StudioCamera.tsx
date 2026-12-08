import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PointerEvent } from 'react';
import { fitGroundHomography, projectWorldPolygon } from './studioCalibration.mjs';
import type { Point } from './semanticTwinData';
import type { StudioAsset, StudioCameraRecord, StudioDesignData, StudioLandmark } from './studioTypes';
import './studio-camera.css';

type Props = {
  camera: StudioCameraRecord;
  design: StudioDesignData;
  onChange: (camera: StudioCameraRecord) => void;
  onAttach: (kind:'reference'|'video', file: File, provenance: 'real'|'synthetic') => Promise<StudioAsset>;
};

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });
const label = (split: StudioLandmark['split']) => split === 'construction' ? 'Tính phép chiếu' : 'Đối chiếu';
const svgPoints = (points: Point[]) => points.map(point => point.join(',')).join(' ');

export function StudioCamera({ camera, design, onChange, onAttach }: Props) {
  return <CameraEditor key={camera.id} camera={camera} design={design} onChange={onChange} onAttach={onAttach}/>;
}

function CameraEditor({ camera, design, onChange, onAttach }: Props) {
  const scene = useRef<SVGSVGElement>(null);
  const revision = useRef(camera.calibration?.revision ?? 0);
  const [activeUpload, setActiveUpload] = useState<'reference'|'video'>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState(false);
  const [assetProvenance, setAssetProvenance] = useState<'real'|'synthetic'>('real');
  const [landmarks, setLandmarks] = useState<StudioLandmark[]>(camera.calibration?.landmarks ?? []);
  const [image, setImage] = useState<[string,string]>(['','']);
  const [world, setWorld] = useState<[string,string]>(['','']);
  const [split, setSplit] = useState<StudioLandmark['split']>('construction');
  const [videoMatches, setVideoMatches] = useState(false);
  const [groundConfirmed, setGroundConfirmed] = useState(false);
  const [imageInvalid, setImageInvalid] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showResidual, setShowResidual] = useState(true);
  const { reference, video } = camera;
  const boundedVideo = Boolean(reference && video && reference.width===video.width && reference.height===video.height);
  const current = !editing && camera.calibration?.referenceSha256===reference?.sha256 ? camera.calibration : undefined;
  const sourceDimensions = reference ? [reference.width,reference.height] : undefined;
  const [minX,minY,maxX,maxY] = design.bounds;
  const constructionCount = landmarks.filter(row=>row.split==='construction').length;
  const holdoutCount = landmarks.length-constructionCount;
  const holdoutResiduals = current?.residuals.filter(row=>row.split==='holdout') ?? [];
  const meanPx = holdoutResiduals.reduce((total,row)=>total+row.imageErrorPixels,0)/holdoutResiduals.length;
  useEffect(() => {
    if (!camera.calibration) return;
    setLandmarks(camera.calibration.landmarks);
    setVideoMatches(Boolean(camera.calibration.videoSha256));
    setEditing(false);
    revision.current = Math.max(revision.current, camera.calibration.revision);
  }, [camera.calibration]);

  async function attach(kind: 'reference'|'video', file: File) {
    setActiveUpload(kind);
    setError('');
    setStatus('');
    try {
      const asset = await onAttach(kind,file,assetProvenance);
      setEditing(true);
      setVideoMatches(false);
      setImageInvalid(false);
      if (kind==='reference') { setLandmarks([]); setImage(['','']); setWorld(['','']); }
      const dimensions = kind==='reference' && video ? video : asset;
      onChange({ ...camera,[kind]:asset, width:dimensions.width,height:dimensions.height,
        fps:kind==='video' ? asset.fps??camera.fps : camera.fps,calibration:undefined });
      setStatus(kind==='reference' ? 'Đã gắn ảnh tham chiếu.' : 'Đã gắn video cục bộ.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tệp chưa được gắn.');
    } finally {
      setActiveUpload(undefined);
    }
  }

  function markImage(event: PointerEvent<SVGSVGElement>) {
    if (!reference || imageInvalid || event.button!==0) return;
    const transform=scene.current?.getScreenCTM();
    if (!transform) return;
    const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
    if (p.x<0||p.x>=reference.width||p.y<0||p.y>=reference.height) return;
    setImage([p.x.toFixed(2),p.y.toFixed(2)]);
  }

  function updateLandmarks(rows: StudioLandmark[]) {
    setLandmarks(rows);
    setEditing(true);
    setStatus('');
    if (camera.calibration) onChange({...camera,calibration:undefined});
  }

  function addMark() {
    setError('');
    if (!reference || imageInvalid || !groundConfirmed) { setError('Xác nhận đây là mốc trên mặt sàn.'); return; }
    if ([...image,...world].some(value=>!value.trim()||!Number.isFinite(Number(value)))) {
      setError('Nhập đủ pixel ảnh và tọa độ sàn.'); return;
    }
    const pixel=image.map(Number) as Point, xy=world.map(Number) as Point;
    if (pixel[0]<0||pixel[0]>=reference.width||pixel[1]<0||pixel[1]>=reference.height||
        xy[0]<minX||xy[0]>maxX||xy[1]<minY||xy[1]>maxY) {
      setError('Mốc phải nằm trong ảnh tham chiếu và giới hạn mặt bằng.');return;
    }
    if (landmarks.some(r=>r.image.every((n,i)=>n===pixel[i])||r.world.every((n,i)=>n===xy[i]))) {
      setError('Chọn pixel và tọa độ sàn khác các mốc hiện có.');return;
    }
    updateLandmarks([...landmarks,{id:crypto.randomUUID(),image:pixel,world:xy,split}]);
    setImage(['','']); setWorld(['','']); setGroundConfirmed(false);
  }

  function calculate() {
    if (!reference || imageInvalid || activeUpload) return;
    setStatus(''); setError('');
    try {
      const fit = fitGroundHomography(landmarks,{width:reference.width,height:reference.height,bounds:design.bounds});
      const binding = boundedVideo && videoMatches && video ? {videoSha256:video.sha256}:{};
      onChange({...camera,calibration:{schemaVersion:1,revision:++revision.current,
        referenceSha256:reference.sha256,width:reference.width,height:reference.height, ...binding,
        landmarks,...fit}});
      setEditing(false);
      setStatus(binding.videoSha256 ? 'Đã lưu phép chiếu sàn vào bản nháp và gắn video đã xác nhận.' : 'Đã lưu phép chiếu ảnh vào bản nháp.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa tính được phép chiếu.');
    }
  }

  function field(name:string, pair:[string,string], axis:0|1, write:(p:[string,string])=>void) {
    return <label>{name}<input type="number" step="any" value={pair[axis]} onChange={e=>{
      const next:[string,string]=[...pair]; next[axis]=e.target.value; write(next);
    }}/></label>;
  }

  function setDeclaredGeometry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onChange({ ...camera, width: Number(fields.get('width')), height: Number(fields.get('height')), fps: Number(fields.get('fps')) });
  }

  return <section className="studio-camera" aria-label="Hiệu chuẩn camera">
    <header><h2>Camera {camera.id}</h2><p>Tệp cục bộ · Phép chiếu trên mặt phẳng sàn</p></header>
    <label className="studio-camera-origin">Nguồn của tệp sắp gắn<select value={assetProvenance} disabled={!!activeUpload}
      onChange={event => setAssetProvenance(event.currentTarget.value as 'real'|'synthetic')}>
        <option value="real">Camera thực</option><option value="synthetic">Dữ liệu giả lập</option>
      </select></label>
    <div className="studio-camera-upload">
      <label>Ảnh tham chiếu<input type="file" accept="image/png,image/jpeg" disabled={!!activeUpload}
        onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void attach('reference',file);}}/>
        {reference&&<small>{reference.name} · {reference.width}×{reference.height} · {reference.provenance === 'synthetic' ? 'giả lập' : 'camera thực'}</small>}</label>
      <label>Video cục bộ<input type="file" accept="video/mp4" disabled={!!activeUpload}
        onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void attach('video',file);}}/>
        {video&&<small>{video.name} · {video.width}×{video.height}{video.fps? ' · '+number.format(video.fps)+' FPS':''} · {video.provenance === 'synthetic' ? 'giả lập' : 'camera thực'}</small>}</label>
    </div>
    <details className="studio-camera-extra"><summary>Độ phân giải và FPS</summary>
      <form onSubmit={setDeclaredGeometry} key={[camera.width,camera.height,camera.fps].join('/')}>
        <div className="studio-camera-coordinates">
          <label>Rộng ảnh (px)<input name="width" type="number" min="16" max="7680" defaultValue={camera.width} readOnly={!!(video||reference)} required/></label>
          <label>Cao ảnh (px)<input name="height" type="number" min="16" max="4320" defaultValue={camera.height} readOnly={!!(video||reference)} required/></label>
          <label>FPS<input name="fps" type="number" min=".01" max="240" step="any" defaultValue={camera.fps} readOnly={!!video} required/></label>
        </div>
        {video ? <p>Thông số đọc từ video đang gắn.</p> : <button type="submit">Lưu thông số khai báo</button>}
      </form>
    </details>
    {activeUpload&&<p role="status">Đang gắn tệp…</p>}
    {error&&<p className="studio-camera-error" role="alert">{error}</p>}
    {status&&<p role="status">{status}</p>}
    {!reference&&<p>Gắn ảnh tham chiếu để đánh dấu các điểm nhìn thấy trên sàn.</p>}
    {reference&&sourceDimensions&&<div className="studio-camera-work">
      <div className="studio-camera-picture">
        <h3>Ảnh và lớp chiếu ngược</h3>
        <div className="studio-camera-options">
          <label><input type="checkbox" checked={showOverlay} onChange={event=>setShowOverlay(event.target.checked)}/> Hình học mặt sàn</label>
          <label><input type="checkbox" checked={showResidual} onChange={event=>setShowResidual(event.target.checked)}/> Sai lệch mốc</label>
        </div>
        <svg ref={scene} viewBox={'0 0 '+sourceDimensions.join(' ')} aria-label="Ảnh tham chiếu và các mốc sàn" onPointerDown={markImage}>
          <image href={reference.url} width={reference.width} height={reference.height} onError={()=>setImageInvalid(true)}/>
          {current&&showOverlay&&design.objects.map(obj=>{
            if (!obj.coordinates || obj.coordinates.length<2) return null;
            const projection=projectWorldPolygon(current.worldToImage,obj.coordinates);
            if (!projection) return null;
            const style=obj.analysisQualified?'source-floor':'candidate-floor';
            return obj.coordinates.length===2?<polyline key={obj.id} className={style} points={svgPoints(projection)}><title>{obj.label}</title></polyline>:
              <polygon key={obj.id} className={style} points={svgPoints(projection)}><title>{obj.label}</title></polygon>;
          })}
          {current&&showOverlay&&<polygon className="coverage-floor"
            points={svgPoints(projectWorldPolygon(current.worldToImage,current.coveragePolygon)??[])}/>}
          {landmarks.map((mark,index)=>{
            const residual=showResidual ? current?.residuals.find(row=>row.id===mark.id):undefined;
            return <g key={mark.id} className={mark.split}>
              {residual&&<line x1={mark.image[0]} y1={mark.image[1]} x2={residual.projectedPixel[0]} y2={residual.projectedPixel[1]}/>}
              <circle cx={mark.image[0]} cy={mark.image[1]} r={5}/>
              <text x={mark.image[0]+8} y={mark.image[1]-8}>{index+1}</text>
            </g>;
          })}
          {image.every(Boolean)&&<circle className="pending-mark" cx={Number(image[0])} cy={Number(image[1])} r={7}/>}
        </svg>
        {imageInvalid&&<p role="alert">Ảnh tham chiếu chưa tải được. Gắn lại tệp rồi thử lại.</p>}
        <small>Nét đứt xanh bao các mốc dùng để tính. Che khuất và khả năng quan sát chưa được xác minh.</small>
      </div>
      <div className="studio-camera-marks">
        <h3>Thêm mốc sàn</h3>
        <p>Nhấp vào ảnh hoặc nhập pixel. Nhập tọa độ của cùng điểm trên mặt bằng.</p>
        <div className="studio-camera-coordinates">
          {field('Ảnh X (px)',image,0,setImage)}{field('Ảnh Y (px)',image,1,setImage)}
          {field('Sàn X (m)',world,0,setWorld)}{field('Sàn Y (m)',world,1,setWorld)}
        </div>
        <label>Nhóm mốc<select value={split} onChange={event=>setSplit(event.target.value as StudioLandmark['split'])}>
          <option value="construction">Tính phép chiếu</option><option value="holdout">Đối chiếu độc lập</option>
        </select></label>
        <label className="studio-camera-check"><input type="checkbox" checked={groundConfirmed} onChange={e=>setGroundConfirmed(e.target.checked)}/> Đây là điểm trên mặt sàn</label>
        <button type="button" onClick={addMark} disabled={!groundConfirmed||landmarks.length>=100||imageInvalid}>Thêm mốc</button>
        <p>{constructionCount}/6 mốc tính · {holdoutCount}/2 mốc đối chiếu tối thiểu</p>
        {video&&(boundedVideo?<label className="studio-camera-check"><input type="checkbox" checked={videoMatches} onChange={e=>setVideoMatches(e.target.checked)}/>
          Xác nhận video và ảnh cùng camera, hướng nhìn, cắt ảnh và độ méo</label>:
          <p role="status">Kích thước video khác ảnh tham chiếu. Hiệu chuẩn chỉ áp dụng cho ảnh.</p>)}
        <button type="button" onClick={calculate} disabled={constructionCount<6||holdoutCount<2||!!activeUpload||imageInvalid}>Tính phép chiếu sàn</button>
        {current&&<p role="status">Đối chiếu {holdoutResiduals.length} mốc · Trung bình {number.format(meanPx)} px ·
          {current.videoSha256===video?.sha256&&video?' Video đã gắn phép chiếu':' Phép chiếu dùng cho ảnh'}</p>}
        <small>Quy đổi theo một mặt phẳng. Sai lệch đối chiếu thuộc bộ mốc đã nhập. Độ chính xác vật lý và pose camera chưa được xác minh.</small>
      </div>
    </div>}
    {landmarks.length>0&&<div className="studio-camera-table"><table><caption>Mốc và sai lệch phép chiếu</caption>
      <thead><tr><th scope="col">Mốc</th><th scope="col">Nhóm</th><th scope="col">Ảnh (px)</th><th scope="col">Sàn (m)</th>
        <th scope="col">Sai lệch (px)</th><th scope="col">Sai lệch quy đổi (m)</th><th scope="col">Thao tác</th></tr></thead>
      <tbody>{landmarks.map((mark,i)=>{
        const residual=current?.residuals.find(row=>row.id===mark.id);
        return <tr key={mark.id}><th scope="row">{i+1}</th><td>{label(mark.split)}</td>
          <td>{mark.image.map(p=>number.format(p)).join(' · ')}</td><td>{mark.world.map(p=>number.format(p)).join(' · ')}</td>
          <td>{residual?number.format(residual.imageErrorPixels):'—'}</td><td>{residual?number.format(residual.worldErrorMetres):'—'}</td>
          <td><button type="button" aria-label={'Xóa mốc '+(i+1)} onClick={()=>updateLandmarks(landmarks.filter(row=>row.id!==mark.id))}>Xóa</button></td></tr>;
      })}</tbody></table></div>}
    {video && <details className="studio-camera-extra"><summary>Phát video nguồn</summary>
      <video src={video.url} controls preload="metadata" aria-label="Phát video do người dùng gắn"/>
    </details>}
    <Optics key={JSON.stringify([camera.id, camera.intrinsics, camera.distortion, camera.pose])}
      camera={camera} onChange={onChange}/>
    <label className="studio-camera-notes">Ghi chú vùng quan sát<textarea value={camera.coverageNotes} maxLength={500}
      onChange={event=>onChange({...camera,coverageNotes:event.target.value})}/></label>
  </section>;
}

function Optics({ camera, onChange }: Pick<Props, 'camera' | 'onChange'>) {
  const [error, setError] = useState('');
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const raw = (key: string) => String(form.get(key) ?? '').trim();
    const finite = (key: string) => raw(key) ? Number(raw(key)) : NaN;
    const fx = finite('fx'), fy = finite('fy'), cx = finite('cx'), cy = finite('cy');
    const distortionName = raw('model');
    const coefficients = raw('coefficients') ? raw('coefficients').split(/\s+/u).map(Number) : [];
    const xyz: [number, number, number] = [finite('positionX'), finite('positionY'), finite('positionZ')];
    const rotation: [number, number, number] = [finite('yaw'), finite('pitch'), finite('roll')];
    const poseSource = raw('poseSource');
    const intrinsicFields = ['fx','fy','cx','cy'].some(raw);
    const poseFields = ['positionX','positionY','positionZ','yaw','pitch','roll','poseSource'].some(raw);
    if ((intrinsicFields && (![fx, fy, cx, cy].every(Number.isFinite) || fx <= 0 || fy <= 0)) ||
      (coefficients.length > 0 && !distortionName) || !coefficients.every(Number.isFinite) ||
      (poseFields && (![...xyz, ...rotation].every(Number.isFinite) || !poseSource))) {
      setError('Nhập đủ thông số từng nhóm và ghi nguồn đo pose.');
      return;
    }
    onChange({ ...camera,
      intrinsics: intrinsicFields ? { fx, fy, cx, cy } : undefined,
      distortion: distortionName ? { model: distortionName, coefficients } : undefined,
      pose: poseFields ? { position: xyz, orientationDegrees: rotation, qualification: poseSource } : undefined });
    setError('');
  }
  const input = (title: string, name: string, value?: number) =>
    <label>{title}<input name={name} type="number" step="any" defaultValue={value}/></label>;
  return <details className="studio-camera-extra">
    <summary>Thông số quang học và pose đã biết</summary>
    <p>Nhập thông số từ hồ sơ hiệu chuẩn độc lập. Phép chiếu sàn của Studio sử dụng các mốc pixel đã chọn.</p>
    <form onSubmit={apply}>
      <div className="studio-camera-coordinates">
        {input('fx (px)', 'fx', camera.intrinsics?.fx)}{input('fy (px)', 'fy', camera.intrinsics?.fy)}
        {input('cx (px)', 'cx', camera.intrinsics?.cx)}{input('cy (px)', 'cy', camera.intrinsics?.cy)}
        <label>Mô hình méo<input name="model" maxLength={100} defaultValue={camera.distortion?.model}/></label>
        <label>Hệ số, cách nhau bằng dấu cách<input name="coefficients" defaultValue={camera.distortion?.coefficients.join(' ')}/></label>
        {input('Vị trí X (m)', 'positionX', camera.pose?.position[0])}
        {input('Vị trí Y (m)', 'positionY', camera.pose?.position[1])}
        {input('Cao Z (m)', 'positionZ', camera.pose?.position[2])}
        {input('Yaw (°)', 'yaw', camera.pose?.orientationDegrees[0])}
        {input('Pitch (°)', 'pitch', camera.pose?.orientationDegrees[1])}
        {input('Roll (°)', 'roll', camera.pose?.orientationDegrees[2])}
        <label>Nguồn đo và quy ước pose<input name="poseSource" maxLength={300} defaultValue={camera.pose?.qualification}/></label>
      </div>
      {error && <p className="studio-camera-error" role="alert">{error}</p>}
      <button type="submit">Áp dụng thông số camera</button>
    </form>
  </details>;
}
