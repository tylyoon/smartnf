'use strict';
(()=>{
 const by='https://creativecommons.org/licenses/by/2.0/';
 const share='https://creativecommons.org/licenses/by-sa/4.0/';
 const share2='https://creativecommons.org/licenses/by-sa/2.0/';
 const share3='https://creativecommons.org/licenses/by-sa/3.0/';
 const zero='https://creativecommons.org/publicdomain/zero/1.0/';
 const items={
  apple:['사과','Red_Apple.jpg','Abhijit Tembhekar','CC BY 2.0',by],
  carrot:['당근','Carrots_with_stems.jpg','USDA · Bill Tarpenning','Public domain','https://commons.wikimedia.org/wiki/Template:PD-USGov-USDA'],
  broccoli:['브로콜리','Broccoli.jpg','USDA · Lance Cheung','CC BY 2.0',by],
  'brown-rice':['현미','Brown_Rice.jpg','Gaurav Dhwaj Khadka','CC BY-SA 4.0',share],
  'kimchi-stew':['김치찌개','Kimchi_jjigae_-_San_Francisco,_CA.jpg','Daderot','CC0 1.0',zero],
  bibimbap:['비빔밥','Korean.food-Bibimbap.Kimchi.Jjigae.Banchan.jpg','kk+','CC BY 2.0',by],
  steak:['생 소고기','Beef_steak_(8718075995).jpg','pelican','CC BY-SA 2.0',share2],
  'raw-salmon':['생 연어','Raw_salmon_fillets.jpg','FULVIO_TOGNON','CC0 1.0',zero],
  eggs:['달걀과 메추리알','Eggs_in_basket_2020_G1.jpg','George Chernilevsky','CC BY-SA 4.0',share],
  chickpeas:['병아리콩','Chickpeas.JPG','Hannahdownes','CC BY-SA 4.0',share],
  salt:['천일염','Sea_salt.jpg','Liushiye','CC BY-SA 4.0',share],
  tea:['홍차','Black_tea.jpg','patrick george','CC BY 2.0',by],
  ginseng:['인삼','Korea_Ginseng.jpg','螺钉','CC BY-SA 3.0',share3],
  ramen:['라멘','Shoyu_Ramen.jpg','Guilhem Vellut','CC BY 2.0',by],
  kimchi:['김치','Kimchi.jpg','Marcel Montes','CC BY-SA 3.0',share3],
  bulgogi:['불고기','Korean.food-Bulgogi-01.jpg','brappy!','CC BY-SA 2.0',share2],
  bread:['빵','HomeMadeBread.jpg','Darijadr','CC BY-SA 4.0',share],
  'ice-cream':['아이스크림','Ice_Cream_dessert_02.jpg','Lotus Head','CC BY-SA 3.0',share3],
  gochujang:['고추장','Korean_chili_pepper_paste_GOCHUJANG.jpg','한국농수산식품유통공사','공공누리 제1유형',
   'https://www.kogl.or.kr/info/licenseType1.do','https://www.kogl.or.kr/recommend/recommendDivView.do?recommendIdx=10965&division=img']
 };
 const groups={
  rda_10_4:{fruit:'apple',vegetable:'carrot',grain:'brown-rice',meat:'steak',seafood:'raw-salmon',
   'egg-dairy':'eggs','beans-nuts':'chickpeas',seasoning:'salt',drink:'tea',other:'ginseng'},
  mfds_dishes:{rice:'bibimbap',noodle:'ramen',soup:'kimchi-stew',side:'kimchi',cooked:'bulgogi',
   bakery:'bread',drink:'tea',dairy:'ice-cream',other:'gochujang'}
 };
 function photo(category,record,source){
  if(!record&&category==='review')return {image:'/images/food-catalog/food-classification-review.webp',
   title:'음식과 돋보기',author:'AI 생성 이미지 (ChatGPT, 2026-12-03)'};
  let id;
  if(!record)id=source?groups[source]?.[category]:groups.rda_10_4[category]||groups.mfds_dishes[category];
  else if(record.id?.startsWith('mfds_dishes:')){
   const head=record.name.split('_')[0].trim();
   id={'김치찌개':'kimchi-stew','비빔밥':'bibimbap'}[head];
  }else if(window.SmartNFFoodIdentity?.foodState(record)==='raw'){
   const [head,milling]=record.name.split(',').map(s=>s.trim());
   id={'사과':'apple','당근':'carrot','브로콜리':'broccoli'}[head];
   if(['멥쌀','찹쌀'].includes(head)&&milling==='현미')id='brown-rice';
  }
  if(!id)return null;
  const [name,title,author,license,licenseUrl,original]=items[id];
  return {image:'/images/food-catalog/'+id+'.jpg',title:name,author,license,licenseUrl,
   source:original||'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(title),resized:true};
 }
 function overview(source){
  const categories=source==='mfds_dishes'?['rice','soup','cooked']:['grain','fruit','vegetable'];
  return categories.map(category=>photo(category,null,source)).filter(Boolean);
 }
 window.SmartNFFoodPhotoLibrary={photo,overview};
})();
