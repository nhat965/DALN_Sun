"""IGA P0. Exact replay of frozen CAVIAR Kalman-box B0 and B2. No media."""
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == '__main__':
    sys.path[:0] = [str(ROOT/'.tools/ss-cu121'),str(ROOT/'.tools/ss-box-test')]
import numpy as np
from scripts import identity_general as legacy, abcd_tracker as bt, caviar_fetch as cav

BASE = ROOT/'reports/generated'
OUT = BASE/'iga-p0/local'
PINS = {
    'caviar-dev/seal.json':'bd4b7b0fb18342198378a3efc454d41f32c2955eaa5e21572ca442035b387897',
    'identity-session/seal.json':'d0984c77fc0aca7a5b6ce855076decc64df0b591f50b12bf8b48c28ae26e10ef',
    'identity-general/caviar.json':'737b5cf7d57b52ad2139a191902bdc6c3a094fe5b5096b5ad5da35dd64f83b55',
    'g04-real/seal.json':'68dea6163ae192dd63492b52f63deb18b42cfd33e55a160ff301e398bbf53767',
}


def check(ok,message):
    if not ok:
        raise ValueError(message)


def read(path,pin):
    raw = path.read_bytes()
    check(sha256(raw).hexdigest()==pin,str(path))
    return json.loads(raw)


def save(name,obj):
    path = OUT/(name+'.json')
    data = json.dumps(obj,allow_nan=False,indent=2,sort_keys=True).encode()
    if not path.exists():
        with path.open('xb') as f:
            f.write(data)
    check(path.read_bytes()==data,'conflicting output')
    return sha256(data).hexdigest()


def replay():
    src,archive,oracle,clips = [read(BASE/key,pin) for key,pin in PINS.items()]
    assets = read(cav.manifest,src['manifest'])['assets']
    policy = read(BASE/'identity-general/policy.json',oracle['policy'])
    modules = [Path(m.__file__) for m in (legacy,legacy.engine,legacy.check,legacy.check.match,
               legacy.local_score,legacy.local_score.ext.scorer.t,bt)]
    modules += [ROOT/'packages/local_tracking/bytetrack.py',Path(__file__)]
    code = {p.name:cav.sha(p) for p in modules}
    check(code['identity_general.py']==policy['runner'] and code['identity_continuity.py']==policy['model'],
          'legacy revision')
    check(set(cav.clips)==set(oracle['results'])==set(src['pins']),'clip roster')
    packets,inputs = {},{}
    for key,video,xml in zip(cav.clips,assets[::2],assets[1::2],strict=True):
        meta = clips['clips'][key]
        capture = BASE/'caviar-dev'/f'caviar-{key}-y.json'
        det = read(capture,meta['seal']['sha'])['frames']
        check(json.loads(capture.with_suffix('.seal').read_bytes())==meta['seal']
              and video['file']==key+'.mpg' and video['sha256']==meta['seal']['source']
              and key in xml['url'] and meta['clock']=='25/1' and meta['raster']==[384,288]
              and len(det)==meta['frames']==src['clocks'][key]['n'],'capture scope')
        local = bt.run(det,25,False,raw=False)
        check(local==read(BASE/'caviar-dev'/f'{key}.json',src['pins'][key]),'B0 parity')
        packet = legacy.seal(local,25)
        frozen = archive['pins'][key]
        check(packet[1]==read(BASE/'identity-session'/f'{key}.json',frozen['pred'])
              and packet[2]==frozen['links'] and packet[3]==oracle['results'][key]['pin'],'B2 parity')
        packets[key] = packet
        inputs[key] = dict(clock=src['clocks'][key],xml=xml['sha256'],capture=meta['seal'],
                           B0=src['pins'][key],B2=frozen['pred'],combined=packet[3])
    seal = save('seal',dict(version=1,assetClass='real',nominalHz=25,physicalClockVerified=False,
                scope='CAVIAR 7 development, independent clips',manifest=src['manifest'],
                policy=oracle['policy'],pins=PINS,code=code,inputs=inputs,release=False))
    return packets,oracle['results'],seal


