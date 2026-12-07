#!/usr/bin/env python3
"""Fetch the official pages of AI Writer articles so the article review bot can read them.

Called from .github/workflows/article-review.yml before the bot runs. The bot only gets
read-only tools, so this step does the network work: it saves each official page's text and
its images to a directory the bot opens with Read.

Usage: fetch_official.py <article dir> <output dir>

  <article dir>  MDX files of the PR. The official pages are the frontmatter's `official_url`
                 and `event_data.occurrences[].official_url`.
  <output dir>   Gets pages/<n>.txt (the page text), images/<nn>-<hash>.<ext> and index.md,
                 which lists every saved file with its source URL.

Child pages (same host, path under the official page's own path) are also read, because
menus and goods are often on them. Everything is capped so a large site cannot stall the job.
A page or image that fails is listed in index.md and skipped; the script itself only fails on
bad arguments.
"""

from __future__ import annotations

import hashlib
import time
import http.client
import re
import sys
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, urldefrag, urljoin, urlparse

USER_AGENT = "Mozilla/5.0 (compatible; article-review-bot)"
TIMEOUT_SECONDS = 20
MAX_OFFICIAL_PAGES = 5
MAX_CHILD_PAGES = 8
MAX_PAGE_BYTES = 3 * 1024 * 1024
MAX_IMAGES = 60
MAX_IMAGE_BYTES = 8 * 1024 * 1024
# Failed and skipped fetches count too, so a page full of icons cannot stall the job
MAX_IMAGE_ATTEMPTS = 2 * MAX_IMAGES
# The whole script; the workflow step has a longer limit
DEADLINE_SECONDS = 6 * 60
# Icons, spacers and buttons. Menu and goods images are much larger.
MIN_IMAGE_BYTES = 8 * 1024
IMAGE_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
}
# A broken page or image is skipped, not fatal
FETCH_ERRORS = (urllib.error.URLError, http.client.HTTPException, ValueError, LookupError, TimeoutError, OSError)
SKIP_TEXT_TAGS = {"script", "style", "noscript", "template", "svg"}
BLOCK_TAGS = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "dt", "dd", "table"}

OFFICIAL_URL_LINE = re.compile(r"^\s*(?:-\s*)?official_url:\s*[\"']?(https?://[^\s\"']+)", re.MULTILINE)
FRONTMATTER = re.compile(r"\A---[ \t]*\n(.*?)\n---[ \t]*$", re.MULTILINE | re.DOTALL)


def all_official_urls(article_dir: Path) -> list[str]:
    urls: list[str] = []
    for mdx in sorted(article_dir.glob("*.mdx")):
        match = FRONTMATTER.match(mdx.read_text(encoding="utf-8"))
        for url in OFFICIAL_URL_LINE.findall(match.group(1) if match else ""):
            url = urldefrag(url)[0]
            if url not in urls:
                urls.append(url)
    return urls


def official_urls(article_dir: Path) -> list[str]:
    return all_official_urls(article_dir)[:MAX_OFFICIAL_PAGES]


