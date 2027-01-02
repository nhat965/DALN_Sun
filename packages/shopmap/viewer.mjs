import { check } from './geometry.mjs';
import { importScene, scopeOf } from './index.mjs';
import { allowedKeys, observe } from './spatial.mjs';

export async function loadViewer(text, storeId) {
  check(typeof text === 'string' && text.length <= 12000000, 'INPUT_SIZE');
  const value = JSON.parse(text.replace(/^\uFEFF/,''));
  if (value?.format !== 'shopmap-synthetic-v1') {
    return { map:await importScene(text,storeId), session:null, review:null };
  }
  check(value.store === storeId, 'STORE_MISMATCH');
  const map = await importScene(value.sceneText,storeId,{synthetic:true});
  const session = value.session;
  check(allowedKeys(value,['format','store','sceneText','session','summary'],scopeOf(map)), 'SCOPE_MISMATCH');
  return { map, session, review:observe(map,session) };
}
