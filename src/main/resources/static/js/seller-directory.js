(() => {
 const listings=[['네이버 쇼핑','https://search.shopping.naver.com/search/all?query='],['쿠팡','https://www.coupang.com/np/search?q='],['SSG','https://www.ssg.com/search.ssg?query='],['트레이더스몰','https://traders.ssg.com/search.ssg?query='],['코스트코 온라인몰','https://www.costco.co.kr/search?text='],['컬리','https://www.kurly.com/search?sword='],['다나와에서 비교','https://search.danawa.com/?query='],['에누리에서 비교','https://price.enuri.com/search?keyword='],['오아시스 상품 보기','https://www.oasis.co.kr/product/search?keyword='],['이마트몰 상품 보기','https://emart.ssg.com/search.ssg?query='],['롯데마트 제타 상품 보기','https://lottemartzetta.com/search?q='],['홈플러스 온라인 상품','https://mfront.homeplus.co.kr/express'],['롯데마트 매장 전단','https://www.mlotte.net/'],['홈플러스 매장 전단','https://m.my.homeplus.co.kr/leaflet']];
 const healthVendors=new Set(['네이버 쇼핑','쿠팡','SSG','트레이더스몰','코스트코 온라인몰','컬리']);
 const productSources=new Set(['다나와에서 비교','에누리에서 비교','오아시스 상품 보기','이마트몰 상품 보기','롯데마트 제타 상품 보기','홈플러스 온라인 상품','홈플러스 매장 전단','롯데마트 매장 전단']);
 const permittedHosts=new Set([...listings.map(([,url])=>new URL(url).hostname),'www.11st.co.kr','shop.11st.co.kr','shoppinghow.kakao.com','shopping.kakao.com','www.auction.co.kr','www.gmarket.co.kr','mfront.homeplus.co.kr','m.emart.ssg.com']);
 function entries(query='',healthOnly=false) {
  const value=query.trim();
  return listings.filter(([name])=>!healthOnly||healthVendors.has(name)).map(([name,url])=>{
   const origin=new URL(url).origin, search=url.endsWith('=');
   return {name,url:value?(search?url+encodeURIComponent(value):url):origin+'/',origin,
    action:value&&search?'상품 검색':name.includes('전단')?'공식 전단':'공식 사이트',collection:productSources.has(name)};
  });
 }
 function productURL(raw){
  try{
   const parsed=new URL(raw);
   return parsed.protocol==='https:'&&!parsed.port&&!parsed.username&&!parsed.password&&permittedHosts.has(parsed.hostname)?parsed.href:'';
  }catch{return '';}
 }
 globalThis.SmartNFSellers={entries,productURL};
})();
