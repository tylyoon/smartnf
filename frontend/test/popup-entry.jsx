import React from 'react';
import {createRoot} from 'react-dom/client';
import FoodPlans from '../src/mypage-plans.jsx';
import MyHealth from '../src/mypage-health.jsx';
const root=createRoot(document.getElementById('test-root'));
root.render(window.testMode==='health'?<MyHealth onDirty={v=>window.testDirty=v}/>:<FoodPlans onDirty={v=>window.testDirty=v}/>);
