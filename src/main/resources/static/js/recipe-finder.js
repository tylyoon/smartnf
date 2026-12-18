(() => {
    const form = document.querySelector("#recipe-finder");
    const modes = form.querySelectorAll('input[name="recipe-mode"]');
    const selectedMode = () => form.querySelector('input[name="recipe-mode"]:checked').value;
    const ingredients = document.querySelector("#recipe-ingredients");
    const foodName = document.querySelector("#recipe-food-name");
    const calories = document.querySelector("#recipe-calories");
    const submit = document.querySelector("#recipe-submit");
    const rerollStatus=document.getElementById("recipe-reroll-status");const rerollButton=document.getElementById("recipe-reroll");let requestedReroll=false;
    rerollButton.addEventListener("click",()=>{if(saving||pendingSave||pending||!entries.length||entries.some(entry=>entry.source))return;requestedReroll=true;form.requestSubmit();requestedReroll=false;});
    const feedback = document.querySelector("#recipe-feedback");
    const consent = document.querySelector("#recipe-ai-consent");
    const accountStatus = document.getElementById("recipe-ai-account-status");
    const accountNotice = document.getElementById("recipe-ai-account-notice");
    const sensitiveConsent = document.getElementById("recipe-sensitive-consent");
    let aiAgreed = false;
    const needsExtraConsent = () => ["consultation","conditions"].includes(selectedMode()) ||
        Boolean(dietProfileField.value && !dietProfileField.disabled) ||
        Boolean(window.SmartNFDietGenerationRef) || Boolean(window.SmartNFRecipeSelection?.requiresSensitiveConsent()) ||
        Boolean(document.getElementById("smartnf-use-food-conditions")?.checked);
    function refreshSensitiveConsent() {
        sensitiveConsent.hidden = !aiAgreed || !needsExtraConsent();
    }
    async function loadConsent() {
        if(!accountStatus)return false;
        aiAgreed=false;
        try{
            const response=await fetch("/api/me/ai-consent",{cache:"no-store",headers:{Accept:"application/json"}});
            if(response.redirected||!response.ok)throw new Error();
            aiAgreed=(await response.json()).agreed===true;
            accountStatus.textContent = aiAgreed ? "" : "AI 추천을 이용하려면 계정에서 동의해 주세요.";
        }catch{accountStatus.textContent="AI 이용 동의 상태를 확인할 수 없습니다.";}
        accountNotice.hidden = aiAgreed;
        refreshSensitiveConsent();
        if(!aiAgreed)try{sessionStorage.removeItem("smartnf.nutrition-auto-consent.v2:"+account);}catch{}
        return aiAgreed;
    }
    const results = document.querySelector("#recipe-results");
    const cards = document.querySelector("#recipe-cards");
    const template = document.querySelector("#recipe-card-template");
    const save = document.querySelector("#recipe-save");
    const actionFeedback = document.querySelector("#recipe-action-feedback");
    const parameters = new URLSearchParams(location.search);
    const initialChoice = [...modes].find(choice => choice.value === parameters.get("mode"));
    if (initialChoice) initialChoice.checked = true;
    ingredients.value = (parameters.get("ingredient") || "").slice(0, 200);

    const token = document.querySelector('meta[name="_csrf"]')?.content;
    const header = document.querySelector('meta[name="_csrf_header"]')?.content;
    const account = document.querySelector("header[data-account-key]")?.dataset.accountKey;
    let pending;
    let entries = [];
    let saving = false;
    let pendingSave;

    function request(url, data, options = {}) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json", [header]: token, ...(account ? { "X-SmartNF-Account": account } : {}), ...options.headers },
            body: JSON.stringify(data),
            signal: options.signal
        });
    }

    function updateSave() {
        rerollButton.hidden=entries.some(entry=>entry.source);
        const count=entries.filter(entry=>entry.selection.checked&&entry.valid).length;
        window.dispatchEvent(new Event("smartnf-recipe-selection-changed"));
        save.disabled=saving||Boolean(pending)||(!pendingSave&&!count);
        save.textContent=pendingSave?'등록 결과 다시 확인':`레시피 확정 · ${count}개`;
        for(const entry of entries){const selected=entry.selection.checked;const control=entry.part('recipe-compare');control.textContent=selected?'선택됨 · 해제':'요리 선택';control.setAttribute('aria-pressed',String(selected));entry.card.classList.toggle('recipe-chosen',selected);}
    }
    async function stableKey(recipe){
        const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(recipe)))).slice(0,16);
        bytes[6]=(bytes[6]&15)|128;bytes[8]=(bytes[8]&63)|128;
        const h=[...bytes].map(n=>n.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
    }

    function clearResults() {
        if (pendingSave) return;
        pending?.abort();
        pending = undefined;
        submit.disabled = false;rerollButton.disabled=true;rerollStatus.textContent="";cards.inert=false;
        entries = [];
        window.dispatchEvent(new Event("smartnf-recipes-cleared"));
        cards.replaceChildren();
        results.hidden = true;
        feedback.textContent = "";
        actionFeedback.textContent = "";
        updateSave();
    }

    const dietProfileField = document.querySelector("#recipe-condition");
    const otherConditionField = document.querySelector("#recipe-other-condition-field");
    const otherConditionInput = document.querySelector("#recipe-other-condition");

    function updateConditionFields() {
        const isOther = !dietProfileField.disabled && dietProfileField.value === "other";
        otherConditionField.hidden = !isOther;
        otherConditionInput.disabled = !isOther;
        otherConditionInput.required = isOther;

    }

    function showMode() {
        const mode = selectedMode();
        const legacy = mode === "goal" || mode === "conditions";
        const extra = document.getElementById("recipe-extra-criteria-check");
        const inputsWithExtra = !legacy && extra?.checked;
        if (document.getElementById("recipe-extra-criteria")) document.getElementById("recipe-extra-criteria").hidden = legacy;
        if (legacy) document.getElementById("recipe-criteria").open=true;
        for (const panel of form.querySelectorAll("[data-recipe-mode]")) {
            const active = panel.dataset.recipeMode === mode || inputsWithExtra && ["goal","conditions"].includes(panel.dataset.recipeMode);
            panel.hidden = !active;
            for (const field of panel.querySelectorAll("input, select")) field.disabled = !active;
            if(inputsWithExtra&&panel.dataset.recipeMode==="goal")calories.required=false;
            if(inputsWithExtra&&panel.dataset.recipeMode==="conditions")dietProfileField.required=false;
            if(legacy){calories.required=mode==="goal";dietProfileField.required=mode==="conditions";}
        }
        updateConditionFields();
        refreshSensitiveConsent();
        window.SmartNFRecipeSelection?.mode(mode);
        consent.checked = false;
        clearResults();
    }

    function renderList(list, items) {
        list.replaceChildren(...items.map(item => {
            const row = document.createElement("li");
            row.textContent = item;
            return row;
        }));
    }

    async function loadPhoto(entry, signal) {
        const figure = entry.part("recipe-generated-photo");
        const credit = entry.part("recipe-photo-credit");
        const image = figure.querySelector("img");
        const name = entry.recipe.name;
        const status = entry.part("recipe-photo-status");
        const show = message => { if (status) { status.textContent = message; status.hidden = false; } };
        image.addEventListener("error", () => { figure.hidden = true; credit.hidden = true; show("참고 사진 로드 실패"); }, { once: true });
        image.alt = `${name} 참고 사진`;
        image.addEventListener("load", () => {
            figure.hidden = false;
            if (status) status.hidden = true;
            credit.hidden = !credit.querySelector("a[href]");
        }, { once: true });
        const local = window.SmartNFRecipePhoto.bundledUrl(name);
        if (local) {
            image.src = local;
            return;
        }
        const timer=setTimeout(()=>show("승인된 참고 사진 확인 중"),250);
        try {
            const photoSignal=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
            const response = await request("/api/recipes/commons-photo", { name, discover: true }, { signal:photoSignal });
            if (signal.aborted) return;
            if (response.status === 204) { show(window.SmartNFPhotoStatus?.(response) || "승인된 참고 사진 없음"); return; }
            if (!response.ok || response.redirected) { show("참고 사진 조회 실패"); return; }
            const photo = await response.json();
            if (signal.aborted) return;
            const source = entry.part("recipe-photo-source");
            source.href = photo.source;
            source.textContent = `${photo.title || name} · ${photo.author} · ${photo.provider || "Wikimedia Commons"}`;
            const license = entry.part("recipe-photo-license");
            license.href = photo.licenseUrl;
            license.textContent = photo.license;
            image.src = photo.image;
        } catch {
            if (!signal.aborted) show("참고 사진을 불러오지 못했습니다.");
        } finally {clearTimeout(timer);}
    }

    save.addEventListener("click", async () => {
        const selected = pendingSave?.selected ?? entries.filter(entry => entry.selection.checked && entry.valid);
        if (saving || pending || !selected.length) return;
        if (!account || !token || !header) {
            actionFeedback.textContent = "로그인 상태를 확인하고 페이지를 다시 열어 주세요.";
            return;
        }

        saving = true;rerollButton.disabled=true;
        form.inert = true;
        cards.inert = true;
        updateSave();
        actionFeedback.textContent = "선택한 레시피를 등록하고 있습니다.";
        try {
            if (!pendingSave) {
                if(!window.smartnfMealRegistration)throw new Error('화면 기능을 불러오지 못했습니다. 새로고침해 주세요.');
                const recipes=window.smartnfMealRegistration.prepare(selected);
                const items=await Promise.all(recipes.map(async (value,index)=>{
                    const recipe={name:value.name,servings:value.servings,minutes:value.minutes,ingredients:value.ingredients,steps:value.steps};
                    const baseRecipe=selected[index].baseRecipe||selected[index].recipe;
                    return {key:await stableKey({recipe,baseRecipe}),recipe,baseRecipe};
                }));
                const sourced=selected.every(entry=>entry.source);
                const confirmation=sourced?{combineShopping:false,items:items.map(({recipe},index)=>({
                    recipe:{...selected[index].source,edited:recipe},
                    shoppingIndices:[],
                    nutritionIngredients:window.smartnfMealRegistration.nutrition?.(selected[index])
                }))}:null;
                pendingSave = { selected, items, confirmation };
            }
            const { items } = pendingSave;
            const workflow=window.SmartNFRecipeSelection;
            const sourced=Boolean(pendingSave.confirmation);
            let numbers;
            if(sourced){
                const receipt=await workflow.confirm(pendingSave.confirmation);
                numbers=receipt.numbers;
                if(!Array.isArray(receipt.shoppingLists))throw new Error("Missing shopping receipt");
            }else{
                const response=await request("/api/me/recipes/batch",{items});
                if (response.redirected||!response.ok) throw new Error("Save failed");
                ({numbers}=await response.json());
            }
            if(!Array.isArray(numbers)||numbers.length!==selected.length||
                !numbers.every(number=>Number.isSafeInteger(number)&&number>0))throw new Error("Missing numbers");
            pendingSave = undefined;
            selected.forEach(entry => {
                entry.saved = true;
                entry.selection.checked = false;
                entry.selection.disabled = true;
                entry.part("recipe-compare").disabled=true;
                entry.part("recipe-card-feedback").textContent = `‘${entry.recipe.name}’ 확정 · MyRecipe 저장 완료`;
            });
            actionFeedback.textContent = "MyRecipe에 레시피를 저장했습니다.";
        } catch (error) {
            if (pendingSave && !pendingSave.uncertain && [400,401,403,404,409,422].includes(error.status)) {
                pendingSave=undefined;
                actionFeedback.textContent=error.message;
            } else if (pendingSave) {
                pendingSave.uncertain = true;
                actionFeedback.textContent = "저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인할 수 있습니다.";
            } else {
                actionFeedback.textContent = error.message || "등록 요청을 만들지 못했습니다. 페이지를 다시 열어 주세요.";
            }
        } finally {
            saving = false;rerollButton.disabled=Boolean(pendingSave)||!entries.length||entries.some(entry=>entry.source);
            form.inert = Boolean(pendingSave);
            cards.inert = Boolean(pendingSave);
            save.textContent = pendingSave ? "등록 결과 다시 확인" : "선택한 레시피 등록";
            updateSave();
        }
    });

    async function loadCatalog(signal) {
        const response = await fetch("/js/data/food-nutrition/recipe-goal-references.tsv", { signal });
        if (!response.ok || response.redirected) throw new Error("Missing references");
        const catalog = new Map();
        for (const line of (await response.text()).split(/\r?\n/)) {
            const [, name, , , basis, , energy, protein, , , sodium] = line.split("\t");
            const values = [energy, protein, sodium];
            if (basis === "100g edible portion"
                    && values.every(value => value?.trim() && Number.isFinite(Number(value)) && Number(value) >= 0)) {
                catalog.set(name, values.map(Number));
            }
        }
        if (!catalog.size) throw new Error("Empty references");
        return catalog;
    }

    function showGoalNutrition(entry, limit, catalog, signal) {
        entry.part("recipe-goal-editor").hidden = false;
        const result = entry.part("recipe-candidate-summary");
        const formatter = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
        const rows = entry.recipe.ingredients.map(ingredient => {
            const [, name, amount] = ingredient.match(/^(.+) ([0-9]+(?:\.[0-9]+)?)g$/);
            const row = document.createElement("div");
            row.className = "ui-fields";
            const weightLabel = document.createElement("label");
            weightLabel.textContent = `${name} · 전체 분량 (g)`;
            const grams = document.createElement("input");
            Object.assign(grams, { type: "number", min: "0.01", max: "5000", step: "0.01", required: true, value: amount });
            weightLabel.append(grams);
            const referenceLabel = document.createElement("label");
            referenceLabel.textContent = `${name} · 영양 DB 항목`;
            const select = document.createElement("select");
            select.add(new Option("확인된 항목 없음", ""));
            referenceLabel.append(select);
            row.append(weightLabel, referenceLabel);
            return { row, name, grams, select };
        });
        entry.part("recipe-goal-ingredients").replaceChildren(...rows.map(item => item.row));
        let valuesByName = new Map();
        let unavailable = false;

        function estimate() {
            const totals = [0, 0, 0];
            let matched = 0;
            for (const { grams, select } of rows) {
                const values = valuesByName.get(select.value);
                if (!values || !grams.validity.valid) continue;
                matched++;
                values.forEach((value, index) => {
                    totals[index] += value * grams.valueAsNumber / (100 * entry.recipe.servings);
                });
            }
            const complete = matched === rows.length;
            entry.rank = complete ? (totals[0] <= limit ? 0 : 2) : 1;
            if (!matched) {
                result.textContent = unavailable ? "영양성분 자료를 불러오지 못했습니다."
                    : "열량 확인 필요 · 확인된 재료의 영양 자료가 없습니다.";
                return;
            }
            const units = ["kcal", "g 단백질", "mg 나트륨"];
            const summary = totals.map((value, index) => `${formatter.format(value)} ${units[index]}`).join(" · ");
            result.textContent = complete
                ? `1인분 추정값 · ${summary} · 목표 ${limit} kcal 이하 ${entry.rank === 0 ? "충족" : "초과"}`
                : `1인분 부분 합계 · ${summary} (${matched}/${rows.length}개 재료) · 열량 확인 필요`;
        }

        for (const { grams, select } of rows) {
            grams.addEventListener("input", () => {
                entry.valid = rows.every(item => item.grams.validity.valid);
                entry.selection.disabled = !entry.valid;
                entry.part("recipe-compare").disabled = !entry.valid;
                if (entry.valid) {
                    const updated = rows.map(item => `${item.name} ${item.grams.valueAsNumber}g`);
                    if (updated.some((ingredient, index) => ingredient !== entry.recipe.ingredients[index])) {
                        entry.recipe.ingredients = updated;
                        entry.key = undefined;
                        entry.saved = false;
                        entry.selection.disabled = false;
                        entry.part("recipe-card-feedback").textContent = "";
                        renderList(entry.part("recipe-generated-ingredients"), updated);
                        window.dispatchEvent(new CustomEvent("smartnf-recipe-updated"));
                    }
                }
                estimate();
                updateSave();
            });
            select.addEventListener("change", estimate);
        }

        result.textContent = "영양성분 자료를 불러오는 중입니다.";
        return catalog.then(data => {
            if (signal.aborted) return;
            valuesByName = data;
            unavailable = !data.size;
            for (const { name, select } of rows) {
                for (const reference of data.keys()) select.add(new Option(reference, reference));
                if (data.has(name)) select.value = name;
            }
            estimate();
        });
    }

    function makeCard(recipe, mode, conditions, dietRule) {
        const card = template.content.firstElementChild.cloneNode(true);
        const part = name => card.querySelector(`[data-part="${name}"]`);
        const selection = part("recipe-select");
        const entry = { card, part, selection, valid: true, rank: 1, recipe: {
            name: recipe.name, servings: recipe.servings, minutes: recipe.minutes,
            ingredients: recipe.ingredients, steps: recipe.steps
        } };
        entry.baseRecipe=JSON.parse(JSON.stringify(entry.recipe));
        part("recipe-generated-name").textContent = recipe.name;
        const renderMeta=()=>{part("recipe-generated-meta").textContent =
            (entry.provider ? entry.provider+" · " : "")+entry.recipe.servings+"인분 · "+
            (recipe.minutes ? "약 "+recipe.minutes+"분" : "조리시간 미제공");};
        entry.renderMeta=renderMeta;
        renderMeta();
        selection.setAttribute("aria-label", `${recipe.name} 담기 선택 상태`);
        selection.addEventListener("change", updateSave);
        part("recipe-compare").addEventListener("click", () => {
            if(!entry.valid||entry.saved||saving||pendingSave)return;
            const selecting = !selection.checked;
            const feedback = part("recipe-card-feedback");
            try {
                if (!window.smartnfMealRegistration) throw Error("한 끼 목록을 불러오지 못했습니다.");
                window.smartnfMealRegistration.setCartSelection(entry, selecting);
                selection.checked = selecting;
                updateSave();
                feedback.textContent = selecting ? "한 끼 목록에 담았습니다." : "선택을 해제했습니다.";
            } catch (error) {
                feedback.textContent = error.message;
            }
        });

        if (mode === "ingredients") {
            part("recipe-all-ingredients").hidden = true;
            part("recipe-ingredient-summary").hidden = false;
            renderList(part("recipe-available"), recipe.availableIngredients);
            renderList(part("recipe-missing"), recipe.additionalIngredients.length ? recipe.additionalIngredients : ["없음"]);
            part("recipe-candidate-summary").textContent =
                `보유 재료 ${recipe.availableIngredients.length}개 · 추가 재료 ${recipe.additionalIngredients.length}개`;
        } else {
            renderList(part("recipe-generated-ingredients"), recipe.ingredients);
        }
        if (mode === "conditions") {
            const labels = { salt: "소금", "soy-sauce": "간장", oil: "식용유", egg: "달걀" };
            const exclusions = conditions.length
                ? ` · 제외 재료: ${conditions.map(key => labels[key]).join(", ")}`
                : "";
            part("recipe-candidate-summary").textContent =
                `추천에 요청한 식사 기준 · ${dietRule}${exclusions} 조리 순서와 실제 제품 성분은 확인해 주세요.`;
        }
        const purchasable=/^(.+?)\s*(\d+(?:\.\d{1,3})?)\s*(kg|g|ml|mL|L|l|개|팩|봉|병)(?:\s*\([^)]*\))?$/;
        const details=part("recipe-generated-steps").closest("details");
        const servingLabel=document.createElement("label"),servings=document.createElement("input");
        servings.type="number";servings.min="1";servings.max="24";servings.step="1";
        servings.value=recipe.servings;
        servingLabel.append("인분",servings);
        details.prepend(servingLabel);
        servings.addEventListener("change",()=>{
            const amount=servings.valueAsNumber;
            if(!servings.checkValidity()||!Number.isInteger(amount)){
                servings.value=entry.recipe.servings;
                return;
            }
            entry.recipe.servings=amount;
            entry.recipe.ingredients=recipe.ingredients.map(original=>{
                const ingredient=original.trim();
                const match=ingredient.match(purchasable);
                const scaled=match ? match[1].trim()+" "+Number((Number(match[2])*amount/recipe.servings).toFixed(3))+match[3] : original;
                return scaled;
            });
            part("recipe-all-ingredients").hidden=false;
            renderList(part("recipe-generated-ingredients"),entry.recipe.ingredients);
            renderMeta();
            window.dispatchEvent(new Event("smartnf-recipe-updated"));
        });
        renderList(part("recipe-generated-steps"), recipe.steps);
        return entry;
    }

    window.addEventListener("smartnf-recipe-scope-change", () => {
        consent.checked = false;
        refreshSensitiveConsent();
    });
    form.addEventListener("input", event => {
        if (event.target !== consent){consent.checked=false;refreshSensitiveConsent();}
        clearResults();
    });
    dietProfileField.addEventListener("change", () => {
        updateConditionFields();
        refreshSensitiveConsent();
        consent.checked = false;
    });
    document.getElementById("recipe-extra-criteria-check")?.addEventListener("change",showMode);
    for (const mode of modes) mode.addEventListener("change", showMode);

    async function generateSelection(input, controller, workflow, useAi) {
        const preview=await workflow.preview(input);
        if(controller.signal.aborted)return;
        const batch=crypto.randomUUID();
        const showAlternatives = preview.units.length === 1 && preview.units[0].kind !== "consultation";
        const rows=preview.units.map((unit,index)=>{
            const row=document.createElement("article");
            row.className="ui-card";
            const status=document.createElement("p");
            status.setAttribute("role","status");
            status.textContent=(unit.names.join(" + ")||"상담 추천 "+(index+1))+" · 생성 대기";
            row.append(status);
            cards.append(row);
            return {unit,index,row,status};
        });
        results.hidden=false;
        let issued=0;
        async function run(record) {
            const {unit,index,row,status}=record;
            const target=unit.names.join(" + ")||"상담 추천 "+(index+1);
            status.textContent=target+" · 생성 중";
            const retry=row.querySelector("button");
            if(retry)retry.disabled=true;
            try {
                const query={batch,unit:index,input,sensitiveConsent:consent.checked};
                const add=result=>{
                    if(controller.signal.aborted||!row.isConnected || showAlternatives && issued >= 5)return;
                    const key=result.recipe.name.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu,"").toLowerCase();
                    if(entries.some(entry=>entry.key===key))return;
                    const entry=makeCard(result.recipe,unit.kind==="ingredients"?"ingredients":"food-name",[],"");
                    entry.key=key;
                    entry.source={batch,unit:result.unit};
                    entry.provider=result.provider==="SMARTNF"?"SmartNF 추천":"Gemini 추천";
                    entry.renderMeta();
                    const details=workflow.sources(unit,preview);
                    if(result.referenceId){
                        const source=document.createElement("p");
                        source.textContent="식품안전나라 레시피 원문 ID: "+result.referenceId+" · 영양값은 별도 근거 확인";
                        details.append(source);
                    }
                    entry.card.append(details);
                    row.before(entry.card);
                    entries.push(entry);
                    issued++;
                    window.dispatchEvent(new CustomEvent("smartnf-recipes-ready",{detail:{entries}}));
                    updateSave();
                    loadPhoto(entry,controller.signal);
                };
                try{(await workflow.recommendations(query)).forEach(add);}catch{/* AI remains available if stored lookup fails. */}
                if(!useAi){
                    if(entries.length)row.remove();
                    else status.textContent=target+" · Gemini 추천은 계정의 AI 이용 동의 후 사용할 수 있습니다.";
                    return;
                }
                const candidates = showAlternatives ? await workflow.alternatives(query) : [await workflow.generate(query)];
                if(controller.signal.aborted||!row.isConnected)return;
                candidates.forEach(add);
                row.remove();
                sessionStorage.setItem(`smartnf.nutrition-auto-consent.v2:${account}`,'yes');
            }catch(error){
                if(!row.isConnected)return;
                const checkIngredients = unit.kind === "ingredients" && input.ingredients.length > 0 && error.status === 422;
                const message = checkIngredients
                    ? "식재료를 입력하세요. 요리명이 섞여 있다면 빼고, 찾으려는 요리는 ‘음식명으로 찾기’에 입력해 주세요."
                    : error.message;
                status.textContent=target+" · "+message;
                const again=retry||document.createElement("button");
                again.type="button";
                again.textContent="이 항목 다시 시도";
                again.disabled=false;
                again.onclick=()=>{
                    if(needsExtraConsent()&&!consent.checked){
                        status.textContent=target+" · 같은 조건으로 다시 시도하려면 Gemini 전송 동의를 확인해 주세요.";
                        return;
                    }
                    void run(record);
                };
                if(!retry)row.append(again);
            }
        }
        for(const row of rows) {
            if(controller.signal.aborted)break;
            await run(row);
        }
        feedback.textContent=issued+"개 레시피를 찾았습니다."+
            (useAi&&cards.querySelector('article > p[role=status]')?" Gemini에서 받지 못한 항목은 다시 시도할 수 있습니다.":"");
    }
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (saving || pendingSave || submit.disabled || pending && !requestedReroll) return;
        const reroll=requestedReroll;
        const excludedRecipeNames=reroll?entries.map(e=>e.recipe.name):[];
        const mode = selectedMode();
        const conditions = [...form.querySelectorAll('input[name="recipe-exclusion"]:checked')].map(input => input.value);
        const dietProfile = dietProfileField.value;
        const conditionName = otherConditionInput.value.trim();
        if (mode === "conditions" && !dietProfile) {
            feedback.textContent = "질환·관리 항목을 선택해 주세요.";
            return;
        }
        if (mode === "conditions" && dietProfile === "other" && !conditionName) {
            feedback.textContent = "질환명을 입력해 주세요.";
            return;
        }
        if (!token || !header) {
            feedback.textContent = "로그인 상태를 확인하고 페이지를 다시 열어 주세요.";
            return;
        }
        submit.disabled=true;
        const useAi=await loadConsent();
        submit.disabled=false;
        if(selectedMode()!==mode)return;
        refreshSensitiveConsent();
        if (useAi && needsExtraConsent() && !consent.checked) {
            feedback.textContent = "레시피 추천을 위해 Gemini 전송에 동의해 주세요.";
            consent.focus();
            return;
        }
        let tastePreferences, foodConditions = {};
        try {
            if (document.getElementById("recipe-use-preferences")?.checked && !window.smartnfRecipePreferences) throw new Error("취향 기능을 불러오지 못했습니다. 화면을 새로고침해 주세요.");
            tastePreferences = window.smartnfRecipePreferences?.payload() || { usePreferences: false, manualTasteEnabled: false };
            const personal = document.getElementById("smartnf-use-food-conditions");
            if (personal?.checked) {
                if (!window.SmartNFFoodConditions) throw Error("개인조건 기능을 불러오지 못했습니다. 화면을 다시 열어 주세요.");
                foodConditions = await window.SmartNFFoodConditions.forRecipe();
                if (useAi && !consent.checked) throw Error("변경된 개인조건을 확인하고 Gemini 전송을 다시 선택해 주세요.");
            }
        }
        catch (error) { feedback.textContent = error.message; return; }
        const data = {
            ingredients: { availableIngredients: ingredients.value.trim() },
            "food-name": { foodName: foodName.value.trim() },
            goal: { calorieLimit: calories.valueAsNumber },
            conditions: { conditions, dietProfile, ...(dietProfile === "other" ? { conditionName } : {}) }
        }[mode];
        if(!reroll)clearResults();else{pending?.abort();cards.inert=true;}
        const controller = new AbortController();
        pending = controller;
        const { signal } = controller;
        submit.disabled = true;rerollButton.disabled=true;save.disabled=true;if(reroll)rerollStatus.textContent="기존 음식을 제외하고 새 후보를 찾고 있습니다…";
        // Keep consent for retrying the same conditions; edits revoke it.
        feedback.textContent = "레시피 5개를 찾고 있습니다. 부족하면 한 번 더 요청하므로 시간이 더 걸릴 수 있습니다.";
        try {
            const requirement = window.SmartNFDietGenerationRef;
            const workflow=window.SmartNFRecipeSelection;
            if(workflow&&!["goal","conditions"].includes(mode)){
                const useExtra=document.getElementById("recipe-extra-criteria-check")?.checked;
                const settings={...tastePreferences,...foodConditions,consent:true,
                    ...(useExtra&&Number.isFinite(calories.valueAsNumber)?{calorieLimit:calories.valueAsNumber}:{}),
                    ...(useExtra?{conditions,dietProfile,...(dietProfile==="other"?{conditionName}:{})}:{})};
                const input=workflow.payload(settings);
                if(!input.consultation&&requirement?.id){
                    const saved=await window.SmartNFHealthAPI.request('/diet-requirements/consultations/'+encodeURIComponent(requirement.id)+'/'+requirement.version);
                    input.consultation={...requirement,preferences:saved.requirement.preferences};
                }
                if(!input.keys.length&&!input.ingredients.length&&!input.dishes.length&&!input.consultation)
                    throw new Error("생성할 식품이나 확정된 상담 요구사항을 선택해 주세요.");
                feedback.textContent="선택한 단위별로 레시피를 생성하고 있습니다.";
                form.inert=true;
                try { await generateSelection(input,controller,workflow,useAi); }
                finally { form.inert=false; }
                return;
            }
            if(!useAi){feedback.textContent="AI 이용 동의 후 다시 추천해 주세요.";return;}
            const response = await request("/api/recipes/generate-candidates", { ...data, ...tastePreferences, ...foodConditions, consent: true, ...(requirement ? {requirement} : {}), ...(reroll?{excludedRecipeNames}:{}) }, { signal });
            if (signal.aborted) return;
            if (response.redirected || response.status === 401 || response.status === 403) {
                feedback.textContent = "로그인 상태를 확인하고 페이지를 다시 열어 주세요.";
                return;
            }
            if (!response.ok) {
                const messages = {
                    400: "입력 형식 또는 취향 설정을 서버에서 처리하지 못했습니다. 최신 수정 파일 적용 후 다시 시도해 주세요.",
                    429: "요청이 많습니다. 잠시 후 다시 시도해 주세요.",
                    503: "서버의 Gemini 설정을 확인해 주세요."
                };
                feedback.textContent = messages[response.status] || "레시피 추천에 실패했습니다. 다시 시도해 주세요.";
                return;
            }
            let recipes = await response.json();
            sessionStorage.setItem(`smartnf.nutrition-auto-consent.v2:${account}`,'yes');

            if (signal.aborted) return;
            if (!Array.isArray(recipes)) throw new Error("Invalid recipe response");
            if(reroll){const key=n=>n.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");const excluded=new Set(excludedRecipeNames.map(key));recipes=recipes.filter(r=>typeof r.name==='string'&&!excluded.has(key(r.name)));}
            if (!recipes.length) {
                feedback.textContent = reroll?"이전 음식을 제외한 새 후보를 찾지 못했습니다. 기존 추천은 유지했습니다. 조건을 바꾸거나 다시 시도해 주세요.":"조건에 맞는 후보를 찾지 못했습니다. 조건을 바꿔 다시 시도해 주세요.";
                return;
            }
            const encodedRule = response.headers?.get("X-SmartNF-Diet-Rule");
            if (mode === "conditions" && !encodedRule) {
                feedback.textContent = "서버에서 적용한 식사 기준을 확인하지 못했습니다. 서버 업데이트 후 다시 시도해 주세요.";
                return;
            }
            const dietRule = encodedRule ? decodeURIComponent(encodedRule.replace(/\+/g, " ")) : "";
            entries = recipes.map(recipe => makeCard(recipe, mode, conditions, dietRule));
            cards.replaceChildren(...entries.map(entry => entry.card));
            results.hidden = false;
            window.dispatchEvent(new CustomEvent("smartnf-recipes-ready", { detail: { entries } }));
            const generatedCount = Number(response.headers?.get("X-SmartNF-Candidate-Count"));
            const attempts = Number(response.headers?.get("X-SmartNF-Candidate-Attempts")) || 1;
            updateSave();
            let message = `레시피 후보 ${entries.length}개입니다 (목표 5개).`;
            if(reroll)message += " 이전 음식은 제외했습니다. 등록한 요리는 유지됩니다.";
            if (attempts > 1) message += " 부족한 후보를 한 번 더 요청했습니다.";
            if (entries.length < 5) {
                message += ` 현재 조건으로 확보한 유효 후보는 ${entries.length}개입니다. 조건을 바꿔 다시 추천받을 수 있습니다.`;
            } else if (generatedCount > entries.length) {
                message += " 받은 후보에서 중복과 조건·형식을 확인해 5개를 표시했습니다.";
            }
            const encodedTaste = response.headers?.get("X-SmartNF-Taste-Applied");
            if (encodedTaste) message += " " + decodeURIComponent(encodedTaste.replace(/\+/g, " "));
            else if (tastePreferences.usePreferences) message += " 취향 적용 정보를 확인하지 못했습니다. 서버 업데이트 상태를 확인해 주세요.";
            feedback.textContent = message;
            for (const entry of entries) loadPhoto(entry, signal);
            if (mode === "goal") {
                const catalog = loadCatalog(signal).catch(() => new Map());
                Promise.all(entries.map(entry => showGoalNutrition(entry, data.calorieLimit, catalog, signal))).then(() => {
                    if (signal.aborted || cards.contains(document.activeElement)) return;
                    entries.sort((a, b) => a.rank - b.rank);
                    cards.append(...entries.map(entry => entry.card));
                });
            }
        } catch (error) {
            if (!signal.aborted) feedback.textContent = error.message || "레시피를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
        } finally {
            if (pending === controller){if(reroll)rerollStatus.textContent=feedback.textContent;pending=undefined;submit.disabled=false;rerollButton.disabled=!entries.length||entries.some(entry=>entry.source);cards.inert=Boolean(pendingSave);updateSave();}
        }
    });

    showMode();
    void loadConsent();
    window.addEventListener("pageshow",()=>{void loadConsent();});
})();
