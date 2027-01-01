import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ErrorState, Loading } from '../../ui/primitives';
import { fmt } from './contract';

// The optional review refers to a bounded, versioned report. It contains counts
// and hashes only. Never fetch a publisher file from the browser.
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const file = z.object({
  source: z.enum(['https://doi.org/10.5281/zenodo.19784493', 'https://doi.org/10.17632/27x8mjm8k4.1']),
  originalSha256: digest, convertedSha256: digest, paired: z.number().int().positive(),
  differingRows: z.literal(0), sourceOnly: z.literal(0), convertedOnly: z.literal(0),
  ordinalAgreement: z.literal(true), fields: z.record(z.string(), z.string()),
});
const report = z.object({
  schema: z.literal('inventory.originals.1'), scope: z.literal('SOURCE_VALIDATION_ONLY'),
  classification: z.literal('EXPLORATORY'), protocol: digest, revision: z.string().regex(/^[0-9a-f]{40}$/),
  files: z.record(z.string(), file),
});

export function PublicationCheck({ revision, files, references }: {
  revision: string;
  files: Record<string, string>;
  references: string[];
}) {
  const query = useQuery({
    queryKey: ['inventory-originals'], staleTime: Infinity, retry: false,
    queryFn: async () => {
      try {
        return report.parse((await import('../../../../reports/tasks/inventory_digital_twin_v1/source_validation.json')).default);
      } catch {
        throw new Error('Chưa đọc được kết quả đối chiếu bản công bố gốc.');
      }
    },
  });
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()}/>;
  const audit = query.data;
  if (!audit) return <Loading label="Đang đối chiếu phiên bản nguồn…"/>;
  const items = Array.from(new Set(references)).map(ref => {
    const [name, ordinal] = ref.split('#');
    const row = audit.files[name];
    if (!row || revision !== audit.revision || files[name] !== row.convertedSha256 ||
      !/^[1-9]\d*$/.test(ordinal) || Number(ordinal) > row.paired) return null;
    return { name, ordinal, row };
  });
  if (!items.length) return null;
  return <section className="iv-panel iv-warning" aria-label="Hậu kiểm bản công bố gốc">
    <h3>Hậu kiểm · Đối chiếu bản công bố gốc</h3>
    {items.some(item => !item) ? <p>Không thể xác nhận số thứ tự bản ghi của phiên bản này.</p> : <>
      <p>Ngày, mã cửa hàng, mã hàng và số lượng trong các tệp dưới đây khớp theo thứ tự bản ghi.
        Bắt đầu từ 1, bỏ qua tiêu đề CSV. Các mã phân loại có ánh xạ một đối một.</p>
      {items.map(item => item && <div className="iv-anomaly" key={item.name + '#' + item.ordinal}>
        <b>{item.name} · Bản ghi gốc {item.ordinal}</b>
        <p><a href={item.row.source} target="_blank" rel="noreferrer">Jimmy Smith · {item.name.startsWith('set-c/') ? 'Zenodo' : 'Mendeley Data'}</a>
          {' '}· CC BY 4.0 · {fmt(item.row.paired)} bản ghi đã đối chiếu</p>
        <details><summary>Các trường và mã kiểm tra tệp gốc</summary>
          <p>{Object.keys(item.row.fields).join(', ')}</p>
          <p>SHA-256 <code>{item.row.originalSha256}</code></p>
        </details>
      </div>)}
      <p>Đây là cùng một nguồn trước và sau chuyển đổi. Kết quả không xác nhận đơn vị vật lý,
        tính đầy đủ của sổ hay thời điểm ghi nhận. Quyết định tại mốc phát lại không dùng hậu kiểm này.</p>
    </>}
  </section>;
}
