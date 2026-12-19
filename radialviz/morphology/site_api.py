"""The API for trying things out on this computer: the same code as the live site, but nothing can be changed.

The vocabulary database is opened so that SQLite cannot write to it, or leave files beside it.

    cd radialviz && .serve_venv/bin/python morphology/site_api.py --port 8080
"""
import argparse, os, sqlite3, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Set before serve_api is imported: it reads these once. This server never allows editing.
os.environ.update(DB_PATH=str(ROOT / "greek_vocab.db"), GLOSSALEARN_SUPERUSER="0", SKIP_SPEECH="1")
os.environ.pop("GLOSSALEARN_ADMIN_TOKEN", None)
sys.path.insert(0, str(ROOT))
import serve_api  # noqa: E402
from flask import g, jsonify, request  # noqa: E402


def vocabulary():
    if "db" not in g:
        g.db = sqlite3.connect(f"file:{ROOT / 'greek_vocab.db'}?mode=ro&immutable=1", uri=True)
        g.db.row_factory = sqlite3.Row
    return g.db


serve_api.get_db = vocabulary


@serve_api.app.before_request
def read_only():
    if request.method not in ("GET", "HEAD", "OPTIONS"): return jsonify({"error": "This test server is read-only"}), 403


if __name__ == "__main__":
    a = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    a.add_argument("--port", type=int, default=8080)
    serve_api.app.run(host="127.0.0.1", port=a.parse_args().port, threaded=True)
