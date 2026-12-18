'use strict';
(() => {
    const byId = id => document.getElementById(id);
    const form = byId('store-select-form');
    if (!form) return;
    const inlinePanel = form.closest('[data-inline-store-panel]');
    const types = [
        ['전통시장', '전통시장', '#9c4100'],
        ['대형마트', '대형마트', '#1d56a0'],
        ['창고형 매장', '창고형매장', '#67428b'],
        ['백화점·쇼핑센터', '쇼핑센터', '#9b335d'],
        ['동네마트', '마트', '#256339']
    ];
    const active = new Set(types.map(([name]) => name));
    const N = window.SmartNFPlaceNearby;
    let generation = 0, stores = [], map, origin, mapsPromise, markers = [], selectedStore;
    const canvas = byId('store-map');
    const status = byId('store-status'), popup = byId('store-popup');
    function closePopup(){popup.hidden=true;popup.replaceChildren();}
    const title = value => String(value || '').replace(/<[^>]*>/g,'').trim();
    const identify = (name,address) => (name+'|'+address).normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const config = () => fetch('/api/places/config',{cache:'no-store'}).then(response=>response.json());
    function node(tag,text) {
        const element = document.createElement(tag);
        if (text) element.textContent=text;
        return element;
    }
    function button(text, action) {
        const control=node('button',text);control.type='button';control.addEventListener('click',action);return control;
    }
    function maps(key) {
        if (window.naver?.maps?.Map) return Promise.resolve(window.naver.maps);
        if (!key) return Promise.reject(new Error('지도 설정을 확인해 주세요.'));
        if (!mapsPromise) mapsPromise = new Promise((resolve,reject)=>{
            const script=node('script');
            script.src='https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId='+encodeURIComponent(key)+'&submodules=geocoder&callback=smartnfShoppingMapReady';
            let timer;
            const previousAuthFailure=window.navermap_authFailure;
            window.navermap_authFailure=()=>{map=null;canvas.hidden=true;byId('store-search-area').hidden=true;status.textContent='지도 인증을 확인해 주세요. 아래 목록과 외부 지도는 계속 이용할 수 있습니다.';results();fail();if(typeof previousAuthFailure==='function')previousAuthFailure();};
            const fail=()=>{clearTimeout(timer);delete window.smartnfShoppingMapReady;mapsPromise=null;script.remove();reject(new Error('지도를 열지 못했습니다.'));};
            timer=setTimeout(fail,10000);script.onerror=fail;
            window.smartnfShoppingMapReady=()=>{if(!window.naver?.maps?.Map){fail();return;}clearTimeout(timer);delete window.smartnfShoppingMapReady;resolve(window.naver.maps);};
            document.head.append(script);
        });
        return mapsPromise;
    }
    function results() {
        const host=byId('store-results'), filter=byId('store-filters'), chooser=byId('store-marker-choice');
        closePopup();chooser.replaceChildren();
        host.replaceChildren();filter.replaceChildren();markers.forEach(marker=>marker.setMap(null));markers=[];
        const visible=stores.filter(store=>[...store.types].some(type=>active.has(type)));
        const all=button('전체',()=>{for(const [name] of types)active.add(name);results();});
        all.setAttribute('aria-pressed',String(active.size===types.length));filter.append(all);
        for(const [name] of types){
            const control=button(name+' '+stores.filter(item=>item.types.has(name)).length+'건',()=>{
                active.clear();active.add(name);results();
            });
            control.setAttribute('aria-pressed',String(active.size===1&&active.has(name)));filter.append(control);
        }
        const missing=visible.filter(store=>!store.point).length;
        byId('store-count').textContent='검색된 매장 '+stores.length+'건 · 표시 '+visible.length+'건'+
            (missing?' · 좌표 미제공 '+missing+'건은 목록만 표시':'');
        const sdk=window.naver?.maps;
        const showMap=Boolean(map&&!canvas.hidden),bounds=showMap&&new sdk.LatLngBounds(),byPoint=new Map();
        const placeholder=node('option','매장 선택');placeholder.value='';chooser.append(placeholder);
        byId('store-marker-control').hidden=!showMap;
        const selectionButtons=new Map();
        function selectButton(store){
            const control=button('이 매장 선택',()=>{
                if(inlinePanel){
                    inlinePanel.dispatchEvent(new CustomEvent('smartnf:select-store',{detail:{
                        name:store.name.slice(0,120),address:(store.address||'').slice(0,180),
                        onPending(){control.disabled=true;control.textContent='매장 연결 중…';},
                        onError(){control.disabled=false;control.textContent='다시 연결';}
                    }}));
                    return;
                }
                selectedStore=store;
                byId('store-selection').textContent='선택 매장 · '+store.name+' · '+store.address;
                for(const [button, candidate] of selectionButtons)markSelected(button,candidate);
            });
            selectionButtons.set(control,store);
            markSelected(control,store);
            return control;
        }
        function markSelected(control,store){
            const selected=selectedStore===store;
            control.textContent=selected?'선택한 매장':'이 매장 선택';
            control.setAttribute('aria-pressed',String(selected));
        }
        const openStore=(marker,group)=>{
            for(const control of popup.querySelectorAll("button"))selectionButtons.delete(control);
            closePopup();
            map.panTo(marker.getPosition());
            const content=node('div');
            for(const store of group){
                const card=node('section');
                card.append(node('strong',store.name),node('p',[...store.types].join(' · ')),node('p',store.address));
                if(origin)card.append(node('p',N.km(origin,store.point).toFixed(1)+' km · 직선거리'));
                const link=node('a','네이버 지도 열기');link.href=externalLink(store);link.target='_blank';link.rel='noopener noreferrer';
                card.append(selectButton(store),link);content.append(card);
            }
            content.append(button('닫기',()=>{closePopup();chooser.focus();}));
            popup.append(content);
            popup.hidden=false;
            popup.focus({preventScroll:true});
        };
        const externalLink=store=>'https://map.naver.com/p/search/'+encodeURIComponent(store.name+' '+store.address);
        for(const store of visible){
            const card=node('article');

            const link=node('a','지도에서 매장 확인');
            link.href=externalLink(store);
            link.target='_blank';link.rel='noopener noreferrer';
            card.append(node('h2',store.name),node('p',store.address),node('p',store.type),selectButton(store),link);
            if(origin&&store.point)card.append(node('p',N.km(origin,store.point).toFixed(1)+' km · 직선거리'));
            if(!showMap||!store.point)host.append(card);
            if(showMap&&store.point){
                const key=store.point.lat+'|'+store.point.lng;
                if(!byPoint.has(key))byPoint.set(key,[]);
                byPoint.get(key).push(store);
            }
        }
        const markerChoices=[];
        for(const group of byPoint.values()){
            const first=group[0],pos=new sdk.LatLng(first.point.lat,first.point.lng);
            const marker=new sdk.Marker({map,position:pos,title:group.map(store=>store.name).join(', ')});
            sdk.Event.addListener(marker,'click',()=>openStore(marker,group));
            for(const store of group){
                const option=node('option',store.name);option.value=String(markerChoices.length);
                chooser.append(option);markerChoices.push(()=>openStore(marker,group));
            }
            markers.push(marker);bounds.extend(pos);
        }
        chooser.onchange=()=>{if(chooser.value!=='')markerChoices[Number(chooser.value)]?.();else closePopup();};
        if(markers.length){
            if(!origin)map.fitBounds(bounds);
            byId('store-count').append(document.createTextNode(' · 지도 위치 '+markers.length+'곳'));
        }
    }
    form.addEventListener('submit',async event=>{
        event.preventDefault();
        const token=++generation, region=byId('store-region').value.trim(), keyword=byId('store-keyword').value.trim();
        selectedStore=null;byId('store-selection').textContent='';
        for(const [name] of types)active.add(name);
        const external=byId('store-external');
        external.href='https://map.naver.com/p/search/'+encodeURIComponent(region+' 시장 마트');
        external.hidden=false;status.textContent='매장을 검색하고 있습니다.';
        try{
            const settings=await config();
            if(token!==generation)return;
            if(!settings.searchConfigured)throw Error('내부 검색 설정이 필요합니다. 네이버 지도 검색을 이용하세요.');
            const outcomes=await Promise.allSettled(types.map(async ([type,category,color])=>{
                const response=await fetch('/api/places/search?'+new URLSearchParams({region,category,keyword}));
                if(!response.ok)throw Error();
                const json=await response.json();
                return window.SmartNFPlaceSearch.filterResults(json.items,{region,type}).items.map(row=>{
                    const name=title(row.title),address=title(row.roadAddress||row.address);
                    return {name,address,type,color,point:N.point(row.mapx,row.mapy)};
                }).filter(row=>row.name&&row.address);
            }));
            if(token!==generation)return;
            const unique=new Map();
            for(const entry of outcomes)if(entry.status==='fulfilled')for(const row of entry.value){
                const key=identify(row.name,row.address);
                if(!unique.has(key))unique.set(key,{...row,types:new Set([row.type])});
                else unique.get(key).types.add(row.type);
            }
            stores=[...unique.values()];
            if(origin)stores.sort((a,b)=>(a.point?N.km(origin,a.point):Infinity)-(b.point?N.km(origin,b.point):Infinity));
            const failed=outcomes.filter(entry=>entry.status==='rejected').length;
            status.textContent=failed?failed+'개 유형을 조회하지 못했습니다. 성공한 유형 결과를 표시합니다.':
                stores.length?'조회된 후보만 표시합니다.':'이 지역에서 확인된 매장이 없습니다. 인접 지역명으로 다시 검색해 주세요.';
            const center=origin||stores.find(row=>row.point)?.point;
            if(center&&settings.keyId){
                try{
                    const sdk=await maps(settings.keyId);
                    if(token!==generation)return;
                    canvas.hidden=false;
                    map??=new sdk.Map(canvas,{center:new sdk.LatLng(center.lat,center.lng),zoom:13});
                }catch{status.textContent+=' 내부 지도를 표시하지 못했습니다. 검색을 다시 시도하거나 외부 지도를 이용하세요.';}
            } else if(stores.length)status.textContent+=' 지도 좌표 또는 지도 설정을 확인할 수 없습니다.';
            canvas.hidden=!map||!center;
            byId('store-search-area').hidden=canvas.hidden||!window.naver?.maps?.Service;
            results();
        }catch(error){
            if(token!==generation)return;
            stores=[];canvas.hidden=!map||!origin;byId('store-search-area').hidden=true;results();status.textContent=error.message;
        }
    });
    byId('store-region').addEventListener('input',()=>{origin=null;});
    byId('store-search-area').addEventListener('click',()=>{
        if(!map||canvas.hidden||!window.naver?.maps?.Service)return;
        const token=++generation,sdk=window.naver.maps;
        sdk.Service.reverseGeocode({coords:map.getCenter(),orders:'addr'},(code,data)=>{
            if(token!==generation)return;
            const r=data?.v2?.results?.[0]?.region;
            if(code!==sdk.Service.Status.OK||!r){status.textContent='지도 중심의 지역을 확인하지 못했습니다.';return;}
            const region=[r.area1?.name,r.area2?.name,r.area3?.name].filter(Boolean).join(' ');
            byId('store-region').value=region;
            form.requestSubmit();
        });
    });
    const linkedList = byId('store-linked-list');
    const embedded = new URLSearchParams(location.search).get('embedded') === 'true' && window.parent !== window;
    const fromGroceries = new URLSearchParams(location.search).get('fromGroceries') === 'true';
    if (inlinePanel) linkedList.hidden=true;
    else if (embedded||fromGroceries) linkedList.textContent = '이 매장에서 구매';
    linkedList.addEventListener('click',event=>{
        if (fromGroceries) {
            event.preventDefault();
            if (!selectedStore) {status.textContent='지도의 매장을 먼저 선택하세요.';return;}
            try{
                const owner=document.querySelector('header[data-account-key]')?.dataset.accountKey;
                const target=JSON.parse(sessionStorage.getItem('smartnf.shopping-store-target.v2'));
                if(target?.owner!==owner||!target.entries?.length)throw Error('내 장보기에서 구매할 품목을 다시 선택하세요.');
                sessionStorage.setItem('smartnf.shopping-store-return.v2',JSON.stringify({
                    ...target,name:selectedStore.name.slice(0,120),address:(selectedStore.address||'').slice(0,180)
                }));
                sessionStorage.removeItem('smartnf.shopping-store-target.v2');
                location.assign('/preview/shopping/groceries');
            }catch(error){status.textContent=error.message;}
            return;
        }
        if (embedded) {
            event.preventDefault();
            if (selectedStore) window.parent.postMessage({type:'smartnf-purchase-store',name:selectedStore.name,address:selectedStore.address},location.origin);
            return;
        }
        const owner=document.querySelector('header[data-account-key]')?.dataset.accountKey;
        if(!selectedStore||!/^member:\d+$/.test(owner||''))return;
        try{
            sessionStorage.setItem('smartnf.shopping-store.v1',JSON.stringify({
                owner,name:selectedStore.name.slice(0,120),address:selectedStore.address.slice(0,180),expires:Date.now()+600000
            }));
        }catch{}
    });
    async function locate(){
        status.textContent='현재 위치를 확인하고 있습니다.';
        const token=++generation;
        try{
            const settings=await config();
            if(!settings.keyId||!navigator.geolocation)throw Error('지도 또는 위치 권한 설정을 확인하거나 지역을 입력하세요.');
            const sdk=await maps(settings.keyId);
            if(!sdk.Service)throw Error('역지오코딩을 사용할 수 없습니다. 지역을 입력하세요.');
            navigator.geolocation.getCurrentPosition(position=>{
                if(token!==generation||inlinePanel?.hidden)return;
                const here=N.point(position.coords.longitude,position.coords.latitude);
                if(!here){status.textContent='검색 가능한 지역이 아닙니다.';return;}
                const positionOnMap=new sdk.LatLng(here.lat,here.lng);
                canvas.hidden=false;
                map??=new sdk.Map(canvas,{center:positionOnMap,zoom:14});
                map.setCenter(positionOnMap);
                sdk.Service.reverseGeocode({coords:new sdk.LatLng(here.lat,here.lng),orders:'addr'},(code,data)=>{
                    if(token!==generation||inlinePanel?.hidden)return;
                    const r=data?.v2?.results?.[0]?.region;
                    if(code!==sdk.Service.Status.OK||!r){status.textContent='주소를 확인하지 못했습니다. 지역을 입력하세요.';return;}
                    origin=here;
                    byId('store-region').value=[r.area1?.name,r.area2?.name,r.area3?.name].filter(Boolean).join(' ');
                    form.requestSubmit();
                });
            },()=>{if(token===generation)status.textContent='위치를 확인하지 못했습니다. 지역을 입력하세요.';},{timeout:10000});
        }catch(error){if(token===generation)status.textContent=error.message;}
    }
    byId('store-locate').addEventListener('click',locate);
    inlinePanel?.addEventListener('smartnf:open-store-map',()=>{
        for(const [name] of types) active.add(name);
        selectedStore=undefined;
        byId('store-selection').textContent='';
        if(map&&!canvas.hidden){
            const sdk=window.naver.maps;
            map.setSize(new sdk.Size(canvas.clientWidth,canvas.clientHeight));
        }
        results();
        void locate();
    });
    status.textContent='지역을 입력하면 확인된 매장을 지도에 표시합니다.';
    results();
})();
