"""Test-only (branches us-read-*, never merged): a stand-in for the modal
package, so the repo's Modal scripts import on a GitHub runner without Modal.

analysis/state_audit/state_audit_sweep_modal.py,
analysis/state_audit/census_age_reweight_modal.py and
scripts/build_populace_state_slices.py build a Modal app, image and volumes at
import time and wrap their per-state functions in @app.function. Here every
one of those calls is a no-op and the decorators return the function
unchanged, so audit_state, concentration_state and verify_slice run as plain
Python with their bodies untouched. Nothing here talks to Modal: the real
modal package is not installed, and any call that would reach Modal raises.
"""

STUB = True


class _Chain:
    """Image builder: every method returns the same object."""

    def __getattr__(self, name):
        return lambda *args, **kwargs: self


class Image:
    @staticmethod
    def debian_slim(*args, **kwargs):
        return _Chain()


class App:
    def __init__(self, *args, **kwargs):
        pass

    def function(self, *args, **kwargs):
        return lambda f: f

    def local_entrypoint(self, *args, **kwargs):
        return lambda f: f


class _Named:
    @staticmethod
    def from_name(*args, **kwargs):
        return None


class Volume(_Named):
    pass


class Dict(_Named):
    pass


class Secret(_Named):
    pass


class Function(_Named):
    pass


class FunctionCall:
    @staticmethod
    def from_id(*args, **kwargs):
        raise RuntimeError("stub modal: no Modal calls on this runner")


def asgi_app(*args, **kwargs):
    return lambda f: f


def current_function_call_id():
    return None
