import {api} from './food-studio-core.js';
import {stageSavedRecipeTransfer} from './studio-draft.js?v=297';

for(const button of document.querySelectorAll('[data-recipe-transfer]')){
 button.addEventListener('click',async()=>{
  const status=button.closest('[aria-label="식단에 적용"]').querySelector('[data-transfer-status]');button.disabled=true;button.setAttribute('aria-busy','true');status.textContent='저장된 레시피를 확인하고 있습니다.';
  try{
   const saved=await api('/api/me/recipes/'+encodeURIComponent(button.dataset.recipeTransfer)+'/content');
   const id=stageSavedRecipeTransfer(saved.recipe);
   const href='/preview/recipes/simulator?transfer='+encodeURIComponent(id);
   status.textContent='저장된 레시피를 식단 초안으로 보냅니다. 도착 후 날짜·끼니·인분을 확인하고 저장하세요.';
   const moved=window.SmartNFNavigation?await window.SmartNFNavigation.go({id:'simulator',href}):(location.assign(href),true);
   if(!moved)status.textContent='현재 화면을 유지했습니다. MyRecipe와 기존 식단 초안은 그대로입니다.';
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=false;button.removeAttribute('aria-busy');}
 });
}
