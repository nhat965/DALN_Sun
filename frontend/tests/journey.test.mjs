import assert from 'node:assert/strict';
import {test} from 'node:test';
import {journeyStages} from '../src/visual/journey.ts';
test('journey display uses only timestamped waypoint zones and keeps revisits acyclic',()=>{
 const zones=[{id:'a',kind:'product',label:'A',vertices:[[0,0],[1,0],[1,1],[0,1]]},{id:'b',kind:'checkout',label:'B',vertices:[[2,0],[3,0],[3,1],[2,1]]}];
 const routes=[[[0,.5,.5],[1,.5,.5],[2,2.5,.5],[3,1.5,.5],[4,.5,.5]],[[1,.5,.5],[3,2.5,.5]]];
 assert.equal(journeyStages(routes,zones,1).links.length,0);
 assert.deepEqual(journeyStages(routes,zones,2).links,[{source:'0:a',target:'1:b',value:1}]);
 const final=journeyStages(routes,zones,4);
 assert.equal(final.sequences,2);
 assert.deepEqual(final.links,[{source:'0:a',target:'1:b',value:2},{source:'1:b',target:'2:a',value:1}]);
 assert(final.links.every(l=>+l.source.split(':')[0]<+l.target.split(':')[0]));
});
