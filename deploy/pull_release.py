#!/usr/bin/env python3

# SPDX-FileCopyrightText: 2026 baitang_bt
#
# SPDX-License-Identifier: MPL-2.0

"""Pull the rolling hcp GitHub release into the OpenResty site directory.

The workflow in .github/workflows/deploy.yml publishes site.tar.gz on the
hcp release. This script downloads that archive when its identity changes,
rejects path-escaping members, and replaces the site files. It does not read
or store any deploy secret.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tarfile
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

REPO = os.environ.get("HCP_REPO", "hellocreating/hello-creating-painter")
TAG = os.environ.get("HCP_TAG", "hcp")
ASSET = os.environ.get("HCP_ASSET", "site.tar.gz")
SITE_ROOT = Path(
    os.environ.get(
        "HCP_SITE_ROOT",
        "/opt/1panel/www/sites/HelloCreating_Painter_staticWebPage/index",
    )
)
STATE_DIR = Path(os.environ.get("HCP_STATE_DIR", "/var/lib/hcp"))
USER_AGENT = "hcp-pull"
# Kept when the new bundle does not include them. 404.html is the 1Panel page.
PRESERVE_NAMES = (".well-known", "404.html")


def fetch_asset() -> dict | None:
    """Return the site asset object, or None when the release tag is not published yet."""
    url = f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}"
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": USER_AGENT,
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    for asset in payload.get("assets") or []:
        if asset.get("name") == ASSET:
            return asset
    return None


def asset_identity(asset: dict) -> str:
    """Stable string that changes when GitHub replaces the site archive."""
    digest = asset.get("digest") or ""
    return "|".join(
        [
            str(digest),
            str(asset.get("id") or ""),
            str(asset.get("updated_at") or ""),
            str(asset.get("size") or ""),
        ]
    )


def download_once(url: str, destination: Path, timeout_seconds: int) -> None:
    """Stream one download attempt to destination and fail on an empty body."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout_seconds) as response, destination.open(
        "wb"
    ) as handle:
        shutil.copyfileobj(response, handle)
    if destination.stat().st_size == 0:
        raise RuntimeError("downloaded an empty release asset")


def download_asset(url: str, destination: Path) -> None:
    """Download the release asset, preferring an accelerator mirror.

    Aliyun ECS routes to githubusercontent are unreliable: a direct attempt can
    stall at zero bytes for minutes. Try each comma-separated
    HCP_DOWNLOAD_MIRRORS prefix (it is prepended to the original URL) with
    the long timeout first, then the direct GitHub URL with a short timeout.
    """
    mirror_timeout = int(os.environ.get("HCP_DOWNLOAD_TIMEOUT", "600"))
    direct_timeout = int(os.environ.get("HCP_DIRECT_TIMEOUT", "45"))
    mirrors = [
        mirror.strip().rstrip("/") + "/"
        for mirror in os.environ.get(
            "HCP_DOWNLOAD_MIRRORS", "https://ghfast.top/"
        ).split(",")
        if mirror.strip()
    ]
    attempts = [(mirror + url, mirror_timeout) for mirror in mirrors] + [
        (url, direct_timeout)
    ]
    last_error: Exception | None = None
    for candidate, timeout_seconds in attempts:
        try:
            download_once(candidate, destination, timeout_seconds)
            print(f"downloaded {candidate}")
            return
        except (OSError, RuntimeError, urllib.error.URLError) as exc:
            last_error = exc
            print(f"download failed from {candidate}: {exc}")
    raise RuntimeError(f"every download source failed: {last_error}")


def assert_safe_archive(archive: Path) -> None:
    """Reject archives that are not a root-level static site."""
    with tarfile.open(archive, "r:gz") as tar:
        names = set()
        for member in tar.getmembers():
            name = member.name
            while name.startswith("./"):
                name = name[2:]
            if not name:
                continue
            parts = Path(name).parts
            if name.startswith("/") or ".." in parts:
                raise RuntimeError(f"unsafe path in site archive: {member.name}")
            if not (member.isfile() or member.isdir()):
                raise RuntimeError(f"unsupported member in site archive: {member.name}")
            names.add(name)
    if "index.html" not in names:
        raise RuntimeError("site archive has no index.html")


def extract_archive(archive: Path, staging: Path) -> None:
    """Extract a checked archive. Python's data filter drops links and special files."""
    with tarfile.open(archive, "r:gz") as tar:
        tar.extractall(staging, filter="data")


