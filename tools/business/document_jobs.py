"""Server-only bounded inbox maintenance; no public all-member worker route."""
import json
import os
from pathlib import Path
from documents import work_pending
if __name__=='__main__':
    try:result=work_pending(Path(os.getenv('SMARTNF_DOCUMENT_DIR','data/business-documents')))
    except Exception:result={'error':'문서 대기열 처리 보류'}
    print(json.dumps(result,ensure_ascii=False))
