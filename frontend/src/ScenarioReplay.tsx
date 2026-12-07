import { useEffect, useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, PackageCheck, ShoppingCart, UserRound } from 'lucide-react';
import type { CheckoutDetail, InventoryScenario, LayoutDetail } from './types';
import type { WorkspaceProps } from './types-ui';
import { PlaybackBar } from './playback/PlaybackBar';
import { usePlayback, type PlaybackController } from './playback/usePlayback';
import { queueState } from './playback/scenarioTime';
import { normalizeTrajectories } from './playback/trajectories';
import { PlanView } from './scene/PlanView';
import { densityPalette } from './visual/palette';
import { defaultLayers } from './scene/spatialModel';
import { number, Status } from './ui/primitives';

type Branch = 'baseline' | 'alternative';
const branches = ['baseline', 'alternative'] as const;
const names: Record<Branch, string> = { baseline: 'Phương án gốc', alternative: 'Phương án thử' };
const formatTime = (time: number) => Math.floor(time / 60).toString().padStart(2, '0') + ':' +
  (Math.floor(time) % 60).toString().padStart(2, '0');

function useScenarioClock(detail: CheckoutDetail | LayoutDetail, shared?: PlaybackController) {
  const { startSeconds: start, endSeconds: end } = detail.scope;
  const compatible = shared && shared.start === start && shared.end === end ? shared : undefined;
  const fallback = usePlayback({ sourceKey: detail.kind + '/' + detail.scope.clockId, start, end: compatible ? start : end });
  return compatible ?? fallback;
}

