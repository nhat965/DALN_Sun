import type { Pixel } from '../shopmap/optical_panel.mjs';
export type ImageScope={
  datasetId:'local-capture'|'perceive-multiview-retail-tracking';sourceRevision:string;sessionId:string;imageId:string;
  sourceChecksum:string;resolution:Pixel;calibrationVersion:string;geometryVersion:string;
};
export type Marks={polygon:Pixel[];entireCompartment:boolean;visibility:'CLEAR'|'PARTIAL'|'FULL'|'NOT_VISIBLE'|'UNKNOWN';
  label:'NOT_ASSESSED'|'ITEMS_VISIBLE'|'NONE_VISIBLE';count:number|null};
export const noteSchema:'shelf.image.note.1';
export type ImageNote={schemaVersion:typeof noteSchema;source:ImageScope;marks:Marks;coordinateFrame:'IMAGE_XY';
  releaseState:'RESEARCH_ONLY';bindingStatus:'UNBOUND';evidenceStatus:'UNVERIFIED_MANUAL';
  authorizationStatus:'REVIEW_ONLY';shelfAvailability:'UNKNOWN'};
export function imageNote(source:ImageScope,marks:Marks):ImageNote;
export function validateImageNote(source:ImageScope,record:unknown):ImageNote;
