import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, SankeyChart, PieChart, HeatmapChart, ScatterChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent, AriaComponent, DataZoomComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, VisualMapComponent, DatasetComponent, TransformComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { ZoomIn } from 'lucide-react';
import { visualPalette } from '../visual/palette';
import { number } from './primitives';
echarts.use([BarChart,LineChart,SankeyChart,PieChart,HeatmapChart,ScatterChart,GridComponent,LegendComponent,TooltipComponent,AriaComponent,DataZoomComponent,MarkAreaComponent,MarkLineComponent,MarkPointComponent,VisualMapComponent,DatasetComponent,TransformComponent,SVGRenderer]);
export type ChartProps={labels:string[];series:{name:string;data:number[];color?:string;stack?:string}[];unit?:string;type?:'bar'|'line';x?:number[];step?:boolean;height?:number;horizontal?:boolean;zoom?:boolean;peak?:boolean;area?:boolean;onSelect?:(i:number)=>void};
const colors=[visualPalette.traffic,visualPalette.behavior,visualPalette.sales,visualPalette.inventory,visualPalette.operations,visualPalette.camera];
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const tick=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)?v.slice(8)+'/'+v.slice(5,7):v.length>14?v.replace(/\s+(?=\S+$)/,'\n'):v;

// Area/axis/dataZoom/ranking option structures adapted from Apache ECharts pinned examples.
// Only validated SmartStore consumer data enters the chart; no upstream sample numbers.
export function Chart({labels,series,unit='lượt',type='bar',x,step=false,height=270,horizontal=false,zoom=true,peak=false,area=true,onSelect}:ChartProps){
 const element=useRef<HTMLDivElement>(null),instance=useRef<echarts.EChartsType|null>(null),onClick=useRef(onSelect);onClick.current=onSelect;
 useEffect(()=>{if(!element.current)return;const chart=echarts.init(element.current,undefined,{renderer:'svg'});instance.current=chart;chart.on('click',(e:any)=>onClick.current?.(e.dataIndex));const observer=new ResizeObserver(()=>chart.resize());observer.observe(element.current);return()=>{observer.disconnect();chart.dispose();instance.current=null;};},[]);
 const signature=JSON.stringify({labels,series,x,type,step,horizontal,zoom,peak,area,unit});
 useEffect(()=>{
  const chart=instance.current;if(!chart)return;
  const useZoom=zoom&&!horizontal&&labels.length>=4;const isLine=type==='line';const hasLegend=series.length>1;
  const category={type:'category',data:labels,boundaryGap:!isLine,axisTick:{show:false},axisLine:{lineStyle:{color:'#dfe5ef'}},axisLabel:{color:'#58677c',fontSize:11,interval:0,formatter:tick}};
  const value={type:'value',min:0,axisLabel:{color:'#58677c',fontSize:11,formatter:(v:number)=>unit==='VND'&&v>=1000?number(v/1000)+'k':number(v)},splitLine:{lineStyle:{color:'#e7edf6',type:'dashed'}}};
  const maxIndex=series[0]?.data.indexOf(Math.max(...series[0].data))??-1;
  const option={animation:!reduced(),animationDuration:450,animationDurationUpdate:180,animationEasing:'cubicOut',aria:{enabled:true},textStyle:{fontFamily:'Be Vietnam Pro',fontSize:12},color:colors,
   legend:{show:hasLegend,left:0,top:5,icon:'roundRect',itemWidth:11,itemHeight:7,itemGap:18,textStyle:{color:'#52627a',fontSize:11}},
   grid:{left:horizontal?105:52,right:horizontal?60:20,top:hasLegend?44:26,bottom:useZoom?64:40,containLabel:false},
   tooltip:{trigger:'axis',confine:true,backgroundColor:'#172033',borderWidth:0,textStyle:{color:'#fff',fontSize:12},axisPointer:{type:isLine?'line':'shadow'},valueFormatter:(v:any)=>`${number(Array.isArray(v)?v[1]:v)} ${unit}`},
   xAxis:horizontal?value:x?{...value,min:x[0],max:x.at(-1),axisLabel:{...value.axisLabel,formatter:(v:number)=>`${number(v)}s`}}:category,
   yAxis:horizontal?{...category,inverse:true}:value,
   dataZoom:useZoom?[{type:'inside',filterMode:'none',zoomOnMouseWheel:false},{type:'slider',height:15,bottom:7,showDetail:false,brushSelect:false,borderColor:'#e2e8f0',fillerColor:'#dbeafe',handleStyle:{color:'#94a3b8'},dataBackground:{lineStyle:{color:'#cbd5e1'},areaStyle:{color:'#e2e8f0'}}}]:[],
   series:series.map((s,i)=>{const color=s.color||(/gốc/i.test(s.name)?visualPalette.baseline:/thử/i.test(s.name)?visualPalette.operations:colors[i%colors.length]);return {id:s.name,name:s.name,type,stack:s.stack,data:x?s.data.map((v,k)=>[x[k],v]):s.data,step:step?'end':false,smooth:isLine&&!step ? .25 : false,showSymbol:true,symbol:'circle',symbolSize:6,barMaxWidth:32,barGap:'26%',itemStyle:{color,borderRadius:type==='bar'?(horizontal?[0,5,5,0]:[5,5,0,0]):0},lineStyle:{width:3,color},areaStyle:isLine&&!step&&area?{color:new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:color+'38'},{offset:1,color:color+'02'}])}:undefined,label:{show:type==='bar',position:horizontal?'right':'top',color:'#42526b',fontSize:11,formatter:(p:any)=>unit==='VND'?number(p.value/1000)+'k':number(p.value)},emphasis:{focus:'series',scale:true},universalTransition:{enabled:true,divideShape:'clone'},markArea:peak&&i===0&&maxIndex>=0&&!x?{silent:true,itemStyle:{color:color+'10'},data:[[{xAxis:maxIndex-.45},{xAxis:maxIndex+.45}]]}:undefined};})};
  chart.setOption(option as any,{replaceMerge:['series','dataZoom'],lazyUpdate:true});
 },[signature]);
 return <div className="chart-block">{zoom&&!horizontal&&labels.length>=4&&<div className="chart-toolbar"><span><ZoomIn size={12}/>Kéo thanh để thu hẹp khoảng xem</span></div>}<div ref={element} style={{height}} aria-hidden="true"/><details className="chart-data"><summary>Xem số liệu · {unit}</summary><div className="data-scroll"><table><caption>Số liệu backend theo khoảng / đối tượng, đơn vị {unit}. {type==='line'&&!step?'Đường nối chỉ hỗ trợ đọc; giá trị thuộc từng khoảng được ghi.':''}</caption><thead><tr><th>Khoảng / đối tượng</th>{series.map(s=><th key={s.name}>{s.name}</th>)}</tr></thead><tbody>{labels.map((label,i)=><tr key={label}><th>{label}</th>{series.map(s=><td key={s.name}>{number(s.data[i])}</td>)}</tr>)}</tbody></table></div></details></div>;
}

export function EChart({option,height=280,label,onSelect}:{option:Record<string,unknown>;height?:number;label:string;onSelect?:(data:any)=>void}){
 const element=useRef<HTMLDivElement>(null),instance=useRef<echarts.EChartsType|null>(null),select=useRef(onSelect);select.current=onSelect;
 useEffect(()=>{if(!element.current)return;const chart=echarts.init(element.current,undefined,{renderer:'svg'});instance.current=chart;chart.on('click',(event:any)=>select.current?.(event));const obs=new ResizeObserver(()=>chart.resize());obs.observe(element.current);return()=>{obs.disconnect();chart.dispose();};},[]);
 const signature=JSON.stringify(option);useEffect(()=>{instance.current?.setOption({animation:!reduced(),animationDuration:500,animationDurationUpdate:160,textStyle:{fontFamily:'Be Vietnam Pro'},aria:{enabled:true},...option},{replaceMerge:['series'],lazyUpdate:true});},[signature]);
 return <div className="business-dashboard-chart" role="img" aria-label={label}><div ref={element} style={{height}} aria-hidden="true"/></div>;
}
