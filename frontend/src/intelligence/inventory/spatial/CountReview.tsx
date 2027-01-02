import { z } from 'zod';
import { ErrorState, Loading } from '../../../ui/primitives';
import { fmt } from '../contract';
import { count, hash, header, id, n, useSpatial } from './api';
const methods = {TRAIN_MEDIAN:'Trung vị',PIXEL_RIDGE:'Ridge',PIXEL_EXTRA_TREES:'Extra Trees'};
const name = z.enum(Object.keys(methods) as (keyof typeof methods)[]);
const metric = z.object({mae:n,rmse:n,bias:n,n:count});
const annotation = header.extend({
  datasetId:z.literal('agrishelf'),sourceMode:z.literal('real'),storeId:z.null(),sessionId:z.null(),
  evidenceStatus:z.literal('UNBOUND'),sourceRevision:z.literal('s3vc2552sf.4'),
  geometryVersion:z.null(),calibrationVersion:z.null(),mappingVersion:z.null(),
  data:z.object({ index:hash,observation:z.object({sourceId:id,imageId:id,annotatedPointCount:count,
    shelfAvailability:z.literal('UNKNOWN'),visibleObjectCount:z.null(),shelfId:z.null(),productId:z.null()}),
    stats:z.object({
      example:z.object({id,annotated:count,estimated:z.record(name,n),heldOutDevice:id,rgbSha256:hash}),
      heldOutMetrics:z.record(name,metric),alternateProtocol:metric,
      featureInput:z.literal('ORIGINAL_RGB_ONLY'),deviceTestCount:count,trainCount:count,
    }),
  }),
});
export function CountReview({sample,index,device}:{sample:string;index:string;device:string}) {
  const query=useSpatial('annotation',{sample,index},annotation,index,true,({data:d})=>d.index===index &&
    d.observation.sourceId===device && d.stats.example.heldOutDevice===device &&
    d.observation.imageId===sample && d.stats.example.id===sample &&
    d.stats.example.annotated===d.observation.annotatedPointCount);
  if(query.isError) return <ErrorState error={query.error} onRetry={()=>void query.refetch()}/>;
  if(!query.data) return <Loading label="Đang đối chiếu nghiên cứu đếm điểm…"/>;
  const {example:e,heldOutMetrics:metrics,trainCount,deviceTestCount,alternateProtocol:alt}=query.data.data.stats;
  return <section className="iv-count-review">
    <h3>Ước lượng số điểm từ ảnh gốc</h3>
    <p>Ảnh này có <b>{e.annotated} điểm nhãn</b>. Kết quả dưới đây lấy từ lần chạy ngoại tuyến.
      Đầu vào dự báo chỉ gồm màu và kết cấu của ảnh chưa đánh dấu.</p>
    <div className="iv-scroll">
      <table aria-label="Kết quả đếm trên thiết bị chưa gặp"><thead>
        <tr><th>Phương pháp</th><th>Ước lượng ảnh</th><th>MAE cả tập</th></tr>
      </thead><tbody>{name.options.map(key=><tr key={key}>
        <th scope="row">{methods[key]}</th><td>{fmt(e.estimated[key])}</td><td>{fmt(metrics[key].mae)}</td>
      </tr>)}</tbody></table>
    </div>
    <p>Huấn luyện trên {fmt(trainCount)} ảnh từ thiết bị khác. MAE là sai lệch tuyệt đối trung bình trên {fmt(deviceTestCount)}
      {' '}ảnh của thiết bị đang chọn. Ước lượng 0 không xác nhận kệ trống.</p>
    <details><summary>Thử nghiệm theo nhóm nông sản</summary>
      <p>Giữ lại từng nhóm nông sản để kiểm tra và loại nhóm ảnh gần trùng khỏi tập học.
        Extra Trees đa tỉ lệ có MAE {fmt(alt.mae)} trên {fmt(alt.n)} mẫu.
        Cách chia này đo một bài toán khác với chuyển thiết bị.</p>
      <p>SHA-256 RGB <code>{e.rgbSha256}</code></p>
    </details>
  </section>;
}
