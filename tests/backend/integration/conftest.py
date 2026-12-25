"""Fixtures shared by the pipeline integration tests."""

import pytest

import backend.services.tagging_service as ts


@pytest.fixture
def sample_categories_cache(sample_categories_yaml, monkeypatch):
    """Serve the sample categories from the module-level categories cache."""
    monkeypatch.setattr(ts, "_categories_cache", {ts.cache_key(): sample_categories_yaml})
