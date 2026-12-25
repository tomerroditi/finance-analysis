"""Tests for the /api/liabilities API endpoints."""


class TestLiabilitiesRoutes:
    """Tests for liability API endpoints."""

    def test_get_liabilities(self, test_client, seed_liabilities):
        """GET /api/liabilities/ returns active liabilities list excluding paid-off ones."""
        response = test_client.get("/api/liabilities/")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        names = [item["name"] for item in data]
        assert "Car Loan" in names

    def test_get_liabilities_include_paid_off(self, test_client, seed_liabilities):
        """GET /api/liabilities/?include_paid_off=true returns all liabilities including paid-off."""
        response = test_client.get("/api/liabilities/?include_paid_off=true")
        assert response.status_code == 200
        data = response.json()
        names = [item["name"] for item in data]
        assert "Student Loan" in names

    def test_create_liability(self, test_client):
        """POST /api/liabilities/ creates a new liability and it appears in the list."""
        payload = {
            "name": "Personal Loan",
            "tag": "Personal Loan",
            "principal_amount": 10000.0,
            "interest_rate": 5.0,
            "term_months": 24,
            "start_date": "2024-01-01",
            "lender": "Test Bank",
        }
        response = test_client.post("/api/liabilities/", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        list_resp = test_client.get("/api/liabilities/")
        names = [item["name"] for item in list_resp.json()]
        assert "Personal Loan" in names

    def test_create_prime_linked_liability(self, test_client):
        """POST /api/liabilities/ accepts a prime-linked loan and derives its rate."""
        payload = {
            "name": "Prime Mortgage",
            "tag": "Mortgage",
            "principal_amount": 500000.0,
            "term_months": 240,
            "start_date": "2024-06-01",
            "loan_type": "prime_linked",
            "rate_spread": -0.5,
        }
        response = test_client.post("/api/liabilities/", json=payload)
        assert response.status_code == 200

        list_resp = test_client.get("/api/liabilities/")
        record = next(i for i in list_resp.json() if i["name"] == "Prime Mortgage")
        assert record["loan_type"] == "prime_linked"
        assert record["rate_spread"] == -0.5
        # Rate derived from seeded prime history (BoI 4.5 + 1.5 - 0.5 = 5.5)
        assert abs(record["interest_rate"] - 5.5) < 0.001
        assert "current_rate" in record

    def test_create_prime_linked_without_spread_returns_400(self, test_client):
        """POST /api/liabilities/ rejects a prime-linked loan without a spread."""
        payload = {
            "name": "Bad Prime Loan",
            "tag": "Mortgage",
            "principal_amount": 100000.0,
            "term_months": 120,
            "start_date": "2024-01-01",
            "loan_type": "prime_linked",
        }
        response = test_client.post("/api/liabilities/", json=payload)
        assert response.status_code == 400

    def test_create_fixed_without_rate_returns_400(self, test_client):
        """POST /api/liabilities/ rejects a fixed loan without an interest rate."""
        payload = {
            "name": "Bad Fixed Loan",
            "tag": "Car Loan",
            "principal_amount": 10000.0,
            "term_months": 24,
            "start_date": "2024-01-01",
        }
        response = test_client.post("/api/liabilities/", json=payload)
        assert response.status_code == 400

    def test_create_balloon_liability(self, test_client):
        """POST /api/liabilities/ accepts a balloon loan whose payments are interest-only."""
        payload = {
            "name": "Bridge Loan",
            "tag": "Bridge",
            "principal_amount": 100000.0,
            "interest_rate": 6.0,
            "term_months": 12,
            "start_date": "2024-01-01",
            "amortization_method": "balloon",
        }
        response = test_client.post("/api/liabilities/", json=payload)
        assert response.status_code == 200

        list_resp = test_client.get("/api/liabilities/")
        record = next(i for i in list_resp.json() if i["name"] == "Bridge Loan")
        analysis = test_client.get(f"/api/liabilities/{record['id']}/analysis").json()
        schedule = analysis["schedule"]
        assert schedule[0]["principal_portion"] == 0.0
        assert abs(schedule[-1]["principal_portion"] - 100000.0) < 0.01

    def test_get_liability_by_id(self, test_client, seed_liabilities):
        """GET /api/liabilities/{id} returns single liability with monthly_payment field."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        response = test_client.get(f"/api/liabilities/{liability_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == liability_id
        assert "monthly_payment" in data

    def test_update_liability(self, test_client, seed_liabilities):
        """PUT /api/liabilities/{id} updates the liability name."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        response = test_client.put(
            f"/api/liabilities/{liability_id}",
            json={"name": "Updated Car Loan"},
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        get_resp = test_client.get(f"/api/liabilities/{liability_id}")
        assert get_resp.json()["name"] == "Updated Car Loan"

    def test_pay_off_and_reopen(self, test_client, seed_liabilities):
        """POST pay-off removes from default list; reopen restores it."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        pay_off_resp = test_client.post(
            f"/api/liabilities/{liability_id}/pay-off",
            json={"paid_off_date": "2025-06-01"},
        )
        assert pay_off_resp.status_code == 200
        assert pay_off_resp.json()["status"] == "success"

        list_after = test_client.get("/api/liabilities/")
        ids_after = [item["id"] for item in list_after.json()]
        assert liability_id not in ids_after

        reopen_resp = test_client.post(f"/api/liabilities/{liability_id}/reopen")
        assert reopen_resp.status_code == 200
        assert reopen_resp.json()["status"] == "success"

        list_reopened = test_client.get("/api/liabilities/")
        ids_reopened = [item["id"] for item in list_reopened.json()]
        assert liability_id in ids_reopened

    def test_delete_liability(self, test_client, seed_liabilities):
        """DELETE /api/liabilities/{id} removes the liability, GET returns 404."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        delete_resp = test_client.delete(f"/api/liabilities/{liability_id}")
        assert delete_resp.status_code == 200
        assert delete_resp.json()["status"] == "success"

        get_resp = test_client.get(f"/api/liabilities/{liability_id}")
        assert get_resp.status_code == 404

    def test_get_analysis(self, test_client, seed_liabilities):
        """GET /api/liabilities/{id}/analysis returns schedule, transactions, actual_vs_expected, summary."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        response = test_client.get(f"/api/liabilities/{liability_id}/analysis")
        assert response.status_code == 200
        data = response.json()
        assert "schedule" in data
        assert "transactions" in data
        assert "actual_vs_expected" in data
        assert "summary" in data

    def test_get_transactions(self, test_client, seed_liabilities):
        """GET /api/liabilities/{id}/transactions returns a list of transactions."""
        list_resp = test_client.get("/api/liabilities/")
        liability_id = list_resp.json()[0]["id"]

        response = test_client.get(f"/api/liabilities/{liability_id}/transactions")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)

    def test_reads_survive_recorded_payments(self, test_client, seed_liabilities):
        """Both reads answer once a loan holds real and recorded payments."""
        liability_id = seed_liabilities["liabilities"][0].id
        added = test_client.post(
            f"/api/liabilities/{liability_id}/payments",
            json={"payments": [{"date": "2023-10-01", "amount": 1140.0}]},
        )
        assert added.json()["payments_added"] == 1

        analysis = test_client.get(f"/api/liabilities/{liability_id}/analysis")
        transactions = test_client.get(f"/api/liabilities/{liability_id}/transactions")

        assert analysis.status_code == 200
        assert transactions.status_code == 200
        assert {t["source"] for t in transactions.json()} == {
            "bank_transactions",
            "liability_transactions",
        }
        assert analysis.json()["transactions"] == transactions.json()

    def test_a_recorded_payment_can_be_changed_and_removed(
        self, test_client, seed_liabilities
    ):
        """POST, PUT and DELETE on /payments show up in the analysis."""
        base = f"/api/liabilities/{seed_liabilities['liabilities'][0].id}"

        def recorded() -> list[dict]:
            """The payments the analysis lists as recorded."""
            return test_client.get(f"{base}/analysis").json()["recorded_payments"]

        test_client.post(
            f"{base}/payments",
            json={"payments": [{"date": "2023-10-01", "amount": 1140.0}]},
        )
        [payment] = recorded()
        assert (payment["date"], payment["amount"]) == ("2023-10-01", 1140.0)

        url = f"{base}/payments/{payment['id']}"
        body = {"date": "2023-10-03", "amount": 1150.0}
        assert test_client.put(url, json=body).status_code == 200
        [changed] = recorded()
        assert (changed["date"], changed["amount"]) == ("2023-10-03", 1150.0)

        assert test_client.delete(url).status_code == 200
        assert recorded() == []
        assert test_client.delete(url).status_code == 404
        assert test_client.put(url, json=body).status_code == 404

    def test_a_payment_belongs_to_its_own_loan(self, test_client, seed_liabilities):
        """A payment is not reachable through another loan's address."""
        car, student = seed_liabilities["liabilities"]
        test_client.post(
            f"/api/liabilities/{car.id}/payments",
            json={"payments": [{"date": "2023-10-01", "amount": 1140.0}]},
        )
        [payment] = test_client.get(f"/api/liabilities/{car.id}/analysis").json()[
            "recorded_payments"
        ]

        response = test_client.delete(
            f"/api/liabilities/{student.id}/payments/{payment['id']}"
        )

        assert response.status_code == 404

    def test_recorded_payments_reject_bad_input(self, test_client, seed_liabilities):
        """POST refuses an empty list, a non-date and a non-positive amount."""
        url = f"/api/liabilities/{seed_liabilities['liabilities'][0].id}/payments"

        for payments, status in [
            ([], 400),
            ([{"date": "soon", "amount": 5}], 422),
            ([{"date": "2023-10-01", "amount": 0}], 400),
            ([{"date": "2999-01-01", "amount": 5}], 400),
            ([{"date": "2023-01-01", "amount": 5}], 400),
        ]:
            response = test_client.post(url, json={"payments": payments})
            assert response.status_code == status, payments

    def test_update_rejects_invalid_terms(self, test_client, seed_liabilities):
        """PUT refuses a negative or cleared rate, a cleared name and a non-date."""
        liability_id = seed_liabilities["liabilities"][0].id

        for payload, status in [
            ({"interest_rate": -1}, 400),
            ({"interest_rate": None}, 400),
            ({"name": None}, 400),
            ({"paid_off_date": "soon"}, 422),
        ]:
            response = test_client.put(f"/api/liabilities/{liability_id}", json=payload)
            assert response.status_code == status, payload

        assert test_client.get("/api/liabilities/").status_code == 200

    def test_update_can_clear_the_optional_fields(self, test_client, seed_liabilities):
        """PUT with a null lender clears it."""
        liability_id = seed_liabilities["liabilities"][0].id

        response = test_client.put(
            f"/api/liabilities/{liability_id}", json={"lender": None}
        )

        assert response.status_code == 200
        assert (
            test_client.get(f"/api/liabilities/{liability_id}").json()["lender"] is None
        )

    def test_pay_off_rejects_a_non_date(self, test_client, seed_liabilities):
        """POST pay-off with a string that is no date returns 422."""
        liability_id = seed_liabilities["liabilities"][0].id

        response = test_client.post(
            f"/api/liabilities/{liability_id}/pay-off", json={"paid_off_date": "soon"}
        )

        assert response.status_code == 422
