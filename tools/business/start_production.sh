#!/usr/bin/env bash
# Explicit HTTPS production profile; local development continues to use run_local.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ -z "${DB_PASSWORD:-}" || "${DB_PASSWORD:-}" == 'REPLACE_LOCALLY' ]]; then
  echo '운영 DB 인증을 환경변수로 준비하세요. 비밀값은 출력하지 않습니다.' >&2
  exit 2
fi
if [[ "${SMARTNF_RUNTIME_ROOT:-}" != /* ]]; then
  echo 'SMARTNF_RUNTIME_ROOT에 영구 저장소의 절대 경로를 지정하세요.' >&2
  exit 2
fi
if [[ ! "${SMARTNF_BACKUP_KEY:-}" =~ ^[[:xdigit:]]{64}$ ]]; then
  echo '운영 백업 키를 준비하고 별도로 안전하게 보관하세요.' >&2
  exit 2
fi
umask 077
mkdir -p "$SMARTNF_RUNTIME_ROOT/business" "$SMARTNF_RUNTIME_ROOT/business-documents"
export SMARTNF_TRADE_DB="${SMARTNF_TRADE_DB:-$SMARTNF_RUNTIME_ROOT/business/trade.sqlite}"
export SMARTNF_DOCUMENT_DIR="${SMARTNF_DOCUMENT_DIR:-$SMARTNF_RUNTIME_ROOT/business-documents}"
export SMARTNF_PYTHON="${SMARTNF_PYTHON:-python}"
jar_path="${SMARTNF_APP_JAR:-build/libs/smartnf-0.0.1-SNAPSHOT.jar}"
if [[ ! -f "$jar_path" ]]; then
  echo '실행 JAR이 없습니다. Java 21 환경에서 ./gradlew bootJar를 먼저 완료하세요.' >&2
  exit 2
fi
"$SMARTNF_PYTHON" tools/business/check_business_env.py --dependencies
exec java -jar "$jar_path" --spring.profiles.active=business-prod
