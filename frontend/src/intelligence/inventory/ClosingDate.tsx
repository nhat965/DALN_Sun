import { useId, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { z } from 'zod';
import { asDate, span } from './contract';

export function validClosingDate(iso: string, first: string, last: string, weekly: boolean) {
  return z.iso.date().safeParse(iso).success && iso >= first && iso <= last && (!weekly || span(first, iso) % 7 === 0);
}

// Native date controls follow the browser's locale even when lang="vi". Keep typed and displayed dates unambiguous.
export function ClosingDate({ day, first, last, weekly, select }: {
  day: string; first: string; last: string; weekly: boolean; select: (date: string) => void;
}) {
  const id = useId();
  const formatted = asDate(day);
  const [text, setText] = useState(formatted);
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const calendar = useRef<HTMLInputElement>(null);
  const [native, setNative] = useState(typeof HTMLInputElement.prototype.showPicker !== 'function');
  const commit = (value: string) => {
    const date = /^(\d{2})\/?(\d{2})\/?(\d{4})$/.exec(value.trim());
    const iso = date ? [date[3], date[2], date[1]].join('-') : '';
    if (!validClosingDate(iso, first, last, weekly)) {
      setInvalid(true);
      return;
    }
    setText(asDate(iso));
    setInvalid(false);
    if (iso !== day) select(iso);
  };
  return <div className="iv-closing">
    <label htmlFor={id}>Ngày chốt kỳ</label>
    <div className="iv-input">
      <input type="text" id={id} ref={field} inputMode="numeric" autoComplete="off" maxLength={10}
        aria-invalid={invalid} aria-describedby={id+'-hint'} value={text} placeholder="ngày/tháng/năm"
        onChange={e => { setText(e.target.value); setInvalid(false); }}
        onBlur={e => commit(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit(text); }
          if (e.key === 'Escape') { setInvalid(false); setText(formatted); }
        }}/>
      <input type="date" ref={calendar} className={native ? 'iv-fallback' : 'iv-picker'} aria-label="Chọn trên lịch"
        tabIndex={native ? 0 : -1} aria-hidden={!native} min={first} max={last} value={day} step={weekly ? 7 : 1}
        onChange={e => { if (e.target.value) commit(asDate(e.target.value)); }}/>
      {!native && <button type="button" aria-label="Mở lịch" onClick={() => {
        try { calendar.current?.showPicker(); } catch { setNative(true); field.current?.focus(); }
      }}><CalendarDays size={17}/></button>}
    </div>
    <span id={id+'-hint'} role={invalid ? 'alert' : undefined} className={invalid ? 'iv-date-error' : 'sr-only'}>
      {weekly ? 'Chọn Chủ nhật' : 'Nhập ngày/tháng/năm'} từ {asDate(first)} đến {asDate(last)}.
      {invalid && formatted && ' Đang xem ' + formatted + '.'}
    </span>
  </div>;
}
