import React,{useState} from 'react';
import MyPageShell,{NAV} from './mypage-shell.jsx';
import MyHealth from './mypage-health.jsx';
import MealRecords from './mypage-meals.jsx';
import FoodPlans from './mypage-plans.jsx';
import PersonalCards from './personal-cards.jsx';
import DailyRecords from './mypage-daily.jsx';
import {iso,koreaToday} from './meal-calendar-data.mjs';
function initialTab(){const hash=location.hash.slice(1);return hash==='daily'?'care':Object.hasOwn(NAV,hash)?hash:location.pathname.startsWith('/mypage/health')||location.pathname.endsWith('/mypage/consent')?'health':location.pathname.endsWith('/mypage/plans')?'plans':location.pathname.endsWith('/mypage/daily')?'care':'dashboard';}
export default function MemberMyPage(){
 const [tab,setTab]=useState(initialTab),[snapshot,setSnapshot]=useState(null),[date,setDate]=useState(koreaToday),[opened,setOpened]=useState(()=>['care','feedback'].includes(initialTab()));const today=koreaToday();
 const [mealDirty,setMealDirty]=useState(false),[planDirty,setPlanDirty]=useState(false),[healthDirty,setHealthDirty]=useState(false),[healthMode,setHealthMode]=useState(()=>location.pathname.endsWith('/edit')?'edit':location.pathname.endsWith('/history')?'history':location.pathname.endsWith('/consent')?'consent':'latest');
 const go=id=>{if(id!==tab&&((tab==='meals'&&mealDirty)||(tab==='plans'&&planDirty)||(tab==='health'&&healthDirty))&&!confirm('저장 전 입력을 버리고 이동할까요?'))return;if(id==='health')setHealthMode('latest');setTab(id);if(id==='care'||id==='feedback')setOpened(true);history.replaceState(null,'',location.pathname+'#'+id);};
 const consent=snapshot?.consent.agreed,care=snapshot?.care;
 function foodCalendar(){return <MealRecords initialDate={date} onDateChange={setDate} onDirty={setMealDirty}/>;}
 return <MyPageShell date={date} maxDate={today} onDateChange={d=>{if(iso(d)&&d>='1900-01-01'&&d<=today)setDate(d);}} active={tab} onNavigate={go}>
 <section hidden={tab!=='dashboard'} aria-label="내 대시보드"><div className="nr-start"><div><span className="nr-kicker">나의 관리를 이어가세요</span><h2>{!snapshot?'계정 정보를 확인해 주세요':!consent?'건강정보 저장 안내를 확인해 주세요':!care?.items.length?'실천할 관리항목을 정해보세요':care.needsReview?'관리항목을 다시 확인해 주세요':'오늘의 실천과 측정을 기록하세요'}</h2><p>MyPage에서 건강정보와 실천할 관리 항목, 기록과 변화를 확인하세요.</p></div>{snapshot&&(!consent?<a className="nr-primary nr-action-link" href="/mypage/consent">저장 안내·동의</a>:!care?.items.length||care.needsReview?<a className="nr-primary nr-action-link" href="/mypage/health/manage#guide">내 관리 시작하기</a>:<button className="nr-primary" type="button" onClick={()=>go('care')}>오늘 실천·측정 기록하기</button>)}</div>
 <section className="nr-card"><h3>나의 관리항목·실천 기록</h3><button type="button" onClick={()=>go('care')}>관리 달력 열기</button></section>
 <section className="nr-card member-health-overview"><h3>나의 건강정보</h3><p>저장한 건강 수치·질환·생활습관·목표와 이전 저장본을 확인하고 수정합니다.</p><button type="button" onClick={()=>go('health')}>나의 건강정보 확인·수정</button></section>
 <section className="nr-card member-food-overview"><div className="nr-card-head"><h3>{date} 식사·재료 성분</h3><span className="nr-chip">식사 기록 연결</span></div><div className="nr-meal-grid">{['아침','점심','저녁','간식'].map(t=><button type="button" key={t} onClick={()=>go('meals')}><span>{t}</span><strong>기록 확인·입력</strong><span>식사 달력 보기 →</span></button>)}</div><p className="nr-muted">날짜별 식사 달력에서 본인의 음식명과 확인한 재료를 기록하고 재료별 100g당 기준 성분을 확인하세요.</p></section>
 <section className="nr-card"><h3>식단·장보기·외식 계획</h3><p>날짜별로 고른 음식·식재료·참고 재료를 계정에 보관합니다. 실제 식사와 별도입니다.</p><button type="button" onClick={()=>go('plans')}>식단 계획 달력 열기</button></section><section className="member-personal-cards personal-mypage"><h3>내가 선택한 기록 카드</h3><PersonalCards embedded onSnapshot={setSnapshot}/></section></section>
 {tab==='health'&&<MyHealth initialView={healthMode} onDirty={setHealthDirty} onSaved={p=>setSnapshot(v=>v?{...v,profile:p,care:v.care?{...v.care,needsReview:true}:null}:v)}/>}
 {tab==='plans'&&<FoodPlans onDirty={setPlanDirty}/>}
 {tab==='meals'&&foodCalendar()}
 {tab==='feedback'&&<section className="nr-card"><h3>같은 조건의 기록을 돌아보세요</h3><p>아래 요약과 피드백은 저장한 실천·측정 기록을 기준으로 표시합니다. 식사·재료 성분은 별도 달력에서 확인할 수 있습니다.</p><button type="button" onClick={()=>go('meals')}>식사·재료 성분 달력</button></section>}
 {opened&&<section hidden={!['care','feedback'].includes(tab)} className={'member-daily-view personal-mypage '+(tab==='feedback'?'member-history-only':'')}><DailyRecords embedded historyOnly={tab==='feedback'} onEdit={()=>go('care')} onMealDate={d=>{setDate(d);go('meals');}}/></section>}
 {tab==='settings'&&<div className="nr-card-grid"><section className="nr-card"><h3>회원정보·계정</h3><p>이메일·비밀번호·SNS 연결 상태·회원 탈퇴를 관리합니다.</p><a className="nr-link" href="/mypage/account">회원정보·계정 설정 열기</a></section><section className="nr-card"><h3>내 정보 보호</h3><p>건강정보·일일 기록 저장 동의와 철회·삭제 범위를 확인합니다.</p><a className="nr-link" href="/mypage/consent">저장 동의·철회 관리</a><a className="nr-link" href="/mypage/health">건강정보 저장본</a><a className="nr-link" href="/mypage/health/history">건강정보 저장 이력</a></section></div>}
 </MyPageShell>;
}
