import { useId } from 'react';
import { heatColor } from '../scene/sceneMaterials';
import './BehaviorMap.css';

export interface BehaviorMapProps {
  map: {
    bounds: [number, number, number, number];
    verticalAxis: 'up' | 'down';
    imageUrl: string | null;
    coverage: number[][];
    zones: { id: string; label: string; polygon: number[][] }[];
  };
  heatmap: {
    cellSize: number;
    max: number;
    cells: { x: number; y: number; seconds: number }[];
  };
  showHeat: boolean;
  selectedZone: string;
  onZone: (id: string) => void;
  fragment?: number[][];
}

export function BehaviorMap({ map, heatmap, showHeat, selectedZone, onZone, fragment }: BehaviorMapProps) {
  const id = useId();
  const floorClip = id + '-floor';
  const coverageClip = id + '-coverage';
  const outsideCoverage = id + '-outside';
  const [minX, minY, maxX, maxY] = map.bounds;
  const width = 800;
  const height = 448;
  const scale = Math.min((width - 36) / (maxX - minX), (height - 36) / (maxY - minY));
  const X = (x: number) => width / 2 + (x - (minX + maxX) / 2) * scale;
  const Y = (y: number) => height / 2 + (map.verticalAxis === 'down' ? 1 : -1) * (y - (minY + maxY) / 2) * scale;
  const points = (polygon: number[][]) => polygon.map(([x, y]) => X(x) + ',' + Y(y)).join(' ');
  const floor = { x: X(minX), y: Math.min(Y(minY), Y(maxY)), width: (maxX - minX) * scale, height: (maxY - minY) * scale };
  const coverage = points(map.coverage);
  const hasCoverage = map.coverage.length >= 3;
  const lastPoint = fragment?.at(-1);
  const cellSize = heatmap.cellSize * scale;

  return <svg className="behavior-map" viewBox={'0 0 ' + width + ' ' + height} aria-label="Mặt bằng quan sát theo mét">
    <defs>
      <clipPath id={floorClip}><rect {...floor}/></clipPath>
      {hasCoverage && <>
        <clipPath id={coverageClip}><polygon points={coverage}/></clipPath>
        <mask id={outsideCoverage} maskUnits="userSpaceOnUse" {...floor}>
          <rect {...floor} fill="white"/>
          <polygon points={coverage} fill="black"/>
        </mask>
      </>}
    </defs>
    <rect className="behavior-map-floor" {...floor}/>
    {map.imageUrl && <image href={map.imageUrl} {...floor} preserveAspectRatio="none"/>}
    <g clipPath={'url(#' + floorClip + ')'}>
      {hasCoverage && <rect className="behavior-map-shade" {...floor} mask={'url(#' + outsideCoverage + ')'}/>}
      {showHeat && hasCoverage && <g clipPath={'url(#' + coverageClip + ')'} className="behavior-map-heat">
        {heatmap.cells.map(({ x, y, seconds }) => <rect key={x + ',' + y}
          data-seconds={seconds} x={X(x)} y={Math.min(Y(y), Y(y + heatmap.cellSize))} width={cellSize} height={cellSize}
          fill={'#' + heatColor(seconds, heatmap.max).getHexString()}>
          <title>{String(seconds)} quỹ đạo·giây</title>
        </rect>)}
      </g>}
      {hasCoverage && <polygon className="behavior-map-coverage" points={coverage}>
        <title>Ranh giới vùng quan sát</title>
      </polygon>}
      {map.zones.map(zone => {
        const [x, y] = zone.polygon.reduce(([sumX, sumY], [pointX, pointY]) => [sumX + pointX, sumY + pointY], [0, 0])
          .map(sum => sum / zone.polygon.length);
        return <g key={zone.id} className={'behavior-map-zone' + (showHeat && hasCoverage ? ' has-heat' : '')}
          role="button" tabIndex={0} aria-pressed={selectedZone === zone.id} aria-label={zone.label}
          onClick={() => onZone(zone.id)} onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onZone(zone.id);
            }
          }}>
          <polygon points={points(zone.polygon)}/>
          <text x={X(x)} y={Y(y)}>{zone.label}</text>
        </g>;
      })}
      {lastPoint && <g className="behavior-map-fragment" clipPath={hasCoverage ? 'url(#' + coverageClip + ')' : undefined} aria-hidden="true">
        <polyline points={points(fragment ?? [])}/>
        <circle cx={X(lastPoint[0])} cy={Y(lastPoint[1])} r={4}/>
      </g>}
    </g>
  </svg>;
}
