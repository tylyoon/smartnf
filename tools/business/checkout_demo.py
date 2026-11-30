"""Offline installment + multi-seller checkout + reconciliation/restoration scenario."""
import argparse
import base64
import json
import os
from pathlib import Path
import secrets
import tempfile
import uuid
from unittest.mock import patch
import trade
import trade_checkout as checkout
import trade_payments as pg
import trade_jobs
import documents
import storage_admin


class SimulatedGateway:
    def __init__(self):self.records={};self.confirmations=0;self.cancellations=0;self.timeout_once=True
    def request(self,method,path,body=None,request_id=None):
        if method=='GET':
            if '/orders/' in path:
                found=next((v for v in self.records.values() if v['orderId']==path.rsplit('/',1)[-1]),None)
            else:found=self.records.get(path.rsplit('/',1)[-1])
            if not found:raise pg.GatewayError(404)
            return dict(found)
        if path.endswith('/confirm'):
            key=body['paymentKey']
            if key not in self.records:
                self.confirmations+=1;self.records[key]={'paymentKey':key,'orderId':body['orderId'],'totalAmount':body['amount'],'balanceAmount':body['amount'],'currency':'KRW','status':'DONE','method':'카드'}
            if self.timeout_once:self.timeout_once=False;raise pg.GatewayError()
            return dict(self.records[key])
        record=self.records[path.split('/')[-2]];record['balanceAmount']-=body['cancelAmount'];self.cancellations+=1
        record['status']='CANCELED' if record['balanceAmount']==0 else 'PARTIAL_CANCELED';return dict(record)


