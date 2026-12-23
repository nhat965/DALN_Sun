"""D21–25. Mẫu giả lập để thử bộ kiểm kê sau khi xuất CSV."""
from unittest import TestCase
from scripts.core2 import transfer_mechanism_report as suite


class MechanismTest(TestCase):
    def test_pairing_and_crop_counts(self):
        rows = []
        for c in range(1,8):
            for rule in ("full","stable"):
                for a in suite.foot.AXES:
                    rows.append(dict(camera=str(c),rule=rule,axis=a,oracle="1",modelEligible="0",
                                foot="5",cropped="2",eligible="3",valid="3",common="2",
                                within50="1",share=".5",p50=".4",p90=".7",better="0",worse="0",equal="2",
                                entered="0",left="0"))
        suite.check_axes(rows)
        for key in ("oracle","modelEligible","common","within50","share","equal","entered","valid"):
            self.assertRaises(ValueError,suite.check_axes,[dict(rows[0],**{key:"9"}),*rows[1:]])

    def test_native_active_preserves_denominator(self):
        rows = []
        for name,expected in (("MOT17-04-DPM",(1050,16880,47557,83,241)),("MOT17-11-DPM",(900,6358,9436,75,1092))):
            t,n,r,p,v = expected
            for a in suite.mot17.ARMS:
                rows.append(dict(session=name,arm=a,ticks=t,observed=n,referenceObservations=r,people=p,
                        zeroVisibility=v,retainedPredictedObservations=n,suppressedPredictedObservations=0,
                        CLR_TP=n,CLR_FP=0,CLR_FN=r-n,IDSW=0,MOTA=n/r,HOTA=.5,DetA=.5,AssA=.5,IDF1=2*n/(n+r),
                        IDR=n/r,IDP=1))
        suite.check_street(rows)
        for key in ("zeroVisibility","CLR_FP","IDSW","MOTA","IDF1","IDP"):
            self.assertRaises(ValueError,suite.check_street,[dict(rows[0],**{key:2}),*rows[1:]])

    def test_no_model_ranking_for_oracle(self):
        records = []
        for rule,n in (("full",19979),("stable",15822)):
            for arm in suite.oracle.ARMS:
                record = dict(rule=rule,arm=arm,oracle="1",eligible="0",groups=9518,covered=9518,sources=n,
                              tp=9518,reference=9518,predicted=9518,fp=0,fn=0,mixed=0,split=0,
                              idtp=9518,idfp=0,idfn=0,idf1=1,ceilingAtFixedMatches=1,switches=0,changesAfterGap=0)
                for case in ("adjacent","gap"):
                    for field in ("common","stopped","appeared","both","beforeOnlyChanges","afterOnlyChanges",
                                  "reductionOnCommon"):
                        record["duel_"+case+"_"+field] = 0
                records.append(record)
        suite.check_oracle(records)
        self.assertRaises(ValueError,suite.check_oracle,[*records[:-1],dict(records[-1],eligible="1")])
        self.assertRaises(ValueError,suite.check_oracle,[*records[:-1],dict(records[-1],mixed=1)])
