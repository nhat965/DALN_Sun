import { useEffect, useRef, useState } from 'react';
import { Box, Camera as CameraIcon, Crosshair, Maximize, Minimize, Minus, Plus, RotateCcw } from 'lucide-react';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { visibleTrail } from '../playback/trajectories';
import { visualPalette, zonePalette } from '../visual/palette';
import { cameraModel, cameraOrientation, contact, contactTexture, heatColor, material as fill, merchandise, vector, visualRevision, zoneColor } from './sceneMaterials';
import type { SceneQuality } from './sceneMaterials';
import type { StoreCommand, StoreGeometry, StoreSpatial } from '../types';
import { PlanView } from './PlanView';
import { actorPose, defaultLayers, scopedGeometry, scopedSpatial, flowSegments, world } from './spatialModel';
import type { ShelfMarkers, Heatmap, SceneLayers as Layers, Point, Selection, SceneContext } from './spatialModel';
export type { Selection } from './spatialModel';

export type StoreSceneProps = {
  context: SceneContext; geometry?: StoreGeometry; shelfMarkers?: ShelfMarkers; spatial?: StoreSpatial; command?: StoreCommand;
  selected?: Selection | null; onSelect?: (selection: Selection | null) => void; time?: number;
  view?: '3d'|'2d'; projection?: 'orthographic'|'perspective'|'top'; compact?: boolean; layers?: Layers; heatmap?: Heatmap; heatOpacity?: number; quality?: SceneQuality;
  playback?: {subscribe:(listener:(time:number)=>void)=>()=>void;getTime:()=>number};
};
type SceneRuntime = { scene:T.Scene; controls:OrbitControls; renderer:T.WebGLRenderer; camera:T.Camera;
  render:()=>void; fit:()=>void; focus:(selection?:Selection|null)=>void; place:(time:number)=>void;
  layers:(layer:Layers,coverageSelection:boolean)=>void; zoom:(factor:number)=>void; heat:(map:Heatmap|undefined,opacity:number)=>void; center:(selection?:Selection|null)=>void };
const labelLookup: Record<string,string> = {entrance:'Lối vào','product-featured':'Hàng nổi bật','product-essentials':'Thiết yếu','product-low':'Đặc sản',checkout:'Tính tiền',exit:'Lối ra'};
function planeShape<Material extends T.Material>(points: Point[], material: Material, elevation: number) {
  const shape=new T.Shape();
  points.forEach(([x,y],i)=>i===0?shape.moveTo(x,y):shape.lineTo(x,y));
  shape.closePath();
  const surface=new T.Mesh(new T.ShapeGeometry(shape),material);
  surface.rotation.x=-Math.PI/2;
  surface.position.y=elevation;
  return surface;
}
function strip(points:T.Vector3[],color:T.ColorRepresentation,opacity=1) {
  return new T.Line(new T.BufferGeometry().setFromPoints(points),new T.LineBasicMaterial({color,transparent:opacity<1,opacity}));
}
function storeMesh(width:number,height:number,depth:number,material:T.Material,x:number,y:number,z:number) {
  const mesh=new T.Mesh(new T.BoxGeometry(width,height,depth),material);
  mesh.position.copy(vector(x,y,z));
  return mesh;
}

