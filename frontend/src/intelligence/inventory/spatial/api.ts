import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { queryString, type Query } from '../contract.ts';

export const base = '/retail/spatial/v1/';
export const id = z.string().min(1).max(160);
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const n = z.number().finite();
export const count = n.int().nonnegative();
export const xy = z.tuple([n, n]);
export const xyz = z.tuple([n, n, n]);
export const date = z.iso.date();
export const header = z.object({
  schemaVersion: z.literal('spatial.api.1'), releaseState: z.literal('RESEARCH_ONLY'),
  physicalValidation: z.literal('NOT_EVALUATED'), sourceRevision: id, snapshotId: id.nullable(),
  geometryVersion: id.nullable(), calibrationVersion: id.nullable(), mappingVersion: id.nullable(),
  timestamp: id.nullable(), qualityFlags: z.array(id), checksum: hash,
});
export const synthetic = header.extend({
  sourceMode: z.literal('synthetic'), evidenceStatus: z.literal('SIMULATION_ONLY'),
  datasetId: z.literal('synthetic'), storeId: z.literal('r12-synthetic-store'), sessionId: id,
  geometryVersion: id, calibrationVersion: hash, mappingVersion: id,
});
export const readiness = synthetic.extend({ data: z.object({
  registry: hash, scenario: hash, firstDay: date, lastDay: date, days: count.min(1).max(366),
  scenarioNames:z.record(z.string().regex(/^S[0-9]$/),id),
  capabilities: z.object({ replay:z.literal(true), shopMap:z.literal(true), site03:z.boolean(), photos:z.boolean(),
    cached:z.boolean(), reports:z.boolean(), shelf:z.boolean(), counts:z.boolean(), affine:z.boolean() }),
  sources:z.array(z.object({source:id,status:z.literal('UNBOUND'),reason:id,evidenceStatus:id})),
}) });
export type Readiness = z.infer<typeof readiness>;

export function sameRevision(a: z.infer<typeof synthetic>, b: z.infer<typeof synthetic>) {
  return a.geometryVersion === b.geometryVersion && a.sessionId === b.sessionId &&
    a.mappingVersion === b.mappingVersion && a.calibrationVersion === b.calibrationVersion &&
    a.sourceRevision === b.sourceRevision && a.storeId === b.storeId && a.datasetId === b.datasetId;
}
export function revision(a: Readiness) {
  return [a.data.registry, a.data.scenario, a.sessionId, a.geometryVersion, a.calibrationVersion, a.mappingVersion].join('/');
}
export function useSpatial<S extends z.ZodType>(route: string, args: Query, schema: S,
  scope = '', enabled = true, verify?: (value: z.output<S>) => boolean) {
  const params = queryString(args);
  return useQuery<z.output<S>>({
    queryKey: ['spatial.api.1',route,scope,params], enabled, retry:false, gcTime:60_000, staleTime:0,
    refetchOnWindowFocus:false, queryFn: async ({ signal }) => {
      const r = await fetch(base+route+'.json'+(params?'?'+params:''), { signal, cache:'no-store' });
      if (r.status === 409) throw Error('Phiên bản dữ liệu đã thay đổi. Mở lại nguồn trước khi tiếp tục.');
      if (r.status === 400) throw Error('Lựa chọn không hợp lệ hoặc chưa đủ mốc hình học.');
      if (!r.ok) throw Error('Nguồn cục bộ chưa sẵn sàng. Hãy kiểm tra chỉ mục và phiên bản dữ liệu.');
      const result = schema.safeParse(await r.json());
      if (!result.success || (verify && !verify(result.data)))
        throw Error('Phạm vi bằng chứng không khớp với lựa chọn. Đã ẩn kết quả.');
      return result.data;
    },
  });
}
