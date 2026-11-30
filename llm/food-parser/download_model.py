"""Download the selected Qwen GGUF file and retain revision and checksum."""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

REPO = "bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF"
FILENAME = "Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--revision", help="이미 검토한 저장소 커밋 SHA")
    parser.add_argument("--directory", type=Path, default=Path(__file__).resolve().parent / "models")
    args = parser.parse_args()
    try:
        from huggingface_hub import HfApi, hf_hub_download, hf_hub_url, get_hf_file_metadata
    except ImportError:
        print("먼저 python -m pip install huggingface_hub 를 실행하세요.", file=sys.stderr)
        return 1
    try:
        info = HfApi().model_info(REPO, revision=args.revision, token=False)
        revision = info.sha
        metadata = get_hf_file_metadata(hf_hub_url(REPO, FILENAME, revision=revision), token=False)
        expected = metadata.etag.strip('"')
        if not re.fullmatch(r"[a-fA-F0-9]{64}", expected):
            raise ValueError("모델 파일의 SHA-256 메타데이터를 확인하지 못했습니다.")
        print(f"다운로드 대상 {REPO}\n파일 {FILENAME}\n고정할 커밋 {revision}")
        path = Path(hf_hub_download(REPO, FILENAME, revision=revision, local_dir=args.directory, token=False))
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(4 * 1024 * 1024), b""):
                digest.update(chunk)
        if digest.hexdigest().lower() != expected.lower():
            raise ValueError("파일 체크섬이 일치하지 않습니다. 해당 파일을 실행하지 마세요.")
        manifest = {"repository": REPO, "revision": revision, "filename": FILENAME,
                    "sha256": digest.hexdigest(), "size_bytes": path.stat().st_size}
        target = path.with_suffix(".manifest.json")
        temporary = target.with_suffix(".tmp")
        temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(target)
        print(f"모델 준비 완료\n{path.resolve()}\nSHA-256 {digest.hexdigest()}")
        return 0
    except Exception as error:
        print(f"모델 준비를 완료하지 못했습니다. {type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
