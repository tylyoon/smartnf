"""Install additive allergy adapter in the existing health template."""
from pathlib import Path
import shutil
import re

ROOT=Path(__file__).resolve().parents[2]
DRAFT='/js/draft-state.js'
HEALTH='/js/health-profile.js'
ASSETS=['/css/food-allergy.css','/js/allergy-profile.js','/js/health-allergy-bridge.js']

def install(path):
    original=path.read_bytes()
    text=original.decode('utf-8')
    if 'health-state-form' not in text or '</head>' not in text.lower():
        raise ValueError('HEALTH_TEMPLATE_NOT_RECOGNIZED')
    additions=[]
    if ASSETS[0] not in text:additions.append('<link rel="stylesheet" href="'+ASSETS[0]+'">')
    for asset in ASSETS[1:]:
        if asset not in text:additions.append('<script defer src="'+asset+'"></script>')
    position=text.lower().index('</head>')
    updated=text[:position]+'\n'.join(additions)+'\n'+text[position:] if additions else text
    if DRAFT not in text:
        # Run the shared draft policy before existing deferred health scripts.
        script_at=updated.lower().find('<script')
        if script_at<0:script_at=updated.lower().index('</head>')
        updated=updated[:script_at]+'<script defer src="'+DRAFT+'?v=20261026-draft1"></script>\n'+updated[script_at:]
    if HEALTH not in text:
        end=updated.lower().index('</script>',updated.index(DRAFT))+len('</script>')
        updated=updated[:end]+'\n<script defer src="'+HEALTH+'?v=20261026-healthconfirm1"></script>'+updated[end:]
    updated=re.sub(r'(/js/health-profile\.js)(?:\?[^\s"\'<>]*)?',r'\1?v=20261027-diet3',updated)
    updated=re.sub(r'(/css/food-allergy\.css)(?:\?[^\s"\'<>]*)?',r'\1?v=20261027-diet3',updated)
    if updated==text:return 'already_installed'
    backup=path.with_name(path.name+'.before_allergy.bak')
    if not backup.exists():shutil.copyfile(path,backup)
    temp=path.with_name(path.name+'.allergy.tmp')
    temp.write_bytes(updated.encode('utf-8'));temp.replace(path)
    return 'installed'

def main():
    try:result=install(ROOT/'src/main/resources/templates/preview/health/info.html')
    except (OSError,ValueError,UnicodeError) as error:
        print('연결 준비 중단:',type(error).__name__,'/ 기존 건강정보 파일은 임의로 교체하지 않습니다.');raise SystemExit(1)
    print('건강정보 공통 연결(알레르기·초기화·확정본 복원):',result)
    print('기존 화면·입력 보존 / 최초 파일 백업 유지 / 데이터 재수집 없음')

if __name__=='__main__':main()
