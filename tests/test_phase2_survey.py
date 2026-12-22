"""Tất cả khoảng cách trong tệp này được tạo để thử, không dùng ra hiện trường."""
import unittest

from packages.shopmap.survey_check import check,scope_of


def fixture():
    scene=dict(store_id="sim",map_version="abc",calibration_version="xyz",measurement_unit="m",
               provenance="synthetic",floor_geometry=dict(width=8,depth=8),
               coordinate_system=dict(axes="X_RIGHT_Y_BACK_Z_UP",frame_id="shopmap:abc"),
               cameras=[dict(camera_id=c) for c in "AB"])
    def mark(x,y):
        return dict(id=f"{x}-{y}",xy=[x,y],views=["A","B"],support="observed")
    pairs=[((1,1),(3,1)),((1,2),(1,4)),((2,2),(4,2)),((4,3),(4,5))]
    return scene,dict(scope=scope_of(scene),unit="m",version="survey-v1",measurement_source="synthetic",
                      tolerance_m=.05,segments=[dict(split="fit" if i<2 else "check",a=mark(*a),b=mark(*b),
                      distance_m=3,error_m=.002,map_length_error=.002) for i,(a,b) in enumerate(pairs)])


class SurveyTest(unittest.TestCase):
    def setUp(self):
        self.scene,self.form=fixture()
        self.rows=self.form["segments"]

    def run_check(self):
        return check(self.scene,self.form,enabled=True)

    def test_scale(self):
        self.assertIsNone(check(None))
        self.assertEqual(check(self.scene,enabled=True)["status"],"MISSING_REFERENCE")
        result=self.run_check()
        self.assertAlmostEqual(result["candidate_scale"],1.5,delta=1e-9)
        self.assertFalse(result["scale_verified"])
        self.assertEqual(result["status"],"REVIEW_ONLY")
        self.rows[-1]["distance_m"]=3.2
        altered=self.run_check()
        self.assertEqual(altered["status"],"OUTSIDE_TOLERANCE")
        self.assertEqual(altered["candidate_scale"],result["candidate_scale"])
        self.assertAlmostEqual(altered["check"]["mae_m"],.1)
        self.rows[0]["distance_m"]=3.2
        self.assertEqual(self.run_check()["status"],"INCONSISTENT_SCALE")

    def test_parts(self):
        for field in self.form["scope"]:
            with self.subTest(field=field):
                self.form["scope"][field]="wrong"
                with self.assertRaises(ValueError):
                    self.run_check()
                self.form["scope"]=scope_of(self.scene)
        for key,value in [("id","1-1"),("xy",[3,1]),("views",["A","Z"]),("views",["A","A"]),
                          ("xy",[float("nan"),1]),("xy",[99,0]),("support","interpolated"),("xy",[2,5])]:
            with self.subTest(key=key,value=value):
                self.scene,self.form=fixture()
                self.form["segments"][-1]["a"][key]=value
                with self.assertRaises(ValueError):
                    self.run_check()

    def test_intersecting_intervals(self):
        self.rows[1].update(distance_m=3.03,error_m=.035)
        report=self.run_check()
        self.assertEqual(report["status"],"OUTSIDE_TOLERANCE")
        self.assertAlmostEqual(report["candidate_scale"],3.002/1.998)
        self.assertLessEqual(report["candidate_scale"],report["fit_interval"][1])

    def test_uncertainty(self):
        self.rows[2]["error_m"]=.1
        self.assertEqual(self.run_check()["status"],"OUTSIDE_TOLERANCE")
        for invalid in (float("inf"),True,0,-1):
            self.rows[2]["error_m"]=invalid
            with self.assertRaises(ValueError):
                self.run_check()
