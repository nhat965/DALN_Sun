"""Khối bao thẳng đứng qua các mặt phẳng biên ảnh, dùng mét trong một hệ đã hiệu chuẩn."""
import numpy as np


def projection(view):
    """Ma trận P cho [x,y,z,1] tính từ gốc của View, theo mét."""
    # Từ K và phép đổi thế giới → camera của CameraGeometry, bỏ tịnh tiến theo mm.
    m = view.geo._intrinsic @ view.geo._world_to_camera
    p = np.column_stack((m, -m @ view.center))
    if p.shape != (3,4) or not np.isfinite(p).all() or np.linalg.matrix_rank(m) != 3:
        raise ValueError("Phép chiếu không hợp lệ")
    return p


def sides(p, boxes, *, shape):
    """Từng hàng A·[x,y,h,r]=b là tiếp xúc với một mặt phẳng biên.
    h và r là tham số phụ của khối bao. Cạnh bị cắt phải được loại riêng.
    """
    boxes = np.asarray(boxes, dtype=float)
    p = np.asarray(p, dtype=float)
    if (p.shape != (3,4) or boxes.ndim != 2 or boxes.shape[1] != 4
            or not np.isfinite(p).all() or not np.isfinite(boxes).all()
            or np.any(boxes[:,:2]>=boxes[:,2:])):
        raise ValueError("Sai phép chiếu hoặc hộp")
    if shape not in ("square","circle"):
        raise ValueError("Sai loại khối bao")
    # Hướng pháp tuyến ra ngoài. Nửa không gian trong thỏa n·X + t <= 0.
    planes = (p[[0,1,0,1]] - boxes[:,:,None]*p[2]) * np.array([-1.,-1.,1.,1.])[:,None]
    norms = np.linalg.norm(planes[:,:,:3],axis=-1,keepdims=True)
    if np.any(norms<=0):
        raise ValueError("Tia biên suy biến")
    planes /= norms
    nx,ny,nz,t = planes.transpose(2,0,1)
    width = np.abs(nx)+np.abs(ny) if shape=="square" else np.hypot(nx,ny)
    return np.stack((nx,ny,np.maximum(nz,0.),width),axis=-1), -t


def fit(a,b,*,radius=None):
    """Bình phương tối thiểu theo lô. trả về cả cờ đủ hạng và phần dư mét."""
    if radius is not None and (not np.isfinite(radius) or radius <= 0):
        raise ValueError("Bán kính sai")
    if radius is None:
        matrix, value = a,b
    else:
        matrix, value = a[:,:,:3],b-radius*a[:,:,3]
    u,s,vh = np.linalg.svd(matrix,full_matrices=False)
    valid = (s[:,-1] > s[:,0]*max(matrix.shape[1:])*np.finfo(float).eps)
    if matrix.shape[1]<matrix.shape[2]:
        valid[:] = False
    weights = np.einsum("nij,ni->nj",u,value)/np.where(s>0,s,1.)
    solution = np.einsum("nji,nj->ni",vh,weights)
    if radius is not None:
        solution = np.column_stack((solution,np.full(len(a),radius)))
    residual = np.einsum("nij,nj->ni",a,solution)-b
    return solution,valid,np.sqrt(np.mean(residual**2,axis=1))
