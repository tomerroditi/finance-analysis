"""FastAPI dependencies shared by the API routes."""

from backend.database import get_db as get_database

__all__ = ["get_database"]
