"""Install the pinned CPU model. This is a setup helper, never called by the reader."""

from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from tarfile import open as open_tar
from tempfile import TemporaryDirectory
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "models"
NAME = "vinai-translate-en2vi-ct2-int8"
REV = "523d4253d487a16959a0eeccc956abc5f6713259"
ARCHIVE = f"https://huggingface.co/handez911/{NAME}/resolve/{REV}/{NAME}.tar.gz"
LICENSE = (
    "https://raw.githubusercontent.com/VinAIResearch/VinAI_Translate/"
    "54984179493cf94e71ba46c53b5984ced93007a7/LICENSE"
)
ARCHIVE_SHA = "aa27e597dfcebbf58728eaff0188b36640cae6ffad365ab3ff04a6928461692e"
LICENSE_SHA = "2be82d4e5db38dd74b1231cbd2fd009757e566538a192123da03285fdad77d98"
FILES = {
    "config.json": "75cb8ac87f87dd3160136c4ddc038bf8018c34f4d222fb7e2f8fca579ba1714a",
    "model.bin": "6ccfe7a10e46c94cb71c0c515db7ec6b02ec9f155ac51817f8931bf2fd0bd762",
    "sentencepiece.bpe.model": "cdbd2277deee13a943b702c0131ea9034d00c2288f332ee0c5fea520b07ea936",
    "shared_vocabulary.json": "6ca362fcefd87e567384e0d0649d3ca3493f4ff1675e3497080c73ad310ab802",
}


def valid(path: Path, expected: str) -> bool:
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return file_digest(f, "sha256").hexdigest() == expected


def download(url: str, path: Path, sha: str):
    print(f"Downloading {path.name}...", flush=True)
    with urlopen(url, timeout=90) as stream, path.open("wb") as f:
        copyfileobj(stream, f, length=1024 * 1024)
    if not valid(path, sha):
        raise ValueError(f"SHA-256 mismatch for {path.name}")


def install(archive: Path, staging: Path):
    # Only copy known regular files. Do not extract arbitrary names, links or code.
    allowed = {f"{NAME}/{key}": key for key in FILES}
    with open_tar(archive, "r|gz") as tar:
        for member in tar:
            key = allowed.get(member.name)
            if key and member.isfile():
                with tar.extractfile(member) as src, (staging / key).open("xb") as dst:
                    copyfileobj(src, dst, length=1024 * 1024)
    for key, sha in FILES.items():
        if not valid(staging / key, sha):
            raise ValueError(f"Missing or invalid model file: {key}")
    for key in FILES:
        (staging / key).replace(DEST / key)


def main():
    DEST.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=DEST) as tmp:
        staging = Path(tmp)
        if not valid(DEST / "LICENSE.txt", LICENSE_SHA):
            download(LICENSE, staging / "LICENSE.txt", LICENSE_SHA)
            (staging / "LICENSE.txt").replace(DEST / "LICENSE.txt")
        if not all(valid(DEST / k, sha) for k, sha in FILES.items()):
            archive = staging / f"{NAME}.tar.gz"
            download(ARCHIVE, archive, ARCHIVE_SHA)
            install(archive, staging)
    (DEST / "README.md").write_bytes((ROOT / "docs/model.md").read_bytes())
    print("English to Vietnamese model verified.")


if __name__ == "__main__":
    main()
