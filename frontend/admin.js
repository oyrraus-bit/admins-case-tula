(() => {
 const API=(document.querySelector('meta[name="api-base"]')?.content||location.origin).replace(/\/$/,'');
 const $=id=>document.getElementById(id);
 let access=sessionStorage.getItem('act_access')||'',refresh=sessionStorage.getItem('act_refresh')||'',selected=null;
 const message=(id,t)=>$(id).textContent=t;
 let refreshPromise=null;
 async function request(path,opts={},token=access){const headers={'Content-Type':'application/json',...(opts.headers||{})};if(token)headers.Authorization='Bearer '+token;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),30000);let res;try{res=await fetch(API+path,{...opts,headers,signal:controller.signal})}catch(error){if(error.name==='AbortError')throw new Error('Сервер долго не отвечает. Попробуй ещё раз.');throw new Error('Не удалось связаться с API. Проверь подключение.')}finally{clearTimeout(timeout)}const data=await res.json().catch(()=>({}));if(!res.ok)throw Object.assign(new Error(data.error||'Ошибка запроса'),{status:res.status});return data}
 function save(d){access=d.accessToken||'';refresh=d.refreshToken||'';sessionStorage.setItem('act_access',access);sessionStorage.setItem('act_refresh',refresh)}
 async function authRequest(path,opts={}){try{return await request(path,opts)}catch(e){if(e.status===401&&refresh){if(!refreshPromise)refreshPromise=request('/api/auth/refresh',{method:'POST',body:JSON.stringify({refreshToken:refresh})},'').then(d=>{save(d);return d}).finally(()=>{refreshPromise=null});await refreshPromise;return request(path,opts)}throw e}}
 function showApp(){ $('loginPanel').classList.add('hidden');$('adminApp').classList.remove('hidden') }
 function showLogin(){ $('loginPanel').classList.remove('hidden');$('adminApp').classList.add('hidden') }
 function make(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el}
 function field(labelText,value,type='text'){const wrap=make('label','',labelText);const input=make(type==='select'?'select':'input','field');if(type!=='select')input.type=type;input.value=value??'';wrap.append(input);return {wrap,input}}
 function optionSelect(value,items){const el=make('select','field');items.forEach(([v,label])=>{const o=make('option','',label);o.value=v;el.append(o)});el.value=value;return el}
 async function loadCaseStudio(){const host=$('caseStudioList');host.textContent='Загружаем коллекции…';try{const d=await authRequest('/api/admin/cases');host.replaceChildren();if(!d.cases?.length){host.append(make('div','studio-empty','Коллекций пока нет. Создай первую выше.'));return}d.cases.forEach(c=>renderStudioCase(host,c))}catch(e){host.textContent=e.message;message('casePriceMsg','Не удалось загрузить каталог: '+e.message)}}
 function renderStudioCase(host,c){
  const card=make('article','studio-case');const head=make('div','studio-case-head');const icon=make('div','studio-case-icon',c.icon||'🎁');const title=make('div','studio-case-title');title.append(make('b','',c.name),make('small','',c.slug+' · '+String(c.category||'premium').toUpperCase()+' · '+(c.active?'АКТИВЕН':'СКРЫТ')));const price=make('div','studio-case-price',Number(c.price||0).toLocaleString('ru-RU')+' БАЛЛОВ');head.append(icon,title,price);
  const body=make('div','studio-case-body');const grid=make('div','studio-edit-grid');
  const name=field('Название',c.name),description=field('Описание',c.description||''),caseIcon=field('Иконка',c.icon||'🎁'),priceInput=field('Цена открытия (баллы)',c.price||0,'number');
  const categoryWrap=make('label','','Категория');const category=optionSelect(c.category||'premium',[['premium','PREMIUM'],['season','SEASON'],['high-risk','HIGH RISK']]);categoryWrap.append(category);
  [name.wrap,description.wrap,caseIcon.wrap,priceInput.wrap,categoryWrap].forEach(x=>grid.append(x));
  const actions=make('div','studio-actions');const save=make('button','btn','СОХРАНИТЬ ИЗМЕНЕНИЯ');save.type='button';const activeLabel=make('label','studio-switch','Показывать на сайте');const active=make('input');active.type='checkbox';active.checked=!!c.active;activeLabel.prepend(active);actions.append(save,activeLabel);
  save.onclick=async()=>{save.disabled=true;try{const d=await authRequest('/api/admin/cases/'+encodeURIComponent(c.id),{method:'PUT',body:JSON.stringify({name:name.input.value.trim(),description:description.input.value,icon:caseIcon.input.value.trim()||'🎁',price:Number(priceInput.input.value),category:category.value,active:active.checked})});message('casePriceMsg','Кейс «'+d.name+'» сохранён.');await loadCaseStudio()}catch(e){message('casePriceMsg','Ошибка сохранения: '+e.message)}finally{save.disabled=false}};
  const rewards=make('div','reward-block');const total=(c.rewards||[]).filter(x=>x.active).reduce((sum,x)=>sum+Number(x.weight||0),0);const rh=make('div','reward-block-head');rh.append(make('b','','НАГРАДЫ / '+(c.rewards||[]).length),make('small','', 'Сумма веса: '+total.toLocaleString('ru-RU')));rewards.append(rh);
  (c.rewards||[]).forEach(reward=>renderStudioReward(rewards,c,reward,total));
  const addForm=make('form','reward-create-form');const addIcon=make('input','field reward-icon-field');addIcon.value='🎁';addIcon.maxLength=8;addIcon.title='Иконка';const addName=make('input','field');addName.placeholder='Название новой награды';addName.required=true;const addWeight=make('input','field');addWeight.type='number';addWeight.min='1';addWeight.max='100000000';addWeight.value='100';addWeight.required=true;addWeight.title='Вес';const addType=optionSelect('no',[['no','ПРИЗ'],['yes','БОМБА']]);const addButton=make('button','btn','＋ ДОБАВИТЬ');addButton.type='submit';addForm.append(addIcon,addName,addWeight,addType,addButton);addForm.onsubmit=async e=>{e.preventDefault();addButton.disabled=true;try{await authRequest('/api/admin/cases/'+encodeURIComponent(c.id)+'/rewards',{method:'POST',body:JSON.stringify({name:addName.value.trim(),icon:addIcon.value.trim()||'🎁',weight:Number(addWeight.value),isLoss:addType.value==='yes'})});message('casePriceMsg','Награда добавлена в «'+c.name+'».');await loadCaseStudio()}catch(err){message('casePriceMsg','Не удалось добавить награду: '+err.message)}finally{addButton.disabled=false}};rewards.append(addForm);
  body.append(grid,actions,rewards);card.append(head,body);host.append(card)
 }
 function renderStudioReward(host,c,r,total){
  const row=make('div','reward-editor'+(!r.active?' reward-disabled':''));const icon=make('input','field reward-icon-field');icon.value=r.icon||'🎁';icon.maxLength=8;icon.title='Иконка награды';
  const name=make('input','field');name.value=r.name;name.maxLength=120;name.title='Название награды';
  const weight=make('input','field');weight.type='number';weight.min='0';weight.max='100000000';weight.step='1';weight.value=r.weight;weight.title='Вес выпадения';
  const loss=optionSelect(r.isLoss?'yes':'no',[['no','ПРИЗ'],['yes','БОМБА']]);loss.title='Тип результата';
  const chance=make('div','reward-chance',total>0&&r.active?(Number(r.weight)/total*100).toFixed(3).replace('.',',')+'% шанс':(r.active?'Нет веса':'Отключена'));
  const save=make('button','btn secondary','СОХР.');save.type='button';save.onclick=async()=>{save.disabled=true;try{await authRequest('/api/admin/cases/'+encodeURIComponent(c.id)+'/rewards/'+encodeURIComponent(r.id),{method:'PATCH',body:JSON.stringify({name:name.value.trim(),icon:icon.value.trim()||'🎁',weight:Number(weight.value),isLoss:loss.value==='yes',active:enabled.checked})});message('casePriceMsg','Награда сохранена.');await loadCaseStudio()}catch(e){message('casePriceMsg','Ошибка награды: '+e.message)}finally{save.disabled=false}};
  const enabled=make('input');enabled.type='checkbox';enabled.checked=!!r.active;enabled.title='Активна';
  row.append(icon,name,weight,loss,chance,save);const toggle=make('label','studio-switch','Вкл.');toggle.prepend(enabled);row.append(toggle);host.append(row)
 }
 $('createCaseForm').onsubmit=async e=>{e.preventDefault();const btn=e.submitter;btn.disabled=true;const data={name:$('newCaseName').value.trim(),slug:$('newCaseSlug').value.trim().toLowerCase(),icon:$('newCaseIcon').value.trim()||'🎁',category:$('newCaseCategory').value,price:Number($('newCasePrice').value),description:$('newCaseDescription').value.trim()};try{await authRequest('/api/admin/cases',{method:'POST',body:JSON.stringify(data)});message('createCaseMsg','Кейс создан. Теперь добавь в него награды.');e.target.reset();$('newCaseIcon').value='🎁';$('newCasePrice').value='100';await loadCaseStudio()}catch(err){message('createCaseMsg','Не удалось создать кейс: '+err.message)}finally{btn.disabled=false}};
 $('refreshCases').onclick=loadCaseStudio;
 $('newCaseName').addEventListener('input',()=>{const slug=$('newCaseSlug');if(!slug.dataset.edited){slug.value=$('newCaseName').value.toLowerCase().replace(/[а-яё]/g,ch=>({'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'ts','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'}[ch]||ch)).normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')}});$('newCaseSlug').addEventListener('input',e=>e.target.dataset.edited='1');

 async function loadOverview(){const host=$('overdriveStats');if(!host)return;host.textContent='Загружаем…';try{const d=await authRequest('/api/admin/overview');host.replaceChildren();const metrics=[['ПОЛЬЗОВАТЕЛИ',d.users],['ОТКРЫТИЯ',d.openings],['ОПЫТ XP',d.xp],['ПРИЗЫ В ИНВЕНТАРЕ',d.inventoryItems],['БОНУСЫ',d.dailyClaims],['АКТИВНОСТЬ 24Ч',d.activeToday],['КЕЙСЫ',d.cases],['ПРОМОКОДЫ',d.promos]];metrics.forEach(([label,value])=>{const card=make('div','overdrive-stat');card.append(make('b','',Number(value||0).toLocaleString('ru-RU')),make('small','',label));host.append(card)})}catch(e){host.textContent=e.message;message('overviewMsg',e.message)}}
 $('refreshOverview').onclick=loadOverview;


 const auditLabels={'user.role':'Изменение роли КФ','kf_shop.fulfill':'Обработка заявки магазина','balance.set':'Изменение баланса','case.create':'Создание кейса','case.update':'Изменение кейса','reward.create':'Добавление награды','reward.update':'Изменение награды','promo.create':'Создание промокода','promo.update':'Изменение промокода'};
 async function loadAudit(){const host=$('auditList');if(!host)return;host.textContent='Загружаем журнал…';try{const d=await authRequest('/api/admin/audit');host.replaceChildren();if(!d.logs?.length){host.append(make('div','history-empty','Административных действий пока нет.'));return}d.logs.forEach(log=>{const item=make('div','history-item');const top=make('div','history-item-top');top.append(make('strong','',auditLabels[log.action]||log.action),make('small','',new Date(log.createdAt).toLocaleString('ru-RU')));const detail=make('small','',((log.actorNick||'Администратор')+' → '+(log.targetLabel||log.targetId||'—')));const extra=make('small','',Object.entries(log.details||{}).map(([k,v])=>k+': '+String(v)).join(' · '));item.append(top,detail);if(extra.textContent)item.append(extra);host.append(item)})}catch(e){host.textContent=e.message;message('auditMsg',e.message)}}
 $('refreshAudit').onclick=loadAudit;


 async function loadLiveMonitor(){
  const onlineHost=$('liveOnlineList'),activityHost=$('liveActivityList');if(!onlineHost||!activityHost)return;
  try{
   const d=await authRequest('/api/admin/live-monitor');
   onlineHost.replaceChildren();activityHost.replaceChildren();
   const online=d.online||[];$('liveCount').textContent=online.length+' игроков · последние 75 секунд';
   if(!online.length)onlineHost.append(make('div','history-empty','Сейчас нет подтверждённых активных сессий.'));
   online.forEach(p=>{const item=make('div','history-item');const top=make('div','history-item-top');top.append(make('strong','',(p.gameNick||'Без ника')+' · '+(p.position||'Игрок')),make('small','','● ONLINE'));const meta=make('small','', 'Раздел: '+(p.page||'Главная')+' · активен '+new Date(p.lastSeen).toLocaleTimeString('ru-RU'));item.append(top,meta);onlineHost.append(item)});
   const recent=d.recent||[];if(!recent.length)activityHost.append(make('div','history-empty','Событий пока нет.'));
   recent.forEach(x=>{const item=make('div','history-item');const top=make('div','history-item-top');top.append(make('strong','',(x.gameNick||'Игрок')+' · '+(x.kind||'Действие')),make('small','',new Date(x.createdAt).toLocaleString('ru-RU')));item.append(top,make('small','',(x.action||'')+' · '+(x.detail||'—')));activityHost.append(item)});
  }catch(e){onlineHost.textContent='Ошибка: '+e.message;activityHost.replaceChildren();message('liveMonitorMsg',e.message)}
 }
 $('refreshLiveMonitor')?.addEventListener('click',loadLiveMonitor);
 let liveMonitorTimer=null;
 async function loadKfShopRequests(){
  const host=$('kfShopRequests');if(!host)return;host.textContent='Загрузка заявок…';
  try{
   const d=await authRequest('/api/admin/kf-shop/purchases');host.replaceChildren();
   if(!d.purchases?.length){host.append(make('div','history-empty','Заявок пока нет.'));return}
   d.purchases.forEach(p=>{
    const item=make('div','history-item');const top=make('div','history-item-top');
    top.append(make('strong','',(p.gameNick||'Без ника')+' · '+p.productName),make('small','',new Date(p.createdAt).toLocaleString('ru-RU')));
    const stateLabel=p.status==='pending'?'ОЖИДАЕТ ВЫДАЧИ':p.status==='rejected'?'ОТКЛОНЕНО':'ВЫПОЛНЕНО';const reward=make('small','',((p.reward?.name)||'Награда')+' · '+p.cost+' баллов · '+stateLabel);
    item.append(top,reward);
    if(p.status==='pending'){
     const actions=make('div','studio-actions');const done=make('button','btn','Отметить выполненной');const reject=make('button','btn secondary','Отклонить');done.type=reject.type='button';
     done.onclick=()=>updateShopRequest(p.id,'completed',done);reject.onclick=()=>updateShopRequest(p.id,'rejected',reject);actions.append(done,reject);item.append(actions)
    }
    host.append(item)
   })
  }catch(e){host.textContent=e.message}
 }
 async function updateShopRequest(id,status,button){
  button.disabled=true;try{await authRequest('/api/admin/kf-shop/purchases/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({status})});await loadKfShopRequests();message('kfShopMsg',status==='completed'?'Заявка отмечена выполненной.':'Заявка отклонена.')}catch(e){message('kfShopMsg',e.message);button.disabled=false}
 }
 $('refreshKfShop').onclick=loadKfShopRequests;
 async function verify(){if(!access){showLogin();return}try{const d=await authRequest('/api/auth/me');if(d.user.role!=='admin')throw new Error('У этого аккаунта нет прав администратора');showApp();await loadUsers();await loadCaseStudio();await loadOverview();await loadAudit();await loadKfShopRequests();await loadLiveMonitor();if(!liveMonitorTimer)liveMonitorTimer=setInterval(loadLiveMonitor,15000)}catch(e){message('loginMsg',e.message);showLogin()}}
 $('loginForm').onsubmit=async e=>{e.preventDefault();message('loginMsg','Проверяем доступ…');try{const d=await request('/api/auth/login',{method:'POST',body:JSON.stringify({identifier:$('email').value.trim(),password:$('password').value})},'');if(d.user.role!=='admin')throw new Error('Это не аккаунт администратора');save(d);$('password').value='';showApp();await loadUsers();await loadCaseStudio();await loadOverview();await loadAudit();await loadKfShopRequests();await loadLiveMonitor();if(!liveMonitorTimer)liveMonitorTimer=setInterval(loadLiveMonitor,15000)}catch(e){message('loginMsg',e.message)}};
 async function loadUsers(){message('usersMsg','Загрузка…');try{const q=$('search').value.trim();const d=await authRequest('/api/admin/users'+(q?'?q='+encodeURIComponent(q):''));const host=$('users');host.replaceChildren();if(!d.users.length){message('usersMsg','Пользователи не найдены');return}message('usersMsg','Найдено: '+d.users.length);d.users.forEach(u=>{const row=document.createElement('div');row.className='user';const info=document.createElement('div');const name=document.createElement('b');name.textContent=u.gameNick||'Без игрового ника';const email=document.createElement('small');email.textContent=(u.position||'Должность не указана')+' · '+(u.email||'без email')+' · '+u.role;const bal=document.createElement('div');bal.className='balance';bal.textContent=Number(u.balance).toLocaleString('ru-RU')+' БАЛЛОВ · '+Number(u.repBalance||0).toLocaleString('ru-RU')+' REP';info.append(name,email);const actions=document.createElement('div');actions.style.display='grid';actions.style.gap='6px';const btn=document.createElement('button');btn.className='btn secondary';btn.textContent='Изменить баллы';btn.onclick=()=>selectUser(u);const roleBtn=document.createElement('button');roleBtn.className='btn secondary';roleBtn.textContent=u.role==='kf'?'Снять роль КФ':'Назначить КФ';roleBtn.hidden=u.role==='admin';roleBtn.onclick=async()=>{roleBtn.disabled=true;try{await authRequest('/api/admin/users/'+encodeURIComponent(u.id)+'/role',{method:'PATCH',body:JSON.stringify({role:u.role==='kf'?'user':'kf'})});message('usersMsg',(u.gameNick||'Пользователь')+': роль обновлена.');await loadUsers()}catch(e){message('usersMsg',e.message)}finally{roleBtn.disabled=false}};const repBtn=make('button','btn secondary','Выдать REP');repBtn.onclick=async()=>{const raw=prompt('Сколько REP выдать пользователю '+(u.gameNick||'')+'?');if(raw===null)return;const amount=Number(raw);if(!Number.isSafeInteger(amount)||amount<1){message('usersMsg','Укажи целое количество REP больше нуля.');return}const note=prompt('Причина выдачи REP:','Начисление REP администратором');if(!note||note.trim().length<3){message('usersMsg','Укажи причину не короче 3 символов.');return}repBtn.disabled=true;try{const d=await authRequest('/api/admin/users/'+encodeURIComponent(u.id)+'/rep',{method:'POST',body:JSON.stringify({amount,note:note.trim()})});message('usersMsg','Выдано '+amount+' REP. Новый баланс: '+d.repBalance);await loadUsers()}catch(e){message('usersMsg','Ошибка выдачи REP: '+e.message)}finally{repBtn.disabled=false}};actions.append(btn,roleBtn,repBtn);row.append(info,bal,actions);host.append(row)})}catch(e){message('usersMsg',e.message);if(e.status===401||e.status===403)showLogin()}}
 function selectUser(u){selected=u;$('historyBtn').disabled=false;$('history').textContent='Нажми «Загрузить историю», чтобы получить операции с сервера.';$('selected').textContent=(u.gameNick||'Администратор')+' · '+(u.position||'Должность не указана')+' · текущий счёт '+Number(u.balance).toLocaleString('ru-RU')+' БАЛЛОВ';$('newBalance').value=u.balance;$('note').value='';$('balanceForm').classList.remove('hidden');message('balanceMsg','')}
 $('historyBtn').onclick=async()=>{if(!selected)return;const userId=selected.id;const host=$('history');host.textContent='Загрузка истории…';try{const d=await authRequest('/api/admin/users/'+encodeURIComponent(userId)+'/transactions');host.replaceChildren();if(!d.transactions.length){const empty=document.createElement('div');empty.className='history-empty';empty.textContent='Операций пока нет.';host.append(empty);return}d.transactions.forEach(t=>{const item=document.createElement('div');item.className='history-item';const top=document.createElement('div');top.className='history-item-top';const kind=document.createElement('small');kind.textContent=t.type;const amount=document.createElement('strong');const n=Number(t.amount);amount.textContent=(n>0?'+':'')+n.toLocaleString('ru-RU')+' БАЛЛОВ';amount.style.color=n<0?'#ff8793':'#f0d7a4';top.append(kind,amount);const meta=document.createElement('small');meta.textContent=(t.note||'Без комментария')+' · '+new Date(t.createdAt).toLocaleString('ru-RU');item.append(top,meta);host.append(item)})}catch(e){host.textContent=e.message}};
 $('searchBtn').onclick=loadUsers;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();loadUsers()}};
 $('balanceForm').onsubmit=async e=>{e.preventDefault();if(!selected)return;const balance=Number($('newBalance').value),note=$('note').value.trim();if(!Number.isSafeInteger(balance)||balance<0){message('balanceMsg','Укажи целое неотрицательное число');return}try{const d=await authRequest('/api/admin/users/'+encodeURIComponent(selected.id)+'/balance',{method:'PUT',body:JSON.stringify({balance,note})});message('balanceMsg','Сохранено. Новые баллы: '+Number(d.balance).toLocaleString('ru-RU')+' БАЛЛОВ');selected=null;$('selected').textContent='Баллы обновлены. Выбери следующего пользователя.';$('balanceForm').classList.add('hidden');await loadUsers()}catch(e){message('balanceMsg',e.message)}};
 $('logout').onclick=async()=>{try{if(refresh)await request('/api/auth/logout',{method:'POST',body:JSON.stringify({refreshToken:refresh})},'')}catch(_){}sessionStorage.removeItem('act_access');sessionStorage.removeItem('act_refresh');access='';refresh='';showLogin();message('loginMsg','Вы вышли из панели')};
  const adminSectionNav=document.querySelector('.admin-section-nav');
  if(adminSectionNav){
    const adminNavLinks=[...adminSectionNav.querySelectorAll('a[href^="#"]')];
    const adminTargets=adminNavLinks.map(link=>document.getElementById(decodeURIComponent(link.hash.slice(1)))).filter(Boolean);
    const setAdminSection=id=>adminNavLinks.forEach(link=>{
      if(link.hash==='#'+id)link.setAttribute('aria-current','location');else link.removeAttribute('aria-current');
    });
    adminNavLinks.forEach(link=>link.addEventListener('click',()=>setAdminSection(link.hash.slice(1))));
    if('IntersectionObserver' in window){
      const adminNavObserver=new IntersectionObserver(entries=>{
        const current=entries.filter(entry=>entry.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];
        if(current)setAdminSection(current.target.id);
      },{rootMargin:'-90px 0px -62% 0px',threshold:[0,.12,.3]});
      adminTargets.forEach(target=>adminNavObserver.observe(target));
    }
  }
 verify();
})();