export const planStyles=`
.food-plans>.mc-calendar{position:static!important;top:auto!important;max-width:none;width:auto;box-sizing:border-box;margin:20px 0;isolation:isolate}
.food-plans .mc-table{border-collapse:separate;border-spacing:3px}
.food-plans .mc-table td{height:auto;vertical-align:top}
.food-plans .plan-calendar-day{border:1px solid #cbded4;border-radius:10px;padding:4px;display:flex;flex-direction:column;gap:2px;min-height:120px}
.food-plans .plan-calendar-day[data-current=true]{border:2px solid #18725a;background:#eff7f1}
.food-plans .mc-table .plan-calendar-day button{height:auto;min-height:27px;display:block;border:0;margin:0;padding:4px 2px;font-size:11px;line-height:1.5;background:transparent}
.food-plans .mc-table .plan-calendar-day>button:first-child{font-weight:700}
.food-plans .mc-table .plan-calendar-day .plan-calendar-count{min-height:24px;font-size:10px}
.food-plans .plan-editor label.plan-management-option{display:inline-flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:.35rem;margin:.2rem .8rem .2rem 0;white-space:nowrap}
.food-plans .plan-management-option input[type=checkbox]{appearance:auto;position:static;display:block;flex:none;width:1rem;height:1rem;min-height:0;margin:0;padding:0}
.food-plans .plan-calendar-count.plan-consultation-count{white-space:normal;overflow-wrap:anywhere}
.food-plans #today-consultations{margin-block:1rem;scroll-margin-top:6rem}
.food-plans #today-consultations details{margin-block:.5rem}
.food-plans .plan-detail-heading{clear:both;scroll-margin-top:110px;padding-top:12px;position:static}
.food-plans .plan-editor{display:block;position:static;clear:both;margin-top:16px}
.food-plans .plan-detail-card{display:block;position:static;padding:20px;margin:16px 0;border:1px solid #cbded4;border-radius:12px;background:#fff}
.food-plans [hidden]{display:none!important}
.food-plans .plan-origin-badge{display:inline-block;margin:0 0 10px;padding:5px 10px;border-radius:20px;font-size:12px;font-weight:700;background:#e8edf7;color:#274e83}
.food-plans [data-plan-origin=ai] .plan-origin-badge{background:#e0f2e8;color:#155c44}
.food-plans .plan-dish-summary{font-size:18px;font-weight:700;line-height:1.7;margin:0 0 12px;overflow-wrap:anywhere}
.food-plans .plan-simulation{margin:16px 0;padding:16px;border:1px solid #d6e5dd;border-radius:10px;background:#f7faf7}
.food-plans .plan-simulation details{padding:10px 0;border-bottom:1px solid #dde8e1}
.food-plans .plan-simulation summary{cursor:pointer;font-weight:700}
.food-plans .plan-simulation dl{display:grid;grid-template-columns:minmax(80px,1fr) minmax(0,2fr);gap:8px;padding:12px 0}
.food-plans .plan-simulation dd{margin:0;overflow-wrap:anywhere}
@media(max-width:600px){.food-plans>.mc-calendar{padding:8px}.food-plans .mc-table{border-spacing:1px}.food-plans .plan-calendar-day{padding:2px;min-height:116px}.food-plans .mc-table .plan-calendar-day .plan-calendar-count{font-size:9px;overflow-wrap:anywhere}.food-plans .plan-detail-card{padding:14px}}
`;