def trace(key,rows,refs,metrics):
    last,history,life = {},defaultdict(Counter),defaultdict(set)
    hits,events = [],[]
    aliases = {}
    for t,ref in enumerate(refs):
        frame = rows[t]
        for p in frame:
            life[p[0]].add(t)
        pairs = legacy.check.match.match(np.asarray(list(ref.values())).reshape(-1,4),
                                        np.asarray([p[1:5] for p in frame]).reshape(-1,4))
        for i,j in pairs:
            actor = list(ref)[i]
            who = aliases.setdefault(actor,'R'+str(len(aliases)+1))
            token = frame[j][0]
            item = dict(clip=key,frame=t,row=int(j),reference=who,track=token)
            hits.append(item)
            history[token][who] += 1
            prior = last.get(who)
            if prior and prior['track']!=token:
                events.append(dict(clip=key,reference=who,before=prior['frame'],after=t,
                                   missing=t-prior['frame']-1,old=prior['track'],new=token,
                                   oldRow=prior['row'],newRow=int(j)))
            last[who] = item
    for event in events:
        old,new = life[event['old']],life[event['new']]
        event.update(simultaneous=bool(old & new),oldContinues=max(old)>=event['after'],
                     newAlreadyActive=min(new)<=event['before'])
    minority,mixed = [],[]
    for k,counts in history.items():
        if len(counts)<2:
            continue
        top = max(counts.values())
        winners = [a for a,v in counts.items() if v==top]
        mixed.append(dict(clip=key,track=k,counts=dict(counts),dominant=winners[0],tie=len(winners)>1))
        minority.extend(dict(h,dominant=winners[0],tie=len(winners)>1)
                        for h in hits if h['track']==k and h['reference']!=winners[0])
    check((len(hits),len(events),sum(e['missing']>0 for e in events),len(minority),len(mixed))==
          tuple(metrics[k] for k in ('tp','switches','gap_sw','minority','mixed')),'trace mismatch')
    return dict(events=events,minority=minority,mixed=mixed)


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    packets,oracle,seal = replay()
    stats = {}
    logs = {k:dict(events=[],minority=[],mixed=[]) for k in ('B0','B2')}
    for key,xml,refs in legacy.check.labelled():
        packet = packets[key]
        check(len(packet[0])-len(refs)=={'EnterExitCrossingPaths2cor':3,'Meet_Crowd':1}.get(key,0),
              'unexpected missing labels')
        scored = legacy.evaluate(packet,refs)
        check(scored==oracle[key],'metric parity')
        stats[key] = dict(frames=len(packet[0]),scored=len(refs),links=packet[2],
                          B0=scored['local'],B2=scored['new'])
        for arm,rows in zip(logs,packet[:2],strict=True):
            detail = trace(key,rows,refs,stats[key][arm])
            for k,v in detail.items():
                logs[arm][k].extend(v)
    check(set(stats)==set(cav.clips),'missing stream')
    totals,files = {},{}
    for arm,log in logs.items():
        total = Counter()
        for clip in stats.values():
            total.update({k:v for k,v in clip[arm].items() if k not in ('idf1','worst')})
        total['worst'] = max(c[arm]['worst'] for c in stats.values())
        total['idf1'] = 2*total['idtp']/(2*total['idtp']+total['idfp']+total['idfn'])
        total['coverage'] = total['tp']/(total['tp']+total['fn'])
        totals[arm] = dict(total)
        files[arm] = save(arm,dict(arm=arm,seal=seal,**log))
        print(arm,totals[arm],flush=True)
    result = dict(version=1,seal=seal,traces=files,totals=totals,clips=stats,release=False,
                  frames=sum(v['frames'] for v in stats.values()),scored=sum(v['scored'] for v in stats.values()),
                  coordinates='0-based frame and row in each independent clip. Last matched row defines previous.',
                  minority='Matched rows outside most frequent paired reference per track. Ties use earliest paired reference.',
                  labels='R aliases restart per clip. Unknown rows excluded. IoU >= 0.5, one-to-one.',
                  B0='ByteTrack Kalman boxes',B2='Identity Continuity replay on B0')
    print(save('results',result))


if __name__=='__main__':
    main()
