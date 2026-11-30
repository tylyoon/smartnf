export const METRICS = {
 steps: ['걸음 수', '보', 0, 200000, 1],
 walkingMinutes: ['걷기 시간', '분', 0, 1440, 1],
 fastingGlucose: ['공복혈당', 'mg/dL', 1, 1500, 1],
 waist: ['허리둘레', 'cm', 1, 400, 0.1],
 sleepHours: ['수면 시간', '시간', 0, 24, 0.1],
};
export const ACTIVITY = {movement:'걷기 등 신체활동',weightcare:'적정 체중 관리'};
export const extraValues = input => Object.fromEntries(Object.keys(METRICS).map(key=>[key,input?.metrics?.[key]??null]));
export function activityStatus(input, key) {
 return input?.items.find(item=>item.id===key)?.status || 'UNRECORDED';
}

export const LIPIDS = {
 totalCholesterol: ['총콜레스테롤', 'mg/dL', 1, 9999, 0.1],
 ldl: ['LDL', 'mg/dL', 0, 9999, 0.1],
 hdl: ['HDL', 'mg/dL', 0, 9999, 0.1],
 triglycerides: ['중성지방', 'mg/dL', 0, 9999, 0.1],
};
export const clinicalValues = input => Object.fromEntries(
 ['height', ...Object.keys(LIPIDS)].map(key=>[key,input?.metrics?.clinical?.[key]??null])
);
export function calculateBmi(weight, height) {
 const kg=Number(weight), cm=Number(height);
 if(!Number.isFinite(kg)||!Number.isFinite(cm)||kg<1||kg>400||cm<1||cm>300)return null;
 return Number((kg/(cm/100)**2).toFixed(2));
}