def stash_preserved(root: Path) -> Path | None:
    """Copy site files the bundle must not delete, such as the 1Panel 404 page."""
    present = [name for name in PRESERVE_NAMES if (root / name).exists()]
    if not present:
        return None
    kept = Path(tempfile.mkdtemp(prefix="hcp-preserve-"))
    for name in present:
        src = root / name
        dest = kept / name
        if src.is_dir():
            shutil.copytree(src, dest)
        else:
            shutil.copy2(src, dest)
    return kept


def restore_preserved(kept: Path | None, staging: Path, root: Path) -> None:
    """Put preserved files back when the new bundle did not ship its own copy."""
    if kept is None:
        return
    for name in PRESERVE_NAMES:
        src = kept / name
        if not src.exists() or (staging / name).exists():
            continue
        dest = root / name
        if src.is_dir():
            shutil.copytree(src, dest, dirs_exist_ok=True)
        else:
            shutil.copy2(src, dest)
    shutil.rmtree(kept)


def publish_tree(staging: Path, root: Path) -> None:
    """Replace published files and keep the 1Panel 404 page and ACME directory."""
    root.mkdir(parents=True, exist_ok=True)
    kept = stash_preserved(root)
    for child in list(root.iterdir()):
        if child.name in PRESERVE_NAMES:
            continue
        if child.is_dir() and not child.is_symlink():
            shutil.rmtree(child)
        else:
            child.unlink()
    for item in staging.iterdir():
        dest = root / item.name
        if item.is_dir():
            shutil.copytree(item, dest)
        else:
            shutil.copy2(item, dest)
    restore_preserved(kept, staging, root)
    for dirpath, _dirnames, filenames in os.walk(root):
        os.chmod(dirpath, 0o755)
        for filename in filenames:
            os.chmod(os.path.join(dirpath, filename), 0o644)


def index_script_src(index_html: Path) -> str:
    """Return the first module script src from index.html, or empty."""
    try:
        text = index_html.read_text(encoding="utf-8")
    except OSError:
        return ""
    marker = 'src="'
    start = text.find(marker)
    while start != -1:
        start += len(marker)
        end = text.find('"', start)
        if end == -1:
            return ""
        src = text[start:end]
        if "/assets/" in src or src.startswith("assets/"):
            return src
        start = text.find(marker, end)
    return ""


def read_publish_state(path: Path) -> tuple[str, str]:
    """Return (asset identity, last published script src)."""
    try:
        lines = path.read_text().splitlines()
    except FileNotFoundError:
        return "", ""
    identity = lines[0].strip() if lines else ""
    script_src = lines[1].strip() if len(lines) > 1 else ""
    return identity, script_src


def live_matches_publish(root: Path, script_src: str) -> bool:
    """True when the live index still points at the script from the last publish."""
    if not script_src:
        return False
    live_src = index_script_src(root / "index.html")
    if live_src != script_src:
        return False
    asset_name = Path(script_src.split("?")[0]).name
    return (root / "assets" / asset_name).is_file()


def assert_download_digest(archive: Path, asset: dict) -> None:
    """Reject mirrored bytes that do not match the GitHub release digest."""
    digest = str(asset.get("digest") or "")
    if not digest.startswith("sha256:"):
        return
    expected = digest.removeprefix("sha256:")
    actual = hashlib.sha256(archive.read_bytes()).hexdigest()
    if actual != expected:
        raise RuntimeError(
            f"downloaded asset digest mismatch: expected {expected}, got {actual}"
        )


def main() -> int:
    """Publish the latest site bundle when the release asset identity changes."""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    state_path = STATE_DIR / "asset-id"
    asset = fetch_asset()
    if asset is None:
        print("release not published yet")
        return 0
    identity = asset_identity(asset)
    previous_identity, previous_src = read_publish_state(state_path)
    if identity == previous_identity and live_matches_publish(SITE_ROOT, previous_src):
        print("unchanged")
        return 0
    if identity == previous_identity:
        print("identity matched but live index drifted; republishing")
    download_url = asset.get("browser_download_url")
    if not download_url:
        raise RuntimeError("release asset has no download url")
    with tempfile.TemporaryDirectory(prefix="hcp-pull-") as tmp:
        tmp_path = Path(tmp)
        archive = tmp_path / ASSET
        staging = tmp_path / "site"
        staging.mkdir()
        download_asset(str(download_url), archive)
        assert_download_digest(archive, asset)
        assert_safe_archive(archive)
        extract_archive(archive, staging)
        if not (staging / "index.html").is_file():
            raise RuntimeError("extracted site has no index.html")
        script_src = index_script_src(staging / "index.html")
        publish_tree(staging, SITE_ROOT)
    state_path.write_text(identity + "\n" + script_src + "\n")
    print(f"published {identity}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
