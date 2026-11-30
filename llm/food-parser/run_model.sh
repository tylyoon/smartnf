#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd -- "$project_root"
if [[ -f .venv/Scripts/python.exe ]]; then
    task_python='.venv/Scripts/python.exe'
elif [[ -x .venv/bin/python ]]; then
    task_python='.venv/bin/python'
elif command -v python3 >/dev/null 2>&1; then
    task_python='python3'
else
    task_python='python'
fi
exec "$task_python" scripts/local_services.py --model-only
