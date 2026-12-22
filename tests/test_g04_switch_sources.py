"""D12 · Các mốc và nguồn synthetic."""
from unittest import TestCase
from scripts.g04_switch_sources import classify


class SourceFlags(TestCase):
    def setUp(self):
        self.a=dict(id="A",sources=[[1,"x"],[2,"z"]])
        self.b=dict(id="B",sources=[[1,"x"],[2,"v"]])
        self.before={(1,"x"):"q",(2,"z"):"q"}
        self.after={(1,"x"):"q",(2,"v"):"q"}

    def flags(self,future):
        targets=[{"q":self.a},{"q":self.b}]+future
        return classify("q",self.a,self.b,{"A","B"},{"B"},[self.before,self.after],
                        {"both":{((1,"x"),(1,"x"))}},targets,1,2)

    def test_return_requires_consecutive_reference(self):
        self.assertTrue(self.flags([{"q":self.b},{"q":self.a}])["overlapReturn"])
        self.assertFalse(self.flags([{},{"q":self.a}])["backInSecond"])
        self.assertFalse(self.flags([{"q":self.b}]*2+[{"q":self.a}])["backInSecond"])

    def test_support_is_not_unanimity(self):
        row=self.flags([])
        self.assertTrue(row["completeAgreement"] and row["sameLocalAndBoth"])
        self.after[2,"v"]="r"
        row=self.flags([])
        self.assertTrue(row["localizedConflict"] and row["sameLocal"])
        self.assertFalse(row["completeAgreement"] or row["changedOnly"])

    def test_no_vote_is_not_a_conflict(self):
        del self.before[1,"x"]
        row=self.flags([])
        self.assertTrue(row["changedOnly"] and row["unresolved"])
        self.assertFalse(row["localizedConflict"] or row["sameLocalAndBoth"])
