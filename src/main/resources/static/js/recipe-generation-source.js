(() => {
    const label={GENERAL:'일반',HEALTH:'건강관리',bp:'혈압 관리',diabetes:'혈당 관리',lipid:'혈중 지질 관리',weight:'체중 관리'};
    const targets={ingredients:'재료 조합',dish:'음식별 생성',consultation:'상담 자동 추천'};
    const add=(target,text)=>{
        const row=document.createElement('p');
        row.textContent=text;
        target.append(row);
    };
    document.querySelectorAll('[data-recipe-generation-source]').forEach(panel=>{
        panel.addEventListener('toggle',async()=>{
            if(!panel.open)return;
            const output=panel.querySelector('[role=status]');
            const number=panel.closest('[data-recipe-number]')?.dataset.recipeNumber;
            output.textContent='출처를 확인하고 있습니다.';
            try{
                const {preferences}=await import('./diet-handoff.mjs');
                const response=await fetch('/api/me/health/recipe-selection/source/'+encodeURIComponent(number),{
                    cache:'no-store',headers:{Accept:'application/json','X-SmartNF-Account':document.querySelector('header[data-account-key]')?.dataset.accountKey||''}
                });
                if(!response.ok||response.redirected)throw new Error();
                const value=await response.json();
                if(!panel.open)return;
                output.replaceChildren();
                const provider=value.reference.checks?.provider;
                const reference=value.reference.checks?.referenceId;
                if(provider)add(output,provider==='SMARTNF'?(reference?'SmartNF 추천 · 식품안전나라 원문 ID '+reference:'SmartNF 추천 · 저장 레시피'):'Gemini 추천');
                add(output,targets[value.reference.kind]||'AI 생성');
                const estimate=value.reference.checks?.nutrition;
                if(estimate?.matched){
                    const units={energy:['열량','kcal'],protein:['단백질','g'],carbohydrate:['탄수화물','g'],fat:['지방','g'],sodium:['나트륨','mg'],fiber:['식이섬유','g'],saturated_fat:['포화지방','g'],sugars:['당류','g']};
                    add(output,'저장 당시 1인분 영양 추정 · 재료 '+estimate.matched+'/'+estimate.total+'개');
                    for(const [key,[name,unit]] of Object.entries(units)){
                        const value=estimate.nutrients?.[key];
                        if(value==null)continue;
                        add(output,name+' '+Number(value).toLocaleString('ko-KR',{maximumFractionDigits:2})+' '+unit+
                            ' · '+(estimate.aiCoverage?.[key]?'AI 추정 포함':'성분 DB')+
                            (estimate.coverage?.[key]<estimate.total?' · 부분 합계':''));
                    }
                }
                if(value.reference.date)add(output,'오늘의 선택 · '+value.reference.date);
                value.choices.forEach(item=>add(output,[item.name,label[item.scope],...item.management.map(code=>label[code]),
                    item.basis,item.source,item.id].filter(Boolean).join(' · ')));
                if(value.consultation){
                    const version=value.consultation.requirement.version;
                    add(output,'오늘의 상담 · '+value.consultation.date+' · 버전 '+version);
                    add(output,'확정 적용 항목 · '+value.reference.consultation.preferences.map(code=>preferences[code]?.label).filter(Boolean).join(' · '));
                }
                if(value.selectionUnavailable||value.consultationUnavailable)add(output,'원본이 변경됐거나 더 이상 조회할 수 없습니다.');
                add(output,'생성 요청에 사용한 출처입니다. 영양 수치와 개인별 적합성은 별도 확인이 필요합니다.');
            }catch{if(panel.open)output.textContent='출처를 불러오지 못했습니다. 화면을 닫았다가 다시 열어 주세요.';}
        });
    });
})();
