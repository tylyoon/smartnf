"""Local operation status and explicit, isolated backup restoration drills."""
import argparse
import json
import os
from pathlib import Path
import storage_admin
import trade_payments


def status(path):
    # No provider call, SMTP operation, AI request, or restoration to production.
    with trade_payments.transaction(path) as db:
        pending=db.execute("SELECT count(*) FROM checkout WHERE state IN ('CONFIRMING','REFUNDING','REVIEW')").fetchone()[0]
        held=db.execute("SELECT count(*) FROM checkout WHERE state IN ('CONFIRMING','REFUNDING','REVIEW') AND attempts>=6").fetchone()[0]
        alerts=db.execute("SELECT count(*) FROM operation_alert WHERE state='OPEN'").fetchone()[0]
        last=db.execute('SELECT state,created FROM job_run ORDER BY created DESC LIMIT 1').fetchone()
    return {'providerCalls':False,'databaseAccess':True,'checkoutPending':pending,'checkoutAutomaticRetryHeld':held,'openOperationAlerts':alerts,'lastMaintenance':dict(last) if last else None,'backupKeyConfigured':len(os.getenv('SMARTNF_BACKUP_KEY',''))==64,'automaticJobsEnabled':os.getenv('SMARTNF_BUSINESS_JOBS_ENABLED','true').casefold()=='true'}


def main():
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['status','restore-drill']);parser.add_argument('--file',type=Path);args=parser.parse_args()
    storage_admin.read_settings()
    if args.action=='restore-drill':
        if args.file is None:parser.error('--file로 기존 암호화 백업을 지정하세요.')
        result=storage_admin.restore_drill(args.file)
    else:
        path=Path(os.getenv('SMARTNF_TRADE_DB','data/business/trade.sqlite'))
        if os.getenv('SMARTNF_BUSINESS_STORAGE','sqlite')=='sqlite' and not path.is_file():raise ValueError('기존 거래 저장소를 먼저 확인하세요.')
        result=status(path)
    print(json.dumps(result,ensure_ascii=False,indent=2))


if __name__=='__main__':
    try:main()
    except Exception:
        print('운영 점검을 완료하지 못했습니다. 기존 저장소·백업 파일·백업 키를 확인하세요. 비밀값은 출력하지 않습니다.')
        raise SystemExit(1)
