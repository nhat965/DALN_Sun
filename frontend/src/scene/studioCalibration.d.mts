import type { Point } from './semanticTwinData';
import type { Homography, StudioCalibration, StudioLandmark } from './studioTypes';

export function transformPoint(matrix: Homography, point: Point): Point | null;
export function projectWorldPolygon(matrix: Homography, points: Point[]): Point[] | null;
export function fitGroundHomography(landmarks: StudioLandmark[], options: { width: number; height: number; bounds?: [number, number, number, number] }): Pick<StudioCalibration, 'method' | 'imageToWorld' | 'worldToImage' | 'coveragePolygon' | 'residuals'>;
