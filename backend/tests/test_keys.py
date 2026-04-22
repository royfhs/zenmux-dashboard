API_KEY = "sk-test-1234567890abcdef"
EXPECTED_SUFFIX = API_KEY[-6:]  # "abcdef"


def test_list_keys_empty(client):
    resp = client.get("/api/keys")
    assert resp.status_code == 200
    assert resp.json() == []


def test_create_key(client):
    resp = client.post("/api/keys", json={"label": "Test Key", "api_key": API_KEY})
    assert resp.status_code == 201
    data = resp.json()
    assert data["label"] == "Test Key"
    assert data["key_suffix"] == EXPECTED_SUFFIX
    assert data["active"] is True
    assert data["budget_monthly"] is None
    assert data["budget_weekly"] is None
    assert "api_key" not in data


def test_create_key_with_budgets(client):
    resp = client.post(
        "/api/keys",
        json={"label": "Budgeted", "api_key": API_KEY, "budget_monthly": 50.0, "budget_weekly": 10.0},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["budget_monthly"] == 50.0
    assert data["budget_weekly"] == 10.0


def test_list_keys_does_not_expose_api_key(client):
    client.post("/api/keys", json={"label": "Key1", "api_key": API_KEY})
    resp = client.get("/api/keys")
    assert resp.status_code == 200
    assert len(resp.json()) == 1
    for key in resp.json():
        assert "api_key" not in key


def test_update_key_label(client):
    key_id = client.post("/api/keys", json={"label": "Old", "api_key": API_KEY}).json()["id"]
    resp = client.patch(f"/api/keys/{key_id}", json={"label": "New Label"})
    assert resp.status_code == 200
    assert resp.json()["label"] == "New Label"


def test_update_key_active(client):
    key_id = client.post("/api/keys", json={"label": "K", "api_key": API_KEY}).json()["id"]
    resp = client.patch(f"/api/keys/{key_id}", json={"active": False})
    assert resp.status_code == 200
    assert resp.json()["active"] is False


def test_update_key_budgets(client):
    key_id = client.post("/api/keys", json={"label": "K", "api_key": API_KEY}).json()["id"]
    resp = client.patch(f"/api/keys/{key_id}", json={"budget_monthly": 100.0})
    assert resp.status_code == 200
    assert resp.json()["budget_monthly"] == 100.0


def test_update_key_not_found(client):
    resp = client.patch("/api/keys/9999", json={"label": "X"})
    assert resp.status_code == 404


def test_delete_key(client):
    key_id = client.post("/api/keys", json={"label": "Temp", "api_key": API_KEY}).json()["id"]
    resp = client.delete(f"/api/keys/{key_id}")
    assert resp.status_code == 204
    assert client.get("/api/keys").json() == []


def test_delete_key_not_found(client):
    resp = client.delete("/api/keys/9999")
    assert resp.status_code == 404


def test_health_check(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["db"] is True
    assert data["status"] == "ok"
    assert "version" in data
