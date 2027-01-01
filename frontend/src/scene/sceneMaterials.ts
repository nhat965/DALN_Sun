import * as T from 'three';
import { densityPalette, visualPalette, zonePalette } from '../visual/palette';
import { world } from './spatialModel';

export const visualRevision = 'smartstore-visual-twin-v2';
export type SceneQuality = 'balanced' | 'detail';
export const vector = (x:number,y:number,height=0) => new T.Vector3(...world(x,y,height));
export const material = (color:T.ColorRepresentation,roughness=.76,metalness=.02) => new T.MeshStandardMaterial({color,roughness,metalness});
export const zoneColor=(id:string)=>new T.Color(zonePalette[id]??visualPalette.baseline).lerp(new T.Color('#e9eff0'),.69);
export function heatColor(value:number,max:number){
  const scaled=((densityPalette.length-1)*Math.max(0,Math.min(1,value/Math.max(max,Number.EPSILON))));
  const lower=Math.floor(scaled),upper=Math.min(densityPalette.length-1,lower+1);
  return new T.Color(densityPalette[lower]).lerp(new T.Color(densityPalette[upper]),scaled-lower);
}

export function contactTexture(){
  const size=64, pixels=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const d=Math.hypot((x+.5)*2/size-1,(y+.5)*2/size-1);
    const i=(y*size+x)*4;
    pixels[i]=21;pixels[i+1]=39;pixels[i+2]=58;pixels[i+3]=Math.round(160*Math.max(0,1-d*d)**2);
  }
  const texture=new T.DataTexture(pixels,size,size);
  texture.minFilter=T.LinearFilter;texture.magFilter=T.LinearFilter;
  texture.colorSpace=T.SRGBColorSpace;texture.needsUpdate=true;
  return texture;
}

export function contact(w:number,d:number,x:number,y:number,texture:T.Texture,opacity:number){
  const mesh=new T.Mesh(new T.PlaneGeometry(w,d),new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,opacity}));
  mesh.rotation.x=-Math.PI/2;
  mesh.position.copy(vector(x,y,.03));
  return mesh;
}

// Render-only fixture trim and merchandise inside the source bounds and height.
export function merchandise(fixture:{id:string;bounds:[number,number,number,number];heightMetres:number;kind:string},quality:SceneQuality,decorate=true){
  const [left,bottom,right,top]=fixture.bounds;
  const height=fixture.heightMetres,width=right-left,depth=top-bottom,x=(left+right)/2,y=(bottom+top)/2;
  const mesh=new T.Group();
  const frame=material(fixture.kind==='counter'?'#22364b':fixture.kind==='shelf'?'#203e55':'#584e79',.54,.14);
  const wood=material('#e4c495',.64);
  const pale=material('#ece9e0',.42);
  const accent=material(fixture.kind==='counter'?visualPalette.operations:'#bda8ea',.52);
  const packaging=['#f47268','#e7a32c','#389cc0','#a389db','#c7dcce','#2f8b73','#f3dcca'].map(color=>material(color,.53));
  const add=(w:number,h:number,d:number,cx:number,cy:number,cz:number,m:T.Material)=>{
    const child=new T.Mesh(new T.BoxGeometry(w,h,d),m);
    child.position.copy(vector(cx,cy,cz));
    child.castShadow=true;child.receiveShadow=true;
    child.userData={kind:'fixture',id:fixture.id};
    mesh.add(child);
  };
  if(fixture.kind==='shelf'){
    add(width,height,depth*.086,x,top-depth*.05,height/2,frame);
    for(const edge of [left+width*.024,right-width*.024]) add(width*.048,height,depth,edge,y,height/2,frame);
    for(const level of [.10,.38,.66,.94]){
      add(width*.91,height*.055,depth,x,y,height*level,wood);
      add(width*.91,height*.039,depth*.065,x,bottom+depth*.034,height*(level+.008),pale);
      if(!decorate)continue;
      const boxes=quality==='detail'?8:6;
      for(let i=0;i<boxes;i++){
        const px=left+width*(.12+i*.76/(boxes-1));
        const h=height*(.06+.045*(i%3)/2);
        const shelfTop=height*(level+.028);
        if(shelfTop+h>height)continue;
        const stock=packaging[(i+Math.round(level*10))%packaging.length];
        add(width*.077,h,depth*(.43+.1*(i%2)),px,y,shelfTop+h/2,stock);
        if(quality==='detail')add(width*.059,h*.24,depth*.033,px,bottom+depth*(i%2?.22:.27),shelfTop+h*.61,pale);
      }
    }
  }else{
    const checkout=fixture.kind==='counter';
    const topLevel=checkout?.85:.63;
    add(width,height*topLevel,depth*.94,x,y,height*topLevel/2,frame);
    add(width,height*.115,depth,x,y,height*(topLevel+.035),checkout?pale:wood);
    add(width*.79,height*.075,depth*.08,x,bottom+depth*.045,height*.38,accent);
    if(checkout){
      add(width*.20,height*.085,depth*.42,x-width*.23,y,height*.951,frame);
      add(width*.13,height*.042,depth*.22,x-width*.23,y,height*.979,accent);
    }else if(decorate)for(let i=0;i<6;i++){
      const stockH=height*(.177+.026*(i%2));
      add(width*.095,stockH,depth*.61,left+width*(.11+i*.149),y,height*.73+stockH/2,packaging[i]);
    }
  }
  for(const item of [frame,wood,pale,accent,...packaging]){
    if(!mesh.children.some(child=>child instanceof T.Mesh&&child.material===item))item.dispose();
  }
  return mesh;
}

export function cameraOrientation(extrinsics:number[][]){
  // Floor-to-camera transform: the third rotation row is the positive optical axis in floor coordinates.
  const axis=extrinsics[2];
  return axis?.length>=3 ? vector(axis[0],axis[1],axis[2]).normalize() : undefined;
}

export function cameraModel(axis:T.Vector3|undefined){
  const body=new T.Group();
  const finish=material('#11374d',.32,.16);
  const lens=material('#37c5d4',.29,.12);
  const rim=material('#d7e9ed',.42);
  const add=(geometry:T.BufferGeometry,m:T.Material,z:number)=>{
    const part=new T.Mesh(geometry,m);
    part.position.z=z; body.add(part);
  };
  add(new T.BoxGeometry(.36,.23,.28),finish,0);
  const base=new T.CylinderGeometry(.136,.136,.085,18);
  base.rotateX(Math.PI/2);
  add(base,rim,.154);
  const glass=new T.CylinderGeometry(.087,.087,.032,18);
  glass.rotateX(Math.PI/2);
  add(glass,lens,.201);
  if(axis&&axis.lengthSq()>0) body.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),axis);
  return {body,finish};
}
