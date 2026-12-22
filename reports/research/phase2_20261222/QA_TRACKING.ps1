$env:OMP_NUM_THREADS='1'; $env:OPENBLAS_NUM_THREADS='1'; $env:CUDA_VISIBLE_DEVICES='-1'; $env:SMARTSTORE_MMPTRACK_ROOT=(Resolve-Path '../MMPTRACK').Path
@'
import sys, unittest
from pathlib import Path
sys.path[:0] = [str(Path(p).resolve()) for p in ('.tools/ss-cu121','.tools/ss-box-test','tests')]
prefixes = ('test_phase2_','test_multiview_','test_graph52','test_g04_','test_iga_','test_ime_',
            'test_pathcover','test_identity_','test_icnext_','test_omni51','test_core50')
files = sorted(p.stem for p in Path('tests').glob('test_*.py') if p.stem.startswith(prefixes))
more = ['tests.python.test_retail640_support','tests.python.test_retail640_residual',
        'tests.python.test_mmptrack_world_evaluation','tests.python.test_mmptrack_c25_geometry',
        'tests.python.test_market_neural','scripts.simulation.test_market_fusion',
        'tests.python.test_market_ai_score','tests.python.test_market_occlusion','tests.python.test_market_trial']
unittest.main(module=None,argv=['tests',*files,*more])
'@ | & .\.tools\python-embed\python.exe -X utf8 -B -
