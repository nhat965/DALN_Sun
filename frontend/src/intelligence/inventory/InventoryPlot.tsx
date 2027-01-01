import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, AriaComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { asDate, fmt } from './contract';
import { visualPalette } from '../../visual/palette';

echarts.use([LineChart, BarChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);
type Series = { name: string; values: (number | null)[]; color: keyof typeof visualPalette; bar?: boolean; dashed?: boolean };

export function InventoryPlot({ days, series, unit, label, separate = false }: {
  days: string[]; series: Series[]; unit: string; label: string; separate?: boolean;
}) {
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
  const split = separate && series.length === 2;
  const signature = JSON.stringify([days, series, label, split]);
  useEffect(() => {
    const tokens = getComputedStyle(ref.current!);
    const line = tokens.getPropertyValue('--color-rule').trim();
    const labelColor = tokens.getPropertyValue('--color-secondary').trim();
    const grid = { left: 4, right: 15, top: 12, bottom: 0, containLabel: true };
    const panels = split ? [0, 1] : [0];
    const decimals = series.some(s => s.values.some(v => v !== null && !Number.isInteger(v)));
    chart.current?.setOption({
      animation: false, aria: { enabled: true, label: { description: label } },
      textStyle: { fontFamily: 'Be Vietnam Pro', fontSize: 12 },
      grid: split ? [{ ...grid, top: '8%', bottom: '54%', left: 56, containLabel: false },
        { ...grid, top: '61%', bottom: 30, left: 56, containLabel: false }] : grid,
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      tooltip: { trigger: 'axis', confine: true, renderMode: 'richText', valueFormatter: (v: number | null) => v == null ? 'Chưa rõ' : fmt(v) },
      xAxis: panels.map(gridIndex => ({ gridIndex, type: 'category', data: days.map(asDate), boundaryGap: true,
        axisLine: { onZero: false, lineStyle: { color: line } }, axisTick: { show: false },
        axisLabel: { show: !split || gridIndex === 1, color: labelColor, hideOverlap: true, formatter: (d: string) => d.slice(0, 5) } })),
      // Independent panels keep a few sales readable beside balances in the thousands.
      yAxis: panels.map(gridIndex => ({ gridIndex, type: 'value', splitNumber: split ? 3 : 5, minInterval: decimals ? undefined : 1,
        name: split ? series[gridIndex].name : '', nameLocation: 'end', nameGap: 9,
        nameTextStyle: { align: 'left', color: labelColor, fontWeight: 600 },
        axisLabel: { color: labelColor, hideOverlap: true, formatter: (v: number) => fmt(v) },
        splitLine: { lineStyle: { color: line, type: 'dashed' } } })),
      series: series.map((s, index) => ({ name: s.name, type: s.bar ? 'bar' : 'line', data: s.values, connectNulls: false,
        xAxisIndex: split ? index : 0, yAxisIndex: split ? index : 0,
        barMaxWidth: 16, color: visualPalette[s.color], symbolSize: days.length < 45 ? 5 : 3,
        showAllSymbol: true, lineStyle: { width: 2.5, type: s.dashed ? 'dashed' : 'solid' } })),
    }, true);
  }, [signature]);
  return <figure className="iv-plot">
    <figcaption><span>{unit} · {asDate(days[0])} – {asDate(days[days.length - 1])}</span>
      <span className="iv-key">{series.map(s => <span key={s.name}><i style={{ background: visualPalette[s.color] }}/>{s.name}</span>)}</span>
    </figcaption>
    <div ref={ref} className="iv-canvas" style={split ? { height: 310 } : undefined}/>
    <details><summary>Xem số liệu biểu đồ</summary><div className="iv-scroll"><table>
      <thead><tr><th>Ngày</th>{series.map(s => <th key={s.name}>{s.name}</th>)}</tr></thead>
      <tbody>{days.map((day, i) => <tr key={day}><th>{asDate(day)}</th>{series.map(s => <td key={s.name}>{fmt(s.values[i])}</td>)}</tr>)}</tbody>
    </table></div></details>
  </figure>;
}
