import { read } from './spatial_report.mjs';
import { check } from '../shopmap/geometry.mjs';
const counts=read('shelf_intelligence_results','afa01c3fef98c391ad16b4168e4d6bbd913a6f4621865d67ae818543975384bb');
const categories=read('shelf_category_transfer','6e646a20aaf54d57b859f6d6b03ad8c07560fc3250f7054e480f63489c2976b9');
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
