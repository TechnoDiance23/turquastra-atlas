/*!
 * SPDX-FileCopyrightText: 2016 Mapbox
 * SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
 * SPDX-License-Identifier: ISC
 *
 * @license ISC
 * TypeScript port of earcut (https://github.com/mapbox/earcut), Copyright (c) 2016, Mapbox.
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose
 * with or without fee is hereby granted, provided that the above copyright notice
 * and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
 * FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
 * TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
 * THIS SOFTWARE.
 */

// Polygon triangulation by ear clipping, for drawing the map on the GPU. This is a TypeScript port of Mapbox's earcut
// (version 2.2.4 structure), used under the ISC licence above (also in LICENSES/ISC.txt): the outer ring and holes
// become one doubly linked list, holes are bridged into the outer ring, and ears are cut off, using a z-order curve to
// find nearby points quickly on large rings. The Rust port in crates/atlas-mesh/src/earcut.rs gives identical output.
// The licence block above is a preserved (/*! ... @license */) comment so that tsc and esbuild keep it in built output.
//
// earcut(data, holeIndices, dim=2) → flat array of vertex indices (three per triangle).

interface EarNode {
 i:number;x:number;y:number;prev:EarNode;next:EarNode;z:number;prevZ:EarNode|null;nextZ:EarNode|null;steiner:boolean;
}
class Node implements EarNode {
 i:number;x:number;y:number;
 prev:Node=this;next:Node=this;z=0;prevZ:Node|null=null;nextZ:Node|null=null;steiner=false;
 constructor(i:number,x:number,y:number){this.i=i;this.x=x;this.y=y;}
}

