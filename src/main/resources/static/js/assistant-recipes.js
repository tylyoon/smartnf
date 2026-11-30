import {api,accountKey} from './food-studio-core.js';
import {stageSavedRecipeTransfer} from './studio-draft.js?v=297';

const node=(tag,text,className)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(className)n.className=className;return n;};

/** Every card owns one retry key; no recipe or meal is saved on receipt. */
export function renderRecipeCards(host,recipes,owner=accountKey()) {
 for(const recipe of recipes.slice(0,3)) {
  const snapshot={name:recipe.name,servings:recipe.servings,minutes:recipe.minutes,ingredients:recipe.ingredients,steps:recipe.steps};
  const key=crypto.randomUUID(),card=node('article',null,'smart-chat-recipe');
  card.append(node('h3',recipe.name),node('p',`${recipe.servings}인분 · 약 ${recipe.minutes}분 (AI 예상)`));
  const available=Array.isArray(recipe.availableIngredients)?recipe.availableIngredients:[];
  const additional=Array.isArray(recipe.additionalIngredients)?recipe.additionalIngredients:[];
  card.append(node('p','입력 재료 활용: '+(available.join(', ')||'이름으로 확인된 재료 없음')),node('p','추가 필요: '+(additional.join(', ')||'없음')));
  const details=node('details'),summary=node('summary','재료·조리 순서 보기');details.append(summary);
  const ingredients=node('ul');for(const item of recipe.ingredients)ingredients.append(node('li',item));
  const steps=node('ol');for(const step of recipe.steps)steps.append(node('li',step));details.append(ingredients,steps);card.append(details);
  const actions=node('div',null,'smart-chat-recipe-actions'),save=node('button','MyRecipe 저장'),plan=node('button','이 요리로 식단 구성');
  save.type=plan.type='button';actions.append(save,plan);card.append(actions);
  const status=node('p',null,'smart-chat-recipe-status');status.setAttribute('role','status');card.append(status);
  const check=()=>{if(!owner||owner==='anonymous'||owner!==accountKey())throw Error('로그인 계정이 바뀌었습니다. 새로고침 후 다시 추천해 주세요.');};
  async function action(button,work){button.disabled=true;button.setAttribute('aria-busy','true');try{check();await work();}catch(error){status.textContent=error.message;}finally{button.removeAttribute('aria-busy');if(!button.dataset.saved){button.disabled=false;if(button===save)button.textContent='MyRecipe 저장';}}}
  save.onclick=()=>action(save,async()=>{
   save.textContent='저장 중…';status.textContent='선택한 레시피를 저장하고 있습니다.';
   await api('/api/me/recipes',{key,recipe:snapshot});
   check();save.dataset.saved='true';save.textContent='✓ MyRecipe 저장됨';status.textContent='MyPage → MyRecipe에서 확인할 수 있습니다.';
  });
  plan.onclick=()=>action(plan,async()=>{
   const id=stageSavedRecipeTransfer(snapshot),href='/preview/recipes/simulator?transfer='+encodeURIComponent(id);
   status.textContent='식단 초안으로 보냅니다. 날짜·끼니·인분을 확인한 뒤 저장하세요.';
   const moved=window.SmartNFNavigation?await window.SmartNFNavigation.go({id:'simulator',href}):(location.assign(href),true);
   if(!moved)status.textContent='현재 화면을 유지했습니다. 기존 식단 초안과 담은 목록은 유지됩니다.';
  });
  host.append(card);
 }
 host.append(node('p','이어 말해 보세요: “2인분으로 바꿔줘”, “매운맛 빼줘”, “양파 빼줘”. 조건은 이 로그인 세션에서 15분간 이어집니다. 새 재료로 추천을 요청하면 조건을 새로 시작합니다.','smart-chat-recipe-note'));
}
