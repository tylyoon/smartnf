"""One-command business regression suite. External sockets and real credentials are disabled."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import re
import unittest
from unittest.mock import patch

MODULES=['test_business_trade.TradeFlow','test_business_updates.UpdateTests','test_business_payments.PaymentTests','test_business_workflows.WorkflowTests','test_business_workflows.ExpirationTests','test_business_documents','test_document_tool_paths','test_document_ai_response','test_payment_env_setup','test_business_integration','test_business_operations284','test_document_flow287','test_document289','test_document_template','test_document_currency291','test_document_review292','test_business_catalog293','test_business_export293','test_business_demo293','test_document_grid293','test_business_production293','test_business_checkout294','test_document296']
DOM=['tests/business-dom.test.mjs','tests/business-workflows-dom.test.mjs','tests/business-documents-dom.test.mjs','tests/business-connections-dom.test.mjs','tests/business-checkout-dom.test.mjs']
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--gradle',action='store_true');parser.add_argument('--report',type=Path,help='Write a secret-free machine-readable verification result');args=parser.parse_args()
    root=Path(__file__).resolve().parents[2];os.chdir(root);sys.path.insert(0,str(root/'tests'))
    ocr_prefixes=('SMARTNF_OCR_','SMARTNF_TESSERACT_','SMARTNF_TESSDATA_','SMARTNF_POPPLER_')
    secrets=[key for key in os.environ if key.startswith(('SPRING_','GEMINI_','DB_','FLYWAY_')) or (key.startswith('SMARTNF_') and not key.startswith(ocr_prefixes))]
    environment={key:value for key,value in os.environ.items() if key not in secrets};environment['SMARTNF_BUSINESS_STORAGE']='sqlite'
    print('SmartNF 비즈니스 자동 검증 · 임시 저장소/가상 외부 응답만 사용 · 실제 외부 소켓 차단',flush=True)
    with patch.dict(os.environ,environment,clear=True),patch('socket.create_connection',side_effect=AssertionError('External connections are disabled during regression tests')),patch('socket.socket.connect',side_effect=AssertionError('External connections are disabled during regression tests')):
        from check_document_tools import load_settings
        load_settings(root/'.env.local')  # Only OCR/PDF paths and language; never API keys.
        result=unittest.TextTestRunner(verbosity=1).run(unittest.defaultTestLoader.loadTestsFromNames(MODULES))
    verification={'mode':'OFFLINE_REGRESSION','realExternalConnections':False,'python':{'tests':result.testsRun,'failures':[t.id() for t,_ in result.failures],'errors':[t.id() for t,_ in result.errors],'skipped':len(result.skipped)},'node':{'executed':False},'gradle':{'requested':args.gradle,'executed':False}}
    def save_report():
        if args.report:
            args.report.parent.mkdir(parents=True,exist_ok=True);args.report.write_text(json.dumps(verification,ensure_ascii=False,indent=2),encoding='utf-8')
    save_report()
    if not result.wasSuccessful():return 1
    if not shutil.which('node'):print('Node.js가 없어 화면 동작 검증을 완료하지 못했습니다.');return 2
    node=subprocess.run(['node','--test',*DOM],env=environment,capture_output=True,text=True);print(node.stdout,end='');print(node.stderr,end='',file=sys.stderr)
    count=re.search(r'\btests\s+(\d+)',node.stdout);verification['node']={'executed':True,'returncode':node.returncode,'tests':int(count[1]) if count else None};save_report()
    if node.returncode:return 1
    if args.gradle:
        test_environment={**environment,'SPRING_DATASOURCE_URL':'jdbc:h2:mem:smartnf-auth;MODE=MySQL;DB_CLOSE_DELAY=-1','SPRING_DATASOURCE_USERNAME':'sa','SPRING_DATASOURCE_PASSWORD':'','SPRING_FLYWAY_ENABLED':'false'}
        gradle=subprocess.run(['bash','./gradlew','test','--no-daemon'],env=test_environment);verification['gradle'].update(executed=True,returncode=gradle.returncode);save_report()
        if gradle.returncode:return 1
    else:print('전체 Gradle 테스트는 --gradle 옵션으로 실행합니다. 실제 외부 연결·MySQL·장비·브라우저 시각 검증은 별도입니다.')
    return 0
if __name__=='__main__':raise SystemExit(main())
