import React from 'react';
import {createRoot} from 'react-dom/client';
import MemberMyPage from './mypage-member.jsx';
import MyPageExamples from './mypage-examples.jsx';
createRoot(document.getElementById('personal-mypage-root')).render(window.location.pathname.endsWith('/mypage/examples')?<MyPageExamples/>:<MemberMyPage/>);
