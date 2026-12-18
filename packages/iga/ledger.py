"""Session-local, in-memory IGA mapping history. Times are capture seconds.

Inputs are opaque session keys and observation IDs. The caller owns geometry,
association validation, session retention and the capture-time scheduler.
"""
from collections import Counter, defaultdict
from math import isfinite

OBSERVED = frozenset(('observed', 'fused_observed'))
TRANSITIONS = {
    'TENTATIVE': {'ACTIVE', 'UNRESOLVED'},
    'ACTIVE': {'OCCLUDED', 'AMBIGUOUS', 'CLOSED'},
    'OCCLUDED': {'ACTIVE', 'AMBIGUOUS', 'CLOSED'},
    'AMBIGUOUS': {'ACTIVE', 'UNRESOLVED'},
    'UNRESOLVED': {'CLOSED'},
    'CLOSED': set(),
}


def _key(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError('expected a nonempty opaque key or reason')
    return value


def _seconds(value):
    if type(value) not in (int, float) or not isfinite(value) or value < 0:
        raise ValueError('expected nonnegative finite seconds')
    return float(value)


class Ledger:
    """Append-only revisions. Explicit final records assert upstream validation."""

    def __init__(self, session: str, *, window_s=12., commit_delay_s=None):
        self._session = _key(session)
        self._window = _seconds(window_s)
        self._delay = self._window if commit_delay_s is None else _seconds(commit_delay_s)
        if not self._window or self._delay > self._window:
            raise ValueError('invalid sliding window')
        self._watermark = None
        self._events = []
        self._current = {}
        self._states = {}
        self._transitions = []
        self._audited = set()

    @property
    def session(self):
        return self._session

    @property
    def events(self):
        return [dict(e) for e in self._events]

    @property
    def transitions(self):
        return [dict(e) for e in self._transitions]

    @property
    def watermark(self):
        return self._watermark

    def state(self, token):
        return self._states.get(_key(token), 'TENTATIVE')

    def transition(self, token, state, reason):
        previous = self.state(token)
        if state not in TRANSITIONS[previous]:
            raise ValueError('invalid lifecycle transition')
        self._transitions.append(dict(session=self.session, token=token, previous=previous,
                                      state=state, reason=_key(reason)))
        self._states[token] = state

    def current(self, uid):
        return dict(self._current[uid])

    def _append(self, point, token, status, reason, operation, rollback_of=None):
        if status not in ('provisional', 'final', 'unresolved'):
            raise ValueError('invalid status')
        if token is not None:
            _key(token)
        if status == 'final' and token is None:
            raise ValueError('final mapping requires a session token')
        uid = point['uid']
        prior = self._current.get(uid)
        event = dict(point, session=self.session, status=status, token=token,
                     reason=_key(reason), operation=operation, watermark=self.watermark,
                     revision_id=len(self._events)+1, rollback_of=rollback_of,
                     supersedes=prior['revision_id'] if prior else None)
        self._events.append(event)
        self._current[uid] = event
        if operation in ('revision', 'rollback'):
            self._audited.add(uid)
        return dict(event)

    def record(self, uid: str, t: float, token: str | None, status: str, reason: str,
               *, zone=None, kind='observed'):
        if zone is not None:
            _key(zone)
        if kind not in OBSERVED and kind != 'estimated':
            raise ValueError('invalid point kind')
        point = dict(uid=_key(uid), t=_seconds(t), zone=zone, kind=kind)
        previous = self._current.get(uid)
        if previous:
            if any(previous[k] != v for k,v in point.items()):
                raise ValueError('immutable observation changed')
            if (token,status,reason) == tuple(previous[k] for k in ('token','status','reason')):
                return dict(previous)
            if previous['status'] != 'provisional' or uid in self._audited:
                raise ValueError('explicit audited revision required')
        if self.watermark is not None and t <= self.watermark-self._window:
            raise ValueError('outside online horizon')
        return self._append(point, token, status, reason, 'record')

    def revise(self, uid, token, status, reason, *, supersedes):
        """Compare-and-append one audited correction to an existing mapping."""
        current = self._current[uid]
        if type(supersedes) is not int:
            raise ValueError('expected revision ID')
        if (current['operation']=='revision' and current['supersedes']==supersedes
                and (token,status,reason)==(current['token'],current['status'],current['reason'])):
            return dict(current)
        if current['revision_id'] != supersedes:
            raise ValueError('stale revision')
        return self._append(current, token, status, reason, 'revision')

    def rollback(self, uid, revision_id, reason):
        """Undo the current revision by appending its predecessor, never deleting it."""
        current = self._current[uid]
        if type(revision_id) is not int:
            raise ValueError('expected revision ID')
        if current['rollback_of']==revision_id and current['reason']==reason:
            return dict(current)
        if current['revision_id']!=revision_id or current['supersedes'] is None:
            raise ValueError('no matching revision to undo')
        old = self._events[current['supersedes']-1]
        return self._append(old, old['token'], old['status'], reason, 'rollback', revision_id)

    def _ordered(self):
        return sorted(self._current.values(), key=lambda e:(e['t'], e['uid']))

    def window(self):
        """Current mappings in (watermark - window, watermark], anchors separate."""
        return [dict(e) for e in self._ordered() if self.watermark is None or
                self.watermark-self._window < e['t'] <= self.watermark]

    def advance(self, watermark, supported=()):
        """Commit a supported prefix per token. Caller revalidates support each pass.

        An unresolved decision is a closed hole. Pending evidence blocks later
        auto-commit on that token until resolved or expired. No deadline grants support.
        """
        now = _seconds(watermark)
        if self.watermark is not None and now < self.watermark:
            raise ValueError('watermark regression')
        if isinstance(supported, str):
            raise ValueError('expected a collection of validated UIDs')
        valid = set(supported)
        if not valid <= self._current.keys():
            raise ValueError('unknown evidence')
        self._watermark = now
        blocked, emitted = set(), []
        for e in self._ordered():
            if e['status']!='provisional' or e['t']>now-self._delay:
                continue
            token = e['token']
            if (token is not None and token not in blocked and e['uid'] in valid
                    and e['kind'] in OBSERVED and self.state(token) not in ('AMBIGUOUS','UNRESOLVED')):
                emitted.append(self._append(e,token,'final','validated prefix','commit'))
            elif e['t']<=now-self._window:
                emitted.append(self._append(e,token,'unresolved','insufficient evidence','expire'))
            else:
                blocked.add(token)
        return emitted

    def anchors(self):
        """Detached final snapshots and their locked observation/revision IDs."""
        anchors = {}
        for e in self._ordered():
            if e['status']!='final' or e['kind'] not in OBSERVED:
                continue
            if self.watermark is not None and e['t']>self.watermark:
                continue
            k = e['token']
            anchor = anchors.setdefault(k,dict(session=self.session,token=k,evidence=[],
                                                constraints={'locked_token':k,'merge_allowed':False}))
            anchor['evidence'].append((e['uid'],e['revision_id']))
            anchor['snapshot'] = dict(e)
            anchor['finalized_through_t'] = e['t']
        return anchors

    def check_path(self, uids):
        """Disallow double use and implicit merging of distinct final anchors."""
        uids = list(uids)
        locked = {self._current[u]['token'] for u in uids if self._current[u]['status']=='final'}
        if len(set(uids))!=len(uids) or len(locked)>1:
            raise ValueError('anchor collision or duplicate observation')
        return next(iter(locked),None)

    def analytics(self, *, max_gap_s, store_id, model_config):
        """Build a detached, versioned observed-only view. No visit count inferred.

        Durations describe only the span between verified endpoints per token.
        Unknown seconds are an upper-bound allowance within that span.
        """
        gap = _seconds(max_gap_s)
        if gap<=0:
            raise ValueError('expected positive observation gap')
        store,config = _key(store_id),_key(model_config)
        rows = [e for e in self._ordered() if self.watermark is None or e['t']<=self.watermark]
        excluded, spans = Counter(),defaultdict(list)
        zones = defaultdict(set)
        for e in rows:
            if e['status']=='final' and e['kind'] in OBSERVED and e['zone'] is not None:
                zones[e['token'],e['t']].add(e['zone'])
        heatmap = []
        for e in rows:
            if e['token'] is not None:
                spans[e['token']].append(e)
            if e['status']!='final':
                excluded[e['status']] += 1
            elif e['kind'] not in OBSERVED:
                excluded['estimated'] += 1
            elif e['zone'] is None:
                excluded['missing_zone'] += 1
            elif len(zones[e['token'],e['t']])>1:
                excluded['conflicting_zone'] += 1
            else:
                heatmap.append(dict(uid=e['uid'],t=e['t'],zone=e['zone'],revision_id=e['revision_id']))
        accepted = {e['uid'] for e in heatmap}
        events = []
        observed = Counter()
        unknown = 0.
        for token,points in spans.items():
            last = None
            interrupted = False
            for point in points:
                if point['uid'] not in accepted:
                    interrupted = True
                    continue
                if last is not None and point['t']>last['t']:
                    dt = point['t']-last['t']
                    zone = point['zone']
                    known = not interrupted and dt<=gap and last['zone']==zone
                    if known:
                        observed[zone] += dt
                    else:
                        unknown += dt
                    events.append(dict(session_key=self.session,store_id=store,model_config=config,
                                       revision_id=(last['revision_id'],point['revision_id']),
                                       token=token,zone_id=zone if known else None,status='final',
                                       event_type='observed_dwell' if known else 'unknown_interval',
                                       start_s=last['t'],end_s=point['t'],
                                       observed_duration_s=dt if known else 0.,
                                       unknown_duration_s=0. if known else dt,
                                       lower_bound_s=dt if known else 0.,upper_bound_s=dt,
                                       estimated_dwell_s=None,completeness=float(known),
                                       calibrated_link_quality_or_null=None,
                                       evidence_obs_ids=(last['uid'],point['uid'])))
                last,interrupted = point,False
        # Aggregate token-second bounds within the observed endpoint spans.
        # Upper bounds for different zones must not be added together.
        return dict(session=self.session,as_of_revision=len(self._events),events=events,
                    observations=heatmap,observed_dwell_s=dict(observed),unknown_duration_s=unknown,
                    dwell_bounds_s={z:(observed[z],observed[z]+unknown)
                                    for z in sorted({e['zone'] for e in heatmap})},
                    estimated_dwell_s=None,visit_count=None,excluded=dict(excluded),
                    denominator=len(rows),accepted=len(heatmap),
                    coverage=len(heatmap)/len(rows) if rows else None)
