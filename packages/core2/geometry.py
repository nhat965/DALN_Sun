"""Chiếu tia từ ảnh đã chỉnh méo. Tọa độ camera và sàn cùng hệ, cùng đơn vị mét."""
from dataclasses import dataclass
from math import isfinite, sqrt


@dataclass(frozen=True, slots=True)
class Covariance:
    """Ba phần tử độc lập của ma trận đối xứng xác định dương 2×2."""
    xx: float
    xy: float
    yy: float

    def __post_init__(self):
        if (not all(map(isfinite, (self.xx, self.xy, self.yy, self.det)))
                or self.xx <= 0 or self.yy <= 0 or self.det <= 0):
            raise ValueError("Hiệp phương sai không xác định dương")

    @property
    def det(self):
        return self.xx * self.yy - self.xy * self.xy

    @property
    def trace(self):
        return self.xx + self.yy

    def __add__(self, other):
        return Covariance(self.xx + other.xx, self.xy + other.xy, self.yy + other.yy)

    def times(self, k):
        return Covariance(k * self.xx, k * self.xy, k * self.yy)

    def inverse(self):
        return Covariance(self.yy / self.det, -self.xy / self.det, self.xx / self.det)

    def apply(self, x, y):
        return self.xx * x + self.xy * y, self.xy * x + self.yy * y

    def distance2(self, x, y):
        return (self.yy * x*x + self.xx * y*y - 2*self.xy*x*y) / self.det

    def propagate(self, jac):
        """J C Jᵀ cho Jacobian 2×2 theo hàng."""
        (a, b), (c, d) = jac
        p, q = self.apply(a, b)
        r, s = self.apply(c, d)
        return Covariance(a*p + b*q, c*p + d*q, c*r + d*s)

    def radius(self, level=1.0):
        """Bán trục lớn, không hàm ý xác suất khi chưa kiểm tra phân bố phần dư."""
        return level * sqrt(0.5 * (self.trace + sqrt((self.xx-self.yy)**2 + 4*self.xy**2)))


def isotropic(std):
    if not isfinite(std) or std <= 0:
        raise ValueError("Độ lệch chuẩn phải dương")
    return Covariance(std**2, 0.0, std**2)


@dataclass(frozen=True, slots=True)
class PlaneCamera:
    """Ma trận R biến tia từ hệ camera sang hệ thế giới. Tâm C trong hệ thế giới."""
    center: tuple[float, float, float]
    rotation: tuple[float, ...]
    intrinsics: tuple[float, float, float, float]

    def __post_init__(self):
        if (len(self.rotation) != 9 or len(self.center) != 3 or len(self.intrinsics) != 4
                or not all(map(isfinite, (*self.rotation, *self.center, *self.intrinsics)))
                or min(self.intrinsics[:2]) <= 0):
            raise ValueError("Thiếu tham số camera hoặc độ dài tiêu cự không hợp lệ")
        r = self.rotation
        a, b, c, d, e, f, g, h, i = r
        det = a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g)
        if abs(det-1) > 1e-6 or any(
                abs(sum(r[3*j+k]*r[3*l+k] for k in range(3)) - int(j == l)) > 1e-6
                for j in range(3) for l in range(j, 3)):
            raise ValueError("Phép quay sai hoặc có phản xạ")

    def intersect(self, u, v, height=0.0):
        """Trả (XY, dXY/dUV). Từ chối tia ngang hoặc hướng ra phía sau."""
        if not all(map(isfinite, (u, v, height))):
            raise ValueError("Tọa độ không hữu hạn")
        fx, fy, cx, cy = self.intrinsics
        p, q = (u-cx)/fx, (v-cy)/fy
        a, b, c, d, e, f, g, h, i = self.rotation
        x, y, z = a*p+b*q+c, d*p+e*q+f, g*p+h*q+i
        if abs(z) <= 1e-12 * sqrt(p*p + q*q + 1):
            return None
        k = (height - self.center[2]) / z
        if k <= 0:
            return None
        return ((self.center[0]+k*x, self.center[1]+k*y),
                ((k*(a-g*x/z)/fx, k*(b-h*x/z)/fy),
                 (k*(d-g*y/z)/fx, k*(e-h*y/z)/fy)))

    def pixel(self, x, y, height=0.0):
        if not all(map(isfinite, (x, y, height))):
            raise ValueError("Tọa độ không hữu hạn")
        dx, dy, dz = x-self.center[0], y-self.center[1], height-self.center[2]
        a, b, c, d, e, f, g, h, i = self.rotation
        z = c*dx + f*dy + i*dz
        if z <= 0:
            return None
        fx, fy, cx, cy = self.intrinsics
        return cx + fx*(a*dx+d*dy+g*dz)/z, cy + fy*(b*dx+e*dy+h*dz)/z
