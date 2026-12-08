import { z } from 'zod';
import { objectSchema, xy } from './semanticTwinData';

const point = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const line = z.object({ id: z.string(), label: z.string(), points: z.array(point).min(2).max(32), qualification: z.string() });
export const diagnosticSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('UNAVAILABLE') }),
  z.object({
    status: z.literal('AVAILABLE'), schemaVersion: z.literal(1), revision: z.string(), baseGeometryRevision: z.string(),
    provenance: z.literal('reconstructed'),
    scope: z.object({ siteId: z.literal('site03'), sceneId: z.literal('site03_scene03'), sessionId: z.literal('007_site03_sparse_tracks'),
      coordinateFrame: z.literal('dataset_world'), unit: z.literal('metre') }),
    objects: z.array(objectSchema.extend({ analysisQualified: z.literal(false), coordinates: z.array(xy).nullable() })).max(12),
    points: z.array(point).max(6000), lines: z.array(line).max(100),
  }),
]);
export type DiagnosticPoint = z.infer<typeof point>;
export type DiagnosticLine = z.infer<typeof line>;