class PageParser(HTMLParser):
    """Collects visible text, image URLs (with alt) and links of one page."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.text: list[str] = []
        self.images: list[tuple[str, str]] = []
        self.links: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {k: (v or "") for k, v in attrs}
        if tag == "base" and a.get("href"):
            self.base_url = urljoin(self.base_url, a["href"])
        if tag in SKIP_TEXT_TAGS:
            self._skip_depth += 1
        if tag in BLOCK_TAGS:
            self.text.append("\n")
        if tag in ("img", "source"):
            src = a.get("data-src") or a.get("data-original") or a.get("src") or ""
            if not src and a.get("srcset"):
                src = a["srcset"].split(",")[0].strip().split(" ")[0]
            if src and not src.startswith("data:"):
                self.images.append((urljoin(self.base_url, src), a.get("alt", "")))
        if tag == "a" and a.get("href"):
            href = urldefrag(urljoin(self.base_url, a["href"]))[0]
            if re.search(r"\.(jpe?g|png|webp|gif)(\?|$)", href, re.IGNORECASE):
                self.images.append((href, ""))
            else:
                self.links.append(href)

    def handle_endtag(self, tag: str) -> None:
        if tag in SKIP_TEXT_TAGS and self._skip_depth:
            self._skip_depth -= 1
        if tag in BLOCK_TAGS:
            self.text.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip_depth and data.strip():
            self.text.append(data.strip() + " ")

    def visible_text(self) -> str:
        lines = (line.strip() for line in "".join(self.text).splitlines())
        return "\n".join(line for line in lines if line)


def fetch(url: str, limit: int) -> tuple[bytes, str, str]:
    """Return the body, `<content type>;<charset>` and the final URL (after redirects)."""
    if urlparse(url).scheme not in ("http", "https"):
        raise ValueError("not an http(s) URL")
    # Pages often link files with Japanese names; urllib only sends ASCII
    request = urllib.request.Request(quote(url, safe=":/?#[]@!$&'()*+,;=%~"), headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        content_type = response.headers.get_content_type()
        body = response.read(limit + 1)
        charset = response.headers.get_content_charset() or ""
        final_url = response.geturl()
    if len(body) > limit:
        raise ValueError(f"larger than {limit} bytes")
    return body, f"{content_type};{charset}", final_url


def decode(body: bytes, content_type: str) -> str:
    charset = content_type.split(";", 1)[1] if ";" in content_type else ""
    if not charset:
        meta = re.search(rb"<meta[^>]+charset=[\"']?([A-Za-z0-9_-]+)", body[:4096], re.IGNORECASE)
        charset = meta.group(1).decode("ascii") if meta else "utf-8"
    try:
        return body.decode(charset, errors="replace")
    except LookupError:  # a charset Python does not know (x-sjis and the like)
        return body.decode("utf-8", errors="replace")


def is_child_page(link: str, parent: str) -> bool:
    """A page under the official page's own path (/event/a -> /event/a/menu). Siblings are other events."""
    p, c = urlparse(parent), urlparse(link)
    if c.netloc != p.netloc or c.scheme not in ("http", "https"):
        return False
    prefix = p.path.rstrip("/") + "/"
    if prefix == "/":  # a site's top page: everything on the host would count
        return False
    return c.path.startswith(prefix) and c.path.rstrip("/") != p.path.rstrip("/") and not c.path.endswith((".pdf", ".zip"))


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    article_dir, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    (out_dir / "pages").mkdir(parents=True, exist_ok=True)
    (out_dir / "images").mkdir(parents=True, exist_ok=True)

    index = ["# Official pages and images", ""]
    started = time.monotonic()
    every_url = all_official_urls(article_dir)
    queue = every_url[:MAX_OFFICIAL_PAGES]
    official = set(queue)
    if not queue:
        index.append("No official_url in the article frontmatter.")
    for url in every_url[MAX_OFFICIAL_PAGES:]:
        index.append(f"- page NOT FETCHED (limit of {MAX_OFFICIAL_PAGES} official pages) {url}")
    seen_pages: set[str] = set()
    child_budget = MAX_CHILD_PAGES
    images: list[tuple[str, str, str]] = []  # (url, alt, page)

    page_no = 0
    while queue:
        url = queue.pop(0)
        if url in seen_pages:
            continue
        seen_pages.add(url)
        if time.monotonic() - started > DEADLINE_SECONDS:
            index.append(f"- page NOT FETCHED (time limit) {url}")
            continue
        try:
            body, content_type, final_url = fetch(url, MAX_PAGE_BYTES)
            # Resolve links against where the page really is (a redirect can add a trailing slash)
            parser = PageParser(final_url)
            parser.feed(decode(body, content_type))
        except FETCH_ERRORS as error:
            index.append(f"- page FAILED {url} ({type(error).__name__})")
            continue
        page_no += 1
        page_file = out_dir / "pages" / f"{page_no:02d}.txt"
        page_file.write_text(f"URL: {url}\n\n{parser.visible_text()}\n", encoding="utf-8")
        index.append(f"- page `pages/{page_file.name}` {url}")
        for image_url, alt in parser.images:
            images.append((image_url, alt, page_file.name))
        if url in official:
            for link in parser.links:
                if link in seen_pages or link in queue or not is_child_page(link, final_url):
                    continue
                if child_budget:
                    queue.append(link)
                    child_budget -= 1
                else:
                    index.append(f"- page NOT FETCHED (limit of {MAX_CHILD_PAGES} child pages) {link}")
                    seen_pages.add(link)

    index.append("")
    saved = attempts = 0
    seen_images: set[str] = set()
    for image_url, alt, page in images:
        if saved >= MAX_IMAGES or attempts >= MAX_IMAGE_ATTEMPTS or time.monotonic() - started > DEADLINE_SECONDS:
            index.append("- image limit (count or time) reached; later images were not saved")
            break
        if image_url in seen_images:
            continue
        seen_images.add(image_url)
        attempts += 1
        try:
            body, content_type, _ = fetch(image_url, MAX_IMAGE_BYTES)
        except FETCH_ERRORS as error:
            index.append(f"- image FAILED {image_url} ({type(error).__name__})")
            continue
        extension = IMAGE_TYPES.get(content_type.split(";", 1)[0])
        if not extension or len(body) < MIN_IMAGE_BYTES:
            continue
        saved += 1
        name = f"{saved:02d}-{hashlib.sha1(image_url.encode()).hexdigest()[:8]}.{extension}"
        (out_dir / "images" / name).write_bytes(body)
        alt_note = f" alt=\"{alt}\"" if alt else ""
        index.append(f"- image `images/{name}` from {page}{alt_note} {image_url}")

    (out_dir / "index.md").write_text("\n".join(index) + "\n", encoding="utf-8")
    print(f"pages: {page_no}, images: {saved}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
