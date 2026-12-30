/* NIGHTSHIFT ULTIMATE MOTION + SOUND LAYER · REFINED */
(()=>{'use strict';
if(window.__nightshiftMotionV3)return;window.__nightshiftMotionV3=true;
const reduce=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false;
let enabled=true,ctx=null,master=null,lastSound=0;
try{enabled=localStorage.getItem('nightshift_ultimate_sound')!=='off'}catch(_){}
const audio=()=>{if(!enabled)return null;try{if(!ctx){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return null;ctx=new AC();master=ctx.createGain();master.gain.value=.15;master.connect(ctx.destination)}if(ctx.state==='suspended')ctx.resume();return ctx}catch(_){return null}};
function tone(freq=440,duration=.08,type='sine',volume=.2,slide=0){const c=audio();if(!c)return;const o=c.createOscillator(),g=c.createGain(),now=c.currentTime;o.type=type;o.frequency.setValueAtTime(freq,now);if(slide)o.frequency.exponentialRampToValueAtTime(Math.max(30,freq+slide),now+duration);g.gain.setValueAtTime(.0001,now);g.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),now+.012);g.gain.exponentialRampToValueAtTime(.0001,now+duration);o.connect(g);g.connect(master);o.start(now);o.stop(now+duration+.02)}
function sound(kind){if(!enabled||reduce&&kind==='hover')return;const now=Date.now();if(now-lastSound<65)return;lastSound=now;
 if(kind==='hover')tone(560,.03,'sine',.025,65);
 else if(kind==='click'){tone(340,.05,'triangle',.08,110);setTimeout(()=>tone(590,.055,'sine',.045,65),42)}
 else if(kind==='success'){tone(440,.12,'sine',.13,150);setTimeout(()=>tone(660,.16,'sine',.11,190),105);setTimeout(()=>tone(880,.2,'triangle',.09,130),215)}
 else if(kind==='error'){tone(185,.15,'sawtooth',.07,-55);setTimeout(()=>tone(125,.16,'sine',.05,-25),105)}
 else if(kind==='open'){tone(210,.2,'sawtooth',.065,480);setTimeout(()=>tone(420,.22,'triangle',.08,430),155)}
}
function mount(){
 if(!document.body)return;
 if(!document.querySelector('.ns-sound-toggle')&&!document.querySelector('#soundToggle,.sound-toggle')){
  const btn=document.createElement('button');btn.className='ns-sound-toggle';btn.type='button';btn.setAttribute('aria-label','Звуковые эффекты');btn.setAttribute('aria-pressed',String(enabled));btn.title=enabled?'Звуковые эффекты: включены':'Звуковые эффекты: выключены';btn.textContent=enabled?'♫':'♪';
  btn.addEventListener('click',()=>{enabled=!enabled;try{localStorage.setItem('nightshift_ultimate_sound',enabled?'on':'off')}catch(_){}btn.textContent=enabled?'♫':'♪';btn.setAttribute('aria-pressed',String(enabled));btn.title=enabled?'Звуковые эффекты: включены':'Звуковые эффекты: выключены';if(enabled)sound('success')});document.body.appendChild(btn);
 }
 let bar=document.querySelector('.ns-progress');if(!bar){bar=document.createElement('div');bar.className='ns-progress';bar.setAttribute('aria-hidden','true');document.body.appendChild(bar)}
 let ticking=false;const update=()=>{const max=document.documentElement.scrollHeight-window.innerHeight;bar.style.width=(max>0?Math.min(100,Math.max(0,window.scrollY/max*100)):0)+'%';ticking=false};
 if(!window.__nsProgressBound){window.__nsProgressBound=true;window.addEventListener('scroll',()=>{if(!ticking){ticking=true;requestAnimationFrame(update)}},{passive:true});window.addEventListener('resize',update,{passive:true})}update();
}
const selector='.hero,.section-head,.case-card,.case,.roulette-card,.reward-card,.progress-card,.how-card,.panel,.shop-card,.product-card,.admin-section-nav,.case-studio';
let io=null;const seen=new WeakSet();
function observe(root=document){
 const nodes=[];if(root.matches?.(selector))nodes.push(root);root.querySelectorAll?.(selector).forEach(n=>nodes.push(n));
 nodes.forEach((el,i)=>{if(seen.has(el))return;seen.add(el);if(reduce||!io){el.classList.add('ns-in');return}el.classList.add('ns-reveal');el.style.setProperty('--ns-enter-delay',Math.min(i%6,5)*55+'ms');io.observe(el)});
}
function particles(x,y){if(reduce)return;for(let i=0;i<9;i++){const p=document.createElement('i');p.className='ns-particle';const a=Math.PI*2*i/9,d=24+Math.random()*38;p.style.left=x+'px';p.style.top=y+'px';p.style.setProperty('--dx',Math.cos(a)*d+'px');p.style.setProperty('--dy',Math.sin(a)*d+'px');document.body.appendChild(p);setTimeout(()=>p.remove(),800)}}
const cards='.case-card,.case,.shop-card,.product-card,.roulette-card,.reward-card,.stat-card,.history-card';
document.addEventListener('pointermove',e=>{if(reduce||e.pointerType!=='mouse')return;const el=e.target.closest(cards);if(!el)return;const r=el.getBoundingClientRect();el.style.setProperty('--ns-pointer-x',Math.round((e.clientX-r.left)/r.width*100)+'%');el.style.setProperty('--ns-pointer-y',Math.round((e.clientY-r.top)/r.height*100)+'%')},{passive:true});
document.addEventListener('pointerleave',e=>{const el=e.target.closest?.(cards);if(el){el.style.removeProperty('--ns-pointer-x');el.style.removeProperty('--ns-pointer-y')}},{capture:true,passive:true});
document.addEventListener('pointerover',e=>{const el=e.target.closest('button,a,.case-card,.case,.shop-card');if(!el||el.contains(e.relatedTarget))return;sound('hover')},{passive:true});
document.addEventListener('click',e=>{const el=e.target.closest('button,a,[role="button"],.case-card,.case,.shop-card');if(!el)return;const label=(el.innerText||el.getAttribute('aria-label')||'').toLowerCase();if(/ошиб|недостат|недоступ|отказ/.test(label))sound('error');else if(/открыть|крут|испытать/.test(label))sound('open');else sound('click');if(el.matches('.case-card,.case,.shop-card')||/открыть|крут/.test(label))particles(e.clientX,e.clientY)},{passive:true});
function start(){mount();if(!reduce&&'IntersectionObserver'in window)io=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('ns-in');io.unobserve(entry.target)}}),{threshold:.07,rootMargin:'0px 0px -28px 0px'});observe();const mo=new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(node.nodeType===1)observe(node)})));mo.observe(document.body,{childList:true,subtree:true})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();