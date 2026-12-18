package com.onrender.smartnf.web;

import java.util.List;
import java.util.Set;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Component;

/** The shared allow-list for actual MyPage, administration and assistant links. */
@Component
public class SmartNavigation {
    public record Page(String id, String label, String href, String group, String help, boolean admin, List<String> keywords) {}
    private static Page page(String id,String label,String href,String group,String help,boolean admin,String... words) {
        return new Page(id,label,href,group,help,admin,List.of(words));
    }
    private static final List<Page> PAGES=List.of(
        page("dashboard","내 대시보드","/mypage#dashboard","MY","선택한 카드와 오늘 할 일을 확인하세요.",false,"대시보드","마이페이지","mypage"),
        page("health","나의 건강정보","/mypage/health","MY","최신 건강정보와 이력·저장 동의를 확인하고 수정할 수 있습니다.",false,"건강정보","건강 정보"),
        page("health-management","건강관리","/mypage/health/manage","MY","저장한 건강정보로 비교 결과를 확인하고 실천할 관리 항목을 선택하세요.",false,"건강관리","건강 상태 비교","관리 방향"),
        page("recipes","MyRecipe","/mypage/recipes","MY","보관한 레시피를 검색하고 내용을 수정하거나 맛을 평가하세요. ‘저장된 내용으로 식단 구성’으로 초안에 가져온 뒤 날짜·끼니·인분을 확인하고 저장하세요.",false,"내 레시피","마이레시피","myrecipe","저장한 레시피"),
        page("plans","식단 계획","/mypage/plans","MY","날짜별 계획을 조회·편집하세요. 계획은 실제 먹은 식사 기록과 구분됩니다.",false,"저장한 식단","내 식단","식단 계획"),
        page("meals","식사 기록","/mypage#meals","MY","날짜를 고르고 실제 먹은 음식과 양을 기록하세요. 필요한 저장 동의를 먼저 확인하세요.",false,"먹은 음식","먹은 것","섭취 기록","식사 기록"),
        page("shopping","나의 장보기 목록","/mypage/shopping","MY","내 장보기 목록을 확인하세요. 실제 상품의 포장 단위와 구매금액은 가격 비교에서 확인하세요.",false,"구매 목록"),
        page("shopping-home","식재료 구매","/preview/shopping","RECIPE","온라인 상품과 매장 구매 목록, 오늘의 선택을 확인하세요.",false,"장보기"),
        page("care","관리항목·실천 기록","/mypage#care","MY","관리항목을 확인하고 날짜별 실천·체중·혈압 등의 측정값을 기록하세요.",false,"혈압","체중","측정","실천","관리항목"),
        page("feedback","기간별 기록·피드백","/mypage/feedback","MY","기간별 기록과 변화를 확인하세요. 기록이 부족한 항목은 부족한 상태로 표시합니다.",false,"변화","피드백","추이"),
        page("settings","회원정보·계정 설정","/mypage#settings","MY","MyPage 구성을 조정하고 회원정보·계정 설정으로 이동하세요.",false,"설정","위젯","카드 구성"),
        page("account","회원 계정 관리","/mypage/account","ACCOUNT","이메일·비밀번호와 SNS 연결 상태를 확인하세요. 계정의 중요 작업은 화면에서 직접 확인해야 합니다.",false,"비밀번호","이메일 변경","회원정보","탈퇴"),
        page("health-edit","건강정보 입력·수정","/mypage/health/edit","HEALTH","MyPage에서 건강정보를 입력하거나 저장한 정보를 수정하세요.",false,"건강정보 수정","건강정보 입력"),
        page("diet-solution","AI 맞춤 식생활 솔루션","/preview/health/diet","HEALTH","식생활 점검에서 바꿀 항목을 정리하고 레시피·식단 입력에 전달하세요.",false,"식생활 솔루션","식생활 가이드"),
        page("recommend","AI 레시피 추천","/preview/recipes/recommend","RECIPE","조건과 재료로 레시피를 추천받고 선택한 레시피를 MyRecipe에 보관하세요.",false,"레시피 추천","요리 추천"),
        page("simulator","AI 식단 시뮬레이터","/preview/recipes/simulator","RECIPE","기간·끼니·조건을 설정해 식단을 구성하고, 결과를 확인한 뒤 MyPage에 저장하세요.",false,"주간","이번 주","월간","식단 만들","저녁 식단","식단 추천","시뮬레이터"),
        page("offers","식재료·가격 비교","/preview/shopping/compare","RECIPE","필요량 예상금액과 실제 판매포장 구매금액을 구분해 비교하세요.",false,"가격 비교","최저가","재료 구매"),
        page("shopping-online","온라인 구매","/preview/shopping/online","RECIPE","실제 판매처 상품을 검색하고 규격과 가격을 확인하세요.",false,"온라인 구매"),
        page("shopping-stores","매장 구매","/preview/shopping/stores","RECIPE","지역의 시장과 마트를 검색하세요.",false,"매장 구매","마트 찾기"),
        page("business-shop","식자재 상품·견적","/preview/business/shop","BUSINESS","식자재 판매 상품과 포장 조건을 확인하고 견적을 요청하거나 제안하세요. 실행은 해당 업체 담당 권한으로 확인합니다.",false,"식자재 탐색","식자재 상품","식자재 견적","상품 견적"),
        page("documents","문서 접수·검수","/preview/business/documents","BUSINESS","작업 업체를 확인하고 문서를 접수하세요. 원본·상품·수량·금액을 대조한 뒤 승인하고 Excel로 출력할 수 있습니다.",false,"거래명세서","문서","영수증","명세서"),
        page("mail","메일함·연동 관리","/preview/business/integrations#mail","BUSINESS","작업 업체와 내 담당 메일함 접수 내역을 확인하세요. 접수 문서의 검수는 문서 접수·검수에서 진행합니다.",false,"메일함","gmail","메일 접수"),
        page("orders","발주 관리","/preview/business/orders","BUSINESS","업체와 담당 직무를 확인한 뒤 발주를 관리하세요. 업체별 실행 권한은 업무 API에서 확인합니다.",false,"발주","주문 관리","구매·주문 내역"),
        page("inventory","재고·입출고 관리","/preview/business/purchase","BUSINESS","업체의 재고, 창고, 로트와 입출고를 확인하세요.",false,"재고","입출고","재고 관리"),
        page("settlements","정산·업무 대조","/preview/business/jobs","BUSINESS","검수 수량과 승인 명세서를 대조하고 기존 정산 기록을 확인하세요.",false,"정산","정산 관리","업무 대조"),
        page("payment","계약금·잔금·여러 주문 결제","/preview/business/payment","BUSINESS","주문과 결제 조건을 확인하세요. 현재 테스트 결제 흐름이며 채팅으로 결제를 실행하지 않습니다.",false,"결제","계약금","잔금","환불"),
        page("partners","거래처·상품 관리","/preview/business/partners","BUSINESS","작업 업체와 업무를 선택해 거래처·상품·창고·로트 등의 자료를 관리하세요.",false,"창고","입고","상품 등록","거래처"),
        page("operations","업체·결재·납품 관리","/preview/business/operations","BUSINESS","선택한 업체의 구매 결재, 재고, 정산, 취소·반품 대기 업무에서 해당 업무 화면으로 이동하세요.",false,"운영 점검","운영 알림","업무 대기열","자체 ERP"),
        page("admin","통합 관리자","/admin","ADMIN","헬스케어·AI 레시피와 식단·스마트 푸드 비즈니스 관리 메뉴를 한곳에서 찾으세요.",true,"관리자","관리 화면"),
        page("admin-health","헬스케어 관리","/admin/health","ADMIN","건강정보·기록·가이드의 실제 기능과 관련 운영 범위를 확인하세요. 타인 건강 원문은 표시하지 않습니다.",true,"헬스케어 관리"),
        page("admin-reference-data","기준 데이터 관리","/admin/health/reference-data","ADMIN","식품 영양 자료의 적용 버전을 확인하고 새 카탈로그를 등록·승인하세요.",true,"기준 데이터 관리","기준데이터","헬스케어 데이터 운영"),
        page("admin-recipes","AI 레시피·식단 관리","/admin/recipes","ADMIN","기존 음식·재료 사진 검토와 추천·식단 화면을 연결합니다.",true,"레시피 관리","식단 관리"),
        page("photos","음식·재료 사진 검토","/admin/recipe-photos","ADMIN","사진 후보의 출처·라이선스를 확인하고 기존 승인·제외·재검색 기능을 사용하세요.",true,"음식 사진","사진 관리","사진 검토","사진 승인"),
        page("admin-business","스마트 푸드 비즈니스 관리","/admin/business","ADMIN","문서·업체 업무·메일함·결제·운영 화면을 찾으세요. 실행은 해당 업체의 담당 권한으로 확인합니다.",true,"비즈니스 관리","비즈 관리"),
        page("admin-members","회원·권한 관리","/admin/members","ADMIN","회원의 상태·가입 방식·사이트 권한을 조회하고 대상을 확인한 뒤 관리자 권한을 변경하세요. 마지막 활성 관리자는 보호됩니다.",true,"회원 관리","권한 관리"),
        page("admin-audit","회원 권한 변경 이력","/admin/audit","ADMIN","회원 관리자 권한 변경의 수행자·대상·사유·성공 및 거절 이력을 조회하세요.",true,"감사 이력","권한 이력","변경 이력")
    );
    public boolean isAdmin(Authentication auth) {
        return auth!=null && auth.isAuthenticated() && auth.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("ROLE_ADMIN"));
    }
    public List<Page> allowed(Authentication auth) {return PAGES.stream().filter(p->!p.admin()||isAdmin(auth)).toList();}
    public List<Page> myPage() {return PAGES.stream().filter(p->p.group().equals("MY")).toList();}
    public List<Page> personalFlow() {
        return List.of("health-edit","recommend","recipes","simulator","plans","meals","shopping","feedback").stream()
            .map(id -> PAGES.stream().filter(page -> page.id().equals(id)).findFirst().orElseThrow()).toList();
    }
    public List<Page> adminSections(Authentication auth) {return allowed(auth).stream().filter(p->Set.of("admin","admin-health","admin-recipes","admin-business","admin-members","admin-audit").contains(p.id())).toList();}
    public Page current(String path,List<Page> allowed) {
        if(path==null||path.length()>240)return null;
        // Prefer exact hash matches. Ignore queries; never accept arbitrary caller URLs.
        String clean=path.replaceAll("\\?[^#]*","");
        if (clean.startsWith("/preview/health/info#")) clean = "/preview/health/info";
        clean=switch(clean) {case "/mypage"->"/mypage#dashboard";case "/preview/health","/preview/health/info"->"/mypage/health/manage";case "/health/info"->"/mypage/health/edit";case "/preview/recipes"->"/preview/recipes/recommend";case "/mypage/daily"->"/mypage#care";case "/mypage/consent","/mypage/health/history"->"/mypage/health";default->clean;};
        final String target=clean;
        return allowed.stream().filter(p->p.href().equals(target)).findFirst().orElseGet(()->
            allowed.stream().filter(p->p.href().equals(target.split("#",2)[0])).findFirst().orElse(null));
    }
}