export function QueueReplay({ detail, shared }: { detail: CheckoutDetail; shared?: PlaybackController }) {
  const controller = useScenarioClock(detail, shared);
  const time = controller.time - controller.start;
  const reduced = useReducedMotion();
  return <div className="scenario-replay">
    <PlaybackBar controller={controller} label="Mốc hàng đợi" stamp={formatTime(time)} detail="Cùng đồng hồ mô phỏng cho hai phương án"/>
    <div className="scenario-animation-pair">
      {branches.map(branch => {
        const run = detail[branch];
        const rows = queueState(run.events, time);
        const waiting = rows.filter(row => row.phase === 'waiting' || row.phase === 'arriving');
        const completed = rows.filter(row => row.phase === 'completed');
        const leaving = completed.filter(row => {
          const seconds = run.events[row.index].endSeconds;
          return seconds !== null && time - seconds < 0.55;
        });
        return <div key={branch} className="scenario-animation-lane">
          <div className="scenario-lane-header"><h3>{names[branch]}</h3><Status>{run.counters} quầy</Status></div>
          <div className="scenario-queue-stations">
            {Array.from({ length: run.counters }, (_, index) => {
              const serving = rows.find(row => row.phase === 'serving' && row.counterId === index + 1);
              return <div className="scenario-queue-station" key={index} aria-label={'Quầy ' + (index + 1) + (serving ? ' đang phục vụ' : ' trống')}>
                <ShoppingCart size={15} aria-hidden/><span>Quầy {index + 1}</span>
                {serving && <motion.span initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                  key={serving.index} className="scenario-queue-person is-serving"><UserRound size={14} aria-hidden/></motion.span>}
              </div>;
            })}
          </div>
          <div className="scenario-queue-log"><b>{waiting.length} lượt chờ</b>
            <div className="scenario-queue-tokens" aria-hidden>
              {waiting.map(row => <motion.span initial={reduced ? false : { opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                key={row.index} className="scenario-queue-person"><UserRound size={13}/></motion.span>)}
            </div>
          </div>
          <div className="scenario-queue-exit">
            <Check size={16} aria-hidden/> <b>{completed.length} đã rời quầy</b>
            {!reduced && leaving.map(row => <motion.span aria-hidden className="scenario-queue-person is-leaving"
              key={row.index} initial={{ opacity: 1, x: 0 }} animate={{ opacity: 0, x: 18 }} transition={{ duration: 0.45 }}>
              <UserRound size={14}/>
            </motion.span>)}
          </div>
        </div>;
      })}
    </div>
  </div>;
}

export function LayoutReplay({ detail, context, geometry, shared }: {
  detail: LayoutDetail; context: NonNullable<WorkspaceProps['context']>; geometry?: WorkspaceProps['geometry']; shared?: PlaybackController;
}) {
  const controller = useScenarioClock(detail, shared);
  const peak = Math.max(1, ...branches.flatMap(branch => detail[branch].heatmap.cells.map(cell => cell.personSeconds)));
  const paths = useMemo(() => branches.map(branch =>
    normalizeTrajectories(detail[branch].paths, detail.scope)
      .map(trajectory => trajectory.points.map(({ seconds, xy: [x, y] }) => [seconds, x, y]))), [detail]);
  return <div className="scenario-replay">
    <PlaybackBar controller={controller} label="Mốc hai bố trí" stamp={formatTime(controller.time - controller.start)} detail="Cùng tỷ lệ và thời gian"/>
    <div className="heat-key"><span style={{background:'linear-gradient(to right, '+densityPalette.join(', ')+')'}}/>
      Cùng thang 0–{number(peak)} người·giây / ô 1 m² · Mật độ toàn kỳ
    </div>
    <div className="paired-plans">
      {branches.map((branch, index) => {
        const run = detail[branch];
        return <div className="paired-plan" key={branch}>
          <div><strong>{names[branch]}</strong><span className="sc-target-caption">Vùng trưng bày · {context.layout.zones.find(zone => zone.id === run.zoneId)?.label}</span></div>
          <PlanView context={context} geometry={geometry} paths={paths[index]} heatmap={run.heatmap} maxHeat={peak}
            promotionTargetId={run.zoneId} time={controller.time} layers={{...defaultLayers, routes:true, heat:true}} compact/>
          <p>{run.metrics.promotionExposures} tiếp xúc · {number(run.metrics.distanceMetres)} m</p>
        </div>;
      })}
    </div>
  </div>;
}

type Inventory = Extract<InventoryScenario, { status: 'AVAILABLE' }>;
export function InventoryReplay({ data, shared }: { data: Inventory; shared?: PlaybackController }) {
  const { baseline, alternative, sku, assumptions } = data;
  const maxDay = Math.min(baseline.days.length, alternative.days.length) - 1;
  const timestamps = useMemo(() => Array.from({ length: maxDay + 1 }, (_, i) => i), [maxDay]);
  const controller = usePlayback({ sourceKey: sku + '/' + baseline.etaDate + '/' + alternative.etaDate, start: 0,
    end: Math.max(0, maxDay), timestamps });
  const pauseStore = shared?.pause;
  useEffect(() => { pauseStore?.(); }, [pauseStore]);
  const current = Math.min(maxDay, Math.floor(controller.time));
  if (current < 0) return <p>Chưa có ngày nào trong cửa sổ mô phỏng này.</p>;
  const currentDate = baseline.days[current].date;
  const stockout = (branch: Branch) => data[branch].days.find(row => row.lostDemandUnits > 0)?.date;
  return <div className="scenario-replay">
    <PlaybackBar controller={controller} label="Ngày tồn kho" stamp={currentDate} sliderStep={1}
      detail={`Ngày ${current + 1}/${maxDay + 1} · Lịch ${assumptions.timeZone}`}/>
    <div className="scenario-animation-pair">
      {branches.map(branch => {
        const run = data[branch], day = run.days[current];
        return <div className="scenario-animation-lane" key={branch}>
          <div className="scenario-lane-header"><h3>{names[branch]}</h3><Status tone={day.lostDemandUnits > 0 ? 'warning' : 'neutral'}>{day.lostDemandUnits > 0 ? 'Thiếu hàng ngày này' : 'Đủ theo nhu cầu giả định'}</Status></div>
          <dl className="scenario-stock-timeline">
            <div><dt>Tồn cuối ngày</dt><dd>{number(day.closingStock)} đơn vị</dd></div>
            <div><dt>Nhận trong ngày</dt><dd>{number(day.receivedUnits)} đơn vị</dd></div>
            <div><dt>Đang về cuối ngày</dt><dd>{number(day.pendingUnits)} đơn vị</dd></div>
            <div><dt>Thiếu trong ngày</dt><dd>{number(day.lostDemandUnits)} đơn vị</dd></div>
            <div><dt>Thiếu lần đầu</dt><dd>{stockout(branch) ?? 'Chưa ghi nhận trong kỳ'}</dd></div>
            <div><dt>Đáp ứng toàn kỳ</dt><dd>{run.metrics.fillRate === null ? 'Chưa tính' : number(run.metrics.fillRate * 100) + '%'}</dd></div>
          </dl>
          <div className="scenario-queue-exit"><PackageCheck size={16} aria-hidden/> Chuyến khai báo · {data.evidence.shipment.units} đơn vị · {run.etaDate}</div>
        </div>;
      })}
    </div>
  </div>;
}
