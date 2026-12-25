"""Test-only. The backend's real web layer on http://127.0.0.1:8000."""
import common
app = common.endpoint().web()
