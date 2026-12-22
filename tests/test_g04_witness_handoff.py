"""S08 · Trường hợp synthetic và nguyên tắc từ chối khi thiếu bằng chứng."""
from copy import deepcopy
from unittest import TestCase
from packages.identity import witness_handoff as model


def sample():
    frames, local = [], {1:[],2:[],3:[]}
    for t in range(8):
        group = []
        for c in local:
            k = "new" if c == 1 and t >= 4 else "old"
            local[c].append([[k,10,10,40,120,.9]])
            group.append([c,k])
        frames.append([dict(id="P",sources=group,x=1.,y=2.)])
    return frames, local


class Witness(TestCase):
    def test_two_independent_peers_and_off(self):
        frames, local = sample()
        original = deepcopy(frames)
        self.assertIs(model.repair(frames,local,15)[0],frames)
        self.assertFalse(model.repair(frames,local,15,mode="subset")[1])
        result, log = model.repair(frames,local,15,mode="witness")
        self.assertEqual(len(log),1)
        self.assertEqual(log[0]["support"],2)
        self.assertEqual(result,[original[0]]*8)
        self.assertEqual(frames,original)

    def test_reject_gap_motion_rival_returned_key_and_missing_peer(self):
        for defect in ("gap","motion","rival","return","one"):
            frames, local = sample()
            if defect == "gap":
                frames[2] = []
            elif defect == "motion":
                frames[5][0]["x"] = 4.
            elif defect == "rival":
                local[1][4].append(["rival",10,10,40,120,.85])
            elif defect == "return":
                local[1][7].append(["old",80,10,110,120,.85])
            else:
                frames[6][0]["sources"].pop()
            self.assertEqual(model.repair(frames,local,15,mode="witness"),(frames,[]))

    def test_paired_inputs_must_exclude_only_runtime(self):
        from scripts.g04_witness_sweep import verify_pairs
        arms = {name:dict(repairSeconds=1.,idsSHA256="a") for name in ("off","subset")}
        prior = {"test":dict(natural={},trials=[dict(t=4,cameras=[1],arms=arms)])}
        after = deepcopy(prior)
        case = after["test"]["trials"][0]
        case["arms"]["off"]["repairSeconds"] = 2.
        verify_pairs(prior, after)
        case["arms"]["subset"]["idsSHA256"] = "b"
        with self.assertRaises(ValueError):
            verify_pairs(prior, after)
        case["t"] = 3
        with self.assertRaisesRegex(ValueError,"Lệch"):
            verify_pairs(prior, after)

    def test_refuse_cross_camera_or_bad_inputs(self):
        frames, local = sample()
        for t in range(4,8):
            local[2][t][0][0] = "other"
            frames[t][0]["sources"][1][1] = "other"
        self.assertFalse(model.repair(frames,local,15,mode="witness")[1])
        local[1][4].append(local[1][4][0])
        with self.assertRaises(ValueError):
            model.repair(frames,local,15,mode="witness")
