"""M20 · Kiểm chéo cảnh báo JavaScript với hai nguồn Python đã chốt."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from packages.shopmap.source_warnings import review

def verify(folder, scene):
    def read(name):
        return json.loads((folder/name).read_bytes())

    pins = read('M20-pins.json')
    doc = read('M11b-seal.json')
    evidence = (folder/'objects.json').read_bytes()
    result = read('M11b-audit.json')
    if (hashlib.sha256((folder/'M11b-seal.json').read_bytes()).hexdigest()!=result['seal']
            or doc['source']!=pins['evidence'] or doc['frameId']!='shopmap:'+pins['map_version']
            or doc['site']!=pins['store_id'] or doc['study']!='M11'):
        raise ValueError('Khác dự đoán M11b')
    total = 0
    for item in doc['index']:
        omit = item['omitted']
        output = subprocess.check_output(['node','scripts/shopmap_source_review.mjs',
            folder/'M20-pins.json',scene,folder/'objects.json',*omit])
        got = json.loads(output)
        expected = review(evidence,pins['evidence'],pins['store_id'],pins['map_version'],
                          pins['sceneCalibration'],omit,enabled=True,mode='all_support')
        if (got['forReview']!=expected['forReview'] or got['affectsTracking'] is not False
                or got['status']!='MAP_ONLY' or got['scope']['provenance']!='reconstructed'
                or [v['objectId'] for v in got['forReview']]!=item['flags']['all_support']):
            raise ValueError('Cảnh báo khác dự đoán đã khóa')
        total += len(got['forReview'])
    return dict(experiment='M20',scope=pins,source='reconstructed',absent='synthetic',
                compared=len(doc['index']),alerts=total,differences=0,reference=result['seal'],
                status='MAP_ONLY',affectsTracking=False,independentValidation=False)

if __name__=='__main__':
    data=verify(Path(sys.argv[1]),Path(sys.argv[2]))
    with Path(sys.argv[3]).open('x',encoding='utf-8') as out:
        json.dump(data,out,indent=2)
    print(data['compared'],data['alerts'],data['differences'])
