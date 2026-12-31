(() => {
  const API = (document.querySelector('meta[name="api-base"]')?.content || '').trim().replace(/\/$/, '') || location.origin;
  const $ = id => document.getElementById(id);
  const savedFavorites=(()=>{try{return JSON.parse(localStorage.getItem('nightshift_case_favorites')||'[]')}catch(_){return []}})();
  const readStoredToken=(key)=>{try{return localStorage.getItem(key)||sessionStorage.getItem(key)||''}catch(_){return sessionStorage.getItem(key)||''}};
  const s = { access: readStoredToken('act_access'), refresh: readStoredToken('act_refresh'), user: null, cases: [], selected: null, code: '', busy: false, mode: 'login', filter: 'all', search: '', sort: 'featured', favoritesOnly: false, favorites: new Set(Array.isArray(savedFavorites)?savedFavorites:[]), openCount: 1, pendingOpenRequest: null, pendingOpenFingerprint: null, dailyCaseNextAt: null, dailyCaseAvailable: false, secretCaseUnlocked:false, secretCaseRemaining:10 };
  let soundEnabled=(()=>{try{return localStorage.getItem('nightshift_sound_enabled')!=='false'}catch(_){return true}})();let soundVolume=(()=>{try{const stored=localStorage.getItem('nightshift_sound_volume');if(stored===null)return .72;const n=Number(stored);return Number.isFinite(n)?Math.max(0,Math.min(1,n)):.72}catch(_){return .72}})();let audioCtx=null;let masterGain=null;let soundPulseTimer=null;const themes = { 'ultimate-drop': ['APEX • LEGENDARY','#73552e','#302014'], 'cheat-case':['CHEAT ACCESS','#a5ff00','#142008'], 'daily-jackpot':['DAILY REWARD','#d8b45f','#302313'],  };
  const saveTokens = d => { s.access=d.accessToken||'';s.refresh=d.refreshToken||'';try{if(s.access)localStorage.setItem('act_access',s.access);else localStorage.removeItem('act_access');if(s.refresh)localStorage.setItem('act_refresh',s.refresh);else localStorage.removeItem('act_refresh')}catch(_){if(s.access)sessionStorage.setItem('act_access',s.access);else sessionStorage.removeItem('act_access');if(s.refresh)sessionStorage.setItem('act_refresh',s.refresh);else sessionStorage.removeItem('act_refresh')}sessionStorage.removeItem('act_access');sessionStorage.removeItem('act_refresh'); };
  let refreshPromise=null;
  async function raw(path,opts={},token=s.access){const h={'Content-Type':'application/json',...(opts.headers||{})};if(token)h.Authorization='Bearer '+token;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),30000);let r;try{r=await fetch(API+path,{...opts,headers:h,signal:controller.signal})}catch(error){if(error.name==='AbortError')throw new Error('Сервер долго не отвечает. Попробуй ещё раз через несколько секунд.');throw new Error('Не удалось связаться с сервером. Проверь подключение и доступность API.')}finally{clearTimeout(timeout)}const d=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(d.error||'Ошибка запроса'),{status:r.status});return d;}
  async function refreshSession(){if(!refreshPromise)refreshPromise=raw('/api/auth/refresh',{method:'POST',body:JSON.stringify({refreshToken:s.refresh})},'').then(d=>{saveTokens(d);return d}).finally(()=>{refreshPromise=null});return refreshPromise;}
  async function api(path,opts={}){try{return await raw(path,opts)}catch(e){if(e.status===401&&s.refresh&&!path.startsWith('/api/auth/')){try{await refreshSession();return await raw(path,opts)}catch(x){logoutLocal();throw x}}throw e}}
  function say(id,msg){$(id).textContent=msg}
  function toast(msg){const el=$('toast');el.textContent=msg;el.style.display='block';setTimeout(()=>el.style.display='none',2600)}
  let walletSnapshot=null;
  function walletValues(user){return {points:Number(user?.balance||0),kf:Number(user?.kfBalance||0),bot:Number(user?.botBalance||0),rep:Number(user?.repBalance||0),cheat:Number(user?.cheatBalance||0),mp:Number(user?.mpBalance||0)}}
  function walletCreditToast(currency,amount,balance){
    let host=document.getElementById('walletCreditStack');
    if(!host){host=document.createElement('div');host.id='walletCreditStack';host.className='wallet-credit-stack';host.setAttribute('aria-live','polite');host.setAttribute('aria-atomic','false');document.body.append(host)}
    const item=document.createElement('div');item.className='wallet-credit-toast';
    const icon=document.createElement('span');icon.className='wallet-credit-icon';icon.textContent=currency==='BOT'?'🤖':currency==='CHEAT'?'☣️':currency==='КФ'?'🪙':'💰';
    const copy=document.createElement('div');copy.className='wallet-credit-copy';
    const title=document.createElement('b');title.textContent='БАЛАНС ПОПОЛНЕН';
    const amountText=document.createElement('strong');amountText.textContent='+'+Number(amount).toLocaleString('ru-RU')+' '+currency;
    const total=document.createElement('small');total.textContent='Новый баланс: '+Number(balance).toLocaleString('ru-RU')+' '+currency;
    copy.append(title,amountText,total);item.append(icon,copy);host.append(item);
    requestAnimationFrame(()=>item.classList.add('is-visible'));
    setTimeout(()=>{item.classList.remove('is-visible');setTimeout(()=>item.remove(),350)},6500);
  }
  function rememberWallet(user,notify=false){
    const next=walletValues(user),previous=walletSnapshot;
    walletSnapshot=next;
    if(notify&&previous){
      const labels={points:'БАЛЛЫ',kf:'КФ',bot:'BOT',rep:'REP',cheat:'CHEAT'};
      Object.keys(labels).forEach(key=>{const delta=next[key]-previous[key];if(delta>0)walletCreditToast(labels[key],delta,next[key]);});
    }
    if(s.user){s.user.balance=next.points;s.user.kfBalance=next.kf;s.user.botBalance=next.bot;s.user.repBalance=next.rep;s.user.cheatBalance=next.cheat;s.user.mpBalance=next.mp;updateUser()}
  }
  let walletPollBusy=false;
  async function pollWallet(){
    if(!s.user||walletPollBusy)return;
    walletPollBusy=true;
    try{const data=await api('/api/auth/me');if(data.user&&data.user.id===s.user.id)rememberWallet(data.user,true)}
    catch(_){}
    finally{walletPollBusy=false}
  }
  let presenceTimer=null,presenceBusy=false;
  function currentPresencePage(){
    const active=document.querySelector('[data-dock].active');
    const key=active?.dataset.dock;
    const names={cases:'Каталог кейсов',journalTitle:'История открытий',how:'Как это работает'};
    return names[key]||'Главная';
  }
  async function sendPresence(){
    if(!s.user||presenceBusy||document.hidden)return;
    presenceBusy=true;
    try{await api('/api/auth/presence',{method:'POST',body:JSON.stringify({page:currentPresencePage()})})}catch(_){}finally{presenceBusy=false}
  }
  function startWalletWatcher(){
    walletSnapshot=walletValues(s.user);
    if(!walletPollTimer)walletPollTimer=setInterval(pollWallet,12000);
    sendPresence();
    if(!presenceTimer)presenceTimer=setInterval(sendPresence,20000);
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sendPresence()});
  window.addEventListener('pagehide',()=>{if(presenceTimer){clearInterval(presenceTimer);presenceTimer=null}});

  let walletPollTimer=null;
  function updateUser(){ $('balance').textContent=s.user?Number(s.user.balance).toLocaleString('ru-RU'):'Войдите';if($('botBalance'))$('botBalance').textContent=s.user?Number(s.user.botBalance||0).toLocaleString('ru-RU'):'Войдите';if($('repBalance'))$('repBalance').textContent=s.user?Number(s.user.repBalance||0).toLocaleString('ru-RU'):'Войдите';if($('cheatBalance'))$('cheatBalance').textContent=s.user?Number(s.user.cheatBalance||0).toLocaleString('ru-RU'):'Войдите';if($('mpBalance'))$('mpBalance').textContent=s.user?Number(s.user.mpBalance||0).toLocaleString('ru-RU'):'Войдите';if($('kfBalance'))$('kfBalance').textContent=s.user?Number(s.user.kfBalance||0).toLocaleString('ru-RU'):'Войдите';$('kfWallet')?.classList.toggle('hidden',!['kf','admin'].includes(s.user?.role));$('authOpen').textContent=s.user?(s.user.gameNick||'Аккаунт'):'Войти';$('adminLink').classList.toggle('hidden',s.user?.role!=='admin');if(s.user?.role==='admin')$('adminLink').href='/admin.html';const shopLink=$('kfShopLink');if(shopLink)shopLink.classList.toggle('hidden',!s.user);$('logout').classList.toggle('hidden',!s.user); }

  const DAILY_CASE_COOLDOWN_MS=24*60*60*1000;
  let dailyCaseTicker=null;
  function updateDailyCaseCard(){
    document.querySelectorAll('.daily-case-card').forEach(card=>{
      const timer=card.querySelector('[data-daily-timer]'),copy=card.querySelector('[data-daily-copy]'),button=card.querySelector('.open-btn'),orbit=card.querySelector('.daily-countdown-orbit');
      if(!timer||!copy||!button)return;
      if(!s.user){timer.textContent='--:--:--';copy.textContent='ВОЙДИ, ЧТОБЫ УЧАСТВОВАТЬ';button.disabled=false;button.textContent='ВОЙТИ И ЗАБРАТЬ';card.classList.remove('daily-cooldown');return}
      const remaining=s.dailyCaseNextAt?Math.max(0,Date.parse(s.dailyCaseNextAt)-Date.now()):0;
      if(!s.dailyCaseNextAt||remaining<=0){
        s.dailyCaseAvailable=true;card.classList.remove('daily-cooldown');card.classList.add('daily-ready');
        timer.textContent='ГОТОВ';copy.textContent='БЕСПЛАТНЫЙ DROP ДОСТУПЕН';button.disabled=false;button.textContent='ЗАБРАТЬ';if(orbit)orbit.style.setProperty('--cooldown-progress','100%');if(s.selected?.daily&&$('promoModal').classList.contains('show')){$('openCase').disabled=false;$('openCase').textContent='ЗАБРАТЬ ПРИЗ';say('promoMessage','Твой бесплатный шанс готов!')}
      }else{
        s.dailyCaseAvailable=false;card.classList.add('daily-cooldown');card.classList.remove('daily-ready');
        const seconds=Math.ceil(remaining/1000),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),secs=seconds%60;
        timer.textContent=[hours,minutes,secs].map(v=>String(v).padStart(2,'0')).join(':');copy.textContent='СЛЕДУЮЩИЙ DROP ЧЕРЕЗ';button.disabled=true;button.textContent='⏳ '+timer.textContent;
        if(orbit)orbit.style.setProperty('--cooldown-progress',Math.max(0,Math.min(100,remaining/DAILY_CASE_COOLDOWN_MS*100))+'%');if(s.selected?.daily&&$('promoModal').classList.contains('show')){$('openCase').disabled=true;$('openCase').textContent='⏳ '+timer.textContent;say('promoMessage','Следующий НОЧНОЙ ПОДАРОК будет доступен после 23:59 МСК · '+timer.textContent)}
      }
    });
  }
  async function loadDailyCaseStatus(){
    if(!s.user){s.dailyCaseNextAt=null;s.dailyCaseAvailable=false;updateDailyCaseCard();return}
    try{const status=await api('/api/daily-case/status');s.dailyCaseNextAt=status.nextAvailableAt||null;s.dailyCaseAvailable=!!status.available}
    catch(_){s.dailyCaseAvailable=false}
    updateDailyCaseCard();
    if(!dailyCaseTicker)dailyCaseTicker=setInterval(updateDailyCaseCard,1000);
  }
  const levelFromXp=xp=>Math.floor(Math.sqrt(Math.max(0,Number(xp)||0)/100))+1;
  async function loadProgression(){
    const achievementHost=$('achievementList'),inventoryHost=$('inventoryList');
    if(!s.user){$('xpLevel').textContent='LEVEL 1';$('xpValue').textContent='0 XP';$('xpProgress').style.width='0%';$('xpMeta').textContent='Войди, чтобы накапливать опыт.';$('achievementCount').textContent='0 / 6';$('inventoryCount').textContent='0 ПРЕДМЕТОВ';achievementHost.textContent='Войди, чтобы увидеть достижения.';inventoryHost.textContent='Здесь появятся выигранные призы.';if($('leaderboardList'))$('leaderboardList').textContent='Войди, чтобы увидеть рейтинг.';return}
    try{
      const [p,inv,board]=await Promise.all([api('/api/profile/progression'),api('/api/inventory'),api('/api/leaderboard')]);
      $('xpLevel').textContent='LEVEL '+p.level;$('xpValue').textContent=Number(p.xp).toLocaleString('ru-RU')+' XP';
      const span=Math.max(1,p.nextLevelXp-p.levelStartXp);$('xpProgress').style.width=Math.max(0,Math.min(100,(p.xp-p.levelStartXp)/span*100))+'%';
      $('xpMeta').textContent='До уровня '+(p.level+1)+': '+Math.max(0,p.nextLevelXp-p.xp)+' XP';
      $('achievementCount').textContent=(p.achievements?.length||0)+' / 6';
      achievementHost.replaceChildren();
      const icons={'first-drop':'🎯','ten-drops':'🔥','fifty-drops':'🏆','collector-10':'🎒','rare-drop':'💎','legendary-drop':'👑'};
      if(!p.achievements?.length)achievementHost.textContent='Первые достижения ждут тебя.';
      (p.achievements||[]).forEach(a=>{const row=document.createElement('div');row.className='achievement-item';const icon=document.createElement('span');icon.className='a-icon';icon.textContent=icons[a.code]||'🏅';const copy=document.createElement('div');const title=document.createElement('b');title.textContent=a.title;const desc=document.createElement('small');desc.textContent=a.description;copy.append(title,desc);row.append(icon,copy);achievementHost.append(row)});
      const boardHost=$('leaderboardList');if(boardHost){boardHost.replaceChildren();const leaders=board.leaders||[];if(!leaders.length)boardHost.textContent='Пока нет открытий — стань первым в рейтинге.';leaders.forEach(player=>{const row=document.createElement('div');row.className='leaderboard-row';const rank=document.createElement('span');rank.className='leaderboard-rank';rank.textContent=player.rank===1?'👑':String(player.rank);const copy=document.createElement('div');copy.className='leaderboard-player';const nick=document.createElement('b');nick.textContent=player.gameNick;const position=document.createElement('small');position.textContent=player.position||'Участник арены';copy.append(nick,position);const drops=document.createElement('div');drops.className='leaderboard-drops';drops.textContent=Number(player.drops).toLocaleString('ru-RU');const label=document.createElement('small');label.textContent='ОТКРЫТИЙ';drops.append(label);row.append(rank,copy,drops);boardHost.append(row)})}
      const items=inv.items||[];$('inventoryCount').textContent=items.length+' ПРЕДМЕТОВ';inventoryHost.replaceChildren();
      if(!items.length)inventoryHost.textContent='Пока нет выигранных призов.';
      items.slice(0,12).forEach(item=>{const r=item.rewardSnapshot||{};const row=document.createElement('div');row.className='inventory-item';const icon=document.createElement('span');icon.className='i-icon';icon.textContent=r.icon||'🎁';const copy=document.createElement('div');const name=document.createElement('b');name.textContent=r.name||'Награда';const meta=document.createElement('small');meta.textContent=(r.rarity||'DROP').toUpperCase()+' · '+new Date(item.createdAt).toLocaleDateString('ru-RU');copy.append(name,meta);row.append(icon,copy);inventoryHost.append(row)});
    }catch(e){toast('Не удалось загрузить прогресс: '+e.message)}
  }

  function logoutLocal(){saveTokens({});walletSnapshot=null;s.user=null;s.dailyCaseNextAt=null;s.dailyCaseAvailable=false;updateUser();updateDailyCaseCard();history();}
  function mode(m){s.mode=m;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===m));$('position').classList.toggle('hidden',m!=='register');$('email').placeholder='Nick_Name';$('email').type='text';$('email').required=true;$('authTitle').textContent=m==='register'?'Регистрация':'Вход в аккаунт';$('authSubmit').textContent=m==='register'?'СОЗДАТЬ АККАУНТ':'ВОЙТИ';say('authMessage','');}
  let modalReturnFocus=null;
  let modalScrollY=0;
  let modalBodyStyle=null;
  function syncModalScroll(){
    const opened=!!document.querySelector('.modal.show');
    const body=document.body;
    document.documentElement.classList.toggle('modal-open',opened);
    body.classList.toggle('modal-open',opened);
    if(opened&&!modalBodyStyle){
      modalScrollY=window.scrollY||window.pageYOffset||0;
      modalBodyStyle={position:body.style.position,top:body.style.top,left:body.style.left,right:body.style.right,width:body.style.width};
      body.style.position='fixed';body.style.top=(-modalScrollY)+'px';body.style.left='0';body.style.right='0';body.style.width='100%';
    }else if(!opened&&modalBodyStyle){
      body.style.position=modalBodyStyle.position;body.style.top=modalBodyStyle.top;body.style.left=modalBodyStyle.left;body.style.right=modalBodyStyle.right;body.style.width=modalBodyStyle.width;
      modalBodyStyle=null;window.scrollTo(0,modalScrollY);
    }
  }
  function show(id){
    const modal=$(id);if(!modal)return;
    if(!document.querySelector('.modal.show'))modalReturnFocus=document.activeElement;
    modal.classList.add('show');modal.setAttribute('aria-hidden','false');syncModalScroll();
    const focusTarget=modal.querySelector('input:not([type="hidden"]):not(.hidden),button:not(.hidden)');
    if(focusTarget)requestAnimationFrame(()=>focusTarget.focus({preventScroll:true}));
  }
  function hide(id){
    const modal=$(id);if(!modal)return;
    if(id==='authModal'&&!s.user)return;
    modal.classList.remove('show');modal.setAttribute('aria-hidden','true');syncModalScroll();
    if(!document.querySelector('.modal.show')&&modalReturnFocus&&typeof modalReturnFocus.focus==='function'){
      const target=modalReturnFocus;modalReturnFocus=null;requestAnimationFrame(()=>target.focus({preventScroll:true}));
    }
  }
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape')return;
    const opened=[...document.querySelectorAll('.modal.show')].pop();
    if(opened){e.preventDefault();if(opened.id==='authModal'&&!s.user)return;hide(opened.id)}
  });
  document.querySelectorAll('.modal').forEach(m=>m.setAttribute('aria-hidden','true'));
  $('authOpen').onclick=()=>{mode('login');show('authModal')};document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>mode(b.dataset.mode));document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>hide(b.dataset.close));document.querySelectorAll('.modal').forEach(m=>m.onclick=e=>{if(e.target===m){if(m.id==='authModal'&&!s.user)return;hide(m.id)}});
  $('authForm').onsubmit=async e=>{e.preventDefault();$('authSubmit').disabled=true;say('authMessage','Подождите…');const identity=$('email').value.trim();const body={password:$('password').value};if(s.mode==='register'){body.gameNick=identity;body.position=$('position').value.trim()}else body.gameNick=identity;try{const d=await raw('/api/auth/'+(s.mode==='register'?'register':'login'),{method:'POST',body:JSON.stringify(body)},'');saveTokens(d);s.user=d.user;rememberWallet(d.user,false);startWalletWatcher();updateUser();hide('authModal');$('password').value='';$('email').value='';$('position').value='';await history();await loadProgression();await loadDailyCaseStatus();await loadSecretCaseStatus();renderCases();toast(s.mode==='register'?'Аккаунт создан. Баланс 0 БАЛЛОВ':'Вход выполнен')}catch(x){say('authMessage',x.message)}finally{$('authSubmit').disabled=false}};
  $('logout').onclick=async()=>{try{if(s.refresh)await raw('/api/auth/logout',{method:'POST',body:JSON.stringify({refreshToken:s.refresh})},'')}catch(_){}logoutLocal();mode('register');show('authModal');toast('Вы вышли из аккаунта')};
  function renderCases(){
    const host=$('caseGrid');host.replaceChildren();
    const query=s.search.trim().toLocaleLowerCase('ru-RU');
    const dailyItem=s.cases.map((c,index)=>({c,index})).find(({c})=>c.daily);
    const visible=s.cases.map((c,index)=>({c,index})).filter(({c})=>{
      if(c.daily)return false;
      const categoryMatch=s.filter==='all'||c.category===s.filter;
      const favoriteMatch=!s.favoritesOnly||s.favorites.has(String(c.id));
      const searchMatch=!query||[c.name,c.description,c.slug].some(value=>String(value||'').toLocaleLowerCase('ru-RU').includes(query));
      return categoryMatch&&favoriteMatch&&searchMatch;
    });
    const displayItems=[...(dailyItem?[dailyItem]:[]),...visible];
    if(s.sort==='price-low')visible.sort((a,b)=>Number(a.c.price||0)-Number(b.c.price||0));
    if(s.sort==='price-high')visible.sort((a,b)=>Number(b.c.price||0)-Number(a.c.price||0));
    if(s.sort==='rewards')visible.sort((a,b)=>(b.c.rewards?.length||0)-(a.c.rewards?.length||0));
    visible.sort((a,b)=>Number(b.c.slug==='cheat-case')-Number(a.c.slug==='cheat-case')||Number(b.c.slug==='king-report')-Number(a.c.slug==='king-report')||Number(b.c.slug==='death-to-bots')-Number(a.c.slug==='death-to-bots'));
    const meta=$('caseCollectionMeta');
    if(meta)meta.textContent='ПОКАЗАНО '+visible.length+' ИЗ '+(s.cases.length-(dailyItem?1:0))+' КЕЙСОВ · В ИЗБРАННОМ '+s.favorites.size;
    if(!s.cases.length){host.textContent='Кейсы пока не настроены.';return;}
    if(!visible.length){const empty=document.createElement('div');empty.className='case-load-state';const title=document.createElement('b');title.textContent=s.favoritesOnly?'В ИЗБРАННОМ ПОКА ПУСТО':'НИЧЕГО НЕ НАЙДЕНО';const detail=document.createElement('span');detail.textContent=s.favoritesOnly?'Нажми ☆ на карточке кейса, чтобы сохранить его здесь.':'Измени запрос или выбери другую категорию.';empty.append(title,detail);host.append(empty);}
    displayItems.forEach(({c,index},position)=>{
      const theme=themes[c.slug]||['EXCLUSIVE DROP','#76533a','#251b17'];
      const rarityRank={common:0,uncommon:1,rare:2,epic:3,legendary:4,bomb:5};
      const bestRarity=(Array.isArray(c.rewards)?c.rewards:[]).reduce((best,reward)=>{const rarity=String(reward.rarity||'common').toLowerCase();return (rarityRank[rarity]??0)>(rarityRank[best]??0)?rarity:best},'common');
      const card=document.createElement('article');card.className='case-card case-tier-'+bestRarity+(c.daily?' daily-case-card':'')+(c.secret?' secret-case-card':'')+(c.slug==='bomb99'?' winter-case-card':'')+(c.botCurrency?' bot-case-card':'')+(c.cheatCurrency?' cheat-case-card':'');card.dataset.category=c.category;card.dataset.caseId=String(c.id);card.style.setProperty('--glow',theme[1]);
      const head=document.createElement('div');head.className='case-card-head';
      const badge=document.createElement('span');badge.className='badge';badge.textContent=theme[0];
      const serial=document.createElement('span');serial.className='case-serial';serial.textContent='DROP / '+String(position+1).padStart(2,'0');
      const favorite=document.createElement('button');favorite.type='button';favorite.className='case-fav';favorite.dataset.favIndex=String(index);favorite.setAttribute('aria-label',s.favorites.has(String(c.id))?'Убрать кейс из избранного':'Добавить кейс в избранное');favorite.setAttribute('aria-pressed',String(s.favorites.has(String(c.id))));favorite.textContent=s.favorites.has(String(c.id))?'★':'☆';
      head.append(badge,serial,favorite);
      const visual=document.createElement('div');visual.className='case-visual';
      const aura=document.createElement('span');aura.className='case-visual-aura';aura.setAttribute('aria-hidden','true');
      const orbit=document.createElement('span');orbit.className='case-visual-orbit';orbit.setAttribute('aria-hidden','true');
      const crate=document.createElement('div');crate.className='crate';crate.style.setProperty('--crate1',theme[1]);crate.style.setProperty('--crate2',theme[2]);
      const crateIcon=document.createElement('span');crateIcon.className='crate-icon';crateIcon.textContent=c.icon||'🎁';
      const crateSeal=document.createElement('span');crateSeal.className='crate-seal';crateSeal.textContent='NS';
      crate.append(crateIcon,crateSeal);visual.append(aura,orbit,crate);
      const info=document.createElement('div');info.className='case-info';const title=document.createElement('h3');title.textContent=c.name;const desc=document.createElement('p');desc.textContent=c.description||'';
      const prizeCount=document.createElement('div');prizeCount.className='case-prize-count';prizeCount.textContent='✦ '+(Array.isArray(c.rewards)?c.rewards.length:0)+' НАГРАД В КЕЙСЕ';
      const rarityStrip=document.createElement('div');rarityStrip.className='case-rarity-strip';const counts={};(Array.isArray(c.rewards)?c.rewards:[]).forEach(reward=>{const rarity=String(reward.rarity||'common').toLowerCase();counts[rarity]=(counts[rarity]||0)+1});
      const rarityOrder=['legendary','epic','rare','common','bomb'];const rarityLabels={legendary:'ЛЕГЕНДАРНЫЕ',epic:'ЭПИЧЕСКИЕ',rare:'РЕДКИЕ',common:'ОБЫЧНЫЕ',bomb:'БОМБА'};
      rarityOrder.filter(r=>counts[r]).slice(0,3).forEach(r=>{const chip=document.createElement('span');chip.className='case-rarity-chip rarity-'+r;chip.textContent=rarityLabels[r]+' · '+counts[r];rarityStrip.append(chip)});
      const bottom=document.createElement('div');bottom.className='case-bottom';const price=document.createElement('span');price.className='price';price.textContent=c.daily?'БЕСПЛАТНО · 1 РАЗ В ДЕНЬ':Number(c.price||0).toLocaleString('ru-RU')+(c.botCurrency?' BOT':c.repCurrency?' REP':c.cheatCurrency?' CHEAT':' БАЛЛОВ');
      const actions=document.createElement('div');actions.className='case-bottom-actions';if(c.daily){const cooldown=document.createElement('div');cooldown.className='daily-countdown';const orbit=document.createElement('span');orbit.className='daily-countdown-orbit';orbit.setAttribute('aria-hidden','true');const copyWrap=document.createElement('span');copyWrap.className='daily-countdown-copy';const label=document.createElement('small');label.dataset.dailyCopy='true';label.textContent='ПРОВЕРЯЕМ ДОСТУП';const timerValue=document.createElement('b');timerValue.dataset.dailyTimer='true';timerValue.textContent='--:--:--';copyWrap.append(label,timerValue);cooldown.append(orbit,copyWrap);bottom.append(cooldown)}const preview=document.createElement('button');preview.type='button';preview.className='prize-preview-btn';preview.textContent='🎁 ПРИЗЫ';preview.dataset.index=String(index);const button=document.createElement('button');button.type='button';button.className='open-btn';button.textContent=c.botCurrency?(c.rewards?.length?'ОТКРЫТЬ · 250 BOT':'ПРИЗЫ СКОРО'):c.repCurrency?(c.rewards?.length?'ОТКРЫТЬ · 350 REP':'ПРИЗЫ СКОРО'):c.cheatCurrency?(c.rewards?.length?'ОТКРЫТЬ · 150 CHEAT':'ПРИЗЫ СКОРО'):c.daily?'ЗАБРАТЬ':c.secret?'ОТКРЫТЬ SECRET CASE':'ОТКРЫТЬ';button.disabled=!!((c.botCurrency||c.repCurrency||c.cheatCurrency)&&!c.rewards?.length);button.dataset.index=String(index);actions.append(preview,button);bottom.append(price,actions);info.append(title,desc,prizeCount,rarityStrip,bottom);card.append(head,visual,info);host.append(card);
    });
    const pinned=$('dailyCasePinned');
    if(pinned){pinned.replaceChildren();const dailyCard=host.querySelector('.daily-case-card');if(dailyCard)pinned.append(dailyCard);else pinned.textContent='НОЧНОЙ ПОДАРОК временно недоступен.';}
    updateDailyCaseCard();
  }
  function updateSecretCaseButtons(){
    document.querySelectorAll('.case-card.secret-case-card').forEach(card=>{
      const button=card.querySelector('.open-btn');
      if(!button)return;
      button.disabled=false;
      button.textContent='ОТКРЫТЬ SECRET CASE';
      button.title='';
    });
  }
  async function loadSecretCaseStatus(){
    if(!s.user){s.secretCaseUnlocked=true;s.secretCaseRemaining=0;return}
    try{const status=await api('/api/secret-case/status');s.secretCaseUnlocked=!!status.unlocked;s.secretCaseRemaining=Number(status.remaining)||0}
    catch(_){s.secretCaseUnlocked=true;s.secretCaseRemaining=0}
  }
  async function cases(){
    const host=$('caseGrid');
    host.setAttribute('aria-busy','true');
    if(!s.cases.length){host.replaceChildren();const loading=document.createElement('div');loading.className='case-load-state';loading.textContent='ЗАГРУЖАЕМ КОЛЛЕКЦИЮ КЕЙСОВ…';host.append(loading)}
    try{
      const d=await api('/api/cases');
      s.cases=(Array.isArray(d.cases)?d.cases:[]).filter(c=>!/пробн|trial|test/i.test(String(c.slug||'')+' '+String(c.name||'')));
      await loadSecretCaseStatus();
      renderCases();
    }catch(e){
      host.replaceChildren();
      const state=document.createElement('div');state.className='case-load-state case-load-error';
      const title=document.createElement('b');title.textContent='НЕ УДАЛОСЬ ЗАГРУЗИТЬ КЕЙСЫ';
      const detail=document.createElement('span');detail.textContent=e.message;
      const retry=document.createElement('button');retry.type='button';retry.className='case-retry-btn';retry.dataset.retryCases='true';retry.textContent='ПОВТОРИТЬ ЗАГРУЗКУ';
      state.append(title,detail,retry);host.append(state);
    }finally{host.removeAttribute('aria-busy')}
  }
  $('cases').addEventListener('click',e=>{const favorite=e.target.closest('[data-fav-index]');if(favorite){const index=Number(favorite.dataset.favIndex);const item=s.cases[index];if(!item)return;const id=String(item.id);if(s.favorites.has(id))s.favorites.delete(id);else s.favorites.add(id);try{localStorage.setItem('nightshift_case_favorites',JSON.stringify([...s.favorites]))}catch(_){}renderCases();tapHaptic();return}const preview=e.target.closest('.prize-preview-btn');if(preview){const index=Number(preview.dataset.index);if(Number.isInteger(index)&&s.cases[index])showPrizePreview(s.cases[index]);return}if(e.target.closest('[data-retry-cases]')){cases();return}const button=e.target.closest('.open-btn');if(!button)return;const index=Number(button.dataset.index);if(Number.isInteger(index)&&s.cases[index])choose(index)});
  function showPrizePreview(c){
    const host=$('prizePreviewGrid');
    host.replaceChildren();
    const rewards=Array.isArray(c.rewards)?c.rewards:[];
    // Визуальный список показывает только одну бомбу — первую по исходному порядку.
    let bombShown=false;
    const displayRewards=rewards.filter(r=>{
      const rarity=String(r.rarity||r.type||'').trim().toLowerCase();
      const isBomb=['bomb','бомба'].includes(rarity);
      if(!isBomb)return true;
      if(bombShown)return false;
      bombShown=true;
      return true;
    });
    $('prizePreviewTitle').textContent=c.name||'Состав кейса';
    $('prizePreviewMeta').textContent=c.daily?'БЕСПЛАТНО · 1 РАЗ В СУТКИ · ВЫИГРЫШ НА БАЛАНС':displayRewards.length+' '+(displayRewards.length===1?'награда':displayRewards.length>1&&displayRewards.length<5?'награды':'наград')+' · кейс '+Number(c.price||0).toLocaleString('ru-RU')+(c.botCurrency?' BOT':c.repCurrency?' REP':c.cheatCurrency?' CHEAT':' БАЛЛОВ');
    if(!displayRewards.length){const empty=document.createElement('p');empty.className='muted';empty.textContent='Список наград пока пуст.';host.append(empty)}
    displayRewards.forEach((r,index)=>{
      const rawRarity=String(r.rarity||r.type||'standard').trim().toLowerCase();
      const rarityAliases={обычный:'common',обычная:'common',common:'common',standard:'standard',необычный:'uncommon',uncommon:'uncommon',редкий:'rare',rare:'rare',эпический:'epic',epic:'epic',легендарный:'legendary',legendary:'legendary',бомба:'bomb',bomb:'bomb',проигрыш:'loss',loss:'loss'};
      const rarity=rarityAliases[rawRarity]||rawRarity.replace(/[^a-z0-9_-]/g,'');
      const rarityLabel=String(r.rarity||r.type||'ОБЫЧНЫЙ').replace(/[-_]/g,' ').toUpperCase();
      const item=document.createElement('article');item.className='prize-preview-card rarity-'+rarity;
      const top=document.createElement('div');top.className='prize-preview-card-top';
      const number=document.createElement('span');number.className='prize-preview-number';number.textContent='DROP / '+String(index+1).padStart(2,'0');
      const tag=document.createElement('span');tag.className='prize-preview-rarity';tag.textContent=rarityLabel;top.append(number,tag);
      const iconWrap=document.createElement('div');iconWrap.className='prize-preview-icon-wrap';
      const icon=document.createElement('div');icon.className='prize-preview-icon';icon.textContent=r.icon||'🎁';iconWrap.append(icon);
      const copy=document.createElement('div');copy.className='prize-preview-copy';
      const name=document.createElement('b');name.textContent=r.name||'Награда';
      const detail=document.createElement('small');
      const rewardValue=[r.value,r.price,r.amount].find(v=>v!==undefined&&v!==null&&v!==''&&Number.isFinite(Number(v)));
      detail.textContent=rewardValue!==undefined?Number(rewardValue).toLocaleString('ru-RU')+(c.daily?' ИВ':' БАЛЛОВ'):'ВОЗМОЖНАЯ НАГРАДА';
      copy.append(name,detail);
      item.append(top,iconWrap,copy);host.append(item);
    });
    $('prizePreviewOpen').onclick=()=>{hide('prizePreviewModal');const index=s.cases.indexOf(c);if(index>=0)choose(index)};
    show('prizePreviewModal');
  }
  
  document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{s.filter=b.dataset.filter||'all';document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x===b));renderCases()});
  $('caseSearch').addEventListener('input',e=>{s.search=e.target.value||'';renderCases()});
  $('caseSort').addEventListener('change',e=>{s.sort=e.target.value||'featured';renderCases()});
  $('favoritesToggle').addEventListener('click',()=>{s.favoritesOnly=!s.favoritesOnly;$('favoritesToggle').setAttribute('aria-pressed',String(s.favoritesOnly));$('favoritesToggle').textContent=s.favoritesOnly?'★ ИЗБРАННОЕ':'☆ ИЗБРАННОЕ';renderCases()});
  function tapHaptic(pattern=12){try{if(typeof navigator!=='undefined'&&typeof navigator.vibrate==='function')navigator.vibrate(pattern)}catch(_){}}
  function resultHaptic(reward,lost=false){if(lost){tapHaptic([42,26,68,34,42]);return}const rarity=String(reward?.rarity||'common').toLowerCase();if(rarity==='legendary')tapHaptic([18,24,42,28,72,34,110]);else if(rarity==='epic')tapHaptic([16,24,34,22,48]);else if(rarity==='rare')tapHaptic([14,20,28,18,34]);else tapHaptic([12,18])}
  let roulettePhaseTimer=null;
  let rouletteRevealUnlocked=false;
  let cinematicPrepTimer=null;
  function setRoulettePhase(phase){if(phase==='reveal'&&!rouletteRevealUnlocked)return;if(roulettePhaseTimer){clearTimeout(roulettePhaseTimer);roulettePhaseTimer=null}const host=$('roulettePhase'),label=$('roulettePhaseText'),bar=$('roulettePhaseBar'),step=$('roulettePhaseStep');if(!host||!label||!bar||!step)return;const states={scan:['ПОДКЛЮЧЕНИЕ К СЕРВЕРУ','01 / 04',12],spin:['ПРОКРУТКА • РЕЗУЛЬТАТ ЗАФИКСИРОВАН','02 / 04',48],suspense:['ПОСЛЕДНИЕ СЕКУНДЫ…','03 / 04',78],reveal:['ПРИЗ РАСКРЫТ','04 / 04',100],idle:['ГОТОВ К ЗАПУСКУ','01 / 04',0]};const item=states[phase]||states.idle;host.dataset.phase=phase;label.textContent=item[0];step.textContent=item[1];bar.style.width=item[2]+'%';if(phase==='spin'){playSpinSound()}else if(phase==='suspense'){playSuspenseSound()}else if(phase==='reveal'||phase==='idle'){stopSoundPulse()}}
  function setOpenCount(count){s.openCount=(s.selected?.botCurrency||s.selected?.repCurrency||s.selected?.cheatCurrency)?1:([1,2,3,5].includes(count)?count:1);document.querySelectorAll('[data-open-count]').forEach(button=>button.classList.toggle('hidden',!!(s.selected?.botCurrency||s.selected?.repCurrency||s.selected?.cheatCurrency)));document.querySelectorAll('[data-open-count]').forEach(button=>{const active=Number(button.dataset.openCount)===s.openCount;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))});const batch=s.openCount>1;$('promoCode').classList.toggle('hidden',batch);$('checkPromo').classList.toggle('hidden',batch);if(batch){s.code='';$('promoCode').value=''}const price=Number(s.selected?.price||0);const total=price*s.openCount;if(s.selected?.botCurrency){$('openCase').textContent=s.selected.rewards?.length?'ОТКРЫТЬ ЗА 250 BOT':'ПРИЗЫ СКОРО';$('openCase').disabled=!(s.selected.rewards?.length);say('promoMessage','Отдельная валюта BOT · твой баланс: '+Number(s.user?.botBalance||0).toLocaleString('ru-RU')+' BOT · требуется 250 BOT.');}else if(s.selected?.repCurrency){$('openCase').textContent=s.selected.rewards?.length?'ОТКРЫТЬ ЗА 350 REP':'ПРИЗЫ СКОРО';$('openCase').disabled=!(s.selected.rewards?.length);say('promoMessage','Отдельная валюта REP · твой баланс: '+Number(s.user?.repBalance||0).toLocaleString('ru-RU')+' REP · требуется 350 REP.');}else if(s.selected?.cheatCurrency){$('openCase').textContent=s.selected.rewards?.length?'ОТКРЫТЬ ЗА 150 CHEAT':'ПРИЗЫ СКОРО';$('openCase').disabled=!(s.selected.rewards?.length);say('promoMessage','Отдельная валюта CHEAT · твой баланс: '+Number(s.user?.cheatBalance||0).toLocaleString('ru-RU')+' CHEAT · требуется 150 CHEAT.');}else if(s.selected?.daily){$('openCase').textContent=s.dailyCaseAvailable?'ЗАБРАТЬ ПРИЗ':'НОЧНОЙ ПОДАРОК';$('openCase').disabled=!s.dailyCaseAvailable;say('promoMessage',s.dailyCaseAvailable?'Твой бесплатный шанс готов!':'Следующий подарок будет доступен после 23:59 по Москве.')}else if(s.code){$('openCase').textContent='ОТКРЫТЬ';$('openCase').disabled=false;say('promoMessage','Промокод активирован · открытие бесплатно')}else{$('openCase').textContent=batch?'ОТКРЫТЬ ×'+s.openCount+' ЗА '+total.toLocaleString('ru-RU')+' БАЛЛОВ':'ОТКРЫТЬ ЗА '+price.toLocaleString('ru-RU')+' БАЛЛОВ';say('promoMessage',batch?'Пакет из '+s.openCount+' кейсов · всего '+total.toLocaleString('ru-RU')+' БАЛЛОВ. Списание выполняется одной операцией.':'Стоимость открытия: '+price.toLocaleString('ru-RU')+' БАЛЛОВ')};}
  document.querySelectorAll('[data-open-count]').forEach(button=>button.addEventListener('click',()=>setOpenCount(Number(button.dataset.openCount))));
  function choose(i){tapHaptic();if(!s.user){mode('login');show('authModal');toast('Войди или зарегистрируй аккаунт');return}s.selected=s.cases[i];s.code='';$('promoModal').classList.toggle('daily-case-active',!!s.selected.daily);$('promoTitle').textContent=s.selected.name;$('promoCode').value='';say('result','');$('result').classList.remove('win-result','lose-result');$('checkPromo').classList.toggle('hidden',!!s.selected.daily||!!s.selected.secret||!!s.selected.botCurrency||!!s.selected.repCurrency||!!s.selected.cheatCurrency);$('promoCode').classList.toggle('hidden',!!s.selected.daily||!!s.selected.secret||!!s.selected.botCurrency||!!s.selected.repCurrency||!!s.selected.cheatCurrency);$('openCase').classList.remove('hidden');$('openCase').disabled=!!(s.selected.daily&&s.dailyCaseNextAt&&Date.parse(s.dailyCaseNextAt)>Date.now());$('openCase').textContent=s.selected.daily?(s.dailyCaseAvailable?'ЗАБРАТЬ ПРИЗ':'НОЧНОЙ ПОДАРОК'):'ОТКРЫТЬ КЕЙС';if(s.selected.daily)say('promoMessage',s.dailyCaseAvailable?'Твой бесплатный шанс готов!':'Следующий подарок будет доступен после 23:59 по Москве.');setOpenCount(1);$('reel').classList.add('hidden');$('reel').classList.remove('win','lose','bomb-mode','rare-flash','reel-stopped','batch-mode');$('promoModal').classList.remove('batch-active');show('promoModal')}
  $('checkPromo').onclick=async()=>{const code=$('promoCode').value.trim().toUpperCase();if(!code){say('promoMessage','Введи промокод');return}$('checkPromo').disabled=true;say('promoMessage','Проверяем промокод…');try{await api('/api/promos/validate',{method:'POST',body:JSON.stringify({code,caseId:s.selected.id})});s.code=code;say('promoMessage','Промокод принят сервером');$('checkPromo').classList.add('hidden');$('openCase').classList.remove('hidden');$('openCase').textContent='ОТКРЫТЬ';$('openCase').disabled=false}catch(e){say('promoMessage',e.message)}finally{$('checkPromo').disabled=false}};
  function burstFx(kind){const layer=$('fxLayer');if(!layer)return;const win=kind==='win',palette=win?['#ffe8b5','#e9c98f','#fff7df','#f3d49a']:['#ff435d','#c51f3b','#ff9aa5','#7c172b'];const count=win?(matchMedia('(max-width: 600px)').matches?18:30):(matchMedia('(max-width: 600px)').matches?14:22);for(let i=0;i<count;i++){const el=document.createElement('i');el.className=win?'fx-spark':'fx-shard';el.style.setProperty('--x',(win?50:50)+(Math.random()-.5)*12+'vw');el.style.setProperty('--y',(win?43:43)+(Math.random()-.5)*10+'vh');el.style.setProperty('--size',(win?2+Math.random()*5:4+Math.random()*7)+'px');el.style.setProperty('--tone',palette[i%palette.length]);el.style.setProperty('--dx',((Math.random()-.5)*(win?560:430))+'px');el.style.setProperty('--dy',((Math.random()-.65)*(win?500:420))+'px');el.style.setProperty('--life',(win?'.75':' .55').trim()+(Math.random()*.65)+'s');el.style.setProperty('--spin',((Math.random()-.5)*900)+'deg');layer.append(el);setTimeout(()=>el.remove(),1700)}if(win){const confetti=['#ffd17a','#f04b61','#8de2b5','#e7efff','#b99cff'];for(let i=0;i<(matchMedia('(max-width: 600px)').matches?18:32);i++){const piece=document.createElement('i');piece.className='confetti-piece';piece.style.left=(Math.random()*100)+'%';piece.style.setProperty('--piece',confetti[i%confetti.length]);piece.style.setProperty('--drift',((Math.random()-.5)*330)+'px');piece.style.setProperty('--duration',(2.1+Math.random()*1.8)+'s');piece.style.animationDelay=(Math.random()*.25)+'s';layer.append(piece);setTimeout(()=>piece.remove(),4400)}}}
