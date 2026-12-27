// Standalone installer sprite proposals. Run node draw-v7.cjs. All writes stay in this folder.
const fs=require('fs'),z=require('zlib')
const u32=v=>{let b=Buffer.alloc(4);b.writeUInt32BE(v>>>0);return b}
function chunk(name,data){
 const raw=Buffer.concat([Buffer.from(name),data]);let c=-1
 for(let a of raw){c^=a;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}
 return Buffer.concat([u32(data.length),raw,u32(~c)])
}
let W,H,pix,top=0
function init(w,h){W=w;H=h;pix=new Uint32Array(w*h)}
function save(name,k=1){
 let w=W*k,h=H*k,b=Buffer.alloc((w*4+1)*h)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)b.writeUInt32BE(pix[Math.floor(y/k)*W+Math.floor(x/k)],(w*4+1)*y+1+x*4)
 fs.writeFileSync(require('node:path').join(__dirname,name+'-v7.png'),Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,6,0,0,0])])),chunk('IDAT',z.deflateSync(b,{level:9})),chunk('IEND',Buffer.alloc(0))]))
}
const col=c=>typeof c==='number'?c:(parseInt(c,16)*256+255)>>>0
function dot(c,x,y){x=Math.round(x);y=Math.round(y)+top;if(x>=0&&x<W&&y>=0&&y<H)pix[y*W+x]=col(c)}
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
// Aemeath, idle. Paired locks and low steel wings are behind her arms.
function aemeath(){
 const ink='2a203b',plum='514766',steel='79789e',lav='a7a9d1',ice='cbdaf6',snow='fffdfb'
 const wine='884361',rose='ad5a7c',berry='cb7296',peony='ec8cae',pink='ffb0c8',blush='ffd1dd',shine='ffefe4'
 const aqua='5cdbf8',glow='cbffff',sky='9beeff',cyan='399fca',gold='e4a36c',skin='ffebdc',warm='ffb8aa'
 const sides=fn=>{
  for(const d of [-1,1]){
   const mirror=draw=>(c,...v)=>draw(c,...v.map((x,i)=>i%2?x:31+d*x))
   fn(mirror(p),mirror(line),d)
  }
 }
 sides((q,l,d)=>{
  // The low locks sit behind the sleeves and wing hinges.
  // Tuck the roots into the bob, then fan out into two curved tips.
  q(wine,5,33,17,30,15,38,15,42,17,45,18,48,20,49,22,48,21,51,18,53,15,53,12,51,9,52,5,45)
  q(rose,8,36,15,35,14,41,16,46,18,49,21,50,19,52,16,52,11,49,10,45,9,43)
  q(berry,10,42,14,39,14,43,17,47,17,49,20,50,18,51,15,51,11,48)
  q(peony,10,45,13,41,14,44,16,46,17,49,19,50,17,51,15,50,12,49,10,48)
  q(pink,11,44,13,43,15,46,16,49,18,50,15,50,11,48)
  q(blush,12,45,13,44,14,46,15,48,13,48,12,47)
  l(shine,12,46,13,46,13,47);dot(blush,31+d*16,49)
  l(peony,18,49,20,49,21,48)
  l(blush,14,48,15,49,17,49);l(pink,18,49,19,49)
  l(rose,11,43,12,42,13,42)
  // A narrow inner curl in the shadow of the outer lock.
  q(berry,10,47,12,49,15,51,13,51,10,50)
  l(pink,10,49,11,50,12,50)
  // Five separate foils, each with a midnight rim and a white bevel.
  q(ink,6,52,13,51,17,55,13,58,8,56)
  q(ink,13,55,22,53,27,54,29,56,27,58,22,57,17,57)
  q(ink,13,54,18,55,23,64,20,64,15,59)
  q(ink,11,54,14,54,17,63,15,63,12,59)
  q(ink,8,53,10,54,12,64,10,64,7,61)
  q(steel,15,55,22,54,29,56,27,58,21,56,18,56)
  q(lav,19,54,23,54,28,56,27,57,24,57)
  l(snow,20,54,24,54,28,56);l(ice,26,56,29,57);l(plum,19,55,22,55)
  q(plum,14,55,18,55,23,63,20,63,16,59)
  q(lav,15,55,18,56,22,63,20,62,17,59)
  l(snow,16,55,18,57,21,61);l(ice,21,62,22,63);l(plum,16,56,17,56)
  q(steel,11,54,14,55,17,62,15,61,12,58)
  l(ice,12,55,16,62);l(snow,13,55,14,58);l(snow,14,59,15,60)
  q(lav,8,54,10,55,11,63,9,62,7,58)
  l(snow,8,56,10,61)
  q(steel,6,55,8,56,7,62,6,60)
  q(ink,8,50,13,51,16,54,12,57,8,55)
  q(lav,10,51,13,52,14,54,11,55,9,53)
  l(snow,10,52,13,53,11,54);dot(plum,31+12*d,53)
 })
 // Idle outfit, in native sprite units. One column per pixel from the
 // centre seam to the sleeve. Mirror across x=31, then detail each boot.
 const trim={
  K:ink, p:plum, s:steel, l:lav, i:ice, W:snow, a:aqua, c:glow, t:cyan,
  r:rose, w:wine, S:warm, F:skin, G:gold, m:'e2a18d', v:'645c81',
  b:'b0637e', d:'445977', u:'80a2c5', g:'fff0c9', P:'ffd0bf'
 }
 const outfit=[
  'SSSSSwwrrr', // 44
  'gFmvpwrrrr', // 45
  'ccFSFwrbrr', // 46
  'tcFKmFsurr', // 47
  'uSpvilpatw', // 48
  'SmKWWsKmpr', // 49
  'bKsWisWFpr', // 50
  'dKslisWWp', // 51
  'apvssvWWp', // 52
  'tsplipiatK', // 53
  'pKiKsKdsppK', // 54
  'ssWigmpillp', // 55
  'iWWWpgpiWiK', // 56
  'WWWWmpilils', // 57
  'iWWivWslpsK', // 58
  'liispilvK', // 59
  'slvPFusdp', // 60
  'bSgFFdtis', // 61
  'wPmmFdislK', // 62
  'pFFgFpiivK', // 63
  'pWFFWvWWvs', // 64
  'pimmWpiWmp', // 65
  'pWggWpsplp', // 66
  'plllspK', // 67
 ]
 for(let i=0;i<outfit.length;i++){
  const row=outfit[i]
  for(let x=0;x<row.length;x++){
   const color=trim[row[x]]
   if(!color)throw Error('Missing thread '+row[x])
   dot(color,31-x,44+i)
   dot(color,31+x,44+i)
  }
 }
 // Left and right boot tops sit at slightly different heights.
 r('ffd0bf',28,62,3)
 r(skin,28,63,3,2)
 r('80a2c5',32,62,4)
 r(snow,32,63,3,2)
 r('dba293',28,65,2)
 r('dba293',33,65,2)
 for(const x of [27,32]){
  r(ice,x,66,4)
  r(lav,x,67,4)
  r(snow,x+1,66,2)
 }
 dot('ffd0bf',34,49)
 // Soft, rounded hair silhouette with a small central cowlick.
 e(wine,31,28,18,17);e(rose,31,28,18,16);e(berry,31,27,17,16)
 e(peony,31,26,17,14);e(pink,31,25,16,13)
 e(blush,31,23,15,10);e(pink,31,26,14,9)
 e(warm,31,35,13,10);e(skin,31,35,12,9)
 sides((q,l,d)=>{
  q(rose,12,23,17,26,18,34,15,39,11,42,10,40,12,37)
  q(berry,13,24,17,27,17,35,13,40,12,39)
  q(peony,12,24,16,25,17,33,14,38,13,34,12,35,11,29)
  q(pink,11,21,16,22,16,31,14,35,13,29,11,32)
  q(blush,12,20,14,19,16,25,14,29,13,25,12,27)
  l(shine,13,20,14,22,14,24)
  l(berry,11,25,9,31,10,34);l(pink,11,25,10,28,10,30)
  l(pink,17,31,17,34,16,36)
  l(blush,12,16,8,14,6,14)
  dot(shine,31+11*d,18)
 })
 // Warm copper irises, dark rounded lashes and little white reflections.
 for(const x of [22,35]){
  r(snow,x-1,33,8,6)
  r('703b49',x,32,6,6);r('a8594f',x+1,34,4,4)
  r('e68c64',x+1,36,4,3);r('ffd995',x+2,37,3,2)
  r('683644',x+2,34,2,3)
  r('4a2942',x-1,32,8,2);r('673044',x,31,6);r('864454',x+2,31,3)
  r('4a2942',x===22?20:41,32,2);r(snow,x+1,33,2,2);dot(snow,x+4,35);dot(snow,x+3,34)
  dot(shine,x+1,37);dot(snow,x+4,38)
  r('ffaea9',x===22?20:39,39,3)
 }
 r('c37a78',30,41,2);dot(blush,32,41)
 // Offset fringe sweeps over the centre, leaving both eyes clear.
 p(rose,20,27,23,18,39,18,43,27,42,31,38,28,36,25,37,31,34,30,35,34,31,33,28,30,26,27,25,24,24,28,21,30)
 p(peony,20,25,23,17,39,18,42,25,42,30,37,26,35,24,36,30,33,28,34,33,30,31,27,27,25,22,23,27,21,29)
 p(pink,21,23,24,16,38,17,41,23,41,27,35,22,34,23,35,28,32,26,33,31,29,29,26,24,25,21,23,26)
 p(blush,25,18,33,18,32,21,34,25,32,24,32,28,28,25)
 line(shine,25,19,27,18,31,18);r(shine,26,19,4)
 r(shine,33,19,2,2);r(shine,37,20,2)
 line(rose,31,18,28,15,29,12,32,10,36,11,41,15)
 line(peony,31,17,29,15,30,12,32,11,36,12,40,15)
 line(shine,31,16,30,15,31,12,33,11,38,14)
 line(berry,32,16,32,13,36,14,38,16)
 line(pink,33,15,34,14,37,16)
 line(blush,24,17,27,17,28,16)
 r(shine,22,19,2);dot(shine,36,18);dot(blush,38,24)
 // Slender arch, four-point crown star and crystalline ornament on her right.
 line(cyan,15,21,16,16,20,11,26,7,31,6,37,8,42,11,47,17,49,26,51,31)
 line(sky,15,19,16,15,20,11,25,8,31,6,37,8,42,11,47,16,49,24,50,31)
 line(glow,16,18,17,15,21,11,25,9);line(glow,37,9,41,11,46,16,48,24)
 p(aqua,27,6,30,5,31,2,32,5,35,6,32,7,31,10,30,7)
 p(glow,29,6,31,4,33,6,31,8);dot(snow,31,6)
 p(cyan,40,23,43,19,45,14,48,20,50,27,48,26,45,23,42,27)
 p(sky,40,22,44,18,45,14,48,21,49,26,45,22,42,26)
 p(glow,41,22,45,17,47,21,44,20,42,24)
 line(snow,42,22,45,19,47,23,49,25)
 dot(blush,44,24);dot(glow,51,31)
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
 // Ear tips reach six rows above the common canvas. Place the roots behind the hair.
 for(const d of [-1,1]){
  const mirror=fn=>(c,...a)=>fn(c,...a.map((x,i)=>i%2?x:32+d*x))
  const q=mirror(p), l=mirror(line)
  q(ink,9,16,11,8,15,2,19,-6,20,-3,20,3,19,9,21,8,18,17,15,20)
  q(coal,10,14,12,8,16,2,19,-4,19,3,18,11,20,9,17,16)
  l('66647a',19,-5,19,2,18,7)
  l(ash,18,-3,16,1,13,5)
  q(mist,9,15,12,8,17,2,17,7,16,11,18,10,16,16,12,19)
  q(pearl,10,15,12,9,16,4,16,8,14,12,16,11,15,15,11,18)
  q(snow,11,13,13,9,15,6,14,11,12,15)
  l(brass,15,17,13,14,13,11,12,10);l(gold,14,14,15,12,15,9)
  dot(scarlet,32+d*12,10);dot(red,32+d*15,9)
  // Tuck the two pearl hair coils into the ear root.
  for(const [x,y,z] of [[16,18,4],[19,23,3]]){
   const cx=32+d*x
   e(ink,cx,y,z+1);e(mist,cx,y,z);e(ice,cx,y-1,z-1);e(pearl,cx,y-2,z-2)
   r(snow,cx-1,y-2,2)
  }
 }
 // Round crown with pale blue depth under the silver fringe.
 e(slate,32,26,18,19);e(mist,32,25,18,18)
 e(ice,32,24,17,17);e(pearl,32,23,16,16)
 e(snow,32,21,14,14)
 for(const [i,a] of [4,7,9,11,12,13,14].entries()){
  r(ice,32-a,7+i,2*a+1)
  r(snow,33-a,7+i,2*a-1)
 }
 line(ice,18,19,20,15,24,11,27,10);line(ice,46,19,44,15,40,11,37,10)
 line(pearl,25,11,29,9,35,9,39,11)
 e('f6b0b6',32,32,14,12);e(skin,32,33,13,11);r(skin,29,44,7)
 // Sleepy crimson eyes: strong lashes above gold highlights.
 for(const x of [21,35]){
  r(snow,x-1,33,10,5);r('ed7890',x+1,33,7,5);r('ffb4a6',x+2,37,5,2)
  r('cc103d',x+1,33,7,3);r('ff3153',x+2,34,5,2)
  r('ffa139',x+3,34,3,2);r('ffe392',x+4,34,2,2)
  r(lash,x,32,9,2);r(lash,x+2,31,5);r(lash,x===21?19:43,32,2,3)
  r(snow,x+2,34,1,2);dot(snow,x+6,36)
  r(blush,x===21?20:42,38,3);dot(rose,x+3,39)
 }
 line('9e4056',30,41,31,42,33,42,34,41)
 // Red forehead sigil in the parting.
 p(skin,31,32,33,20,39,27,42,31)
 line('ff4564',34,22,35,25,33,29);line(rose,36,24,36,26,34,29)
 line(rose,36,29,39,28,41,29)
 // Taper both sidelocks past the cheeks, behind the earrings and hand.
 p(slate,14,29,19,29,19,34,21,38,22,40,25,44,22,43,20,41,20,44,21,46,18,44,16,40,15,36)
 p(ice,16,29,18,29,18,34,20,38,22,41,23,42,19,40,17,36)
 p(pearl,17,30,18,30,18,35,21,40,19,38,17,35)
 p(mist,15,32,17,33,17,37,19,41,19,44,17,42,16,39)
 line(pearl,16,34,16,37,17,40,19,44)
 line(ice,19,37,21,40,23,42)
 line(slate,17,37,18,40,20,43,20,45)
 line(pearl,18,36,19,39,21,42)
 line(mist,21,40,22,41,23,42)
 p(slate,45,29,50,30,49,36,47,39,45,43,42,44,43,41,42,42,44,37,45,35)
 p(ice,46,31,48,31,47,36,45,39,43,41,45,37)
 p(mist,48,31,49,33,48,37,46,40,44,42,46,38)
 line(pearl,47,33,46,36,44,39)
 line(pearl,48,34,47,37,46,39,44,41)
 p(slate,49,34,49,38,47,41,45,44,45,41,47,36)
 p(ice,48,35,48,38,46,42,46,39)
 line(pearl,48,36,46,40,46,41)
 line(mist,45,36,44,39,43,40)
 // Keep the tips visible at two-times scale without covering the cheek or cuff.
 line(slate,20,37,21,39,24,42,26,44)
 line(ice,19,37,20,39,23,42,24,43)
 line(pearl,18,36,20,40,22,42)
 line(slate,44,37,43,39,42,40)
 line(ice,45,36,44,39,43,40)
 line(slate,49,36,48,40,46,44)
 line(ice,48,36,47,40,45,43)
 line(pearl,47,36,46,40,45,41)
 p(ink,32,19,27,15,21,17,16,24,12,28,9,30,5,30,8,33,12,34,16,33,20,29,22,31,29,31,31,32,32,31)
 p(mist,32,16,24,14,18,20,13,27,10,30,7,31,11,32,15,31,20,26,22,30,29,30,31,31)
 p(pearl,32,15,27,12,21,16,16,23,12,28,8,30,13,30,17,27,21,22,21,28,24,30,27,29,31,30)
 p(snow,32,14,28,11,22,14,18,19,15,25,20,21,24,17,31,18)
 line(ice,24,21,23,25,23,28);line(rose,23,30,25,29,27,29)
 line(ice,28,25,29,29)
 p(ink,32,20,36,15,43,16,49,23,53,27,58,28,55,30,59,31,54,33,49,33,43,30,37,27)
 p(mist,32,19,38,14,43,16,49,23,56,28,52,29,55,31,48,31,42,29,38,26)
 p(pearl,32,18,35,13,42,16,47,22,54,28,50,27,53,30,45,28,40,26)
 p(snow,33,18,36,14,41,15,46,21,43,20,49,26,40,23)
 line(ice,35,21,39,25,43,27,48,28)
 line(ice,21,16,25,13,29,12,32,13,35,12,39,13,43,16)
 line(brass,27,16,30,17,34,17,37,16);r(gold,30,17,5)
 p(scarlet,31,17,33,17,32,19);dot(sun,32,17)
 // Floral gold clip, dangling hairpin and earrings.
 for(const [x,y] of [[45,27],[16,17]]){
  for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
   e(ink,x+u,y+v,1);dot(gold,x+u,y+v)
  }
  dot(sun,x,y)
 }
 line(gold,10,34,15,34,14,41);r(scarlet,13,34,2,2)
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
 // A softer slope below the blush, with the same eyes, smile and chin height.
 sides((q,l)=>{
  q(honey,12,34,13,37,12,40,11,41,11,37)
  l(gold,13,33,13,36,12,38)
  l(bronze,12,33,11,36,10,39,10,41)
  l(amber,11,37,9,38,7,39)
  l(copper,10,36,9,37,7,38,5,39)
  l(rose,9,36,8,37,6,38,4,39,2,39)
 })
 r(rose,29,40,5)
 r(skin,28,39,7)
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
 // Relaxed arms frame the white skirt. Preserve the original feet and face.
 sides((q,l,d)=>{
  q(ink,7,42,10,41,12,44,13,48,13,53,12,55,10,54,9,52,9,49,8,47)
  q(rose,8,43,10,42,11,45,12,49,10,50,9,47)
  q(skin,8,43,10,43,11,48,10,48)
  l(steel,7,43,8,42,10,41)
  l(pearl,7,44,9,42,10,42)
  l(G,9,43,10,43)
  q(plum,9,48,12,47,14,49,13,51,10,51)
  q(pearl,9,49,12,48,13,49,10,50)
  l(snow,10,49,12,49);dot(G,31+11*d,50)
  q(rose,10,51,12,50,12,53,11,54,10,53)
  q(skin,10,51,12,51,11,53,10,52)
  dot(skin,31+11*d,53);dot(sun,31+10*d,51)
 })
}
const artists=[jinhsi,cartethyia,aemeath,xin]
// Give the ears space above the normal 64 x 72 box; align all four soles.
const extra=8
ids.forEach((id,i)=>{
 top=id==='xin'?extra:0
 init(64,72+top)
 artists[i]()
 edge(K)
 if(id==='aemeath'){save(id);save(id+'-preview',6)}
 sprites.push(pix)
})
top=0
init(280,80+extra)
sprites.forEach((sprite,i)=>{
 const h=sprite.length/64
 for(let y=0;y<h;y++)pix.set(sprite.subarray(y*64,y*64+64),(H-4-h+y)*W+3+i*70)
})
save('party',4)
