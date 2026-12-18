import {preferences} from './diet-handoff.mjs';

function text(tag,value){
    const element=document.createElement(tag);
    element.textContent=value;
    return element;
}

export function mountConsultations(root,onChoose,{loadOnOpen=false}={}){
    if(!root)return;
    const status=root.querySelector('[data-consultation-status]');
    const list=root.querySelector('[data-consultation-list]');
    const form=root.querySelector('form');
    const reader=form||root.querySelector('[data-consultation-read]');
    const date=reader.querySelector('input');
    const owner=()=>document.querySelector('header[data-account-key]')?.dataset.accountKey;
    date.value=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    let request=0;
    async function load(){
        const account=owner(),token=++request;
        list.replaceChildren();
        if(!/^member:\d+$/.test(account||'')){status.textContent='로그인한 계정의 상담을 불러올 수 있습니다.';return;}
        status.textContent='상담을 불러오고 있습니다.';
        try{
            const rows=await window.SmartNFHealthAPI.request('/diet-requirements/consultations?date='+encodeURIComponent(date.value));
            if(token!==request||owner()!==account)return;
            status.textContent=rows.length?rows.length+'개 상담 버전':'이 날짜에 저장된 상담이 없습니다.';
            for(const item of rows){
                const {requirement}=item;
                const card=text('details','');
                card.append(text('summary',item.date+' '+(item.savedAt?.slice(11,16)||'')+' · 버전 '+requirement.version+' · '+requirement.preferences.map(code=>preferences[code]?.label).filter(Boolean).join(' · ')),
                    text('p','문제 · '+item.problems.join(' · ')),text('p','목표 · '+item.goals.join(' · ')));
                if(onChoose){
                    const button=text('button','이 상담 버전 불러오기');
                    button.type='button';
                    button.addEventListener('click',()=>{if(owner()===account)onChoose(requirement,item);});
                    card.append(button);
                }else{
                    const link=text('a','상담 이어서 수정');
                    link.href='/preview/health/diet?consultation='+encodeURIComponent(requirement.id)+'&version='+requirement.version;
                    card.append(link);
                }
                list.append(card);
            }
        }catch(error){if(token===request)status.textContent=error.message;}
    }
    if(form)form.addEventListener('submit',event=>{event.preventDefault();void load();});
    else reader.querySelector('button').addEventListener('click',load);
    if(loadOnOpen){
        const details=root.closest('details');
        details.addEventListener('toggle',()=>{if(details.open)void load();});
        if(details.open)void load();
    }else if(!onChoose)void load();
}

