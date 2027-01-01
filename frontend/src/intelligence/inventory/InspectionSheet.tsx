import { useLayoutEffect, useRef, useState } from 'react';
import { Download, FolderOpen } from 'lucide-react';
import { Button } from '../../ui/primitives';
import { actionLabels, asDate, fmt, type Navigate, type Selection } from './contract';
import { openMarks, saveMarks, type Note } from './inspectionNotes';

export function InspectionSheet({ scope, navigate, entries }: { scope: Selection; navigate: Navigate; entries: Note[] }) {
  const [expanded, setExpanded] = useState(entries.length > 0);
  const needed = entries.filter(x => x.note === 'Cần đối chiếu').length;
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => () => operation.current?.abort(), []);

  async function read(file: File) {
    operation.current?.abort();
    const control = operation.current = new AbortController();
    setError(''); setStatus('Đang đọc phiếu…'); setBusy(true);
    try {
      const result = await openMarks(file, scope, control.signal, (i, n) => setStatus('Kiểm tra việc ' + (i + 1) + ' / ' + n));
      if (!control.signal.aborted) setStatus('Đã đối chiếu ' + result.checked + ' việc, thêm ' + result.added + ' dấu trong phiên.');
    } catch (e) {
      if (!control.signal.aborted) {
        setStatus('');
        setError((e instanceof Error ? e.message : 'Không đọc được phiếu.') + ' Giữ nguyên các dấu hiện có.');
      }
    } finally {
      if (!control.signal.aborted) setBusy(false);
    }
  }

  return <details className="iv-sheet" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>Phiếu kiểm tra · {fmt(needed)} cần đối chiếu · {fmt(entries.length - needed)} đã đọc</summary>
    <p>{scope.store} · {asDate(scope.date)} · Toàn cửa hàng, gồm cả việc ngoài bộ lọc.</p>
    <p className="iv-note">Ghi dấu ở chi tiết sản phẩm rồi lưu phiếu để xem lại sau khi tải lại trang.
      Khi mở tệp, SmartStore kiểm tra từng việc với sổ hiện tại. Dấu trên phiếu không đóng việc hoặc thay đổi thứ tự.</p>
    <div className="iv-actions">
      <Button disabled={!entries.length || busy} onClick={() => saveMarks(scope, entries)}><Download size={16}/>Lưu phiếu</Button>
      <Button disabled={busy} onClick={() => input.current?.click()}><FolderOpen size={16}/>Mở phiếu</Button>
      <input hidden type="file" ref={input} accept=".json,application/json" aria-label="Chọn phiếu kiểm tra"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void read(file);
        }}/>
      {busy && <Button onClick={() => {
        operation.current?.abort(); setBusy(false); setStatus('Đã hủy mở phiếu. Giữ nguyên các dấu hiện có.');
      }}>Hủy mở phiếu</Button>}
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p className="iv-warning" role="alert">{error}</p>}
    {entries.length > 0 && <div className="iv-scroll" role="region" tabIndex={0} aria-label="Các việc đã ghi dấu">
      <table><thead><tr><th>Mã hàng và kênh</th><th>Việc cần làm</th><th>Ghi dấu</th></tr></thead>
        <tbody>{entries.map(row => <tr key={row.workItemId}>
          <th><button className="iv-link" onClick={() => navigate({ tab: 'product', origin: 'queue', sku: row.sku,
            channel: row.channel, review: undefined }, true)}>{row.sku}{row.channel !== '-' && ' · ' + row.channel}</button></th>
          <td>{actionLabels[row.action]}</td><td>{row.note}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </details>;
}
