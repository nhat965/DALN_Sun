// Read pinned, normalized research reports independently of optional local artifacts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freezeEvidence } from '../contracts/evidence_state.mjs';
import { check } from '../shopmap/geometry.mjs';
export function read(name,pin){
  return pinnedJson(new URL('../../reports/tasks/spatial_intelligence_digital_twin_v1/'+name+'.json',import.meta.url),pin);
}
export function pinnedJson(url,pin){
  const text=readFileSync(url,
    'utf8').replaceAll('\r\n','\n');
  check(createHash('sha256').update(text).digest('hex')===pin,'REPORT_VERSION');
  return freezeEvidence(JSON.parse(text));
}
