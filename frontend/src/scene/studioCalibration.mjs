const EPS = 1e-10;
const pointOk = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const mul = (a,b) => Array.from({length:9},(_,i) => {
  const row = Math.floor(i/3)*3, col = i%3;
  return a[row]*b[col]+a[row+1]*b[col+3]+a[row+2]*b[col+6];
});
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);

export function transformPoint(matrix, point) {
  if (!Array.isArray(matrix) || matrix.length!==9 || !matrix.every(Number.isFinite) || !pointOk(point)) return null;
  const [x,y] = point;
  const nx = matrix[0]*x+matrix[1]*y+matrix[2];
  const ny = matrix[3]*x+matrix[4]*y+matrix[5];
  const z = matrix[6]*x+matrix[7]*y+matrix[8];
  const tolerance = EPS*(Math.abs(matrix[6]*x)+Math.abs(matrix[7]*y)+Math.abs(matrix[8]));
  const result = [nx/z,ny/z];
  return Math.abs(z)>tolerance && result.every(Number.isFinite) ? result : null;
}

export function projectWorldPolygon(matrix, points) {
  if (!Array.isArray(points) || !points.every(pointOk) || !Array.isArray(matrix) || matrix.length!==9) return null;
  const signs = points.map(([x,y])=>Math.sign(matrix[6]*x+matrix[7]*y+matrix[8]));
  if (signs.some(sign=>sign!==signs[0])) return null;
  const projected = points.map(p=>transformPoint(matrix,p));
  return projected.every(Boolean) ? projected : null;
}

function normalize(points) {
  const [x,y] = points.reduce(([x,y],p)=>[x+p[0]/points.length,y+p[1]/points.length],[0,0]);
  const scale = Math.SQRT2/(points.reduce((sum,p)=>sum+distance(p,[x,y]),0)/points.length);
  if (!Number.isFinite(scale)) throw new RangeError('Các mốc trùng nhau.');
  return { points:points.map(p=>[scale*(p[0]-x),scale*(p[1]-y)]),
    direct:[scale,0,-scale*x,0,scale,-scale*y,0,0,1], inverse:[1/scale,0,x,0,1/scale,y,0,0,1] };
}

function solve(rows,rhs) {
  // Householder QR on normalized coordinates, avoiding normal equations.
  for (let col=0;col<8;col++) {
    const values=rows.slice(col).map(row=>row[col]);
    const length=Math.hypot(...values);
    if (length<EPS) throw new RangeError('Các mốc không đủ phân bố hai chiều để hiệu chuẩn.');
    values[0]+=(values[0]>=0 ? length:-length);
    const norm=Math.hypot(...values);
    const vector=values.map(value=>value/norm);
    for (let j=col;j<=8;j++) {
      const dot=vector.reduce((sum,value,i)=>sum+value*(j===8?rhs[col+i]:rows[col+i][j]),0);
      vector.forEach((value,i)=>{
        if (j===8) rhs[col+i]-=2*dot*value; else rows[col+i][j]-=2*dot*value;
      });
    }
  }
  const answer=new Array(8).fill(0);
  for (let i=7;i>=0;i--) {
    answer[i]=(rhs[i]-answer.slice(i+1).reduce((sum,x,j)=>sum+x*rows[i][i+1+j],0))/rows[i][i];
  }
  return answer;
}

function inverse(m) {
  const [a,b,c,d,e,f,g,h,i]=m;
  const inv=[e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d];
  const determinant=a*inv[0]+b*inv[3]+c*inv[6];
  if (!Number.isFinite(determinant) || Math.abs(determinant)<=EPS) throw new RangeError('Phép chiếu suy biến.');
  return inv.map(value=>value/determinant);
}

