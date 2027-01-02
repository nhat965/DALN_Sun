// All input rows are provided by the R12 fixture. A missing owner checkout cannot change these results.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {evaluateSpatial} from '../scripts/spatial_experiment.mjs';
import {runScenarios} from '../scripts/spatial_simulate.mjs';

function matches(name,actual){
  const expected=JSON.parse(readFileSync(new URL(
    '../reports/tasks/spatial_intelligence_digital_twin_v1/'+name+'_results.json',import.meta.url)));
  assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected);
}
test('the ledger, all replay dates, delayed reviews and derived layouts reproduce the published R12 experiment',async()=>{
  const {binding,conflict}=await evaluateSpatial();
  matches('spatial_binding',binding);
  matches('spatial_conflict',conflict);
  matches('simulation',await runScenarios());
});
