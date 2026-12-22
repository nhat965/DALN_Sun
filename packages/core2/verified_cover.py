"""K19R. Chỉ giữ thay đổi bắt buộc ở hai lời giải, với cổng gốc đã khóa."""
from dataclasses import asdict

from . import path_consensus as base, lifted, handover, edits


def loss_without(n,scores,old,chosen,edge):
    """Hiệu tối ưu nếu cấm một cạnh mới. Bỏ thưởng phụ dành cho cạnh gốc."""
    if edge not in chosen-old:
        raise ValueError("Chỉ kiểm cạnh mới")
    alternatives = scores.copy()
    del alternatives[edge]
    other = base.solve(n,alternatives,old)
    loss = sum(scores[e] for e in chosen)-sum(scores[e] for e in other)
    if loss<0:
        raise ArithmeticError("Lời giải chưa tối ưu")
    return loss


def accept(blocks,old,links,hz,cfg):
    if type(cfg) is not lifted.Config or cfg!=lifted.Config():
        raise ValueError("Sai cổng K19R")
    n = len(blocks)
    evidence = {e:v.reward("witness",hz,cfg) for e,v in links.items()}
    motion = {e:v.reward("motion",hz,cfg) for e,v in links.items()}
    primary,secondary = (base.solve(n,s,old) for s in (evidence,motion))
    candidate,plans = base.verify(blocks,old,links,primary,secondary,evidence,motion,hz,cfg)
    # Chặn cả thành phần nếu một trong hai hàm mục tiêu có phương án đồng điểm.
    for p in plans:
        if p["rejected"]:
            continue
        p["loss"] = [dict(edge=e,primary=loss_without(n,evidence,old,primary,e),
                         secondary=loss_without(n,motion,old,secondary,e)) for e in p["add"]]
        if any(min(item["primary"],item["secondary"])<=0 for item in p["loss"]):
            p["rejected"] = "ambiguous"
    while True:
        final = old.copy()
        for p in plans:
            if not p["rejected"]:
                final.difference_update(p["drop"])
                final.update(p["add"])
        weak = base.unsupported(blocks,final,old,links,hz,cfg)
        if not weak:
            break
        changed = False
        for p in plans:
            if not p["rejected"] and weak.intersection(p["add"]):
                p["rejected"] = "chainAfterTie"
                changed = True
        if not changed:
            raise ArithmeticError("Không thể thu hồi cầu yếu")
    base.validate(final,n)
    if not final-old<=candidate-old or len(final)<len(old) or not old-final<=old-candidate:
        raise ValueError("Phát sinh sửa mới khi bỏ hòa")
    # Liệt kê mọi quyết định chỉ có ở phương án động học, kể cả cắt cạnh cũ.
    extra = [dict(edge=e,operation="remove" if e in old else "add",rejected="motionOnly")
             for e in sorted((secondary^old)-(primary^old))]
    trace = dict(old=sorted(old),first=sorted(primary),second=sorted(secondary),previous=sorted(candidate),
                 final=sorted(final),plans=plans,exclusive=extra,solver=asdict(cfg))
    return final,trace


def refine(rows,starts,hz,*,cfg=lifted.Config()):
    if type(cfg) is not lifted.Config or cfg!=lifted.Config():
        raise ValueError("Không cho thay đổi cổng K19R")
    blocks = handover.parts(rows,starts,hz,"witness")
    old = handover.old_edges(blocks)
    links = base.graph(blocks,hz,cfg)
    final,trace = accept(blocks,old,links,hz,cfg)
    revised = base.materialize(rows,blocks,final,old)
    changes = edits.delta(rows,revised,hz,cfg)
    for key,expected in (("added",final-old),("removed",old-final)):
        actual = {(e["left"],e["i"],e["right"],e["j"]) for e in changes[key]}
        positions = {(blocks[a].last,blocks[a].points[-1].slot,blocks[b].first,blocks[b].points[0].slot)
                     for a,b in expected}
        if actual!=positions:
            raise ValueError("Sai cạnh sau đồng thuận")
    return revised,changes,trace
