"""Package the existing food browser export for SmartNF's catalog approval screen."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

VERSION = re.compile(r"v-[0-9a-f]{20}")
ASSET = re.compile(r"(?:rda_10_4|mfds_dishes)-(?:index|[0-9]{3})\.json")
LIMIT = 32 * 1024 * 1024
DEFAULT_EXPORT = Path(__file__).resolve().parents[1] / "src/main/resources/static/js/data/food-nutrition"


def package(export_dir: Path, destination: Path) -> None:
    manifest_file = export_dir / "manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    version = manifest["version"]
    if manifest["schema_version"] != "1" or not VERSION.fullmatch(version):
        raise ValueError("지원하는 카탈로그 내보내기 버전을 확인하세요.")
    folder = export_dir / version
    version_file = folder / "version.json"
    if manifest != json.loads(version_file.read_text(encoding="utf-8")):
        raise ValueError("manifest.json과 version.json이 다릅니다.")

    hashes = manifest["files_sha256"]
    if not hashes or any(not ASSET.fullmatch(name) for name in hashes):
        raise ValueError("카탈로그 파일 목록을 확인하세요.")

    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        candidate = Path(temp) / "catalog.zip"
        with ZipFile(candidate, "w", compression=ZIP_DEFLATED) as archive:
            archive.write(manifest_file, "manifest.json")
            archive.write(version_file, f"{version}/version.json")
            for name, expected in hashes.items():
                data = (folder / name).read_bytes()
                if hashlib.sha256(data).hexdigest() != expected:
                    raise ValueError(f"파일 SHA-256 불일치: {name}")
                archive.writestr(f"{version}/{name}", data)
        if candidate.stat().st_size > LIMIT:
            raise ValueError("업로드 용량은 32 MiB까지입니다.")
        with candidate.open("rb") as source, destination.open("xb") as output:
            shutil.copyfileobj(source, output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--catalog-dir", type=Path, default=DEFAULT_EXPORT)
    args = parser.parse_args()
    try:
        package(args.catalog_dir, args.output)
    except (OSError, ValueError, TypeError, KeyError) as error:
        parser.exit(1, f"카탈로그 ZIP 생성 실패: {error}\n")
    print(args.output)


if __name__ == "__main__":
    main()