def run():
    attempts=[]
    def blocked(*args,**kwargs):attempts.append(True);raise AssertionError('External connections are disabled')
    safe={k:v for k,v in os.environ.items() if not k.startswith(('SMARTNF_','GEMINI_','DB_','SPRING_','FLYWAY_'))}
    with tempfile.TemporaryDirectory(prefix='smartnf-checkout-demo-') as folder,patch.dict(os.environ,safe,clear=True),patch('socket.create_connection',side_effect=blocked),patch('socket.socket.connect',side_effect=blocked):
        root=Path(folder);path=root/'trade.sqlite';inbox=root/'documents';os.environ.update(SMARTNF_BUSINESS_STORAGE='sqlite',SMARTNF_DOCUMENT_DIR=str(inbox),SMARTNF_TRADE_DB=str(path),SMARTNF_BACKUP_KEY=secrets.token_hex(32),SMARTNF_TOSS_CLIENT_KEY='test_gck_simulation',SMARTNF_TOSS_SECRET_KEY='test_gsk_simulation')
        def trade_call(member,op,**d):return trade.process(path,member,op,{'requestId':uuid.uuid4().hex,**d})
        sellers=[trade_call(i,'register',name='가상 산지 '+str(i))['id'] for i in (1,3)];buyer=trade_call(2,'register',name='가상 구매 업체')['id'];skus=[]
        for member,seller,price,shipping in [(1,sellers[0],1001,100),(3,sellers[1],2000,500)]:
            sku=trade_call(member,'catalog',org=seller,name='가상 상품 '+str(member),unit='g',pack=1000,price=price,shipping=shipping)['id'];skus.append(sku)
            place=trade_call(member,'warehouse',org=seller,name='가상 출고',zone='검증')['id'];trade_call(member,'stock',org=seller,sku=sku,place=place,producerLot='SIMULATED',expires='2099-12-31',qty=1000)
        dest=trade_call(2,'warehouse',org=buyer,name='가상 입고',zone='검증')['id'];orders=[]
        for member,seller,sku in zip((1,3),sellers,skus):
            oid=trade_call(2,'order',org=buyer,sku=sku,packs=1)['id'];orders.append(oid);trade_call(member,'approve',org=seller,id=oid)
        gateway=SimulatedGateway()
        def call(action,**d):return checkout.process(path,2,action,{'org':buyer,**d},gateway=gateway)
        plan=checkout.process(path,1,'planSet',dict(org=sellers[0],id=orders[0],revision=0,percent=31,deposit_due='2090-01-01',balance_due='2090-01-02'))
        call('planAccept',id=orders[0],revision=plan['revision'],confirmed=True)
        def prepare(ids):
            p=call('checkoutPreview',orders=ids);return call('checkoutPrepare',orders=ids,signature=p['signature'],confirmed=True,requestId=uuid.uuid4().hex)
        first=prepare(orders);assert first['amount']==2842
        interrupted=False
        try:call('checkoutConfirm',orderId=first['orderId'],paymentKey='simulated-first',amount=first['amount'])
        except ValueError:interrupted=True
        assert interrupted;call('checkoutSync',orderId=first['orderId']);assert gateway.confirmations==1
        shipment_blocked=False
        try:trade_call(1,'ship',org=sellers[0],id=orders[0])
        except ValueError:shipment_blocked=True
        assert shipment_blocked
        balance=prepare([orders[0]]);assert balance['amount']==759;call('checkoutConfirm',orderId=balance['orderId'],paymentKey='simulated-balance',amount=balance['amount'])
        call('checkoutRefund',id=orders[1],kind='CANCEL',amount=2500,confirmed=True);call('checkoutSync',orderId=first['orderId'])
        trade_call(1,'ship',org=sellers[0],id=orders[0]);ship=trade_call(2,'dashboard',org=buyer)['출고'][0]['id'];trade_call(2,'receive',org=buyer,id=orders[0],shipment=ship,place=dest,qty=1000)
        raw='거래처\t품목\tSKU\t수량\t단위\t단가\t세금\t합계\n'+sellers[0]+'\t가상 상품 1\t'+skus[0]+'\t1\t포장\t1001\t0\t1001'
        doc=documents.handle(inbox,2,'upload',dict(name='simulation.txt',content=base64.b64encode(raw.encode()).decode()))['id']
        documents.handle(inbox,2,'approve',dict(id=doc,version=1,rows=[dict(supplier='가상 산지 1',mappedSupplier='가상 산지 1',item='가상 상품 1',sku=skus[0],qty='1',quantityUnit='pack',unitPrice='1001',tax='0',total='1001',line='2')]))
        matched=trade_call(2,'invoice',org=buyer,id=orders[0],doc=doc);assert matched['청구 차이']==0;trade_call(2,'settle',org=buyer,id=orders[0]);trade_jobs.run(path,gateway)
        with pg.transaction(path) as db:
            data=storage_admin.export_data(db);funding=checkout.summary(db,orders[0]);cancelled=checkout.summary(db,orders[1]);assert funding['captured']==1101 and cancelled['refunded']==2500
        data['documents']=storage_admin.export_documents(inbox);backup=root/'roundtrip.snfbak';storage_admin.write_backup(data,backup);restored=storage_admin.restore_drill(backup);assert restored['valuesMatched']
        result={'mode':'OFFLINE_CHECKOUT_SIMULATION','realExternalConnections':False,'networkAttempts':len(attempts),'sellers':2,'orders':2,'firstCheckout':2842,'deposit':342,'balance':759,'roundingPreserved':True,'confirmedProviderWrites':gateway.confirmations,'refundProviderWrites':gateway.cancellations,'interruptedCaptureRecoveredWithoutDuplicate':interrupted,'shipmentBlockedUntilBalance':shipment_blocked,'independentOrderRefund':2500,'remainingOrderSettled':1101,'invoiceDifference':0,'isolatedRestore':restored}
        assert not attempts;return result


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--report',type=Path);args=parser.parse_args();result=run()
    if args.report:
        args.report.parent.mkdir(parents=True,exist_ok=True)
        with args.report.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,indent=2)
    print(json.dumps(result,ensure_ascii=False,indent=2))