export function StoreScene({context,geometry,shelfMarkers,spatial,selected,onSelect,time=0,view='3d',projection='orthographic',compact=false,layers=defaultLayers,heatmap:heat,heatOpacity=.65,quality='balanced',playback}: StoreSceneProps) {
  const [expanded,setExpanded]=useState(false);
  const [unavailable,setUnavailable] = useState(false);
  const host=useRef<HTMLDivElement>(null);
  const overlay=useRef<HTMLDivElement>(null);
  const live=useRef<SceneRuntime | null>(null);
  const latest=useRef({selected,onSelect,time,layers,heat,heatOpacity});
  latest.current={selected,onSelect,time,layers,heat,heatOpacity};
  const display=scopedGeometry(context,geometry);
  const accepted=scopedSpatial(context,spatial);
  const paths=accepted?.paths;
  const contextualSelection=selected?.source==='real'?null:selected;
  const markerMode=Boolean(shelfMarkers);

  useEffect(()=>{
    const node=host.current;
    if (view!=='3d'||unavailable||!node) return;
    let renderer:T.WebGLRenderer;
    try {
      const canvas=document.createElement('canvas');
      const options:WebGLContextAttributes={antialias:true,alpha:true,powerPreference:'low-power'};
      const gl=canvas.getContext('webgl2',options);
      if(!gl){setUnavailable(true);return;}
      renderer=new T.WebGLRenderer({...options,canvas,context:gl});
    }catch{setUnavailable(true);return;}
    renderer.setPixelRatio(Math.min(devicePixelRatio,quality==='detail'?1.75:1.25));
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.2;
    renderer.shadowMap.enabled=quality==='detail';
    renderer.shadowMap.type=T.PCFShadowMap;
    renderer.shadowMap.autoUpdate=false;
    renderer.shadowMap.needsUpdate=quality==='detail';
    renderer.setClearColor(0x000000,0);
    renderer.domElement.setAttribute('aria-label','Mô hình cửa hàng 3D tổng hợp');
    renderer.domElement.className='sc-webgl';
    node.prepend(renderer.domElement);
    const scene=new T.Scene();
    scene.add(new T.HemisphereLight(0xe7f5ff,0x606e87,1.9));
    const keyLight=new T.DirectionalLight(0xffecd9,2.5);
    keyLight.position.set(-3,11,8);
    if(quality==='detail'){
      keyLight.castShadow=true;
      Object.assign(keyLight.shadow.camera,{left:-10,right:10,top:10,bottom:-10,near:.5,far:35});
      keyLight.shadow.mapSize.set(768,768);
      keyLight.shadow.normalBias=.024;
    }
    const rim=new T.DirectionalLight(0xbddaff,1.05);
    rim.position.set(12,7,-12);
    scene.add(keyLight,rim);
    const [x0,y0,x1,y1]=context.layout.bounds;
    const w=x1-x0,d=y1-y0,cx=(x0+x1)/2,cy=(y0+y1)/2;
    const orthographic=projection!=='perspective';
    const camera=orthographic?new T.OrthographicCamera(-9,9,6,-6,.1,100):new T.PerspectiveCamera(38,1,.1,100);
    const controls=new OrbitControls(camera,renderer.domElement);
    controls.enableDamping=false;
    controls.minPolarAngle=projection==='top'?.001:.16;
    controls.maxPolarAngle=1.38;
    controls.minDistance=7;
    controls.maxDistance=36;
    controls.minZoom=.55;
    controls.maxZoom=3.5;
    const slab=storeMesh(w,.24,d,fill('#30465d',.62),cx,cy,-.15);
    const floor=storeMesh(w,.037,d,fill('#dce7e8',.6),cx,cy,-.011);
    floor.receiveShadow=true;
    const shadowMap=contactTexture();
    scene.add(slab,floor);
    const grid=new T.Group();
    for (let x=Math.ceil(x0);x<=x1;x++) grid.add(strip([vector(x,y0,.012),vector(x,y1,.012)],0x718da7,.29));
    for (let y=Math.ceil(y0);y<=y1;y++) grid.add(strip([vector(x0,y,.012),vector(x1,y,.012)],0x718da7,.29));
    scene.add(grid);
    const pickables:T.Object3D[]=[];
    const tint:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]=[];
    const labelData:{id:string;point:T.Vector3;camera?:boolean;zone?:boolean}[]=[];
    const framePoints=[x0,x1].flatMap(x=>[y0,y1].flatMap(y=>[vector(x,y,-.27),vector(x,y,.85)]));
    for(const zone of context.layout.zones){
      const base=zoneColor(zone.id);
      const area=planeShape(zone.vertices,fill(base),.018);
      area.userData={kind:'zone',id:zone.id};
      pickables.push(area);scene.add(area);
      area.userData.base=base;area.receiveShadow=true;
      tint.push(area);
      scene.add(strip([...zone.vertices,zone.vertices[0]].map(p=>vector(...p,.027)),zonePalette[zone.id]??visualPalette.baseline,.74));
      const count=zone.vertices.length;
      const [px,py]=zone.vertices.reduce<Point>(([x,y],[a,b])=>[x+a/count,y+b/count],[0,0]);
      labelData.push({id:zone.id,point:vector(px,py+.28,.05),zone:true});
    }
    const wallMaterial=fill('#4b6276',.7);
    for(const wall of display?.walls??[]){
      const [ax,ay]=wall.from,[bx,by]=wall.to;
      const model=storeMesh(Math.hypot(bx-ax,by-ay),wall.heightMetres,.105,wallMaterial,(ax+bx)/2,(ay+by)/2,wall.heightMetres/2);
      model.rotation.y=Math.atan2(by-ay,bx-ax);
      model.castShadow=true;model.receiveShadow=true;scene.add(model);
      scene.add(strip([vector(ax,ay,wall.heightMetres+.007),vector(bx,by,wall.heightMetres+.007)],0xf0f4ff,.73));
    }
    for(const fixture of display?.furnishings??[]){
      const [a,b,c,e]=fixture.bounds;
      const fixtureGroup=merchandise(fixture,quality,!markerMode);
      if(markerMode)labelData.push({id:fixture.id,point:vector((a+c)/2,(b+e)/2,fixture.heightMetres+.52)});
      pickables.push(...fixtureGroup.children);
      scene.add(fixtureGroup,contact((c-a)*1.17,(e-b)*2.25,(a+c)/2,(b+e)/2,shadowMap,.64));
      const ring=strip([vector(a,b,.054),vector(c,b,.054),vector(c,e,.054),vector(a,e,.054),vector(a,b,.054)],visualPalette.inventory);
      ring.name='fixture:'+fixture.id;
      ring.visible=false;
      scene.add(ring);
    }
    const coverage=new T.Group();
    const cameraMarkers:{body:T.Group;finish:T.MeshStandardMaterial}[]=[];
    for(const cameraData of context.geometry.cameras){
      const [x,y,h]=cameraData.position;
      const offset=h;
      const model=cameraModel(cameraOrientation(cameraData.extrinsics));
      model.body.position.copy(vector(x,y,offset));
      for(const part of model.body.children)part.userData={kind:'camera',id:cameraData.id};
      model.body.userData={kind:'camera',id:cameraData.id};
      cameraMarkers.push(model);pickables.push(...model.body.children);scene.add(model.body);
      scene.add(strip([vector(x,y,.035),vector(x,y,offset)],visualPalette.camera,.5));
      const surface=planeShape(cameraData.footprint,new T.MeshBasicMaterial({color:0x459dae,transparent:true,opacity:.14,depthWrite:false}),.043);
      surface.name=cameraData.id;
      const border=strip([...cameraData.footprint,cameraData.footprint[0]].map(p=>vector(...p,.046)),0x388e9c,.77);
      border.name=cameraData.id;
      coverage.add(surface,border);
      for(const point of cameraData.footprint){
        const ray=strip([vector(x,y,offset-.19),vector(...point,.052)],visualPalette.camera,.31);
        ray.name=cameraData.id;
        coverage.add(ray);
      }
      const captionPoint=vector(x,y,offset+.22);
      labelData.push({id:cameraData.id,point:captionPoint,camera:true});
      framePoints.push(captionPoint,vector(x,y,offset+.17));
    }
    scene.add(coverage);
    const trailCapacity=(paths??[]).reduce((sum,path)=>sum+Math.max(0,path.length-1),0);
    const trailPositions=new T.Float32BufferAttribute(new Float32Array(trailCapacity*6),3).setUsage(T.DynamicDrawUsage);
    const trailColors=new T.Float32BufferAttribute(new Float32Array(trailCapacity*6),3).setUsage(T.DynamicDrawUsage);
    const trailGeometry=new T.BufferGeometry();
    trailGeometry.setAttribute('position',trailPositions);trailGeometry.setAttribute('color',trailColors);trailGeometry.setDrawRange(0,0);
    const routeLines=new T.LineSegments(trailGeometry,new T.LineBasicMaterial({vertexColors:true,transparent:true,opacity:.84}));
    routeLines.frustumCulled=false;
    scene.add(routeLines);
    function updateTrails(current:number){
      let cursor=0;
      const clear=new T.Color('#b4d7e3'), lit=new T.Color(visualPalette.traffic);
      if(routeLines.visible)for(const path of paths??[])for(const {from,to,alpha} of visibleTrail(path,current,16)){
        trailPositions.setXYZ(cursor,...world(from[0],from[1],.067));
        trailPositions.setXYZ(cursor+1,...world(to[0],to[1],.067));
        const color=clear.clone().lerp(lit,Math.max(.1,alpha));
        trailColors.setXYZ(cursor,color.r,color.g,color.b);
        trailColors.setXYZ(cursor+1,color.r,color.g,color.b);
        cursor+=2;
      }
      trailGeometry.setDrawRange(0,cursor);
      trailPositions.needsUpdate=true;trailColors.needsUpdate=true;
    }
    const flow=new T.Group();
    for(const {from,to,count} of flowSegments(paths??[],context.layout.nodes)){
      const start=vector(...from,.064), delta=vector(...to,.064).sub(start);
      const length=delta.length()*.8;
      const arrow=new T.ArrowHelper(delta.normalize(),start,length,0x266c66,.18,Math.min(.25,.09+.022*count));
      flow.add(arrow);
    }
    scene.add(flow);
    const cells=new T.Group();
    scene.add(cells);
    const heatTiles=new Map<string,T.Mesh<T.ShapeGeometry,T.MeshBasicMaterial>>();
    let heatFrame=0;
    function updateHeat(map:Heatmap|undefined,opacity:number,animate=true){
      const peak=map?.maxValue??Math.max(1,...(map?.cells.map(cell=>cell.count??cell.personSeconds??0)??[]));
      const change=new Map<T.Mesh<T.ShapeGeometry,T.MeshBasicMaterial>,{from:number;to:number}>();
      for(const tile of heatTiles.values())change.set(tile,{from:tile.material.opacity,to:0});
      for(const {x,y,personSeconds,count} of map?.cells??[]){
        const value=count??personSeconds??0;
        if(value<=0)continue;
        const size=map!.cellSize,key=[x,y,size].join(',');
        let tile=heatTiles.get(key);
        if(!tile){
          tile=planeShape([[x,y],[x+size,y],[x+size,y+size],[x,y+size]],new T.MeshBasicMaterial({
            transparent:true,opacity:0,depthWrite:false,
          }),.039);
          heatTiles.set(key,tile);
          cells.add(tile);
        }
        tile.visible=true;
        tile.material.color.copy(heatColor(value,peak));
        change.set(tile,{from:tile.material.opacity,to:opacity});
      }
      cancelAnimationFrame(heatFrame);
      const finish=()=>{
        for(const [tile,{to}] of change){tile.material.opacity=to;tile.visible=to>0;}
        render();
      };
      if(!animate||!cells.visible||matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
      const start=performance.now();
      const fade=(now:number)=>{
        const fraction=Math.min(1,(now-start)/135);
        if(fraction>=1){finish();return;}
        for(const [tile,{from,to}] of change)tile.material.opacity=from+(to-from)*fraction;
        render();heatFrame=requestAnimationFrame(fade);
      };
      heatFrame=requestAnimationFrame(fade);
    }
    const people=new T.Group();
    const countMax=Math.max(1,paths?.length??0);
    const torso=new T.InstancedMesh(new RoundedBoxGeometry(.23,.42,.155,2,.052),fill('#ffffff',.51),countMax);
    const head=new T.InstancedMesh(new T.SphereGeometry(.087,12,8),fill('#dae8f5',.59),countMax);
    const facing=new T.InstancedMesh(new RoundedBoxGeometry(.16,.054,.035,1,.014),fill('#fff0c8',.49),countMax);
    const feet=new T.InstancedMesh(new T.CapsuleGeometry(.035,.097,3,7),fill('#203d5d',.66),countMax*2);
    const shadow=new T.InstancedMesh(new T.PlaneGeometry(.56,.42),new T.MeshBasicMaterial({map:shadowMap,opacity:.72,transparent:true,depthWrite:false}),countMax);
    const actors=[torso,head,facing,feet,shadow];
    for(const part of actors){
      part.frustumCulled=false;
      part.instanceMatrix.setUsage(T.DynamicDrawUsage);
    }
    people.add(shadow,feet,torso,head,facing);scene.add(people);
    const entity=new T.Object3D();
    const colors=['#0b8e96','#4a64db','#396ab6','#7055c8','#078c63','#d36650'].map(color=>new T.Color(color));
    const floorOffset=new T.Vector3();
    function place(current:number){
      updateTrails(current);
      let count=0;
      for(const [index,path] of (paths??[]).entries()){
        const pose=actorPose(path,current);
        if(!pose)continue;
        const {point,heading,moving}=pose;
        const cycle=moving?Math.sin(current*11+index)*.085:0;
        const base=vector(...point);
        const set=(part:T.InstancedMesh,slot:number,x:number,h:number,z:number,tilt=0)=>{
          floorOffset.set(x,h,z).applyAxisAngle(T.Object3D.DEFAULT_UP,heading);
          entity.position.copy(base).add(floorOffset);
          entity.rotation.set(tilt,heading,0,'YXZ');
          entity.updateMatrix();part.setMatrixAt(slot,entity.matrix);
        };
        set(torso,count,0,.312,0);
        torso.setColorAt(count,colors[index%colors.length]);
        set(head,count,0,.60,0);
        set(facing,count,0,.422,.087);
        set(feet,count*2,-.057,.089+Math.max(0,cycle)*.36,cycle,cycle);
        set(feet,count*2+1,.057,.089+Math.max(0,-cycle)*.36,-cycle,-cycle);
        set(shadow,count,0,.055,0,-Math.PI/2);
        count++;
      }
      torso.count=head.count=facing.count=shadow.count=count;
      feet.count=count*2;
      for(const body of actors)body.instanceMatrix.needsUpdate=true;
      if(torso.instanceColor)torso.instanceColor.needsUpdate=true;
      renderer.domElement.dataset.activePeople=String(count);
    }
    let request=0;
    let closed=false;
    function render(){
      if(closed||request) return;
      request=requestAnimationFrame(()=>{
        request=0;
        renderer.render(scene,camera);
        const {clientWidth,clientHeight}=node!;
        const reserved:number[][]=[];
        for(const label of orderedLabels){
          const projected=label.point.clone().project(camera);
          const element=overlay.current?.querySelector<HTMLElement>('[data-marker="'+label.id+'"]');
          if(!element)continue;
          const x=(.5+projected.x/2)*clientWidth;
          const y=(.5-projected.y/2)*clientHeight;
          const edgeX=element.offsetWidth/2+8, edgeY=element.offsetHeight/2+8;
          // Keep the camera control reachable after orbit or zoom. Its mesh stays at the source XYZ.
          const tx=label.camera?Math.max(edgeX,Math.min(clientWidth-edgeX,x)):x;
          let ty=label.camera?Math.max(edgeY,Math.min(clientHeight-edgeY,y)):y;
          const halfW=edgeX-6,halfH=edgeY-6;
          const overlaps=(v:number)=>reserved.some(([a,b,w,h])=>Math.abs(tx-a)<w+halfW && Math.abs(v-b)<h+halfH);
          if(markerMode && label.zone && overlaps(ty)) {
            ty=[30,-30,48,-48].map(shift=>y+shift).find(v=>v>=edgeY && v<clientHeight-edgeY && !overlaps(v))??ty;
          }
          element.style.left=tx+'px';
          element.style.top=ty+'px';
          const withinClip=projected.z>=-1&&projected.z<=1;
          const visible=withinClip && (label.camera||Math.abs(projected.x)<.98&&Math.abs(projected.y)<.95) &&
            !(markerMode && label.zone && (overlaps(ty)||tx<halfW||tx>clientWidth-halfW));
          if(markerMode && visible) reserved.push([tx,ty,halfW,halfH]);
          element.style.visibility=visible?'visible':'hidden';
          element.toggleAttribute('data-at-edge',Boolean(label.camera&&(x<edgeX||x>clientWidth-edgeX||y<edgeY||y>clientHeight-edgeY)));
        }
      });
    }
    const orderedLabels=markerMode ? [...labelData].sort((a,b)=>Number(!!a.zone)-Number(!!b.zone)):labelData;
    function resize(){
      const width=node!.clientWidth,height=node!.clientHeight;
      if(width<1||height<1)return;
      renderer.setSize(width,height);
      fit();
    }
    function fit(){
      const width=node!.clientWidth,height=node!.clientHeight;
      if(width<1||height<1)return;
      const aspect=width/height;
      const baseTarget=vector(cx,cy,.31);
      const offset=orthographic?1:Math.max(1,1.18/aspect);
      controls.target.copy(baseTarget);
      camera.position.copy(baseTarget).add((projection==='top'?new T.Vector3(0,19,.02):new T.Vector3(8.4,10.9,11.4)).multiplyScalar(offset));
      camera.zoom=1;
      if(camera instanceof T.PerspectiveCamera)camera.aspect=aspect;
      camera.updateProjectionMatrix();
      controls.update();
      camera.updateMatrixWorld();
      const hMargin=width<480?78/width:110/width;
      const vMargin=height<350?62/height:74/height;
      if(camera instanceof T.OrthographicCamera){
        const points=framePoints.map(point=>point.clone().applyMatrix4(camera.matrixWorldInverse));
        const left=Math.min(...points.map(point=>point.x)),right=Math.max(...points.map(point=>point.x));
        const bottom=Math.min(...points.map(point=>point.y)),top=Math.max(...points.map(point=>point.y));
        const vertical=Math.max((top-bottom)/(1-vMargin),(right-left)/(aspect*(1-hMargin)));
        const middleX=(left+right)/2,middleY=(bottom+top)/2;
        const center=camera.position.clone().add(new T.Vector3(middleX,middleY,0).applyQuaternion(camera.quaternion));
        const shift=center.clone().sub(camera.position);
        camera.position.add(shift);
        controls.target.add(shift);
        camera.left=-vertical*aspect/2;
        camera.right=vertical*aspect/2;
        camera.top=vertical/2;
        camera.bottom=-vertical/2;
      }else{
        for(let iteration=0;iteration<2;iteration++){
          const points=framePoints.map(point=>point.clone().project(camera));
          const left=Math.min(...points.map(point=>point.x)),right=Math.max(...points.map(point=>point.x));
          const bottom=Math.min(...points.map(point=>point.y)),top=Math.max(...points.map(point=>point.y));
          const targetDepth=controls.target.clone().project(camera).z;
          const center=new T.Vector3((left+right)/2,(bottom+top)/2,targetDepth).unproject(camera);
          const shift=center.clone().sub(controls.target);
          camera.position.add(shift);
          controls.target.add(shift);
          camera.zoom*=Math.min(2*(1-hMargin)/(right-left),2*(1-vMargin)/(top-bottom));
          camera.updateProjectionMatrix();
          controls.update();
          camera.updateMatrixWorld();
        }
      }
      camera.updateProjectionMatrix();
      controls.update();
      render();
    }
    function focus(selection?:Selection|null){
      for(const area of tint){
        const high=selection?.id===area.userData.id;
        area.material.color.copy(area.userData.base);
        if(high)area.material.color.lerp(new T.Color(zonePalette[area.userData.id]??visualPalette.behavior),.6);
      }
      for(const marker of cameraMarkers){
        const high=selection?.id===marker.body.userData.id;
        marker.finish.color.set(latest.current.layers.offline?.includes(marker.body.userData.id)
          ? '#697380' : high?visualPalette.operations:visualPalette.camera);
        marker.body.scale.setScalar(high?1.32:1);
      }
      for(const object of scene.children) if(object.name.startsWith('fixture:')) object.visible=object.name==='fixture:'+selection?.id;
      for(const object of coverage.children) object.visible=!latest.current.layers.offline?.includes(object.name) &&
        (latest.current.layers.coverage||object.name===selection?.id);
      coverage.visible=latest.current.layers.coverage||selection?.kind==='camera';
    }
    function setLayers(layer:Layers,selectedCoverage:boolean){
      coverage.visible=layer.coverage||selectedCoverage;
      routeLines.visible=layer.routes;people.visible=layer.people;cells.visible=layer.heat;flow.visible=!!layer.flow;
    }
    function center(selection=latest.current.selected){
      if(!selection)return;
      const anchor=labelData.find(item=>item.id===selection.id)?.point;
      const fixture=display?.furnishings.find(item=>item.id===selection.id);
      const target=fixture?vector((fixture.bounds[0]+fixture.bounds[2])/2,(fixture.bounds[1]+fixture.bounds[3])/2,.2):anchor?.clone();
      if(!target)return;
      target.y=.36;
      const shift=target.sub(controls.target);
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const from=controls.target.clone();
        const previous=camera.position.clone();
        const start=performance.now();
        cancelAnimationFrame(focusFrame);
        const advance=(now:number)=>{
          const t=Math.min(1,(now-start)/290);
          const amount=1-(1-t)**4;
          controls.target.copy(from).addScaledVector(shift,amount);
          camera.position.copy(previous).addScaledVector(shift,amount);
          controls.update();render();
          if(t<1)focusFrame=requestAnimationFrame(advance);
        };
        focusFrame=requestAnimationFrame(advance);
      }else{
        controls.target.add(shift);camera.position.add(shift);controls.update();render();
      }
    }
    let focusFrame=0;
    const raycaster=new T.Raycaster();
    let pointer:[number,number]|undefined;
    const down=(event:PointerEvent)=>{cancelAnimationFrame(focusFrame);if(event.button===0)pointer=[event.clientX,event.clientY];};
    const up=(event:PointerEvent)=>{
      if(!pointer||Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1])>5){pointer=undefined;return;}
      pointer=undefined;
      const rect=renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(new T.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
      const hit=raycaster.intersectObjects(pickables,false)[0]?.object;
      if(hit){
        latest.current.onSelect?.({kind:hit.userData.kind,id:hit.userData.id,source:'synthetic'});
        if(hit.userData.kind==='camera')center({kind:'camera',id:hit.userData.id,source:'synthetic'});
      }
    };
    const lost=(event:Event)=>{event.preventDefault();setUnavailable(true);};
    renderer.domElement.addEventListener('pointerdown',down);
    renderer.domElement.addEventListener('pointerup',up);
    renderer.domElement.addEventListener('webglcontextlost',lost);
    controls.addEventListener('change',render);
    const observer=new ResizeObserver(resize);
    observer.observe(node);
    live.current={scene,controls,renderer,camera,render,fit,focus,place,layers:setLayers,heat:updateHeat,center,zoom(factor){
      if(camera instanceof T.OrthographicCamera){camera.zoom=Math.max(.55,Math.min(3.5,camera.zoom*factor));camera.updateProjectionMatrix();}
      else camera.position.lerp(controls.target,1-1/factor);
      controls.update();render();
    }};
    resize();place(playback?.getTime()??latest.current.time);updateHeat(latest.current.heat,latest.current.heatOpacity,false);setLayers(latest.current.layers,latest.current.selected?.kind==='camera');
    focus(latest.current.selected);
    return()=>{
      closed=true;
      cancelAnimationFrame(request);cancelAnimationFrame(focusFrame);cancelAnimationFrame(heatFrame);
      observer.disconnect();
      controls.removeEventListener('change',render);controls.dispose();
      renderer.domElement.removeEventListener('pointerdown',down);
      renderer.domElement.removeEventListener('pointerup',up);
      renderer.domElement.removeEventListener('webglcontextlost',lost);
      const resources=new Set<T.BufferGeometry|T.Material>();
      scene.traverse(object=>{
        if(object instanceof T.Mesh||object instanceof T.Line){
          resources.add(object.geometry);
          for(const material of Array.isArray(object.material)?object.material:[object.material])resources.add(material);
        }
      });
      for(const resource of resources)resource.dispose();
      for(const actor of actors)actor.dispose();
      shadowMap.dispose();keyLight.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      live.current=null;
    };
  },[context,display,markerMode,paths,projection,quality,view,unavailable]);

  // New marker nodes need projection, while the scene and orbit should survive a replay step.
  useEffect(()=>{live.current?.render();},[shelfMarkers]);

  useEffect(()=>{
    const runtime=live.current;
    if(!runtime)return;
    runtime.layers(layers,contextualSelection?.kind==='camera');
    runtime.focus(contextualSelection);runtime.place(playback?.getTime()??time);runtime.render();
  },[layers,contextualSelection,playback?undefined:time]);
  useEffect(()=>{
    const runtime=live.current;
    if(!runtime)return;
    runtime.heat(heat,heatOpacity);runtime.render();
  },[heat,heatOpacity]);
  useEffect(()=>{
    if(!playback||view!=='3d')return;
    return playback.subscribe(current=>{
      const runtime=live.current;
      runtime?.place(current);runtime?.render();
    });
  },[playback?.subscribe,view]);
  useEffect(()=>{
    if(!expanded)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setExpanded(false);};
    window.addEventListener('keydown',close);
    return()=>window.removeEventListener('keydown',close);
  },[expanded]);
  if(view==='2d'||unavailable) return <div className="sc-store-fallback">
    <PlanView context={context} geometry={geometry} shelfMarkers={shelfMarkers} paths={paths} heatmap={heat} heatOpacity={heatOpacity} layers={layers} time={time} selected={contextualSelection} onSelect={onSelect} compact={compact}/>
    {unavailable&&view==='3d'&&<div className="sc-fallback-status" role="status">WebGL chưa khả dụng · Đang dùng mặt bằng 2D</div>}
  </div>;
  return <div className={'sc-store3d'+(compact?' sc-store3d-compact':'')+(expanded?' sc-store3d-expanded':'')} ref={host} data-visual-revision={visualRevision}>
    <div className="sc-scene-overlay" ref={overlay}>{context.layout.zones.map(zone=><button key={zone.id} type="button" data-marker={zone.id}
      className="sc-plot-label" aria-label={zone.label} aria-pressed={contextualSelection?.id===zone.id}
      onClick={()=>onSelect?.({kind:'zone',id:zone.id,source:'synthetic'})}>{labelLookup[zone.id]??zone.label}</button>)}
      {shelfMarkers && display?.furnishings.map(f => {
        const signal = shelfMarkers[f.id];
        return signal && <button key={f.id} type="button" data-marker={f.id} style={{ background: signal.color }}
          className="sc-plot-label sc-inventory-marker" aria-label={f.label + ' · ' + signal.label}
          aria-pressed={contextualSelection?.id===f.id} onClick={() => onSelect?.({kind:'fixture',id:f.id,source:'synthetic'})}>
          {signal.symbol}</button>;
      })}
      {context.geometry.cameras.map((cam,index)=><button type="button" key={cam.id} data-marker={cam.id} className="sc-plot-label sc-plot-camera"
        data-offline={layers.offline?.includes(cam.id)} title={layers.offline?.includes(cam.id)?'Mất tín hiệu':cam.label}
        aria-label={'CAM '+(index+1)+' · '+cam.label} aria-pressed={contextualSelection?.id===cam.id} onClick={()=>{const next:Selection={kind:'camera',id:cam.id,source:'synthetic'};onSelect?.(next);live.current?.center(next);}}><CameraIcon size={13}/>CAM {index+1}</button>)}</div>
    <div className="sc-scene-hint"><Box size={14}/> {projection==='top'?'3D nhìn từ trên':projection==='orthographic'?'3D trực giao':'3D phối cảnh'} <span>·</span> {context.layout.bounds[2]-context.layout.bounds[0]} × {context.layout.bounds[3]-context.layout.bounds[1]} {layers.modelUnits?'đv mô hình':'m'}</div>
    <div className="sc-map-tools">
      <button type="button" onClick={()=>live.current?.zoom(1.18)} aria-label="Phóng to"><Plus size={16}/></button>
      <button type="button" onClick={()=>live.current?.zoom(1/1.18)} aria-label="Thu nhỏ"><Minus size={16}/></button>
      <button type="button" onClick={()=>live.current?.fit()} aria-label="Vừa khung"><Maximize size={15}/></button>
      <button type="button" onClick={()=>setExpanded(value=>!value)} aria-label={expanded?'Thu gọn bản đồ':'Mở rộng bản đồ'}>{expanded?<Minimize size={15}/>:<Maximize size={15}/>}</button>
      {contextualSelection&&<button type="button" onClick={()=>live.current?.center()} aria-label="Đưa đối tượng về giữa bản đồ"><Crosshair size={15}/></button>}
      {!compact&&<button type="button" onClick={()=>{const runtime=live.current;if(!runtime)return;
        const position=runtime.camera.position.clone().sub(runtime.controls.target).applyAxisAngle(new T.Vector3(0,1,0),Math.PI/5);
        runtime.camera.position.copy(runtime.controls.target.clone().add(position));runtime.controls.update();runtime.render();
      }} aria-label="Xoay mô hình"><RotateCcw size={15}/></button>}
    </div>
  </div>;
}