export function earcut(data:number[],holeIndices:number[]|null=null,dim=2):number[]{
 const hasHoles=Boolean(holeIndices?.length),outerLen=hasHoles&&holeIndices?holeIndices[0]*dim:data.length;
 let outer=linkedList(data,0,outerLen,dim,true);const triangles:number[]=[];
 if(!outer||outer.next===outer.prev)return triangles;
 let minX,minY,invSize=0;
 if(hasHoles&&holeIndices)outer=eliminateHoles(data,holeIndices,outer,dim);
 // Large rings use the z-order hash to find ear candidates; small ones do not need it.
 if(data.length>80*dim){
  let maxX,maxY;minX=maxX=data[0];minY=maxY=data[1];
  for(let i=dim;i<outerLen;i+=dim){const x=data[i],y=data[i+1];if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y;}
  invSize=Math.max(maxX-minX,maxY-minY);invSize=invSize!==0?32767/invSize:0;
 }
 earcutLinked(outer,triangles,dim,minX,minY,invSize,0);
 return triangles;
}
function linkedList(data:number[],start:number,end:number,dim:number,clockwise:boolean):Node|null{
 let last:Node|null=null;
 if(clockwise===(signedArea(data,start,end,dim)>0)){for(let i=start;i<end;i+=dim)last=insertNode(i,data[i],data[i+1],last);}
 else{for(let i=end-dim;i>=start;i-=dim)last=insertNode(i,data[i],data[i+1],last);}
 if(last&&equals(last,last.next)){removeNode(last);last=last.next;}
 return last;
}
function filterPoints(start:Node,end?:Node|null):Node;
function filterPoints(start:null,end?:Node|null):null;
function filterPoints(start:Node|null,end:Node|null=start):Node|null{
 if(!start)return start;if(!end)end=start;
 let p=start,again;
 do{
  again=false;
  if(!p.steiner&&(equals(p,p.next)||area(p.prev,p,p.next)===0)){removeNode(p);p=end=p.prev;if(p===p.next)break;again=true;}
  else p=p.next;
 }while(again||p!==end);
 return end;
}
function earcutLinked(ear:Node|null,triangles:number[],dim:number,minX:number|undefined,minY:number|undefined,invSize:number,pass:number):void{
 if(!ear)return;
 if(!pass&&invSize&&minX!==undefined&&minY!==undefined)indexCurve(ear,minX,minY,invSize);
 let stop=ear,prev,next;
 while(ear.prev!==ear.next){
  prev=ear.prev;next=ear.next;
  if(invSize&&minX!==undefined&&minY!==undefined?isEarHashed(ear,minX,minY,invSize):isEar(ear)){
   triangles.push(prev.i/dim|0,ear.i/dim|0,next.i/dim|0);
   removeNode(ear);ear=next.next;stop=next.next;continue;
  }
  ear=next;
  if(ear===stop){
   if(!pass)earcutLinked(filterPoints(ear),triangles,dim,minX,minY,invSize,1);
   else if(pass===1){ear=cureLocalIntersections(filterPoints(ear),triangles,dim);earcutLinked(ear,triangles,dim,minX,minY,invSize,2);}
   else if(pass===2)splitEarcut(ear,triangles,dim,minX,minY,invSize);
   break;
  }
 }
}
function isEar(ear:Node):boolean{
 const a=ear.prev,b=ear,c=ear.next;
 if(area(a,b,c)>=0)return false;
 const ax=a.x,bx=b.x,cx=c.x,ay=a.y,by=b.y,cy=c.y;
 const x0=ax<bx?(ax<cx?ax:cx):(bx<cx?bx:cx),y0=ay<by?(ay<cy?ay:cy):(by<cy?by:cy),x1=ax>bx?(ax>cx?ax:cx):(bx>cx?bx:cx),y1=ay>by?(ay>cy?ay:cy):(by>cy?by:cy);
 let p=c.next;
 while(p!==a){
  if(p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1&&pointInTriangle(ax,ay,bx,by,cx,cy,p.x,p.y)&&area(p.prev,p,p.next)>=0)return false;
  p=p.next;
 }
 return true;
}
function isEarHashed(ear:Node,minX:number,minY:number,invSize:number):boolean{
 const a=ear.prev,b=ear,c=ear.next;
 if(area(a,b,c)>=0)return false;
 const ax=a.x,bx=b.x,cx=c.x,ay=a.y,by=b.y,cy=c.y;
 const x0=ax<bx?(ax<cx?ax:cx):(bx<cx?bx:cx),y0=ay<by?(ay<cy?ay:cy):(by<cy?by:cy),x1=ax>bx?(ax>cx?ax:cx):(bx>cx?bx:cx),y1=ay>by?(ay>cy?ay:cy):(by>cy?by:cy);
 const minZ=zOrder(x0,y0,minX,minY,invSize),maxZ=zOrder(x1,y1,minX,minY,invSize);
 let p=ear.prevZ,n=ear.nextZ;
 while(p&&p.z>=minZ&&n&&n.z<=maxZ){
  if(p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1&&p!==a&&p!==c&&pointInTriangle(ax,ay,bx,by,cx,cy,p.x,p.y)&&area(p.prev,p,p.next)>=0)return false;
  p=p.prevZ;
  if(n.x>=x0&&n.x<=x1&&n.y>=y0&&n.y<=y1&&n!==a&&n!==c&&pointInTriangle(ax,ay,bx,by,cx,cy,n.x,n.y)&&area(n.prev,n,n.next)>=0)return false;
  n=n.nextZ;
 }
 while(p&&p.z>=minZ){
  if(p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1&&p!==a&&p!==c&&pointInTriangle(ax,ay,bx,by,cx,cy,p.x,p.y)&&area(p.prev,p,p.next)>=0)return false;
  p=p.prevZ;
 }
 while(n&&n.z<=maxZ){
  if(n.x>=x0&&n.x<=x1&&n.y>=y0&&n.y<=y1&&n!==a&&n!==c&&pointInTriangle(ax,ay,bx,by,cx,cy,n.x,n.y)&&area(n.prev,n,n.next)>=0)return false;
  n=n.nextZ;
 }
 return true;
}
function cureLocalIntersections(start:Node,triangles:number[],dim:number):Node|null{
 let p=start;
 do{
  const a=p.prev,b=p.next.next;
  if(!equals(a,b)&&intersects(a,p,p.next,b)&&locallyInside(a,b)&&locallyInside(b,a)){
   triangles.push(a.i/dim|0,p.i/dim|0,b.i/dim|0);
   removeNode(p);removeNode(p.next);p=start=b;
  }
  p=p.next;
 }while(p!==start);
 return filterPoints(p);
}
function splitEarcut(start:Node,triangles:number[],dim:number,minX:number|undefined,minY:number|undefined,invSize:number):void{
 let a=start;
 do{
  let b=a.next.next;
  while(b!==a.prev){
   if(a.i!==b.i&&isValidDiagonal(a,b)){
    let c=splitPolygon(a,b);
    a=filterPoints(a,a.next);c=filterPoints(c,c.next);
    earcutLinked(a,triangles,dim,minX,minY,invSize,0);
    earcutLinked(c,triangles,dim,minX,minY,invSize,0);
    return;
   }
   b=b.next;
  }
  a=a.next;
 }while(a!==start);
}
function eliminateHoles(data:number[],holeIndices:number[],outer:Node,dim:number):Node{
 const queue:Node[]=[];
 for(let i=0,len=holeIndices.length;i<len;i++){
  const start=holeIndices[i]*dim,end=i<len-1?holeIndices[i+1]*dim:data.length,list=linkedList(data,start,end,dim,false);
  if(!list)throw new TypeError('Polygon hole has no vertices');
  if(list===list.next)list.steiner=true;
  queue.push(getLeftmost(list));
 }
 queue.sort((a,b)=>a.x-b.x);
 for(let i=0;i<queue.length;i++)outer=eliminateHole(queue[i],outer);
 return outer;
}
function eliminateHole(hole:Node,outer:Node):Node{
 const bridge=findHoleBridge(hole,outer);
 if(!bridge)return outer;
 const bridgeReverse=splitPolygon(bridge,hole);
 filterPoints(bridgeReverse,bridgeReverse.next);
 return filterPoints(bridge,bridge.next);
}
function findHoleBridge(hole:Node,outer:Node):Node|null{
 let p=outer;const hx=hole.x,hy=hole.y;let qx=-Infinity,m:Node|null=null;
 do{
  if(hy<=p.y&&hy>=p.next.y&&p.next.y!==p.y){
   const x=p.x+(hy-p.y)*(p.next.x-p.x)/(p.next.y-p.y);
   if(x<=hx&&x>qx){qx=x;m=p.x<p.next.x?p:p.next;if(x===hx)return m;}
  }
  p=p.next;
 }while(p!==outer);
 if(!m)return null;
 const stop=m,mx=m.x,my=m.y;let tanMin=Infinity;p=m;
 do{
  if(hx>=p.x&&p.x>=mx&&hx!==p.x&&pointInTriangle(hy<my?hx:qx,hy,mx,my,hy<my?qx:hx,hy,p.x,p.y)){
   const tan=Math.abs(hy-p.y)/(hx-p.x);
   if(locallyInside(p,hole)&&(tan<tanMin||(tan===tanMin&&(p.x>m.x||(p.x===m.x&&sectorContainsSector(m,p)))))){m=p;tanMin=tan;}
  }
  p=p.next;
 }while(p!==stop);
 return m;
}
function sectorContainsSector(m:Node,p:Node):boolean{return area(m.prev,m,p.prev)<0&&area(p.next,m,m.next)<0;}
function indexCurve(start:Node,minX:number,minY:number,invSize:number):void{
 let p=start;
 do{if(p.z===0)p.z=zOrder(p.x,p.y,minX,minY,invSize);p.prevZ=p.prev;p.nextZ=p.next;p=p.next;}while(p!==start);
 if(p.prevZ){p.prevZ.nextZ=null;p.prevZ.prevZ=null;}
 sortLinked(p);
}
// Merge sort of the z-ordered list.
function sortLinked(list:Node|null):Node|null{
 let numMerges:number,inSize=1;
 do{
  let p:Node|null=list,e:Node|null,tail:Node|null=null;list=null;numMerges=0;
  while(p){
   numMerges++;let q:Node|null=p,pSize=0;
   for(let i=0;i<inSize;i++){pSize++;q=q.nextZ;if(!q)break;}
   let qSize=inSize;
   while(pSize>0||(qSize>0&&q)){
    if(pSize!==0&&(qSize===0||!q||(p!==null&&p.z<=q.z))){e=p;if(p)p=p.nextZ;pSize--;}
    else{e=q;if(q)q=q.nextZ;qSize--;}
    if(tail)tail.nextZ=e;else list=e;
    if(e){e.prevZ=tail;tail=e;}
   }
   p=q;
  }
  if(tail)tail.nextZ=null;inSize*=2;
 }while(numMerges>1);
 return list;
}
function zOrder(x:number,y:number,minX:number,minY:number,invSize:number):number{
 x=(x-minX)*invSize|0;y=(y-minY)*invSize|0;
 x=(x|(x<<8))&0x00FF00FF;x=(x|(x<<4))&0x0F0F0F0F;x=(x|(x<<2))&0x33333333;x=(x|(x<<1))&0x55555555;
 y=(y|(y<<8))&0x00FF00FF;y=(y|(y<<4))&0x0F0F0F0F;y=(y|(y<<2))&0x33333333;y=(y|(y<<1))&0x55555555;
 return x|(y<<1);
}
function getLeftmost(start:Node):Node{let p=start,leftmost=start;do{if(p.x<leftmost.x||(p.x===leftmost.x&&p.y<leftmost.y))leftmost=p;p=p.next;}while(p!==start);return leftmost;}
function pointInTriangle(ax:number,ay:number,bx:number,by:number,cx:number,cy:number,px:number,py:number):boolean{
 return (cx-px)*(ay-py)>=(ax-px)*(cy-py)&&(ax-px)*(by-py)>=(bx-px)*(ay-py)&&(bx-px)*(cy-py)>=(cx-px)*(by-py);
}
function isValidDiagonal(a:Node,b:Node):boolean|number{
 return a.next.i!==b.i&&a.prev.i!==b.i&&!intersectsPolygon(a,b)&&
  (locallyInside(a,b)&&locallyInside(b,a)&&middleInside(a,b)&&(area(a.prev,a,b.prev)||area(a,b.prev,b))||
   equals(a,b)&&area(a.prev,a,a.next)>0&&area(b.prev,b,b.next)>0);
}
function area(p:Node,q:Node,r:Node):number{return (q.y-p.y)*(r.x-q.x)-(q.x-p.x)*(r.y-q.y);}
function equals(p1:Node,p2:Node):boolean{return p1.x===p2.x&&p1.y===p2.y;}
function intersects(p1:Node,q1:Node,p2:Node,q2:Node):boolean{
 const o1=sign(area(p1,q1,p2)),o2=sign(area(p1,q1,q2)),o3=sign(area(p2,q2,p1)),o4=sign(area(p2,q2,q1));
 if(o1!==o2&&o3!==o4)return true;
 if(o1===0&&onSegment(p1,p2,q1))return true;
 if(o2===0&&onSegment(p1,q2,q1))return true;
 if(o3===0&&onSegment(p2,p1,q2))return true;
 if(o4===0&&onSegment(p2,q1,q2))return true;
 return false;
}
function onSegment(p:Node,q:Node,r:Node):boolean{return q.x<=Math.max(p.x,r.x)&&q.x>=Math.min(p.x,r.x)&&q.y<=Math.max(p.y,r.y)&&q.y>=Math.min(p.y,r.y);}
function sign(n:number):number{return n>0?1:n<0?-1:0;}
function intersectsPolygon(a:Node,b:Node):boolean{
 let p=a;
 do{
  if(p.i!==a.i&&p.next.i!==a.i&&p.i!==b.i&&p.next.i!==b.i&&intersects(p,p.next,a,b))return true;
  p=p.next;
 }while(p!==a);
 return false;
}
function locallyInside(a:Node,b:Node):boolean{return area(a.prev,a,a.next)<0?area(a,b,a.next)>=0&&area(a,a.prev,b)>=0:area(a,b,a.prev)<0||area(a,a.next,b)<0;}
function middleInside(a:Node,b:Node):boolean{
 let p=a,inside=false;const px=(a.x+b.x)/2,py=(a.y+b.y)/2;
 do{
  if(((p.y>py)!==(p.next.y>py))&&p.next.y!==p.y&&(px<(p.next.x-p.x)*(py-p.y)/(p.next.y-p.y)+p.x))inside=!inside;
  p=p.next;
 }while(p!==a);
 return inside;
}
function splitPolygon(a:Node,b:Node):Node{
 const a2=createNode(a.i,a.x,a.y),b2=createNode(b.i,b.x,b.y),an=a.next,bp=b.prev;
 a.next=b;b.prev=a;a2.next=an;an.prev=a2;b2.next=a2;a2.prev=b2;bp.next=b2;b2.prev=bp;
 return b2;
}
function insertNode(i:number,x:number,y:number,last:Node|null):Node{
 const p=createNode(i,x,y);
 if(!last){p.prev=p;p.next=p;}
 else{p.next=last.next;p.prev=last;last.next.prev=p;last.next=p;}
 return p;
}
function removeNode(p:Node):void{
 p.next.prev=p.prev;p.prev.next=p.next;
 if(p.prevZ)p.prevZ.nextZ=p.nextZ;
 if(p.nextZ)p.nextZ.prevZ=p.prevZ;
}
function createNode(i:number,x:number,y:number):Node{return new Node(i,x,y);}
function signedArea(data:number[],start:number,end:number,dim:number):number{
 let sum=0;
 for(let i=start,j=end-dim;i<end;i+=dim){sum+=(data[j]-data[i])*(data[i+1]+data[j+1]);j=i;}
 return sum;
}
// How much of the polygon's area the triangles cover; 0 is perfect. Used by the tests.
export function deviation(data:number[],holeIndices:number[]|null,dim:number,triangles:number[]):number{
 const hasHoles=Boolean(holeIndices?.length),outerLen=hasHoles&&holeIndices?holeIndices[0]*dim:data.length;
 let polygonArea=Math.abs(signedArea(data,0,outerLen,dim));
 if(hasHoles&&holeIndices)for(let i=0,len=holeIndices.length;i<len;i++){const start=holeIndices[i]*dim,end=i<len-1?holeIndices[i+1]*dim:data.length;polygonArea-=Math.abs(signedArea(data,start,end,dim));}
 let trianglesArea=0;
 for(let i=0;i<triangles.length;i+=3){
  const a=triangles[i]*dim,b=triangles[i+1]*dim,c=triangles[i+2]*dim;
  trianglesArea+=Math.abs((data[a]-data[c])*(data[b+1]-data[a+1])-(data[a]-data[b])*(data[c+1]-data[a+1]));
 }
 return polygonArea===0&&trianglesArea===0?0:Math.abs((trianglesArea-polygonArea)/polygonArea);
}