function hull(points) {
  const sorted=[...points].sort(([ax,ay],[bx,by])=>ax-bx||ay-by);
  const area=([ax,ay],[bx,by],[cx,cy])=>(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
  const chain=ordered=>ordered.reduce((stack,p)=>{
    while (stack.length>=2&&area(stack.at(-2),stack.at(-1),p)<=0) stack.pop();
    stack.push(p);
    return stack;
  },[]).slice(0,-1);
  const polygon=[...chain(sorted),...chain(sorted.reverse())];
  const doubled=polygon.reduce((sum,[x,y],j)=>{
    const [u,v]=polygon[(j+1)%polygon.length];return sum+x*v-y*u;
  },0);
  if (polygon.length<3 || Math.abs(doubled)<EPS) throw new RangeError('Vùng mốc sàn quá nhỏ.');
  return polygon.map(p=>[...p]);
}

export function fitGroundHomography(landmarks,{width,height,bounds}={}) {
  if (!Number.isFinite(width)||width<=0||!Number.isFinite(height)||height<=0) throw new RangeError('Thiếu kích thước ảnh tham chiếu.');
  if (bounds && (!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||bounds[2]<=bounds[0]||bounds[3]<=bounds[1])) {
    throw new RangeError('Giới hạn mặt bằng không hợp lệ.');
  }
  if (!Array.isArray(landmarks)||landmarks.length>100) throw new RangeError('Danh sách mốc không hợp lệ.');
  const ids=new Set(), imageIds=new Set(), worldIds=new Set();
  for (const row of landmarks) {
    if (!row || typeof row.id!=='string'||!row.id||ids.has(row.id)||
        !['construction','holdout'].includes(row.split)||!pointOk(row.image)||!pointOk(row.world)) {
      throw new RangeError('Mốc ảnh và mốc sàn phải hữu hạn, có mã riêng và đúng nhóm.');
    }
    const [u,v]=row.image, [x,y]=row.world;
    if (u<0||u>=width||v<0||v>=height) throw new RangeError('Mốc nằm ngoài ảnh tham chiếu.');
    if (bounds&&(x<bounds[0]||x>bounds[2]||y<bounds[1]||y>bounds[3])) throw new RangeError('Mốc nằm ngoài mặt bằng.');
    const imageKey=row.image.join(','),worldKey=row.world.join(',');
    if (imageIds.has(imageKey)||worldIds.has(worldKey)) throw new RangeError('Cần mốc ảnh và mốc sàn riêng cho từng cặp.');
    ids.add(row.id);imageIds.add(imageKey);worldIds.add(worldKey);
  }
  const fit=landmarks.filter(row=>row.split==='construction');
  if (fit.length<6||landmarks.length-fit.length<2) throw new RangeError('Cần ít nhất 6 mốc để tính và 2 mốc đối chiếu.');
  const image=normalize(fit.map(row=>row.image)),world=normalize(fit.map(row=>row.world));
  const rows=[],rhs=[];
  image.points.forEach(([u,v],index)=>{
    const [x,y]=world.points[index];
    rows.push([u,v,1,0,0,0,-x*u,-x*v],[0,0,0,u,v,1,-y*u,-y*v]);rhs.push(x,y);
  });
  const h=[...solve(rows,rhs),1];
  const imageToWorld=mul(mul(world.inverse,h),image.direct);
  const worldToImage=mul(mul(image.inverse,inverse(h)),world.direct);
  const coveragePolygon=hull(fit.map(row=>row.world));
  if (!projectWorldPolygon(worldToImage,coveragePolygon)) throw new RangeError('Vùng mốc đi qua đường chân trời của phép chiếu.');
  const residuals=landmarks.map(({id,split,image,world})=>{
    const projectedPixel=transformPoint(worldToImage,world),projectedWorld=transformPoint(imageToWorld,image);
    if (!projectedPixel||!projectedWorld) throw new RangeError('Không tính được sai lệch của một mốc.');
    return {id,split,imageErrorPixels:distance(image,projectedPixel),worldErrorMetres:distance(world,projectedWorld),projectedPixel};
  });
  return {method:'GROUND_HOMOGRAPHY',imageToWorld,worldToImage,coveragePolygon,residuals};
}
