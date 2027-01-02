import { useEffect, useRef, useState } from 'react';
import { Focus, Maximize, Minus, Plus, RotateCcw } from 'lucide-react';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { world } from '../../../scene/spatialModel';
import { colors, cellColors, floorLayers, type SiteProps, type V3 } from './siteScene';
import { SitePlan } from './SitePlan';

type Runtime = { zoom:(factor:number)=>void; rotate:()=>void; fit:()=>void; refresh:()=>void; patch:()=>void };
const vector=(p:V3)=>new T.Vector3(...world(...p));
export default function SiteCloud(props:SiteProps) {
  const {scene,focus,frustum}=props;
  const host=useRef<HTMLDivElement>(null);
  const runtime=useRef<Runtime|null>(null);
  const latest=useRef(props);
  const [failed,setFailed]=useState(false);
  latest.current=props;
  useEffect(()=>{
    const node=host.current;
    if(!node||failed)return;
    let renderer:T.WebGLRenderer;
    try {
      renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
    } catch {setFailed(true);return;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    const canvas=renderer.domElement;
    const display=scene.kind==='optical'?scene.displayGrid:undefined;
    canvas.setAttribute('aria-label',display?'Mặt tủ và mốc sàn 3D':scene.kind==='optical'?'Khung quang học 3D':
      scene.kind==='depth'?'Đám mây điểm Site03':'Vật thể tái dựng ShopMap');
    node.prepend(canvas);
    const group=new T.Scene();
    const [x,y,X,Y]=scene.bounds;
    const span=Math.max(X-x,Y-y,scene.kind==='optical'?scene.span:0);
    const center=vector([(x+X)/2,(y+Y)/2,scene.kind==='optical'?scene.midZ:1.4]);
    const eye=new T.OrthographicCamera(-span,span,span,-span,.01,span*15);
    const orbit=new OrbitControls(eye,canvas);
    orbit.minZoom=.5;
    orbit.maxZoom=7;
    orbit.minPolarAngle=.01;
    orbit.maxPolarAngle=Math.PI*.85;
    if(scene.kind!=='optical'){
      const grid=new T.GridHelper(1,Math.ceil(span),'#728599','#cfdae7');
      grid.scale.set(X-x,1,Y-y);
      grid.position.set(...world((x+X)/2,(y+Y)/2));
      group.add(grid);
    }
    group.add(new T.HemisphereLight(0xf5faff,0x647c8d,2.1));
    const sun=new T.DirectionalLight(0xffedd3,2.3);
    sun.position.set(8,12,6);group.add(sun);
    const targets:T.Mesh[]=[];
    const wire=new Map<string,T.LineSegments>();
    const colorsById=new Map<string,string>();
    const cube=new T.BoxGeometry(1,1,1);
    const outline=new T.EdgesGeometry(cube);
    const border=new T.LineBasicMaterial({color:'#394a66'});
    const sphere=new T.SphereGeometry(span*(scene.kind==='optical'?.009:.018),16,12);
    let layer:T.InstancedMesh|undefined, pin:T.Mesh|undefined;
    const materials=new Map<string,T.MeshStandardMaterial>();
    function paint(color:string,patch=false) {
      const key=color+(patch?'-patch':'');
      let material=materials.get(key);
      if(!material){
        material=new T.MeshStandardMaterial({color,roughness:.76,...(patch?
          {transparent:true,opacity:.65,side:T.DoubleSide,depthWrite:false}:{})});
        materials.set(key,material);
      }
      return material;
    }
    if(scene.kind!=='cache'){
      const samples=scene.kind==='optical'?scene.samples:scene.review.cloud.samples;
      const positions=new Float32Array(samples.length*3);
      const shades=new Float32Array(samples.length*3);
      const low=new T.Color('#256493'),high=new T.Color('#c25929');
      const tint=new T.Color();
      const inlier=new T.Color('#d74612'),ordinary=new T.Color('#517696');
      samples.forEach(([x,y,z,count],i)=>{
        positions.set(world(x,y,z),3*i);
        const value=scene.kind==='optical'?.5+(z-scene.midZ)/scene.span:z/3;
        if(scene.kind==='optical'&&scene.support)tint.copy(scene.support.has(i)?inlier:ordinary);
        else tint.copy(low).lerp(high,T.MathUtils.clamp(value,0,1)).multiplyScalar((count??1)>1?1.35:1);
        tint.toArray(shades,3*i);
      });
      const geo=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(positions,3))
        .setAttribute('color',new T.BufferAttribute(shades,3));
      const dots=new T.Points(geo,new T.PointsMaterial({size:scene.kind==='optical'&&samples.length<500?4.4:3.2,
        sizeAttenuation:false,vertexColors:true}));
      dots.frustumCulled=false;
      group.add(dots);
      if(scene.kind==='optical')for(const o of scene.regions){
        const g=new T.BufferGeometry().setFromPoints(o.vertices.map(vector));
        g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
        const panel=new T.Mesh(g,paint('#39a1ac',true));
        panel.name='patch:'+o.id;
        panel.userData={object:o.id};
        panel.add(new T.LineSegments(new T.EdgesGeometry(g),border));
        colorsById.set(panel.name,'#39a1ac');
        targets.push(panel);group.add(panel);
      }
    } else {
      for(const o of scene.map.obstacles){
        const [a,b,r,t]=o.rect;
        const color=o.assumed_depth?colors.overlap:o.kind==='shelf'?colors.shelf:colors.other;
        const block=new T.Mesh(cube,paint(color));
        block.scale.set(r-a,o.height,t-b);
        block.position.set(...world((r+a)/2,(t+b)/2,o.height/2));
        block.add(new T.LineSegments(outline,border));
        block.userData={object:o.id};
        block.name='object:'+o.id;
        colorsById.set(block.name,color);
        targets.push(block);group.add(block);
      }
    }
    if(display){
      const {step,origin:[a,b]}=display;
      for(const layer of floorLayers){
        const coords:number[]=[];
        for(const [y,l,r] of display.patches[layer]){
          for(const [i,j] of [[l,y],[r,y],[r,y+1],[l,y],[r,y+1],[l,y+1]])
            coords.push(...world(a+i*step,b+j*step,0));
        }
        const mesh=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(coords,3));
        group.add(new T.Mesh(mesh,new T.MeshBasicMaterial({color:cellColors[layer],side:T.DoubleSide})));
      }
    }
    if(scene.kind==='depth'){
      const grid=scene.review.floorEvidence;
      const vertices=[];
      for(const [y,x1,x2] of grid.floor){
        for(const [x,v] of [[x1,y],[x2,y],[x2,y+1],[x1,y],[x2,y+1],[x1,y+1]]){
          vertices.push(...world(grid.bounds[0]+x*grid.cellSize,grid.bounds[1]+v*grid.cellSize));
        }
      }
      if(vertices.length){
        const g=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(vertices,3));
        group.add(new T.Mesh(g,new T.MeshBasicMaterial({color:'#4381aa',side:T.DoubleSide})));
      }
      if(latest.current.probes){
        layer=new T.InstancedMesh(cube,paint('#142c5b'),512);
        layer.frustumCulled=false;
        pin=new T.Mesh(sphere,new T.MeshBasicMaterial({color:'#ffae27',depthTest:false}));
        pin.renderOrder=2;
        group.add(layer,pin);
      }
    }
    for(const c of scene.cameras) {
      const marker=new T.Mesh(sphere,paint(colors.sensor));
      marker.position.copy(vector(c.center));
      marker.name='camera:'+c.id;
      marker.userData={camera:c.id};
      targets.push(marker);
      colorsById.set(marker.name,colors.sensor);
      const points=c.corners.flatMap((p,i)=>[vector(c.center),vector(p),vector(p),vector(c.corners[(i+1)%4])]);
      const line=new T.LineSegments(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color:'#954b06'}));
      wire.set(c.id,line);group.add(line,marker);
    }
    let frame=0;
    function draw(){
      if(!frame)frame=requestAnimationFrame(()=>{frame=0;renderer.render(group,eye);});
    }
    function refresh(){
      const {focus,frustum}=latest.current;
      for(const obj of targets) {
        const selected=obj.userData.camera?focus.camera===obj.userData.camera:focus.object===obj.userData.object;
        obj.material=paint(selected?colors.selected:colorsById.get(obj.name)!,obj.name.startsWith('patch:'));
        if(obj.userData.camera)obj.scale.setScalar(selected?1.6:1);
      }
      for(const [id,line] of wire)line.visible=frustum && (!focus.camera||id===focus.camera);
      if(layer && pin){
        const {probe,probes=[]}=latest.current;
        layer.count=probes.length;
        const t=new T.Matrix4();
        for(const [i,p] of probes.entries()){
          layer.setMatrixAt(i,t.makeScale(.09,.025,.09).setPosition(...world(...p.xy,.018)));
        }
        layer.instanceMatrix.needsUpdate=true;
        layer.computeBoundingSphere();
        pin.visible=!!probe;
        if(probe)pin.position.set(...world(...probe.xy,.08));
      }
      draw();
    }
    function fit(){
      const offset=scene.kind==='optical'?new T.Vector3(.67,.83,1.3):new T.Vector3(.68,1.07,1.3);
      eye.position.copy(center).add(offset.multiplyScalar(span));
      eye.zoom=1;
      orbit.target.copy(center);orbit.update();
      if(scene.kind==='optical'){
        // Fit the full projected extent, including cameras and extreme points.
        // Using 3D depth alone wastes most of the screen on long narrow captures.
        eye.updateMatrixWorld();
        const extent=new T.Box3(),v=new T.Vector3();
        for(const p of [...scene.samples,...scene.cameras.map(c=>c.center),...scene.regions.flatMap(r=>r.vertices)])
          extent.expandByPoint(v.set(...world(...p)).applyMatrix4(eye.matrixWorldInverse));
        if(display){
          const {step,origin:[a,b]}=display;
          for(const rows of Object.values(display.patches))for(const [y,l,r] of rows){
            for(const i of [l,r])for(const j of [y,y+1])
              extent.expandByPoint(v.set(...world(a+i*step,b+j*step,0)).applyMatrix4(eye.matrixWorldInverse));
          }
        }
        const mid=extent.getCenter(new T.Vector3());
        mid.z=0;mid.applyQuaternion(eye.quaternion);
        orbit.target.add(mid);eye.position.add(mid);
        const size=extent.getSize(v);
        eye.zoom=T.MathUtils.clamp((display ? .78 : .86)*Math.min((eye.right-eye.left)/Math.max(.01,size.x),
          (eye.top-eye.bottom)/Math.max(.01,size.y)),orbit.minZoom,orbit.maxZoom);
      }
      eye.updateProjectionMatrix();
      orbit.update();draw();
    }
    function resize() {
      const {clientWidth:w,clientHeight:h}=node!;
      if(w<2||h<2)return;
      const k=span*.7/Math.min(w,h);
      renderer.setSize(w,h,false);
      eye.left=-w*k;eye.right=w*k;eye.bottom=-h*k;eye.top=h*k;
      eye.updateProjectionMatrix();draw();
    }
    function patch(){
      if(scene.kind!=='optical')return;
      const panel=scene.regions.find(v=>v.id===latest.current.focus.object);
      if(!panel)return;
      const points=panel.vertices.map(vector);
      const target=points.reduce((v,p)=>v.add(p),new T.Vector3()).multiplyScalar(.25);
      const normal=new T.Triangle(points[0],points[1],points[2]).getNormal(new T.Vector3());
      if(normal.z<0)normal.negate();
      eye.position.copy(target).addScaledVector(normal,span);
      const size=Math.max(...points.map(p=>p.distanceTo(target)));
      eye.zoom=T.MathUtils.clamp(.38*span/Math.max(size,.01),1,orbit.maxZoom);
      eye.updateProjectionMatrix();
      orbit.target.copy(target);orbit.update();draw();
    }
    runtime.current={fit,refresh,patch,zoom:(factor)=>{
      eye.zoom=T.MathUtils.clamp(eye.zoom*factor,orbit.minZoom,orbit.maxZoom);eye.updateProjectionMatrix();draw();
    },rotate:()=>{
      eye.position.sub(orbit.target).applyAxisAngle(T.Object3D.DEFAULT_UP,Math.PI/6).add(orbit.target);
      orbit.update();draw();
    }};
    const lost=(e:Event)=>{e.preventDefault();setFailed(true);};
    let start:V3|undefined;
    const down=(e:PointerEvent)=>{start=[e.clientX,e.clientY,e.pointerId];};
    const up=(e:PointerEvent)=>{
      if(!start || e.pointerId!==start[2] || Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
      start=undefined;
      const r=canvas.getBoundingClientRect();
      const ray=new T.Raycaster();
      ray.setFromCamera(new T.Vector2(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height),eye);
      const item=ray.intersectObjects(targets,false)[0]?.object.userData;
      if(item)latest.current.change(item);
      else if(layer){
        const i=ray.intersectObject(layer,false)[0]?.instanceId;
        const p=i===undefined?undefined:latest.current.probes?.[i];
        if(p)latest.current.onProbe?.(p.index);
      }
    };
    canvas.addEventListener('webglcontextlost',lost);
    canvas.addEventListener('pointerdown',down);
    canvas.addEventListener('pointerup',up);
    const observer=new ResizeObserver(resize);
    observer.observe(node);
    orbit.addEventListener('change',draw);
    resize();fit();refresh();
    return ()=>{
      runtime.current=null;
      cancelAnimationFrame(frame);
      observer.disconnect();
      orbit.removeEventListener('change',draw);
      orbit.dispose();
      layer?.dispose();
      canvas.removeEventListener('webglcontextlost',lost);
      canvas.removeEventListener('pointerdown',down);
      canvas.removeEventListener('pointerup',up);
      const resources=new Set<T.Material|T.BufferGeometry>([cube,sphere,outline,border,...materials.values()]);
      group.traverse(o=>{
        if(o instanceof T.Points || o instanceof T.Line || o instanceof T.Mesh){
          resources.add(o.geometry);
          for(const mat of Array.isArray(o.material)?o.material:[o.material])resources.add(mat);
        }
      });
      for(const resource of resources)resource.dispose();
      renderer.dispose();renderer.forceContextLoss();canvas.remove();
    };
  },[scene,failed]);
  useEffect(()=>{runtime.current?.refresh();},[focus,frustum,props.probe,props.probes]);
  if(failed)return <><p role="status">WebGL chưa khả dụng. Đang hiển thị hình chiếu 2D.</p><SitePlan {...props}/></>;
  return <div ref={host} className="st-visual">
    <div className="sc-map-tools">
      {scene.kind==='optical' && !!focus.object && <button title="Nhìn gần vùng kệ" aria-label="Nhìn gần vùng kệ"
        onClick={()=>runtime.current?.patch()}><Focus size={16}/></button>}
      <button aria-label="Phóng to 3D" onClick={()=>runtime.current?.zoom(1.25)}><Plus size={16}/></button>
      <button aria-label="Thu nhỏ 3D" onClick={()=>runtime.current?.zoom(.8)}><Minus size={16}/></button>
      <button aria-label="Xoay góc 3D" onClick={()=>runtime.current?.rotate()}><RotateCcw size={16}/></button>
      <button aria-label="Đặt lại 3D" onClick={()=>runtime.current?.fit()}><Maximize size={16}/></button>
    </div>
  </div>;
}
