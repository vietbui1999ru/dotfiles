"""Headroom proxy extension: serve GenAI/headroom/dashboard/ at /hr."""
from pathlib import Path


def install(app, config):
    from starlette.staticfiles import StaticFiles

    dashboard = Path(__file__).resolve().parents[2] / "dashboard"
    app.mount("/hr", StaticFiles(directory=str(dashboard), html=True), name="hrdash")
