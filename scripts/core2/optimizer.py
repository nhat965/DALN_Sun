"""Cố định một luồng HiGHS cho mọi bộ giải LP và MILP của oracle."""
from contextlib import contextmanager
import warnings

from scipy.optimize import OptimizeWarning, linprog, milp


@contextmanager
def forwarded():
    # SciPy chuyển tùy chọn threads tới HiGHS nhưng không liệt kê trong API công khai.
    with warnings.catch_warnings():
        for category in (OptimizeWarning, RuntimeWarning):
            warnings.filterwarnings("ignore", message=r"Unrecognized options detected: .*threads.*", category=category)
        yield


def require(result):
    if not result.success or result.status != 0 or result.x is None:
        raise ArithmeticError("HiGHS chưa chứng minh tối ưu: "+str(result.message))
    return result


def linear(cost, matrix, limits, seconds=120):
    with forwarded():
        return require(linprog(cost, A_ub=matrix, b_ub=limits, method="highs-ds",
                               options={"threads": 1, "time_limit": seconds}))


def integral(cost, bounds, constraints):
    with forwarded():
        return require(milp(cost, integrality=1, bounds=bounds, constraints=constraints,
                            options={"threads": 1, "mip_rel_gap": 0., "node_limit": 5000}))
