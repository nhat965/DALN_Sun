import { queryOptions } from '@tanstack/react-query';
import type { ModelChoice, Overview, Sample, SampleRow } from './contract';

async function read<Payload>(path: string, signal: AbortSignal) {
  const response = await fetch(path, {signal, headers: {Accept: 'application/json'}});
  if (!response.ok) throw new Error(
    response.status === 404 ? 'Bằng chứng của mẫu chưa có trên máy này.'
      : 'Chưa đọc được bằng chứng RetailAction. Hãy thử lại.',
  );
  return await response.json() as Payload;
}

export const retailOverviewQuery = queryOptions({
  queryKey: ['retailaction', 'overview'],
  queryFn: async ({signal}) => {
    const overview = await read<Overview>('/retailaction/overview.json', signal);
    if (overview.status !== 'AVAILABLE' || overview.dataset?.id !== 'RetailAction' || overview.dataset.asset_class !== 'real') {
      throw new Error('Bộ dữ liệu RetailAction đang không khả dụng.');
    }
    return overview;
  },
  staleTime: 60_000,
  retry: false,
});

export const retailSamplesQuery = queryOptions({
  queryKey: ['retailaction', 'samples', 'validation'],
  queryFn: async ({signal}) => {
    const result = await read<{samples: SampleRow[]}>('/retailaction/samples.json?split=validation', signal);
    if (!Array.isArray(result.samples)) throw new Error('Danh sách mẫu kiểm định chưa có.');
    return result.samples.filter(row => row.split === 'validation' && /^[0-9]{6}$/.test(row.sample_id));
  },
  staleTime: 60_000,
  retry: false,
});

export function retailSampleQuery(sampleId: string, model: ModelChoice) {
  return queryOptions({
    queryKey: ['retailaction', 'sample', 'validation', sampleId, model],
    queryFn: async ({signal}) => {
      const params = new URLSearchParams({split: 'validation', sample: sampleId});
      if (model !== 'masked_mean_pair') params.set('model', model);
      const result = await read<Sample>('/retailaction/sample.json?' + params, signal);
      if (result.sample_id !== sampleId || result.split !== 'validation' || result.asset_class !== 'real') {
        throw new Error('Phản hồi không khớp với mẫu kiểm định đã chọn.');
      }
      return result;
    },
    staleTime: 60_000,
    retry: false,
  });
}
