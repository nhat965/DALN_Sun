"""Synthetic invariants for a single-session, capture-time revision ledger."""
import json
import unittest

from packages.iga.ledger import Ledger


class LedgerTests(unittest.TestCase):
    def setUp(self):
        self.book = Ledger('s', window_s=12., commit_delay_s=2.)

    def report(self):
        return self.book.analytics(store_id='retail', model_config='v1', max_gap_s=1.)

    def test_lifecycle_independent(self):
        l = self.book
        l.record('a', 0, 'A', 'provisional', 'candidate')
        self.assertEqual(l.state('A'), 'TENTATIVE')
        for state in ['ACTIVE', 'OCCLUDED', 'AMBIGUOUS']:
            l.transition('A', state, 'detector')
        self.assertEqual(l.advance(3, ['a']), [])
        self.assertEqual(l.current('a')['status'], 'provisional')
        l.transition('A', 'ACTIVE', 'validated')
        self.assertEqual(l.current('a')['status'], 'provisional')
        l.advance(4, ['a'])
        l.transition('A', 'CLOSED', 'exit')
        with self.assertRaises(ValueError):
            l.transition('A', 'ACTIVE', 'reopen')
        self.assertEqual(len(l.transitions), 5)
        self.assertEqual(l.current('a')['status'], 'final')

    def test_prefix_order_and_window(self):
        l = self.book
        for key,t,k in [('later',1,'A'),('first',0,'A'),('other',1,'B'),('future',8,'C')]:
            l.record(key,t,k,'provisional','pending')
        self.assertEqual([e['uid'] for e in l.advance(4,['other','later'])], ['other'])
        self.assertEqual([e['uid'] for e in l.window()], ['first','later','other'])
        self.assertEqual(l.advance(4,['later','other']), [])
        result = l.advance(12,['later'])
        self.assertEqual([e['status'] for e in result], ['unresolved','final'])
        self.assertNotIn('first', [e['uid'] for e in l.window()])
        self.assertEqual(l.anchors()['A']['evidence'], [('later',result[-1]['revision_id'])])
        with self.assertRaises(ValueError):
            l.record('late',0,'A','final','late')
        with self.assertRaises(ValueError):
            l.advance(11)
        with self.assertRaises(ValueError):
            l.advance(20,['unknown'])
        self.assertEqual(l.watermark,12.)

    def test_expiration_never_resolves_competition(self):
        l = self.book
        l.record('a',0,'A','provisional','competing')
        l.record('b',0,None,'provisional','no evidence')
        l.transition('A','ACTIVE','detected')
        l.transition('A','AMBIGUOUS','overlap')
        l.advance(12,['a','b'])
        self.assertEqual(self.report()['excluded'], {'unresolved':2})
        self.assertFalse(l.anchors())
        self.assertFalse(l.advance(13,['a']))

    def test_locked_anchor_and_audit(self):
        l = self.book
        first = l.record('a',1,'A','final','supported')
        self.assertEqual(l.record('a',1,'A','final','supported'), first)
        self.assertEqual(len(l.events),1)
        l.record('b',2,'B','final','supported')
        self.assertEqual(l.check_path(['a']),'A')
        for path in (['a','b'],['a','a']):
            with self.assertRaises(ValueError):
                l.check_path(path)
        for t,k in ((1,'B'),(2,'A')):
            with self.assertRaises(ValueError):
                l.record('a',t,k,'final','rewrite')
        before = l.anchors()
        change = l.revise('a','C','final','audit',supersedes=1)
        self.assertEqual(change,l.revise('a','C','final','audit',supersedes=1))
        self.assertEqual(change['revision_id'],3)
        with self.assertRaises(ValueError):
            l.revise('a','D','final','stale',supersedes=1)
        self.assertEqual(before['A']['snapshot']['token'],'A')
        self.assertNotIn('A',l.anchors())
        undo = l.rollback('a',3,'audited reversal')
        self.assertEqual(undo,l.rollback('a',3,'audited reversal'))
        self.assertEqual((undo['token'],undo['supersedes'],undo['rollback_of']),('A',3,3))
        self.assertEqual(len(l.events),4)
        with self.assertRaises(ValueError):
            l.rollback('b',3,'wrong uid')
        l.events[0]['token'] = 'tamper'
        self.assertEqual(l.events[0],first)
        json.dumps(l.events,allow_nan=False)

    def test_analytics_firewall(self):
        l = self.book
        self.assertIsNone(self.report()['coverage'])
        l.record('p',0,'A','final','ok',zone='z')
        l.record('q',1,'A','final','ok',zone='z',kind='fused_observed')
        l.record('r',1.5,'A','final','predicted',zone='z',kind='estimated')
        l.record('s',2,'A','final','ok',zone='z')
        l.record('t',7,'A','final','ok',zone='z')
        l.record('u',7.2,'A','provisional','candidate',zone='z')
        l.record('v',8,'A','final','ok',zone='z')
        l.record('w',9,None,'unresolved','unknown')
        l.record('x',10,'B','final','no geometry')
        view = self.report()
        self.assertEqual(view,self.report())
        self.assertEqual(view['observed_dwell_s'],{'z':1})
        self.assertEqual(view['unknown_duration_s'],7.)
        self.assertEqual(view['coverage'],5/9)
        self.assertIsNone(view['visit_count'])
        self.assertIsNone(view['estimated_dwell_s'])
        self.assertEqual(view['excluded'],dict(estimated=1,provisional=1,unresolved=1,missing_zone=1))
        self.assertEqual([p['uid'] for p in view['observations']],list('pqstv'))
        l.revise('p',None,'unresolved','correction',supersedes=1)
        self.assertFalse(self.report()['observed_dwell_s'])
        self.assertEqual(view['observed_dwell_s'],{'z':1})

    def test_simultaneous_contradictory_zones(self):
        for uid,t,zone in [('a',0,'z'),('b',.5,'z'),('c',.5,'other'),('d',1,'z')]:
            self.book.record(uid,t,'A','final','verified mapping',zone=zone)
        view = self.report()
        self.assertEqual(view['excluded'],{'conflicting_zone':2})
        self.assertEqual(view['unknown_duration_s'],1.)
        self.assertEqual(view['dwell_bounds_s'],{'z':(0.,1.)})
        self.assertFalse(view['observed_dwell_s'])

    def test_bad_values_and_isolation(self):
        for t in (-1,True,float('nan'),float('inf')):
            with self.assertRaises(ValueError):
                self.book.record('a',t,None,'unresolved','bad')
        for token,status,reason in [(None,'final','ok'),('','final','ok'),('a','done','ok'),('a','final','')]:
            with self.assertRaises(ValueError):
                self.book.record('a',1,token,status,reason)
        self.assertFalse(self.book.events)
        a = Ledger('other')
        a.record('a',1,'A','final','ok')
        self.assertFalse(self.book.events)


if __name__=='__main__':
    unittest.main()
