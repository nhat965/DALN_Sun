import { writeFile } from 'node:fs/promises';
import { scenarioNames, simulateLayout } from '../packages/retail_dashboard/spatial_layout.mjs';

export async function runScenarios(){
  const study=[];
  for(const input of [...Object.keys(scenarioNames).map(scenario=>({scenario})),
    {scenario:'S1',dx:2.5,dy:2.1},{scenario:'S1',dx:-7,dy:0}]){
    const r=await simulateLayout(1,input);
    const {grid,collisions,reachability:a,coverage:b,geometryChecksum,calibrationChecksum}=r.derived;
    study.push({input:r.input,name:r.scenarioName,geometryChecksum,calibrationChecksum,changedObjects:r.changedObjects,
      grid,collisions,reachableArea:a.reachableArea,walkableArea:a.walkableArea,exitAccessible:a.exitAccessible,
      unreachableShelves:a.unreachableShelves,locations:a.shelves.map(({route,...s})=>s),
      coverage:{online:b.online,visibleCells:b.visibleCells,freeCells:b.freeCells,unknown:b.unknownCells,
        visibleFraction:b.visibleRatio,occluded:b.occludedCells,occlusionAmongInFov:b.occludedRatio,visibleFaces:b.visibleFaces},
      comparison:r.comparison,inventory:r.inventory,checksum:r.checksum});
  }
  const {baseline,derived,input,changedObjects,comparison,inventory,checksum,scenarioName,geometryAdmissible,...common}
    =await simulateLayout(1,{scenario:'S0'});
  return {...common,baselineGeometryChecksum:baseline.geometryChecksum,baselineCalibrationChecksum:baseline.calibrationChecksum,study};
}
if(import.meta.main){
  const flags=process.argv.slice(2);
  const record=flags.length===1 && flags[0]==='--record';
  if(!flags.length || record){
    const r=await runScenarios();
    if(record)await writeFile(new URL('../reports/tasks/spatial_intelligence_digital_twin_v1/simulation_results.json',
      import.meta.url),JSON.stringify(r,null,2)+'\n',{flag:'wx'});
    console.table(r.study.map(x=>({scenario:x.input.scenario,collisions:x.collisions.length,
      lostShelves:x.unreachableShelves,exitReachable:x.exitAccessible,
      visibleCells:x.coverage.visibleCells,visibleFaces:x.coverage.visibleFaces,inventory:x.inventory?.status??'-'})));
  }else{
    if(flags.length>2 || !Object.hasOwn(scenarioNames,flags[0]) || !/^(?:[0-9]|1[0-3])$/.test(flags[1]??'1'))
      throw Error('Usage: spatial_simulate.mjs [S0…S9 [day index 0…13]]');
    console.log(JSON.stringify(await simulateLayout(Number(flags[1]??1),{scenario:flags[0]}),null,2));
  }
}
