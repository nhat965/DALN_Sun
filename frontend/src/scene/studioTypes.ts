import type { ObjectGeometry, Point } from './semanticTwinData';

export type StudioObject = ObjectGeometry & {
  parametric?: { kind: string; center: Point; width: number; depth: number; angleDegrees: number };
};
export type StudioDesignData = { bounds: [number, number, number, number]; objects: StudioObject[] };
export type StudioAsset = {
  id: string; name: string; url: string; sha256: string; provenance?: 'real' | 'synthetic'; bytes?: number; width: number; height: number; fps?: number;
};
export type StudioLandmark = { id: string; image: Point; world: Point; split: 'construction' | 'holdout' };
export type StudioResidual = {
  id: string; split: StudioLandmark['split']; imageErrorPixels: number; worldErrorMetres: number; projectedPixel: Point;
};
export type Homography = [number, number, number, number, number, number, number, number, number];
export type StudioCalibration = {
  schemaVersion: 1; method: 'GROUND_HOMOGRAPHY'; revision: number; width: number; height: number;
  referenceSha256: string; videoSha256?: string; landmarks: StudioLandmark[];
  imageToWorld: Homography; worldToImage: Homography; residuals: StudioResidual[]; coveragePolygon: Point[];
};
export type StudioCameraRecord = {
  id: string; sourceType: 'local-file'; reference?: StudioAsset; video?: StudioAsset; width: number; height: number;
  fps: number; calibration?: StudioCalibration; coverageNotes: string;
  intrinsics?: { fx: number; fy: number; cx: number; cy: number };
  distortion?: { model: string; coefficients: number[] };
  pose?: { position: [number, number, number]; orientationDegrees: [number, number, number]; qualification: string };
};
export type StudioStore = {
  schemaVersion: 1; id: string; name: string; revision: number;
  provenance: 'real' | 'synthetic' | 'reconstructed';
  workflow: 'measured' | 'camera-assisted' | 'site03-candidate';
  coordinateSystem: { unit: 'metre'; floorZ: 0; frame: 'store-local-xy' | 'dataset_world' };
  design: StudioDesignData; cameras: StudioCameraRecord[];
  site03?: { baseGeometryRevision: string; candidateRevision?: string };
};
export type StudioStoreSummary = Pick<StudioStore, 'id' | 'name' | 'revision' | 'provenance' | 'workflow'>;
