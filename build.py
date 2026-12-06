#!/usr/bin/env python3
"""Rebuild the bookmark inside index.html from scan-dashboard.js.

Usage: python3 build.py

Drops the header comment, whole-line // comments and leading indentation to keep the
bookmark short, URL-encodes the result and writes it into <script type="text/plain" id="code">.
"""
import re
import urllib.parse
from pathlib import Path

here = Path(__file__).parent
src = (here / "scan-dashboard.js").read_text(encoding="utf-8")

src = re.sub(r"\A/\*.*?\*/\s*", "", src, flags=re.S)  # header comment
lines = [ln.strip() for ln in src.splitlines()]
lines = [ln for ln in lines if ln and not ln.startswith("//")]
code = "\n".join(lines)

bookmark = "javascript:" + urllib.parse.quote(code, safe="-_.!~*'()") + ";void 0"

page = here / "index.html"
html = page.read_text(encoding="utf-8")
html, n = re.subn(
    r'(<script type="text/plain" id="code">).*?(</script>)',
    lambda m: m.group(1) + bookmark + m.group(2),
    html,
    count=1,
    flags=re.S,
)
if n != 1:
    raise SystemExit("Could not find the bookmark script tag in index.html")
page.write_text(html, encoding="utf-8")
print(f"Bookmark rebuilt: {len(bookmark):,} characters")
