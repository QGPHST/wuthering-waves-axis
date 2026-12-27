// Standalone installer sprite proposals. Run node draw-v2.cjs. All writes stay in this folder.
const fs=require('fs'),z=require('zlib')
const u32=v=>{let b=Buffer.alloc(4);b.writeUInt32BE(v>>>0);return b}
function chunk(name,data){
 const raw=Buffer.concat([Buffer.from(name),data]);let c=-1
 for(let a of raw){c^=a;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}
 return Buffer.concat([u32(data.length),raw,u32(~c)])
}
let W,H,pix
function init(w,h){W=w;H=h;pix=new Uint32Array(w*h)}
function save(name,k=1){
 let w=W*k,h=H*k,b=Buffer.alloc((w*4+1)*h)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)b.writeUInt32BE(pix[Math.floor(y/k)*W+Math.floor(x/k)],(w*4+1)*y+1+x*4)
 fs.writeFileSync(require('node:path').join(__dirname,name+'-v2.png'),Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,6,0,0,0])])),chunk('IDAT',z.deflateSync(b,{level:9})),chunk('IEND',Buffer.alloc(0))]))
}
const col=c=>typeof c==='number'?c:(parseInt(c,16)*256+255)>>>0
function dot(c,x,y){x=Math.round(x);y=Math.round(y);if(x>=0&&x<W&&y>=0&&y<H)pix[y*W+x]=col(c)}
function r(c,x,y,w=1,h=1){for(let j=0;j<h;j++)for(let i=0;i<w;i++)dot(c,x+i,y+j)}
function line(c,...a){for(let j=2;j<a.length;j+=2){
 let [x,y,X,Y]=a.slice(j-2,j+2),n=Math.max(1,Math.abs(X-x),Math.abs(Y-y))
 for(let t=0;t<=n;t++)dot(c,x+(X-x)*t/n,y+(Y-y)*t/n)
}}
function e(c,x,y,a,b=a){for(let j=-b;j<=b;j++){let d=Math.round(a*Math.sqrt(1-(j/b)**2));r(c,x-d,y+j,d*2+1)}}
function p(c,...a){
 let ys=a.filter((v,i)=>i%2)
 for(let y=Math.min(...ys);y<=Math.max(...ys);y++){
  let xs=[]
  for(let i=0;i<a.length;i+=2){let j=(i+2)%a.length,x=a[i],Y=a[j+1],dy=Y-a[i+1]
   if((a[i+1]<=y&&Y>y)||(Y<=y&&a[i+1]>y))xs.push(x+(a[j]-x)*(y-a[i+1])/dy)}
  xs.sort((a,b)=>a-b);for(let i=0;i<xs.length;i+=2)for(let x=Math.ceil(xs[i]);x<=xs[i+1];x++)dot(c,x,y)
 }
 line(c,...a,a[0],a[1])
}
function edge(c){let src=pix.slice();for(let i=0;i<src.length;i++)if(!src[i]&&[1,-1,W,-W].some(o=>src[i+o]))pix[i]=col(c)}
const K='141630',D='283256',G='f3bd63',L='fff2ae',F='ffe2c7',B='ffab9c',V='fffaf7',C='92efff',R='d93959'
const ids=['jinhsi','cartethyia','aemeath','xin']
const sprites=[]
// Aemeath: a low fan of blade feathers and a separate star halo.
function aemeath(){
 const ink='28213c',purple='554c73',steel='777ba4',ice='b8cbee',snow='f6fbff'
 const rose='9e5576',berry='c46a90',salmon='e88baa',pink='ffb1c7',blush='ffd2d8',shine='fff1e6'
 const sky='65defa',glow='d2ffff'
 for(const d of [-1,1]){
  const mirror=fn=>(c,...v)=>fn(c,...v.map((x,i)=>i%2?x:31+d*x))
  const q=mirror(p), l=mirror(line)
  // Swept hair and gathered ends.
  q(rose,5,32,17,30,13,46,17,55,7,51,5,46)
  q(salmon,10,34,16,31,12,44,14,51,8,47)
  q(pink,10,42,12,40,13,49,16,52,11,51,9,47)
  q(blush,12,47,16,46,14,49,17,50,14,53,10,51)
  l(shine,12,49,13,48,14,48)
  // Mechanical wing tips.
  q(ink,6,51,16,54,24,53,30,57,29,59,22,57,15,56,23,65,19,65,14,61,10,57,12,64,7,60)
  q(steel,14,55,23,53,30,57,27,58,22,56)
  l(snow,19,54,23,54,28,56)
  q(purple,14,55,18,56,23,64,19,64,15,59)
  q(ice,15,55,18,57,22,63,19,62)
  l(snow,17,57,21,62)
  q(steel,10,54,13,54,17,62,14,61)
  l(snow,12,55,15,60)
  q(ice,8,54,10,56,11,62,8,59)
  l(snow,8,55,10,60)
  q(steel,9,51,13,52,12,55,9,56,7,54)
  l(snow,9,52,12,53,10,54)
  // Boots and coat panels.
  q(ink,1,54,7,55,7,67,1,67)
  q(snow,1,56,5,56,6,65,1,65)
  l(ice,2,62,4,62,5,64)
  l(steel,1,66,6,66)
  l(G,3,64,4,64)
  q(purple,4,50,8,51,10,63,5,60,1,55)
  q(ice,6,53,8,54,9,61,6,58)
  l(snow,7,56,8,60)
  q(ink,3,42,8,45,11,51,8,54,4,51)
  q(steel,4,43,8,46,10,51,7,50)
  q(snow,5,45,7,45,8,50,6,48)
  q(ice,6,49,9,51,8,53,6,52)
 }
 p(ink,25,42,37,42,35,51,38,56,31,60,24,56,27,51)
 p(ice,26,43,36,43,34,49,36,55,31,58,26,55,28,49)
 p(snow,26,44,31,47,36,44,34,49,31,51,28,49)
 line(steel,27,45,31,49,35,45);line(purple,27,52,31,55,35,52)
 p(steel,28,48,31,46,34,48,31,53);p(sky,29,48,31,47,33,48,31,51);r(glow,31,47,1,3)
 r(G,30,54,3);r(V,31,55,1,3)
 // Bob, side locks, fringe.
 e(rose,31,28,18,16);e(salmon,31,27,18,15);e(pink,31,25,17,13)
 e(blush,31,21,14,9);e(pink,31,25,14,8)
 e('f7b6aa',31,34,13,10);e('ffe6d4',31,35,12,8)
 for(const d of [-1,1]){
  const q=(c,...v)=>p(c,...v.map((x,i)=>i%2?x:31+d*x))
  q(berry,12,23,18,27,17,36,13,42,15,44,10,43,9,40,12,37)
  q(pink,13,22,17,24,16,35,12,41,13,35,10,32)
  q(blush,13,19,16,21,17,29,14,26,13,31,11,29)
  q(salmon,10,22,8,28,11,34,10,30,12,28)
  q(shine,9,18,13,17,11,20,9,20)
  q(shine,14,22,16,23,15,25)
 }
 for(const x of [22,36]){
  r(snow,x-1,32,7,5);r('743e47',x,32,5,5);r('bd6746',x+1,34,3,3)
  r('ffa667',x+1,35,3,2);r('ffdf95',x+2,36,2)
  r('592c46',x-1,32,7);r('592c46',x,31,5)
  r('592c46',x===22?20:41,31,2)
  r(snow,x+1,32,2,2);dot(snow,x+4,35);r('ffaba4',x===22?20:39,38,4)
 }
 r('b35b70',30,40,2)
 p(salmon,21,26,24,18,30,18,43,23,43,32,38,29,36,26,36,31,34,33,28,31,25,28,22,29)
 p(pink,21,26,24,17,38,17,42,23,42,30,37,26,34,22,35,30,31,30,27,27,25,22,24,26)
 p(blush,26,18,34,18,33,23,34,29,29,26)
 r(shine,26,19,5,2);r(shine,33,19,2,2);r(shine,37,20,2,2)
 line(rose,31,18,29,14,30,11,33,9,37,11,41,16)
 line(pink,32,17,31,14,32,12,34,11,38,13,42,17)
 line(shine,32,15,33,12,36,12)
 // Cyan arch, diamond star and single crystal hairpin.
 line(sky,15,20,16,15,20,11,25,8,31,6,37,8,42,11,47,17,49,26,51,31)
 line(glow,16,19,17,15,21,11,26,8);line(glow,36,8,41,11,46,17,48,24)
 p(sky,27,6,30,5,31,2,32,5,35,6,32,8,31,10,30,8)
 p(snow,29,6,31,4,33,6,31,8)
 p(sky,39,23,44,18,44,14,49,22,50,29,47,27,45,23,42,26)
 p(glow,40,23,45,17,48,23,44,21,42,25)
 line(V,44,20,48,25,49,28)
}
// Jinhsi: folded silver twin-tails, double gold combs and a layered sash.
function jinhsi(){
 const snow='fffefa',pearl='e8eef4',blue='b6cfe2',shade='839cba',slate='53657f'
 const gold='dbb774',lit='ffecb5',bronze='806141',charcoal='252739',aqua='82cbd0'
 const skin='ffede3',warm='f8b8ac',shadow='c47f76'
 for(const d of [-1,1]){
  const mirror=fn=>(c,...v)=>fn(c,...v.map((x,i)=>i%2?x:31+d*x))
  const q=mirror(p), l=mirror(line)
  // Taper the two ponytails into fine white tassels.
  q(shade,14,31,20,29,22,38,24,42,22,41,25,49,24,55,20,57,16,55,15,48)
  q(blue,15,31,20,31,20,39,24,48,23,54,21,56,17,54,16,49)
  q(pearl,15,34,19,33,19,39,22,48,19,45,20,53,16,48)
  q(snow,16,34,18,33,18,39,20,44,17,42)
  l(snow,20,37,24,46,25,52,24,54)
  l(shade,16,45,18,52,20,55)
  q(pearl,19,58,21,58,22,62,20,65,18,66,19,64,16,63,18,62)
  l(blue,20,59,20,62,18,63)
  q(bronze,17,55,22,55,22,58,18,58)
  l(gold,18,55,20,57,22,56);l(lit,18,57,21,55)
 }
 // White boots with powder-blue shadows and dark soles.
 p(K,25,54,39,54,38,67,33,67,31,61,28,67,23,67)
 p(blue,25,56,32,56,28,66,24,65)
 p(pearl,25,57,29,57,25,64)
 p(pearl,32,57,38,57,37,66,34,66)
 p(blue,32,58,38,61,37,65)
 line(gold,24,66,26,66);line(slate,35,66,37,66)
 // Charcoal collar, blue diagonal trim, white split robe and gold drape.
 p(charcoal,27,36,36,36,41,41,39,49,45,60,39,58,34,60,30,56,25,61,17,59,23,49,21,42)
 p(slate,23,42,28,39,37,46,36,51,27,52)
 p(charcoal,24,40,28,39,35,45,36,49,27,47)
 line(gold,29,38,28,40,34,44,37,49)
 line(aqua,27,39,26,40,33,45,35,48)
 r(lit,30,39,4);r(aqua,31,40,2)
 p(blue,24,50,33,51,28,58,23,61,18,59)
 p(snow,24,51,28,51,23,57,20,58)
 line(slate,26,51,23,55,23,58,26,59)
 p(pearl,34,50,38,49,44,59,39,56,38,60,33,57)
 p(shade,36,51,38,52,39,57,35,55)
 line(aqua,33,53,38,55);line(gold,38,50,42,57)
 p(bronze,25,50,32,50,34,54,31,59,26,63,26,59,29,55)
 p(lit,26,51,31,51,33,54,30,58,27,61,28,57,30,55)
 line(gold,29,51,32,54,31,56)
 // Pearl sleeves with a fine gold border. Elbows turn inward toward the sash.
 for (const d of [-1,1]) {
  const mirror=fn=>(c,...v)=>fn(c,...v.map((x,i)=>i%2?x:31+d*x))
  const q=mirror(p), l=mirror(line)
  q(charcoal,6,40,10,40,12,46,11,49,7,51,4,48,7,46)
  q(slate,6,40,9,40,11,43,12,46,10,47,7,46,6,44)
  q(blue,6,40,9,41,11,45,8,45,7,46,6,43)
  q(snow,6,40,8,41,10,44,8,44,7,45)
  l(bronze,7,46,9,45,11,45)
  l(lit,8,46,10,45)
  q(shadow,8,46,10,46,10,48,6,51,3,49,5,47)
  q(warm,8,46,10,46,9,48,6,50,4,48)
  q(skin,8,46,9,46,9,47,6,49,5,48)
  l(charcoal,6,46,7,48,5,51)
  l(pearl,5,46,6,48,4,51)
  l(blue,4,47,5,49,4,50)
  l(gold,4,47,4,48,3,50)
 }
 // Far hand rests against the belt; the near hand crosses on top.
 p(shadow,33,48,34,50,32,51,28,52,28,50)
 p(warm,33,48,34,49,32,50,29,51,29,50)
 p(skin,33,48,33,49,31,50,29,50)
 p(shadow,28,47,31,47,34,49,33,50,31,50,28,49)
 p(skin,28,47,30,47,33,49,31,49,28,48)
 line(warm,31,48,32,49)
 dot(skin,31,47)
 dot(snow,28,47)
 dot(lit,27,49)
 // Hair base and the folded loops framing each cheek.
 e(slate,31,22,18,17);e(blue,31,21,18,16);e(pearl,31,20,17,15)
 e(snow,31,16,15,11)
 for(const d of [-1,1]){
  const mirror=fn=>(c,...v)=>fn(c,...v.map((x,i)=>i%2?x:31+d*x))
  const q=mirror(p), l=mirror(line)
  q(slate,14,12,19,11,25,23,26,31,24,36,20,39,14,38,11,35)
  q(pearl,15,13,19,12,24,23,25,32,23,35,19,38,13,37,12,33)
  q(shade,16,16,20,17,23,25,23,31,20,34,16,34,14,30)
  q(blue,17,17,20,19,22,27,21,32,19,33,17,32)
  l(snow,19,14,24,26,24,32,22,35,19,36,16,36)
  // Two nested arcs of the gold hair ornament.
  q(bronze,16,14,12,8,12,5,14,3,16,4,17,7,17,12,20,8,22,9,20,14)
  l(gold,16,13,12,6,14,4,15,4,16,7,16,12,20,9,21,10,19,13)
  l(lit,13,6,14,4,15,4,16,6);l(lit,17,12,20,9)
  q(K,14,6,15,6,15,9,14,8)
  q(K,18,12,20,11,19,13)
  q(slate,17,12,21,16,26,24,22,23,20,20,19,31,14,33,14,19)
  q(blue,18,13,21,17,25,23,21,22,18,17)
  q(slate,16,14,19,16,19,30,14,32,14,24)
  q(blue,16,15,18,17,18,29,15,30,15,24)
  q(slate,16,13,18,14,20,24,14,27)
  q(pearl,16,14,17,15,19,23,15,25)
  l(shade,17,17,18,23);l('decaa7',16,19,16,23)
  l(pearl,17,26,17,29)
  dot(lit,17,13)
 }
 // Soft face, grey eyes and a small smile.
 e(warm,32,29,13,9);e(skin,32,30,12,8)
 for(const x of [23,36]){
  r(snow,x-1,29,7,5);r('595967',x,29,5,5);r('899196',x+1,30,4,4)
  r('c1c8c4',x+1,32,3,2);r('363346',x-1,28,7,2)
  r('5e5660',x+1,27,4)
  r('363346',x===23?21:41,28,2,1)
  dot('595967',x+2,31);dot('595967',x+3,31)
  r(snow,x+1,29,2,2);dot(snow,x+4,32);dot(snow,x+2,33)
  r('ffc3bc',x===23?21:40,34,3)
 }
 r('995055',31,36,3);r('ffae91',32,37,1)
 // Split silver fringe.
 p(shade,16,19,21,12,37,11,46,19,45,27,43,30,42,24,40,27,33,27,31,23,30,26,21,27,18,24,18,30)
 p(pearl,16,18,23,10,39,10,45,18,44,26,42,22,40,25,37,26,33,26,31,21,29,25,22,26,18,22,17,26)
 p(snow,18,18,21,12,28,9,36,10,42,14,44,20,40,17,41,21,34,20,31,18,27,21,21,21)
 line(blue,17,17,21,11,26,8,30,8,32,10,34,8,39,9,44,13)
 line(blue,31,15,31,21,32,24);line(blue,27,21,26,25)
 line(blue,39,19,39,23,37,26);line(blue,43,18,44,23)
 r(snow,22,19,4);r(snow,35,18,3)
 for(let x of [20,44]){
  r(bronze,x,35,1,5);e(charcoal,x,38,2);r(gold,x-1,37,3,2)
  dot(snow,x,37);r(lit,x,40,1,2);dot(snow,x-2,38);dot(snow,x+2,38)
 }
}
// Hsin: black-tipped ears, swept silver fringe, raised hand and curled tail.
function xin(){
 const ink='281d2a',coal='32303b',ash='595565',slate='788492'
 const mist='a9b8c2',ice='dce6ea',pearl='f7f8f8',snow='ffffff'
 const brass='9d724b',gold='e7bf78',sun='ffedb4'
 const wine='781531',scarlet='d62138',red='ff4946',rose='ff7886'
 const skin='ffe9e7',blush='ffb5ac',lash='4d1728'
 // One white plume with a curled black tip behind the viewer's left sleeve.
 p(coal,29,53,24,60,18,63,11,62,5,59,2,54,2,49,5,44,5,40,
   9,44,10,49,13,51,12,47,19,51)
 p(slate,27,55,18,61,12,61,6,58,4,53,4,49,6,52,6,46,9,51,15,54,14,50)
 p(mist,27,56,20,60,13,61,7,57,6,53,10,55,8,51,14,54,16,51)
 p(ice,25,55,17,60,11,58,9,55,13,57,11,54,17,55,16,52)
 p(snow,24,54,16,58,13,56,16,56,14,53,19,54,18,51)
 line(ash,3,50,5,45,5,43);line(coal,9,54,11,56,9,58)
 r(gold,9,55,2,2);dot(sun,10,55)
 // Hair lengths and dark ends behind shoulders.
 p(slate,15,34,18,45,13,51,21,50,29,47,46,54,49,46,48,31)
 p(ice,16,36,18,44,15,49,21,46,26,40,40,43,46,51,48,45,47,36)
 p(coal,43,37,50,35,49,43,45,48,47,41)
 p(pearl,18,39,19,44,17,49,21,46,22,41)
 // Two tiny shoes peeking out of layered scarlet and white skirts.
 for(const x of [26,34]){
  r(ink,x,59,5,9);r(ash,x+1,62,3,4);r(ink,x-1,66,6,2)
  r(gold,x,65,3);dot(sun,x,65)
 }
 p(ink,25,43,39,43,41,48,40,53,47,62,39,60,37,64,29,61,18,64,22,54,20,49)
 p(coal,25,45,37,44,38,51,40,58,36,63,30,57,24,60)
 p(wine,24,48,28,53,24,61,13,65,16,61,10,62,20,55)
 p(scarlet,23,49,26,53,21,59,13,62,19,57)
 p(red,17,59,23,51,22,56)
 p(wine,38,49,43,53,47,58,53,60,49,61,51,65,42,61,38,57)
 p(scarlet,39,51,48,59,51,60,45,60,49,63,42,59)
 p(mist,27,50,33,53,29,61,21,64,22,61,17,61,23,56)
 p(snow,28,51,30,53,26,60,22,62,24,58,20,60)
 p(ice,37,51,40,54,44,62,39,60,39,63,36,57)
 line(snow,38,54,42,60);line(gold,33,52,34,59);r(sun,33,58,2)
 // Wide bell sleeve, fur trim, bow and gemstone.
 p(ink,24,44,19,44,13,50,17,51,19,55,25,51,28,49)
 p(scarlet,25,46,21,44,15,49,19,49,18,52,23,50)
 p(pearl,20,44,24,44,26,48,22,47,18,47)
 line(gold,17,50,22,48,24,49)
 p(skin,23,48,26,47,30,49,29,51,25,50)
 p(scarlet,27,47,32,49,38,47,36,52,41,56,35,54,32,51,27,55,28,51,24,48)
 line(gold,27,48,32,50,37,48);line(sun,32,48,32,52)
 p(brass,29,50,32,47,35,50,32,53);p('359cd6',30,50,32,48,34,50,32,52)
 r('a9fbff',31,49,2);dot(snow,31,50)
 // Narrow fox ears, black tips and the gold branches inside the ears.
 for(const d of [-1,1]){
  const mirror=fn=>(c,...a)=>fn(c,...a.map((x,i)=>i%2?x:32+d*x))
  const q=mirror(p), l=mirror(line)
  q(ink,5,20,7,14,18,2,18,8,17,11,19,10,16,16,15,22)
  q(coal,8,16,17,4,16,12,17,12,14,19)
  l('686782',18,2,18,7,17,9)
  l('535169',17,3,13,8)
  q(ice,6,19,8,14,15,8,14,13,16,11,14,19,15,23)
  q(snow,6,19,9,13,14,9,12,15,14,14,12,21)
  l(brass,14,21,12,18,12,16,11,15);l(gold,13,19,14,16,14,14)
  dot(scarlet,32+d*11,15);dot(red,32+d*14,14)
  // Rounded side coils with a thin separating outline.
  for(const [x,y,z] of [[17,21,5],[20,27,4]]){
   const cx=32+d*x
   e(ink,cx,y,z+1);e(mist,cx,y,z);e(ice,cx,y-1,z-1);e(pearl,cx,y-2,z-2)
   r(snow,cx-1,y-2,2)
  }
 }
 // Silvery bob and porcelain face.
 e(ink,32,30,20,14);e(mist,32,29,20,14);e(pearl,32,27,18,12)
 e('f6b0b6',32,34,14,10);e(skin,32,35,14,9)
 r(skin,25,41,15,3)
 // Sleepy crimson eyes: strong lashes above gold highlights.
 for(const x of [21,35]){
  r(snow,x-1,34,10,5);r('ed7890',x+1,34,7,5);r('ffb4a6',x+2,38,5,2)
  r('cc103d',x+1,34,7,3);r('ff3153',x+2,35,5,2)
  r('ffa139',x+3,35,3,2);r('ffe392',x+4,35,2,2)
  r(lash,x,33,9,2);r(lash,x+2,32,5);r(lash,x===21?19:43,33,2,3)
  r(snow,x+2,35,1,2);dot(snow,x+6,37)
  r(blush,x===21?20:42,39,3);dot(rose,x+3,40)
 }
 line('9e4056',30,41,31,42,33,42,34,41)
 // Gold crown jewel and red forehead sigil sit within a part in the fringe.
 p(skin,31,33,33,22,39,29,42,32)
 line('ff4564',34,25,35,28,33,31);line(rose,36,27,36,29,34,31)
 line(rose,36,31,39,30,41,31)
 // Long outward flicks with dark tips plus two short cheek locks.
 p(slate,15,27,21,23,19,35,20,40,22,42,17,41,14,37)
 p(pearl,16,29,19,26,18,35,19,40,16,38)
 p(slate,43,26,50,30,49,39,45,42,42,42,45,39,45,35)
 p(ice,45,28,49,31,47,39,44,41,46,37)
 p(ink,32,21,28,18,21,21,16,27,10,32,4,33,9,36,15,35,20,30,22,32,29,32,31,34,32,33)
 p(mist,31,18,21,20,12,31,7,33,14,34,20,28,22,31,29,31,31,33)
 p(pearl,31,18,23,18,17,23,11,31,8,33,13,33,18,28,21,24,21,30,24,31,27,30,31,32)
 p(snow,30,18,24,18,20,20,15,26,12,31,19,24,24,21,31,21)
 line(ice,24,24,23,28,23,30);line(rose,23,31,25,30,27,30)
 line(ice,28,27,29,31)
 p(ink,32,22,35,19,43,19,49,25,53,29,58,30,55,32,60,33,54,35,44,32,37,29)
 p(mist,32,21,38,17,43,19,50,27,56,30,52,31,56,33,46,32,39,29)
 p(pearl,32,20,35,16,42,19,48,25,54,29,50,29,54,32,45,30,40,28)
 p(snow,33,20,36,17,41,19,46,24,43,23,49,28,40,25)
 line(ice,35,23,39,27,43,29,49,30)
 line(ice,21,20,26,17,31,17,33,18,36,17,40,18)
 line(brass,27,20,30,21,34,21,37,20);r(gold,30,21,5)
 p(scarlet,31,21,33,21,32,23);dot(sun,32,21)
 // Floral gold clip, dangling hairpin and earrings.
 for(const [x,y] of [[45,29],[15,19]]){
  for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
   e(ink,x+u,y+v,1);dot(gold,x+u,y+v)
  }
  dot(sun,x,y)
 }
 line(gold,10,36,15,36,14,41);r(scarlet,13,36,2,2)
 line(gold,13,38,10,40,9,40);line(sun,13,40,11,42)
 r(gold,47,40,1,6);r(brass,46,44,3,3);r(sun,47,44,1,2)
 // Hand against the cheek, cuff and red sleeve on the viewer's right.
 p(ink,37,42,43,41,47,47,45,53,39,50,35,47)
 p(wine,37,44,44,43,46,48,44,51,38,48)
 p(scarlet,39,46,43,44,45,47,43,50,39,48)
 line(gold,39,48,42,46,45,46)
 p(ink,36,40,38,39,40,40,42,42,40,45,37,45,35,42)
 p(skin,36,41,38,40,40,41,41,42,39,44,37,43)
 r(blush,39,41,1,2);line(sun,36,45,39,45,42,43)
}
// Cartethyia: flowing gold hair, silver thorn circlet, crystal drops and sea-blue streamers.
function cartethyia(){
 const ink='271d31',lash='381e2a',deep='25316d',indigo='3e4cb3',blue='337fdf',sky='74d3fa'
 const ice='bcd6fc',pearl='efeefe',snow='fffcff',steel='8688ac',plum='524865'
 const bronze='92574a',copper='c88262',amber='e9a575',honey='fac592',gold='ffe1b0',sun='fff1cf'
 const skin='ffede8',rose='ffbeb3'
 const sides=fn=>{
  for(const side of [-1,1]){
   const mirror=draw=>(c,...points)=>draw(c,...points.map((v,k)=>k%2?v:31+side*v))
   fn(mirror(p),mirror(line),side)
  }
 }
 // Long, unbraided back layers.
 p(bronze,13,24,16,17,47,18,50,33,50,37,53,45,56,51,52,49,53,56,50,54,48,57,40,56,29,59,15,57,10,58,12,50,7,54,11,42)
 p(amber,13,24,47,21,49,37,53,47,50,45,51,52,48,49,47,56,38,53,29,55,19,53,12,56,14,47,9,52,13,42)
 sides((q,l)=>{
  q(honey,14,27,18,26,18,39,21,49,17,45,17,50,19,54,14,50,12,53)
  q(gold,16,31,17,38,19,44,17,42,15,46)
  l(sun,18,32,18,39,19,41)
  l(copper,13,36,14,46,16,49)
 })
 // Ocean ribbons begin at the arms and fan out below the dress.
 sides((q,l,d)=>{
  q(deep,10,41,16,43,19,50,25,54,28,59,25,58,26,62,18,60,15,57,11,62,8,52)
  q(indigo,11,44,15,46,20,53,26,57,22,56,25,61,17,58,12,54)
  q(blue,12,46,16,48,18,52,24,56,20,55,21,58,12,54)
  q(sky,13,46,16,49,17,52,21,54,17,54,14,51)
  q(ice,12,42,15,44,15,47,18,51,13,49,10,46)
  q(pearl,12,42,14,44,15,48,12,46)
  l(snow,13,44,15,49,18,51)
  l('ffdc8f',16,51,17,53,21,55)
  dot(ice,31+22*d,58)
 })
 // Pale shoes, dark gown, paired white panels and high collar.
 for(const x of [24,34]){
  r(ink,x,56,6,12);r(rose,x+1,58,4,7);r(skin,x+1,60,3,4)
  r(snow,x,64,5,3);r(steel,x,66,5);r(G,x+1,63,3)
 }
 p(ink,26,37,36,37,41,42,39,49,42,53,47,57,41,58,43,61,34,59,31,61,24,59,19,60,20,57,15,57,23,49,21,43)
 sides((q,l)=>{
  q(deep,8,43,10,46,9,50,14,56,8,55,5,51)
  q(steel,4,42,8,44,6,50,9,55,13,58,6,57,3,54)
  q(pearl,5,43,7,44,5,50,8,55,11,57,6,56,4,53)
  l(snow,5,45,5,52,8,55)
  l(G,3,47,5,46,6,44)
 })
 p(steel,27,49,30,51,34,49,37,58,31,60,25,58)
 p(pearl,28,51,29,55,33,56,35,53,36,57,31,59,26,57)
 p(ink,29,45,33,45,32,55,30,55)
 line(G,28,46,31,48,34,46);line(L,31,48,31,51);r('70bbff',30,51,3,2)
 r(G,30,41,3,2);dot(sun,31,41);line(steel,28,42,31,45,34,42)
 // Head spans 37 x 33 px from hairline to chin. Ears and crown extend outside.
 e(bronze,31,24,18,16);e(honey,31,23,17,15);e(gold,30,22,16,14)
 e(sun,29,16,11,8)
 sides((q,l,d)=>{
  q(ink,13,27,24,26,20,31,14,33)
  q(skin,14,28,22,27,19,31,14,32)
  l(rose,15,31,20,29,18,31)
  for(const [off,y] of [[17,32],[20,31]]){
   const x=31+d*off
   r(ink,x,y-1,1,4);e(deep,x,y+2,1,2);r(blue,x,y+1,1,3);dot(ice,x,y+1)
  }
 })
 e(rose,31,30,14,10);e(skin,31,30,13,9)
 // Loose cheek-length locks and parted bangs.
 sides((q,l)=>{
  q(bronze,11,22,16,24,16,34,15,42,12,44,11,40,12,33)
  q(honey,12,24,15,26,15,35,14,42,12,40,13,33)
  q(gold,12,26,14,27,14,37,13,40,13,31)
  l(sun,14,30,14,35)
  q(copper,0,12,7,13,14,17,17,23,17,28,11,26,6,24,0,19)
  q(gold,0,13,6,13,13,17,16,22,16,27,10,24,5,22,0,18)
  q(sun,1,13,4,13,10,16,14,21,10,19,6,19,2,16)
  l(amber,4,19,8,23,13,26)
  l(honey,0,12,4,10,8,11)
 })
 r(sun,23,14,4,2);r(snow,22,14,2,2);dot(snow,28,14)
 // Blue to cyan irises beneath dark upper lashes.
 for(const x of [22,35]){
  r(snow,x-1,29,8,5);r('404488',x,28,6,6);r('608dd9',x+1,29,5,4)
  r('88d7ec',x+1,32,4,3);r('c9ffff',x+2,34,3)
  r('294480',x+2,29,2,3);r(lash,x-1,27,8,2);r(lash,x+1,26,4)
  r(lash,x===22?20:41,26,2,2);r(snow,x+1,29,2,2);dot(snow,x+4,32)
  r('ffb2aa',x===22?20:40,35,3)
 }
 line('aa525d',29,36,30,37,32,37,33,36)
 // Fine black vertical mark below the interwoven blue-silver thorn crown.
 r(ink,31,22,1,5);r(ink,30,24,3)
 sides((q,l)=>{
  q(deep,7,16,16,13,19,10,20,5,22,10,25,9,23,13,26,14,22,15,25,17,20,16,18,19,18,15,11,17)
  l(indigo,10,16,17,14,22,12,24,11)
  l('879fff',12,15,18,13,21,12)
  l('7382e8',21,11,20,6);l('778bdf',23,13,26,14)
  l(steel,24,16,26,14);l(indigo,23,17,20,18,18,18,15,17)
  l(K,17,15,21,13,24,14);l('adc3ff',19,12,21,11);l('6379d8',23,11,25,9)
  l('647df0',19,17,22,17,25,15)
  q(plum,0,20,4,16,7,16,10,13,9,16,14,14,12,17,9,18,11,21,7,18,5,18,0,23)
  q(ice,0,20,4,17,8,16,10,15,9,17,12,15,11,17,8,17,10,19,6,17,4,18,0,22)
  l(snow,1,20,4,17,7,17,9,15)
  l('7884d2',12,16,15,15,17,14)
 })
 line(ink,27,17,31,21,35,17);line(pearl,27,18,31,22,35,18)
 line(steel,27,23,34,18);line(snow,28,23,35,17)
 p(ink,23,41,26,43,24,47,21,46)
 line(ice,22,42,24,41,26,42)
 r(G,26,43,1,2);r(sun,28,46,2);r(sun,33,46,2)
 line(ice,28,52,26,56,23,57);line(ice,34,52,36,56,39,57)
 line(G,26,57,30,58,35,57);dot(snow,32,58)
 // Left hand pinches the skirt, drawing a short pleat up to the fingertips.
 p(ink,22,41,25,42,24,47,21,50,20,53,16,54,14,52,16,48,18,44)
 p(rose,21,42,24,43,22,47,19,51,16,51,17,48,19,44)
 p(skin,21,43,23,43,20,47,18,48,19,45)
 line(pearl,21,42,23,43,24,44);dot(G,23,43)
 p(plum,17,45,19,46,22,48,21,50,18,50,15,48)
 p(pearl,17,46,19,47,21,48,20,49,16,48)
 line(steel,16,48,18,49,20,49);dot(G,19,48)
 p(rose,16,49,19,50,20,52,18,53,15,52)
 p(skin,16,49,18,50,19,51,18,52,16,51)
 line(ice,18,53,16,55,15,56)
 line(snow,19,53,20,55,23,56)
 line(steel,20,52,22,54)
 dot(skin,19,52);dot(G,16,55)
 // Open hand beside the cheek, with a ruffled pearl cuff at the wrist.
 p(ink,39,42,42,41,46,44,50,39,55,41,52,46,48,49,45,49,39,46)
 p(rose,41,43,42,42,46,45,49,42,53,43,50,46,48,48,46,48,41,45)
 p(skin,42,43,46,45,49,43,51,44,48,46,46,47,43,45)
 line(steel,45,43,47,44,50,41);dot(ink,46,44)
 line(plum,40,45,42,42,43,42)
 line(pearl,41,45,43,43);dot(G,42,44);dot(snow,43,44)
 line(rose,19,45,21,46);dot(sun,20,45)
 line(plum,48,42,50,43,52,44)
 line(ice,48,42,50,44);dot(G,50,44)
 p(ink,50,39,48,36,48,34,49,33,51,35,51,32,52,31,53,32,54,30,55,30,56,32,58,31,59,32,58,35,60,34,60,37,56,40,54,42,50,41)
 p(rose,51,39,49,35,51,36,52,33,53,34,54,31,55,31,55,34,58,32,57,36,59,35,59,37,55,40,51,40)
 p(skin,51,38,50,35,52,37,53,34,55,34,56,36,58,36,56,39,53,39)
 line(skin,52,32,52,36);line(skin,55,31,54,35);line(skin,57,33,56,36)
 line('d78e85',50,37,52,37);dot(rose,53,38)
 p(ink,50,38,52,39,53,40,56,40,55,43,53,44,50,43,48,41)
 p(pearl,49,40,51,40,53,41,55,41,54,42,52,42,50,41)
 line(steel,49,41,51,42,53,43,54,42);dot(G,52,41)
}
const artists=[jinhsi,cartethyia,aemeath,xin]
ids.forEach((id,i)=>{
 init(64,72)
 artists[i]()
 edge(K)
 if (i < 2) { save(id); save(id+'-preview',6) }
 sprites.push(pix)
})
init(280,80)
for(let i=0;i<4;i++)for(let y=0;y<72;y++)pix.set(sprites[i].subarray(y*64,y*64+64),(y+4)*W+3+i*70)
save('party',4)
