import { doc, runTransaction, type Firestore } from 'firebase/firestore';

import { buildFinanceExport, validFinanceDate } from './finansista-readonly-export';

export function canonical(value: unknown): string {
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value && typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical((value as Record<string,unknown>)[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function buildReadonlyProjection(home: any, settings: any, uid: string, now: Date) {
  if(settings?.enabled!==true)return null;
  if(!Array.isArray(home?.members)||!home.members.some((m: any)=>m?.id===uid))throw Error('FIN_MEMBERSHIP');
  for(const field of ['transactions','bills','budgetLimits','debts','mortgages'])if(!Array.isArray(home[field]))throw Error('FIN_INCOMPLETE');
  if(!validFinanceDate(settings.from)||!validFinanceDate(settings.to)||settings.from>settings.to)throw Error('FIN_SETTINGS');
  const data=buildFinanceExport(home,settings.from,settings.to);
  const ts=typeof home.lastUpdatedAt==='string' && Number.isFinite(Date.parse(home.lastUpdatedAt)) && /(?:Z|[+-]\d\d:\d\d)$/.test(home.lastUpdatedAt)?home.lastUpdatedAt:null;
  const result={schema:'planer-finansista-projection-v1',sourceUpdatedAt:ts,projectionUpdatedAt:now.toISOString(),data};
  if(new TextEncoder().encode(JSON.stringify(result)).length>700000)throw Error('FIN_TOO_LARGE');
  return result;
}
export function projectionNeedsWrite(current: any, next: NonNullable<ReturnType<typeof buildReadonlyProjection>>, now: Date) {
  if(!current||current.schema!==next.schema||current.sourceUpdatedAt!==next.sourceUpdatedAt)return true;
  const stamp=Date.parse(current.projectionUpdatedAt);
  if(!Number.isFinite(stamp)||stamp>now.getTime()||now.getTime()-stamp>=12*3600*1000)return true;
  return canonical(current.data)!==canonical(next.data);
}

export async function publishReadonlyProjection(db: Firestore,householdId: string,uid: string,stillAuthorized: ()=>boolean): Promise<void> {
  const settings=doc(db,'financeSettings',householdId);
  const source=doc(db,'households',householdId);
  const target=doc(db,'financeProjections',householdId);
  await runTransaction(db,async tx=>{
    const setting=await tx.get(settings);
    if(!setting.exists()||setting.data().enabled!==true)return;
    const home=await tx.get(source);
    if(!home.exists())throw Error('FIN_HOME_MISSING');
    const before=await tx.get(target);
    if(!stillAuthorized())throw Error('FIN_AUTH_CHANGED');
    const now=new Date();
    const next=buildReadonlyProjection(home.data(),setting.data(),uid,now);
    if(next&&projectionNeedsWrite(before.exists()?before.data():null,next,now))tx.set(target,next);
  });
}
