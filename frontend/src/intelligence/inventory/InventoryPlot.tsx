import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, AriaComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { asDate, fmt } from './contract';
import { visualPalette } from '../../visual/palette';

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);
type Series = { name: string; values: (number | null)[]; color: keyof typeof visualPalette; bar?: boolean; dashed?: boolean };

export function InventoryPlot({ days, series, unit, label }: { days: string[]; series: Series[]; unit: string; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.EChartsType | null>(null);
  useEffect(() => {
    const element = ref.current!;
    const view = echarts.init(element, undefined, { renderer: 'svg' });
    chart.current = view;
    const update = () => view.resize();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => { observer.disconnect(); view.dispose(); chart.current = null; };
  }, []);
  const signature = JSON.stringify([days, series, label]);
  useEffect(() => {
    chart.current?.setOption({
      animation: false, aria: { enabled: true, label: { description: label } },
      textStyle: { fontFamily: 'Be Vietnam Pro', fontSize: 12 },
      grid: { left: 4, right: 15, top: 12, bottom: 0, containLabel: true },
      tooltip: { trigger: 'axis', confine: true, renderMode: 'richText', valueFormatter: (v: number | null) => v == null ? 'Chưa rõ' : fmt(v) },
      xAxis: { type: 'category', data: days.map(asDate), boundaryGap: true,
        axisLine: { lineStyle: { color: '#cbd5e1' } }, axisTick: { show: false },
        axisLabel: { color: '#526079', hideOverlap: true, formatter: (d: string) => d.slice(0, 5) } },
      // Let the value axis extend below zero. A missing reading is a break, even next to a reported zero.
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#526079', formatter: (v: number) => fmt(v) },
        splitLine: { lineStyle: { color: '#e4eaf2', type: 'dashed' } } },
      series: series.map(s => ({ name: s.name, type: s.bar ? 'bar' : 'line', data: s.values, connectNulls: false,
        barMaxWidth: 16, color: visualPalette[s.color], symbolSize: days.length < 45 ? 5 : 3,
        showAllSymbol: true, lineStyle: { width: 2.5, type: s.dashed ? 'dashed' : 'solid' } })),
    }, true);
  }, [signature]);
  return <figure className="iv-plot">
    <figcaption><span>{unit} · {asDate(days[0])} – {asDate(days[days.length - 1])}</span>
      <span className="iv-key">{series.map(s => <span key={s.name}><i style={{ background: visualPalette[s.color] }}/>{s.name}</span>)}</span>
    </figcaption>
    <div ref={ref} className="iv-canvas"/>
    <details><summary>Xem số liệu biểu đồ</summary><div className="iv-scroll"><table>
      <thead><tr><th>Ngày</th>{series.map(s => <th key={s.name}>{s.name}</th>)}</tr></thead>
      <tbody>{days.map((day, i) => <tr key={day}><th>{asDate(day)}</th>{series.map(s => <td key={s.name}>{fmt(s.values[i])}</td>)}</tr>)}</tbody>
    </table></div></details>
  </figure>;
}
