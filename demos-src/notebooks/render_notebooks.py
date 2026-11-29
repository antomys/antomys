#!/usr/bin/env python3
"""Render Jupyter notebooks to static HTML with their saved outputs (no execution).

usage: render_notebooks.py <repo> <branch> <checkout-dir> <out-dir> <max-bytes> <notebook> [...]
Prints one JSON line per notebook: {"path", "html" (relative file name or null), "note"}.
Scripts are stripped and a restrictive Content-Security-Policy is injected, so rendered pages
cannot run code from the notebook outputs.
"""
import html
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

import nbformat
from nbconvert import HTMLExporter

CSP = ("default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:; "
       "base-uri 'none'; form-action 'none'")


def slug(path: str) -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "-", path.rsplit(".", 1)[0]).strip("-")
    return (s or "notebook")[:120] + ".html"


def main() -> None:
    repo, branch, checkout, out_dir, max_bytes, *notebooks = sys.argv[1:]
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    exporter = HTMLExporter(template_name="lab")
    exporter.exclude_input_prompt = False
    for rel in notebooks:
        src = Path(checkout) / rel
        record = {"path": rel, "html": None, "note": None}
        try:
            if src.stat().st_size > int(max_bytes):
                record["note"] = "Too large to pre-render (%.1f MB); open it on GitHub or Colab" % (src.stat().st_size / 1e6)
            else:
                nb = nbformat.read(str(src), as_version=4)
                body, _ = exporter.from_notebook_node(nb)
                body = re.sub(r"<script\b[^>]*>.*?</script>", "", body, flags=re.S | re.I)
                body = re.sub(r"<link\b[^>]*\bhref=[\"']https?://[^>]*>", "", body, flags=re.I)
                quoted = "/".join(quote(p) for p in rel.split("/"))
                gh = "https://github.com/antomys/%s/blob/%s/%s" % (repo, branch, quoted)
                colab = "https://colab.research.google.com/github/antomys/%s/blob/%s/%s" % (repo, branch, quoted)
                bar = ('<nav style="font:14px system-ui,sans-serif;padding:10px 16px;background:#f9faf6;'
                       'border-bottom:1px solid #dce3d9;display:flex;gap:16px;flex-wrap:wrap">'
                       '<a href="../index.html" style="color:#294d3b">&larr; %s notebooks</a>'
                       '<strong style="color:#202b26">%s</strong>'
                       '<a href="%s" target="_blank" rel="noopener noreferrer" style="color:#294d3b">Open in Colab</a>'
                       '<a href="%s" target="_blank" rel="noopener noreferrer" style="color:#294d3b">GitHub</a>'
                       '<span style="color:#58665e">Static render with saved outputs; nothing runs here.</span></nav>'
                       ) % (html.escape(repo), html.escape(rel), html.escape(colab), html.escape(gh))
                body = re.sub(r"<head>", '<head>\n<meta http-equiv="Content-Security-Policy" content="%s">\n'
                              '<meta name="referrer" content="no-referrer">' % CSP, body, count=1)
                body = re.sub(r"(<body[^>]*>)", r"\1" + bar.replace("\\", "\\\\"), body, count=1)
                name = slug(rel)
                (out / name).write_text(body, encoding="utf-8")
                record["html"] = name
        except Exception as exc:  # keep going: one broken notebook must not stop the others
            record["note"] = "Could not render: %s" % type(exc).__name__
        print(json.dumps(record), flush=True)


if __name__ == "__main__":
    main()
