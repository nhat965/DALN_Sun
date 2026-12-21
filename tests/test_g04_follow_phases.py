"""Kiểm trượt cửa sổ bằng bộ đếm gốc trên mọi pha synthetic."""
from unittest import TestCase
from scripts import g04_follow_phases as study, yolo_tracker_follow as official


def scene():
    refs,rows=[],[]
    for t in range(23):
        refs.append([dict(x=x,y=0.,id=str(k)) for k,x in enumerate((1.,2.))] if t%5 else [])
        rows.append([dict(x=float(x),y=0.,id=str((k+int(t>8))%2)) for k,x in enumerate((1,2))
                     if (t+k)%7])
    return rows,refs


class Window(TestCase):
    def test_all_offsets(self):
        rows,refs=scene()
        for h in (1,2,5,10,19):
            report=study.by_phase(rows,refs,h)
            for j,counts in enumerate(report["phases"]):
                self.assertEqual(counts,dict(official.follow(rows[j:],refs[j:],h=h)))
            self.assertEqual(study.compare(report,report)["complete"]["higher"],0)

    def test_abstain_without_start(self):
        report=study.by_phase([[],[],[]],[[],[],[]],2)
        self.assertEqual(study.compare(report,report)["same"]["defined"],0)
        for h in (0,-1,True,3):
            with self.assertRaises(ValueError):
                study.by_phase([[],[],[]],[[],[],[]],h)
