"""Tests for the /api/imported-accounts endpoints."""

import json
from typing import Any

from fastapi.testclient import TestClient

BASE = "/api/imported-accounts"
MAPPING: dict[str, Any] = {
    "date": {"column": "date"},
    "description": {"column": "description"},
    "amount": {"mode": "single", "column": "amount"},
}
ACCOUNT = {
    "service": "banks",
    "provider": "Revolut",
    "account_name": "Main",
    "mapping": MAPPING,
}
CSV = b"date,description,amount\n2026-03-01,Coffee,-10\n"


def _file(raw: bytes = CSV, name: str = "f.csv") -> dict[str, tuple[str, bytes]]:
    """A multipart file field."""
    return {"file": (name, raw)}


class TestImportedAccountsRoutes:
    """The endpoints, from an empty list to a deleted account."""

    def test_lifecycle(self, test_client: TestClient) -> None:
        """Add, upload, list the row, change the columns, delete."""
        assert test_client.get(f"{BASE}/").json() == []
        created = test_client.post(f"{BASE}/", json=ACCOUNT)
        assert created.status_code == 200
        account_id = created.json()["id"]

        uploaded = test_client.post(f"{BASE}/{account_id}/upload", files=_file())
        assert uploaded.json() == {
            "inserted": 1,
            "skipped_duplicates": 0,
            "dropped_invalid": 0,
        }
        rows = test_client.get("/api/transactions/").json()
        assert [r["account_name"] for r in rows] == ["Main"]

        changed = test_client.put(
            f"{BASE}/{account_id}", json={"mapping": {**MAPPING, "skip_rows": 3}}
        )
        assert changed.json()["mapping"]["skip_rows"] == 3

        deleted = test_client.delete(f"{BASE}/{account_id}")
        assert deleted.json() == {"transactions_deleted": 1}
        assert test_client.get(f"{BASE}/").json() == []

    def test_refusals(self, test_client: TestClient) -> None:
        """A repeated name is a 409, a missing account a 404, bad input a 4xx."""
        account_id = test_client.post(f"{BASE}/", json=ACCOUNT).json()["id"]
        assert test_client.post(f"{BASE}/", json=ACCOUNT).status_code == 409
        insurance = {**ACCOUNT, "service": "insurances"}
        assert test_client.post(f"{BASE}/", json=insurance).status_code == 422
        assert test_client.delete(f"{BASE}/999").status_code == 404
        damaged = test_client.post(
            f"{BASE}/{account_id}/upload", files=_file(b"zip?", "f.xlsx")
        )
        assert damaged.status_code == 400

    def test_preview(self, test_client: TestClient) -> None:
        """A preview reads the file through the posted mapping."""
        reply = test_client.post(
            f"{BASE}/preview", files=_file(), data={"mapping": json.dumps(MAPPING)}
        )
        assert reply.json()["raw_headers"] == ["date", "description", "amount"]
        assert reply.json()["rows"][0]["amount"] == -10.0
        broken = test_client.post(
            f"{BASE}/preview", files=_file(), data={"mapping": "{"}
        )
        assert broken.status_code == 400

    def test_template_can_be_imported_as_it_is(self, test_client: TestClient) -> None:
        """The example file reads through the plain mapping."""
        template = test_client.get(f"{BASE}/template")
        assert "attachment" in template.headers["content-disposition"]
        reply = test_client.post(
            f"{BASE}/preview",
            files=_file(template.content),
            data={"mapping": json.dumps(MAPPING)},
        )
        assert len(reply.json()["rows"]) == 3
        assert reply.json()["dropped_invalid"] == 0
