let seed=5;const rand=()=>{seed=(seed*9301+49297)%233280;return seed/233280}
const wcols=['#ffffff','#ffe3ea','#ffd0dc','#fff3c4'];
const hx=h=>[1,3,5].map(i=>parseInt(h.substr(i,2),16));
const mix=(c,op)=>{const a=hx(c),b=hx(BG);return '#'+a.map((v,i)=>Math.round(v*op+b[i]*(1-op)).toString(16).padStart(2,'0')).join('')};
const leaf=(x,y,sc,rot,c,op)=>`<path d="M0 0 C1.2 -2.1 3.5 -2.1 4 0 C3.5 2.1 1.2 2.1 0 0Z" fill="${mix(c,Math.min(1,op))}" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${rot|0}) scale(${sc.toFixed(2)})"/>`;
let BG='#f0527a'
function tree(cx,base,h,tw,trunk,pal,nf){let br='',lv='';
 function grow(x,y,len,ang,w,d){const r=ang*Math.PI/180,x2=x+len*Math.cos(r),y2=y+len*Math.sin(r),bd=(rand()-.5)*len*.25,mx=(x+x2)/2+bd*Math.sin(r),my=(y+y2)/2-bd*Math.cos(r);
  br+=`<path d="M${x.toFixed(2)} ${y.toFixed(2)} Q${mx.toFixed(2)} ${my.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}" stroke="${trunk}" stroke-width="${w.toFixed(3)}" fill="none" stroke-linecap="round"/>`;
  if(d===0||w<.12){for(let i=0;i<6;i++){const rr=rand()*h*.05,a=rand()*6.28;lv+=leaf(x2+rr*Math.cos(a),y2+rr*Math.sin(a),(h/100)*(.9+rand()*.9)*.9,rand()*360,pal[rand()*pal.length|0],.8+rand()*.2)}return}
  const n=d>5?2:(rand()<.35?3:2);for(let i=0;i<n;i++){const sp=n===2?(i?1:-1)*(14+rand()*20):(i-1)*(22+rand()*10);grow(x2,y2,len*(.7+rand()*.12),ang+sp+(rand()-.5)*10,w*.68,d-1)}}
 grow(cx,base,h*.3,-90,tw,8);
 br=`<path d="M${cx-tw*1.3} ${base+.6} C${cx-tw*.6} ${base-h*.03} ${cx-tw*.5} ${base-h*.15} ${cx-tw*.45} ${base-h*.3} L${cx+tw*.45} ${base-h*.3} C${cx+tw*.5} ${base-h*.15} ${cx+tw*.6} ${base-h*.03} ${cx+tw*1.3} ${base+.6}Z" fill="${trunk}"/>`+br;
 let fall='';for(let i=0;i<nf;i++)fall+=leaf(cx+(rand()-.5)*h*.9,base-h*.6+rand()*h*.6,h/100*(.9+rand()*.6),rand()*360,pal[rand()*pal.length|0],.6);
 for(let i=0;i<16;i++)fall+=leaf(cx+(rand()-.5)*h*.75,base-.3+rand()*1.2,h/100*(.9+rand()*.5),(rand()-.5)*60,pal[rand()*pal.length|0],.85);
 return br+lv+fall}
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 30 76 52">'+tree(38,77,37,3.8,'#7a1f3d',wcols,16)+'</svg>'
export default svg
