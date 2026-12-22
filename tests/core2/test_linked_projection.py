"""P02. Trùng chỉ số và control không cho phép tráo điểm giữa hai quan sát."""
from dataclasses import replace
from unittest import TestCase

from packages.core2.geometry import isotropic
from packages.core2.observations import Ledger, Sample, Scope
from packages.core2 import projection, linked_projection
from scripts.core2 import linked_project as project


class LinkedProjectionTests(TestCase):
    def make(self):
        domain = Scope("s","f","c","xy",(1,),15,0,"synthetic")
        sample = Sample(1,0,"42",(4.,5.,10.,11.),.9,(.5,.5),isotropic(.1),.34)
        o, = Ledger(domain).accept(domain,0,[sample])
        h = projection.Hypotheses(1,"42",0,projection.SWAP,(.5,.5),(1.,2.),(2.,3.),(1.5,1.5))
        return o,linked_projection.Linked.build(o,h)

    def test_unique_origin(self):
        o,item = self.make()
        self.assertEqual(linked_projection.Linked.parse(item.record()).verify(o),item.hypothesis)
        for wrong in (replace(o,scope=replace(o.scope,session="g")),replace(o,frame=1),
                      replace(o,sample=replace(o.sample,box=(4.,5.,10.,12.))),
                      replace(o,scope=replace(o.scope,calibration="v2"))):
            with self.assertRaisesRegex(ValueError,"Sai nguồn"):
                item.verify(wrong)
        with self.assertRaisesRegex(ValueError,"Sai nguồn"):
            replace(item,hypothesis=replace(item.hypothesis,visible=(3.,4.))).verify(o)

    def test_bound_to_table(self):
        o,h = self.make()
        q = h.hypothesis
        def table(pos):
            return {1:{project.key(o.sample):((q.reason,q.base,q.visible,.34),pos,q.recompute)}}
        self.assertEqual(project.bind(o,table(q.adjusted)),h)
        with self.assertRaisesRegex(ValueError,"thay đổi"):
            project.bind(o,table((.51,.51)))