function celebrateWin(){document.body.classList.remove('result-lose');document.body.classList.add('result-win');burstFx('win');setTimeout(()=>document.body.classList.remove('result-win'),2600)}
let ultraWinTimer=null;
function triggerUltraWin(reward){
  if(String(reward?.rarity||'').toLowerCase()!=='legendary')return;
  const overlay=$('ultraWinOverlay');if(!overlay)return;
  if(ultraWinTimer)clearTimeout(ultraWinTimer);
  $('ultraWinName').textContent=reward?.name||'ЛЕГЕНДАРНЫЙ ПРИЗ';
  $('ultraWinIcon').textContent=reward?.icon||'👑';
  overlay.hidden=false;overlay.classList.remove('active');void overlay.offsetWidth;overlay.classList.add('active');
  tapHaptic([38,24,58,24,100]);
  ultraWinTimer=setTimeout(()=>{overlay.classList.remove('active');ultraWinTimer=setTimeout(()=>{overlay.hidden=true;ultraWinTimer=null},650)},6500);
}
$('ultraWinClose')?.addEventListener('click',()=>{const overlay=$('ultraWinOverlay');if(ultraWinTimer)clearTimeout(ultraWinTimer);overlay.classList.remove('active');ultraWinTimer=setTimeout(()=>{overlay.hidden=true;ultraWinTimer=null},650)});
function celebrateBomb(){document.body.classList.remove('result-win');document.body.classList.add('result-lose');document.body.classList.remove('bomb-flash');void document.body.offsetWidth;document.body.classList.add('bomb-flash');burstFx('lose');setTimeout(()=>{document.body.classList.remove('bomb-flash','result-lose')},900)}
  $('openCase').onclick=async()=>{
    if(s.busy||!s.selected)return;
    s.busy=true;
    // Keep the same request key after an ambiguous network failure: retrying must replay, not charge twice.
    const requestFingerprint=[s.selected.id,s.openCount,s.code||'',!!s.selected.daily].join('|');
    if(!s.selected.daily&&(!s.pendingOpenRequest||s.pendingOpenFingerprint!==requestFingerprint)){s.pendingOpenRequest=globalThis.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,ch=>{const r=Math.random()*16|0;return(ch==='x'?r:(r&3|8)).toString(16)});s.pendingOpenFingerprint=requestFingerprint}
    const requestId=s.pendingOpenRequest;
    // Reset every visible remnant of the previous drop before a new animation starts.
    rouletteRevealUnlocked=false;
    if(cinematicPrepTimer)clearTimeout(cinematicPrepTimer);
    $('result').textContent='';$('result').classList.remove('win-result','lose-result');
    $('promoModal').classList.remove('cinematic-reveal-rare','cinematic-reveal-epic','cinematic-reveal-legendary','cinematic-bomb');
    setRoulettePhase('scan');
    $('promoModal').classList.add('cinematic-active','cinematic-prep');$('cinematicBanner').querySelector('b').textContent='СИСТЕМА ПОДГОТАВЛИВАЕТ ОТКРЫТИЕ';cinematicPrepTimer=setTimeout(()=>{$('promoModal').classList.remove('cinematic-prep');if($('promoModal').classList.contains('cinematic-active'))$('cinematicBanner').querySelector('b').textContent='РЕЗУЛЬТАТ ЗАФИКСИРОВАН СЕРВЕРОМ';cinematicPrepTimer=null},760);
    // Skip the opening tap vibration while isolating the mobile flash; keep reveal/result haptics.
    $('openCase').disabled=true;
    unlockAudio();
    // Sound starts with the confirmed spin phase, after the server response.
    const reel=$('reel');
    // Reset any previous rail before clearing it: never carry a translated or transitioning track into a new spin.
    reel.querySelectorAll('.reel-track').forEach(previousTrack=>{
      previousTrack.style.transition='none';
      previousTrack.style.animation='none';
      previousTrack.style.transform='translate3d(0,0,0)';
      previousTrack.getAnimations?.().forEach(animation=>animation.cancel());
      previousTrack.getBoundingClientRect();
    });
    reel.classList.remove('hidden','win','lose','bomb-mode','rare-flash','reel-stopped','batch-mode','reel-spinning','reel-impact');
    reel.classList.add('reel-spinning');reel.replaceChildren();
    // Bring the roulette into view inside the modal when an opening starts.
    requestAnimationFrame(()=>{
      const box=reel.closest('.box');
      if(!box)return;
      const top=reel.getBoundingClientRect().top-box.getBoundingClientRect().top+box.scrollTop;
      box.scrollTo({top:Math.max(0,top-18),behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    });
    // The roulette is already inside the active modal; avoid scrolling the page on mobile.
    say('result','Сервер определяет результат…');
    const loadingTrack=document.createElement('div');
    loadingTrack.className='reel-track reel-loading';
    const loadingFragment=document.createDocumentFragment();
    for(let i=0;i<8;i++){
      const tile=document.createElement('div');
      tile.className='reel-tile reel-loading-tile';
      tile.append(document.createTextNode(['🎁','✨','◆','💎'][i%4]));
      const small=document.createElement('small');
      small.textContent='NIGHTSHIFT';
      tile.append(small);
      loadingFragment.append(tile);
    }
    loadingTrack.append(loadingFragment);
    reel.append(loadingTrack);
    try{
      const d=s.selected.daily
        ?await api('/api/daily-case/open',{method:'POST',body:'{}'})
        :s.openCount>1
          ?await api('/api/cases/'+encodeURIComponent(s.selected.id)+'/open-batch',{method:'POST',body:JSON.stringify({count:s.openCount,requestId})})
          :await api('/api/cases/'+encodeURIComponent(s.selected.id)+'/open',{method:'POST',body:JSON.stringify({... (s.code?{code:s.code}:{}),requestId})});
      s.pendingOpenRequest=null;s.pendingOpenFingerprint=null;
      setRoulettePhase('spin');
      if(s.openCount>1){
        const rewards=Array.isArray(d.rewards)?d.rewards:[];
        reel.replaceChildren();reel.classList.remove('reel-loading');reel.classList.add('batch-mode');$('promoModal').classList.add('batch-active');
        const grid=document.createElement('div');grid.className='batch-result-grid';
        const batchCards=[];
        rewards.forEach((item,index)=>{
          const card=document.createElement('article');const rarity=String(item.rarity||'common').toLowerCase();
          card.className='batch-result-card batch-suspense';
          const icon=document.createElement('span');icon.className='batch-result-icon';icon.textContent='?';
          const name=document.createElement('b');name.textContent='ПРИЗ СКРЫТ';
          const tier=document.createElement('small');tier.textContent='DROP · '+String(index+1).padStart(2,'0');
          card.append(icon,name,tier);grid.append(card);batchCards.push({card,item,index,rarity});
        });
        reel.append(grid);reel.classList.remove('reel-spinning');reel.classList.add('reel-stopped');
        setRoulettePhase('suspense');tapHaptic([10,22,10]);
        say('result','✦ РЕЗУЛЬТАТ ЗАФИКСИРОВАН…');
        const reducedBatch=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        await new Promise(resolve=>setTimeout(resolve,reducedBatch?420:1450));
        rouletteRevealUnlocked=true;
        rouletteRevealUnlocked=true;
      setRoulettePhase('reveal');
        for(const {card,item,index,rarity} of batchCards){
          const icon=document.createElement('span');icon.className='batch-result-icon';icon.textContent=item.icon||'🎁';
          const name=document.createElement('b');name.textContent=item.name||'Награда';
          const tier=document.createElement('small');tier.textContent=rarity.toUpperCase()+' · '+String(index+1).padStart(2,'0');
          card.className='batch-result-card rarity-'+rarity;card.replaceChildren(icon,name,tier);
          if(!reducedBatch&&index<batchCards.length-1)await new Promise(resolve=>setTimeout(resolve,115));
        }
        reel.classList.add('reel-impact');
        const hasBomb=rewards.some(item=>item.isLoss===true||item.is_loss===true||String(item.rarity||'').toLowerCase()==='bomb');
        const topReward=rewards.find(x=>x.rarity==='legendary')||rewards.find(x=>x.rarity==='epic')||rewards.find(x=>x.rarity==='rare')||rewards[0]||{};if(hasBomb){reel.classList.add('bomb-mode');$('promoModal').classList.add('cinematic-bomb');celebrateBomb();playBombSound();resultHaptic({},true)}else{$('promoModal').classList.add('cinematic-reveal-'+String(topReward.rarity||'rare').toLowerCase());celebrateWin();playRewardSound(topReward.rarity||'rare');resultHaptic(topReward);triggerUltraWin(topReward)}
        say('result','✦ ОТКРЫТО КЕЙСОВ: '+rewards.length+' · ПОЛУЧЕНО ПРИЗОВ: '+rewards.length);
        if(d.balance!==undefined&&s.user){s.user.balance=d.balance;updateUser()}if(d.xp!==undefined)await loadProgression()
        $('result').classList.toggle('lose-result',hasBomb);$('result').classList.toggle('win-result',!hasBomb);
        s.code='';await history();return;
      }
      const reward=d.reward||{};
      const options=Array.isArray(s.selected.rewards)&&s.selected.rewards.length?s.selected.rewards:[reward];
      const track=document.createElement('div');
      track.className='reel-track reel-final';
      const fragment=document.createDocumentFragment();
      const winnerIndex=28;
      const makeTile=(item,isWinner=false)=>{
        const tile=document.createElement('div');
        tile.className='reel-tile'+(['rare','epic','legendary'].includes(item.rarity)?' rarity-'+item.rarity:'')+(isWinner?' reel-winner':'');
        const icon=document.createElement('span');
        icon.textContent=item.icon||'🎁';
        tile.append(icon);
        const small=document.createElement('small');
        small.textContent=item.name||'Награда';
        tile.append(small);
        return tile;
      };
      for(let i=0;i<winnerIndex;i++){
        const item=options[Math.floor(Math.random()*options.length)]||reward;
        fragment.append(makeTile(item));
      }
      const winner=makeTile(reward,true);
      fragment.append(winner);
      for(let i=0;i<4;i++){
        const item=options[Math.floor(Math.random()*options.length)]||reward;
        fragment.append(makeTile(item));
      }
      track.append(fragment);
      // Establish the exact start frame with transitions disabled before measuring the winner.
      track.style.transition='none';
      track.style.animation='none';
      track.style.transform='translate3d(0,0,0)';
      track.style.willChange='transform';
      loadingTrack.replaceWith(track);
      track.getBoundingClientRect();
      const marker=document.createElement('div');
      marker.className='reel-marker';
      marker.setAttribute('aria-hidden','true');
      reel.append(marker);
      // Keep the rail in a fixed-height lane and animate only X. This avoids
      // percentage-Y transforms being recalculated when Telegram changes its viewport.
      track.style.transition='none';
      track.style.transform='translate3d(0,0,0)';
      track.getBoundingClientRect();
      const getTargetX=()=>reel.clientWidth/2-(winner.offsetLeft+winner.offsetWidth/2);
      let targetX=getTargetX();
      const reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const duration=reduced?900:7400;
      await new Promise(resolve=>{
        let finished=false;
        const cleanup=()=>{
          track.removeEventListener('transitionend',onEnd);
          window.removeEventListener('resize',retarget);
          window.visualViewport?.removeEventListener('resize',retarget);
          document.removeEventListener('visibilitychange',onVisible);
        };
        const finish=()=>{if(finished)return;finished=true;cleanup();resolve()};
        const onEnd=e=>{if(e.target===track&&e.propertyName==='transform')finish()};
        const retarget=()=>{
          if(finished)return;
          targetX=getTargetX();
          track.style.transform='translate3d('+targetX+'px,0,0)';
        };
        const onVisible=()=>{if(!document.hidden)retarget()};
        track.addEventListener('transitionend',onEnd);
        window.addEventListener('resize',retarget,{passive:true});
        window.visualViewport?.addEventListener('resize',retarget,{passive:true});
        document.addEventListener('visibilitychange',onVisible);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          track.style.transition='transform '+duration+'ms cubic-bezier(.075,.78,.12,1)';
          track.style.transform='translate3d('+targetX+'px,0,0)';
        }));
        setTimeout(finish,duration+650);
      });
      track.style.transition='none';
      track.style.transform='translate3d('+targetX+'px,0,0)';
      reel.classList.remove('reel-spinning');reel.classList.add('reel-stopped');
      setRoulettePhase('suspense');tapHaptic([10,22,10]);
      say('result','✦ РЕЗУЛЬТАТ ЗАФИКСИРОВАН…');
      const reducedReveal=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      await new Promise(resolve=>setTimeout(resolve,reducedReveal?420:1450));
      setRoulettePhase('reveal');
      reel.classList.add('reel-impact');tapHaptic([9,13,9]);
      const lossText=[reward.name,reward.type,reward.kind,reward.slug,reward.icon].filter(Boolean).join(' ').toLowerCase();
      const lost=reward.isLoss===true||reward.is_loss===true||reward.isBomb===true||reward.is_bomb===true||String(reward.rarity||'').toLowerCase()==='bomb'||['bomb','loss','mine'].includes(String(reward.type||reward.kind||'').toLowerCase())||/(бомб|bomb|мина|mine)/i.test(lossText);
      reel.classList.add(lost?'lose':'win');
      if(!lost&&['rare','epic','legendary'].includes(reward.rarity))reel.classList.add('rare-flash');
      if(lost){reel.classList.add('bomb-mode');$('promoModal').classList.add('cinematic-bomb');celebrateBomb()}else{$('promoModal').classList.add('cinematic-reveal-'+String(reward.rarity||'rare').toLowerCase());celebrateWin();triggerUltraWin(reward)}
      resultHaptic(reward,lost);
      say('result',(lost?'💥 БОМБА • ПРОИГРЫШ: ':'✦ ПОБЕДА • НАГРАДА: ')+(reward.name||'Награда'));
      if(d.balance!==undefined&&s.user)s.user.balance=d.balance;if(d.botBalance!==undefined&&s.user)s.user.botBalance=d.botBalance;if(d.repBalance!==undefined&&s.user)s.user.repBalance=d.repBalance;if(d.cheatBalance!==undefined&&s.user)s.user.cheatBalance=d.cheatBalance;updateUser();
      if(s.selected.daily){s.dailyCaseNextAt=d.nextAvailableAt||new Date(Date.now()+DAILY_CASE_COOLDOWN_MS).toISOString();s.dailyCaseAvailable=false;updateDailyCaseCard();toast('НОЧНОЙ ПОДАРОК: '+(d.reward?.name||'приз получен')+' · сохранено в инвентаре');await loadDailyCaseStatus();await loadProgression()}
      if(lost)playBombSound();else playRewardSound(reward.rarity);
      $('result').classList.toggle('lose-result',lost);
      $('result').classList.toggle('win-result',!lost);
      s.code='';
      await Promise.all([history(),loadSecretCaseStatus()]);updateSecretCaseButtons();
    }catch(e){if(e.status&&e.status<500){s.pendingOpenRequest=null;s.pendingOpenFingerprint=null;}if(s.selected?.daily&&e.status===409){try{const status=await api('/api/daily-case/status');s.dailyCaseNextAt=status.nextAvailableAt||e.nextAvailableAt||null;updateDailyCaseCard()}catch(_){}}reel.classList.remove('reel-loading','reel-stopped','win','lose','bomb-mode','rare-flash','reel-spinning','reel-impact');$('promoModal').classList.remove('cinematic-prep','cinematic-reveal-rare','cinematic-reveal-epic','cinematic-reveal-legendary','cinematic-bomb');reel.replaceChildren();reel.classList.add('hidden');say('result','Не удалось открыть кейс: '+e.message);$('result').classList.remove('win-result','lose-result');toast('Связь прервалась. Перед повтором проверь баланс и историю открытий.');}
    finally{s.busy=false;if(roulettePhaseTimer)clearTimeout(roulettePhaseTimer);roulettePhaseTimer=setTimeout(()=>setRoulettePhase('idle'),1800);$('openCase').disabled=!!(s.selected?.daily&&s.dailyCaseNextAt&&Date.parse(s.dailyCaseNextAt)>Date.now());setTimeout(()=>$('promoModal').classList.remove('cinematic-active','cinematic-prep','cinematic-reveal-rare','cinematic-reveal-epic','cinematic-reveal-legendary','cinematic-bomb'),2400)}
  };
  async function history(){const host=$('journalList');host.replaceChildren();if(!s.user){const p=document.createElement('p');p.className='muted';p.textContent='Войди в аккаунт, чтобы видеть историю.';host.append(p);return}try{const d=await api('/api/history');if(!d.history?.length){const p=document.createElement('p');p.className='muted';p.textContent='История пока пуста.';host.append(p);return}d.history.forEach(x=>{const row=document.createElement('div');row.className='journal-entry';const r=x.rewardSnapshot||{};const icon=document.createElement('span');icon.className='j-icon';icon.textContent=r.icon||'🎁';const copy=document.createElement('div');copy.className='j-copy';const b=document.createElement('b');b.textContent=r.name||'Награда';const small=document.createElement('small');small.textContent=(x.case?.name||'Кейс')+' · '+new Date(x.createdAt).toLocaleString('ru-RU');copy.append(b,small);const status=document.createElement('span');status.className='j-status';status.textContent=(r.isLoss||r.is_loss||r.isBomb||r.is_bomb||String(r.rarity||'').toLowerCase()==='bomb')?'BOMB':'DROP';row.append(icon,copy,status);host.append(row)})}catch(e){const p=document.createElement('p');p.className='muted';p.textContent='Не удалось загрузить историю: '+e.message;host.append(p)}await loadProgression()}
  $('refreshHistory').onclick=history;
  async function restore(){if(s.refresh){try{const d=await raw('/api/auth/refresh',{method:'POST',body:JSON.stringify({refreshToken:s.refresh})},'');saveTokens(d);s.user=d.user}catch(_){logoutLocal()}}else if(s.access){try{s.user=(await raw('/api/auth/me')).user}catch(_){logoutLocal()}}updateUser();if(s.user)startWalletWatcher();await cases();await history();await loadProgression();await loadDailyCaseStatus()}
  async function loadLiveDrops(){try{const d=await api('/api/live-drops');const track=$('liveTrack');track.replaceChildren();const drops=d.drops||[];if(!drops.length){const empty=document.createElement('span');empty.className='live-prize-card live-prize-empty';empty.textContent='🎁 ОЖИДАЕМ ПРИЗЫ';track.append(empty);track.style.animation='none';return}track.style.animation='';const build=(x,index)=>{const reward=x.reward||{};const rarity=String(reward.rarity||'common').toLowerCase();const jackpot=rarity==='legendary'&&!reward.isLoss&&!reward.is_loss;const item=document.createElement('span');item.className='live-prize-card'+(index===0?' live-item-new':'')+(jackpot?' live-jackpot':'')+(['rare','epic','legendary'].includes(rarity)?' rarity-'+rarity:'');const icon=document.createElement('span');icon.className='live-prize-icon';icon.textContent=reward.icon||'🎁';const copy=document.createElement('span');copy.className='live-prize-copy';const name=document.createElement('b');name.textContent=reward.name||'Награда';const tier=document.createElement('small');tier.textContent=rarity.toUpperCase();copy.append(name,tier);item.append(icon,copy);item.title=(reward.name||'Награда')+' · '+rarity.toUpperCase();item.setAttribute('aria-label',item.title);return item};const fragment=document.createDocumentFragment();for(let pass=0;pass<2;pass++){drops.forEach((x,i)=>{fragment.append(build(x,i));const sep=document.createElement('span');sep.className='live-separator';sep.textContent='✦';fragment.append(sep)})}track.append(fragment)}catch(_){$('liveTrack').textContent='Лента временно недоступна'}}function escapeText(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}function maskNick(n){return String(n||'Игрок').split('_').map(x=>x.length<3?x[0]+'*':x.slice(0,2)+'***').join('_')}function ensureAudio(){if(!soundEnabled)return null;try{if(!audioCtx){audioCtx=new (window.AudioContext||window.webkitAudioContext)();masterGain=audioCtx.createGain();masterGain.gain.value=soundVolume;masterGain.connect(audioCtx.destination)}if(audioCtx.state==='suspended')audioCtx.resume();return audioCtx}catch(_){return null}}
 function setSoundVolume(value){soundVolume=Math.max(0,Math.min(1,Number(value)||0));if(masterGain&&audioCtx)masterGain.gain.setTargetAtTime(soundVolume,audioCtx.currentTime,.035);try{localStorage.setItem('nightshift_sound_volume',String(soundVolume))}catch(_){}const slider=$('soundVolume');if(slider)slider.value=String(Math.round(soundVolume*100));}
 function synth(freq,duration=.12,wave='sine',volume=.045,slide=0,delay=0){const ctx=ensureAudio();if(!ctx)return;const start=ctx.currentTime+delay,osc=ctx.createOscillator(),gain=ctx.createGain();osc.type=wave;osc.frequency.setValueAtTime(Math.max(35,freq),start);if(slide)osc.frequency.exponentialRampToValueAtTime(Math.max(35,freq+slide),start+duration);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),start+.012);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);osc.connect(gain);gain.connect(masterGain);osc.start(start);osc.stop(start+duration+.025)}
 function noiseBurst(duration=.12,volume=.025,delay=0,filterFreq=1800){const ctx=ensureAudio();if(!ctx)return;const length=Math.max(1,Math.floor(ctx.sampleRate*duration)),buffer=ctx.createBuffer(1,length,ctx.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<length;i++)data[i]=(Math.random()*2-1)*(1-i/length);const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain(),start=ctx.currentTime+delay;source.buffer=buffer;filter.type='lowpass';filter.frequency.setValueAtTime(filterFreq,start);gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(Math.max(.0002,volume),start+.008);gain.gain.exponentialRampToValueAtTime(.0001,start+duration);source.connect(filter);filter.connect(gain);gain.connect(masterGain);source.start(start);source.stop(start+duration+.02)}
 function unlockAudio(){ensureAudio()}
 function stopSoundPulse(){if(soundPulseTimer){clearInterval(soundPulseTimer);soundPulseTimer=null}}
 function playButtonTapSound(button){if(!soundEnabled||!button||button.disabled||button.getAttribute('aria-disabled')==='true')return;const isPrimary=button.classList.contains('primary')||button.classList.contains('mission-claim')||button.id==='authSubmit';const isClose=button.classList.contains('x')||button.hasAttribute('data-close');if(isPrimary){synth(760,.055,'triangle',.035,-210,0);synth(1180,.045,'sine',.018,-260,.026);noiseBurst(.035,.012,.008,3600)}else if(isClose){synth(510,.07,'sine',.026,-190,0);noiseBurst(.025,.008,.01,1900)}else{synth(920,.045,'triangle',.027,-310,0);synth(1480,.032,'sine',.012,-420,.018);noiseBurst(.022,.008,.006,4200)}}
 function handleButtonSound(event){const button=event.target&&event.target.closest?event.target.closest('button,[role="button"],input[type="button"],input[type="submit"]'):null;if(!button)return;playButtonTapSound(button)}
 document.addEventListener('pointerdown',handleButtonSound,true);
 document.addEventListener('keydown',event=>{if(event.repeat||!(event.key==='Enter'||event.key===' '))return;handleButtonSound(event)},true);
 function playSpinSound(){if(!soundEnabled)return;stopSoundPulse();synth(74,1.05,'sine',.032,34,0);synth(148,.9,'triangle',.018,310,.08);synth(296,.72,'sine',.012,420,.16);let t=.08;for(let i=0;i<12;i++){const p=i/11;synth(660-p*250,.055,'sine',.009+p*.006,-48,t);if(i%3===0)noiseBurst(.025,.006,t,2100);t+=.065+i*.006}noiseBurst(.16,.009,.82,1200)}
 function playSuspenseSound(){if(!soundEnabled)return;stopSoundPulse();synth(55,1.05,'sine',.052,7,0);synth(110,.85,'triangle',.018,-8,.1);for(let i=0;i<3;i++){const t=.16+i*.4;synth(82,.16,'sine',.052,-10,t);synth(55,.24,'triangle',.032,-5,t+.14);noiseBurst(.035,.01,t,680)}synth(392,.38,'sine',.018,-170,1.18)}
 function playRewardSound(rarity='common'){if(!soundEnabled)return;const tier=String(rarity||'common').toLowerCase();const notes=tier==='legendary'?[392,523,659,784,1047,1319,1568]:tier==='epic'?[392,494,587,784,988]:tier==='rare'?[349,440,523,698]:[392,494,587];notes.forEach((n,i)=>synth(n,tier==='legendary'?.38:.27,tier==='legendary'?'triangle':'sine',tier==='legendary'?.062:.038,tier==='legendary'?72:42,.045+i*(tier==='legendary'?.12:.115)));if(tier==='legendary'){noiseBurst(.32,.018,.48,3600);synth(196,.82,'sine',.032,65,.58);synth(784,.5,'triangle',.018,120,.72)}else if(tier==='epic'){noiseBurst(.18,.012,.36,2800);synth(196,.5,'sine',.02,36,.44)}}
 function playBombSound(){if(!soundEnabled)return;stopSoundPulse();noiseBurst(.42,.055,0,420);synth(125,.65,'sawtooth',.075,-88,0);synth(58,.85,'triangle',.075,-25,.13);synth(310,.22,'square',.022,-260,.08);synth(720,.12,'sawtooth',.016,-500,.2)}
 function updateSoundButton(){const button=$('soundToggle');if(button){button.textContent=soundEnabled?'◖)) ЗВУК':'◖× ЗВУК';button.setAttribute('aria-pressed',String(soundEnabled));button.title=soundEnabled?'Выключить звуковые эффекты':'Включить звуковые эффекты'}window.dispatchEvent(new CustomEvent('nightshift:soundchange',{detail:{enabled:soundEnabled}}))}
 $('soundToggle').onclick=()=>{soundEnabled=!soundEnabled;try{localStorage.setItem('nightshift_sound_enabled',String(soundEnabled))}catch(_){}updateSoundButton();if(soundEnabled){unlockAudio();playRewardSound('rare')}else stopSoundPulse()};
 const soundSlider=$('soundVolume');if(soundSlider){soundSlider.value=String(Math.round(soundVolume*100));soundSlider.addEventListener('input',event=>setSoundVolume(event.target.value/100));soundSlider.addEventListener('change',()=>{if(soundEnabled&&soundVolume>0){unlockAudio();synth(660,.09,'sine',.025)}})}
 updateSoundButton();document.addEventListener('pointerdown',unlockAudio,{once:true});document.addEventListener('keydown',unlockAudio,{once:true});loadLiveDrops();setInterval(loadLiveDrops,15000);
  // Installable mobile web app
  let deferredInstallPrompt=null;
  const installButton=$('installApp');
  const standalone=window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
  const isAppleMobile=/iphone|ipad|ipod/i.test(navigator.userAgent);
  if(installButton&&isAppleMobile&&!standalone)installButton.classList.add('ready');
  if(installButton&&!standalone){
    window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstallPrompt=event;installButton.classList.add('ready')});
    installButton.addEventListener('click',async()=>{
      if(deferredInstallPrompt){deferredInstallPrompt.prompt();const choice=await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;installButton.classList.remove('ready');if(choice?.outcome==='accepted')toast('NIGHTSHIFT устанавливается')}
      else if(/iphone|ipad|ipod/i.test(navigator.userAgent)){toast('Нажми «Поделиться» и выбери «На экран Домой»')}
      else{toast('Открой меню браузера и выбери «Установить приложение»')}
    });
    window.addEventListener('appinstalled',()=>{installButton.classList.remove('ready');toast('NIGHTSHIFT добавлен на главный экран')});
  }
  if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}))}
  const mobileAccountButton=$('mobileAccountButton');
  if(mobileAccountButton)mobileAccountButton.addEventListener('click',()=>{mode('login');show('authModal')});
  const dockLinks=[...document.querySelectorAll('[data-dock]')];
  dockLinks.forEach(link=>link.addEventListener('click',()=>{dockLinks.forEach(item=>item.classList.toggle('active',item===link))}));
  if('IntersectionObserver' in window){
    const dockObserver=new IntersectionObserver(entries=>{
      const visible=entries.filter(entry=>entry.isIntersecting).sort((x,y)=>y.intersectionRatio-x.intersectionRatio)[0];
      if(!visible)return;
      const activeId=visible.target.id==='journalTitle'?'journalTitle':visible.target.id;
      dockLinks.forEach(link=>link.classList.toggle('active',link.dataset.dock===activeId));
    },{rootMargin:'-25% 0px -58% 0px',threshold:[0,.15,.4]});
    ['cases','journalTitle','how'].forEach(id=>{const target=$(id);if(target)dockObserver.observe(target)});
  }

  // Motion polish: pointer-responsive case cards and lightweight press ripples.
  const finePointer=window.matchMedia('(hover:hover) and (pointer:fine)').matches;
  if(finePointer){
    const caseGrid=$('caseGrid');let tiltFrame=0,tiltEvent=null,lastTiltCard=null;
    caseGrid.addEventListener('pointermove',event=>{
      tiltEvent=event;if(tiltFrame)return;
      tiltFrame=requestAnimationFrame(()=>{tiltFrame=0;const ev=tiltEvent;tiltEvent=null;const card=ev.target.closest('.case-card');
        if(lastTiltCard&&lastTiltCard!==card){lastTiltCard.style.setProperty('--ns-tilt-x','0deg');lastTiltCard.style.setProperty('--ns-tilt-y','0deg')}
        if(!card){lastTiltCard=null;return}const rect=card.getBoundingClientRect();if(!rect.width||!rect.height)return;
        const px=(ev.clientX-rect.left)/rect.width-.5,py=(ev.clientY-rect.top)/rect.height-.5;
        card.style.setProperty('--ns-tilt-x',(-py*2.2).toFixed(2)+'deg');card.style.setProperty('--ns-tilt-y',(px*2.8).toFixed(2)+'deg');lastTiltCard=card;
      });
    },{passive:true});
    caseGrid.addEventListener('pointerleave',()=>{if(lastTiltCard){lastTiltCard.style.setProperty('--ns-tilt-x','0deg');lastTiltCard.style.setProperty('--ns-tilt-y','0deg');lastTiltCard=null}},true);
  }
  document.addEventListener('pointerdown',event=>{
    const button=event.target.closest('button');
    if(!button||button.disabled||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const rect=button.getBoundingClientRect();
    const ripple=document.createElement('span');
    ripple.className='ns-ripple';
    ripple.style.left=(event.clientX?event.clientX-rect.left:rect.width/2)+'px';
    ripple.style.top=(event.clientY?event.clientY-rect.top:rect.height/2)+'px';
    button.append(ripple);
    setTimeout(()=>ripple.remove(),700);
  },{passive:true});

  // Keep the primary navigation in sync with the section currently in view.
  const primaryNav=document.querySelector('.nav nav[aria-label="Основная навигация"]');
  if(primaryNav){
    const primaryLinks=[...primaryNav.querySelectorAll('a[href^="#"]')];
    const primaryTargets=primaryLinks.map(link=>$(decodeURIComponent(link.hash.slice(1)))).filter(Boolean);
    const setPrimaryActive=id=>primaryLinks.forEach(link=>{
      const active=link.hash==='#'+id;
      if(active)link.setAttribute('aria-current','location');else link.removeAttribute('aria-current');
    });
    primaryLinks.forEach(link=>link.addEventListener('click',()=>setPrimaryActive(link.hash.slice(1))));
    if('IntersectionObserver' in window){
      const primaryObserver=new IntersectionObserver(entries=>{
        const current=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
        if(current)setPrimaryActive(current.target.id);
      },{rootMargin:'-120px 0px -62% 0px',threshold:[0,.12,.3]});
      primaryTargets.forEach(target=>primaryObserver.observe(target));
    }
  }

  mode('register');updateUser();restore().then(()=>{if(!s.user){mode('register');show('authModal')}});
})();