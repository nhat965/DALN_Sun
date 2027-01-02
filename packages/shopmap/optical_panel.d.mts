/** The caller first decodes a spatial.review.v1 with relativeOptical. All runtime guards remain in JS. */
export type Pixel=[number,number];
export type Vertex=[number,number,number];
export type PanelScope={datasetId:string;sessionId:string;calibrationVersion:string;geometryVersion:string;
  coordinateFrame:string};
export type PanelInput={scope:PanelScope;anchorId:string;roi:Pixel[];method:'FRONT'|'PLANE'|'GUIDED';
  marks?:{kind:'POINTS'|'LINES';guideId:string;anchor:Pixel[][];guide:Pixel[][]}};
type Common=Pick<PanelInput,'scope'|'anchorId'|'roi'|'method'>&{
  schemaVersion:'shopmap.optical.panel.1';releaseState:'RESEARCH_ONLY';sourceMode:'reconstructed';
  authorizationStatus:'REVIEW_ONLY';evidenceStatus:'MAP_ONLY';bindingStatus:'UNBOUND';
  scaleVerified:false;productId:null;shelfId:null;shelfOnHand:null;availability:'UNKNOWN';
  evidence:{support:number;candidates:number;hullFraction:number;band?:number};
};
export type Candidate=Common&{status:'SURFACE_CANDIDATE';reason:null;plane:Vertex;vertices:Vertex[];supportIndices:number[];
  sensitivity:{attempted:number;refits:number;maxCornerShift:number|null}};
export type Panel=Candidate|Common&{status:'UNAVAILABLE';reason:string;plane:null;vertices:null};
export const panelVersion:'shopmap.optical.panel.1';
export function panelScope(scene:unknown):PanelScope;
export function canProjectPanels(scene:unknown):boolean;
export function pixelHull(points:Pixel[]):Pixel[];
export function fitPanel(scene:unknown,request:PanelInput):Panel;
export function projectPanelPoints(scene:unknown,cameraId:string):{index:number;pixel:Pixel;optical:Vertex}[];
export function transferPanel(scene:unknown,panel:Candidate,targetId:string,pixels:Pixel[]):(Pixel|null)[];
