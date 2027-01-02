import { read } from './spatial_report.mjs';
import { check } from '../shopmap/geometry.mjs';
const counts=read('shelf_intelligence_results','afa01c3fef98c391ad16b4168e4d6bbd913a6f4621865d67ae818543975384bb');
const categories=read('shelf_category_transfer','bb628313733652da8e289e4b1d2fee93a90cd45213ebd0105fa4dde4a9c8ef03');
check(counts.contract.source===categories.contract.source,'REVIEW_SCOPE');
export function annotationResults(id){
  const row=counts.examples.find(e=>e.id===id);
  check(row,'INVALID_SAMPLE');
  const fold=counts.transfers.find(r=>r.heldOutDevice===row.heldOutDevice);
  const metrics=m=>({mae:m.mae,rmse:m.rmse,bias:m.bias,n:m.n});
  return {example:row,heldOutMetrics:Object.fromEntries(Object.entries(fold.methods).map(([k,v])=>[k,metrics(v)])),
    alternateProtocol:metrics(categories.pooled.SCALE_SPACE_EXTRA_TREES),source:counts.contract.source,
    featureInput:'ORIGINAL_RGB_ONLY',deviceTestCount:fold.test,trainCount:fold.train};
}
