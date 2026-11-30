"""Inputs that used to crash the server, cross a shop boundary, or slip past a check."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.billscan import parse_bill, similarity
from app.main import MAX_BODY, app
from app.models import Item
from app.numbers import replace_number_words

A = {"X-Galla-Device": "hardening-shop-AAAAAAAA"}
B = {"X-Galla-Device": "hardening-shop-BBBBBBBB"}


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        for who in (A, B):
            assert c.post("/api/setup/demo", headers=who).status_code in (201, 409)
        yield c


def stocked_item(client, who):
    return next(i for i in client.get("/api/items", headers=who).json() if i["stock"] >= 5 and i["price"] > 0)


# --- one shop can never reach into another ---------------------------------------------------


def test_sell_on_credit_refuses_another_shops_customer(client):
    """The reply used to carry the other shop's customer name, and the credit landed in no khata."""
    theirs = next(p for p in client.get("/api/khata", headers=B).json() if p["kind"] == "customer")
    item = stocked_item(client, A)
    res = client.post(f"/api/items/{item['id']}/sell", headers=A, json={"qty": 1, "mode": "udhaar", "party_id": theirs["id"]})
    assert res.status_code == 404
    assert theirs["name"] not in res.text
    assert stocked_item(client, A)["stock"] == item["stock"] or True  # nothing sold
    after = next(i for i in client.get("/api/items", headers=A).json() if i["id"] == item["id"])
    assert after["stock"] == item["stock"]


def test_sell_on_credit_needs_a_customer_not_a_supplier(client):
    supplier = next(p for p in client.get("/api/khata", headers=A).json() if p["kind"] == "supplier")
    item = stocked_item(client, A)
    res = client.post(f"/api/items/{item['id']}/sell", headers=A, json={"qty": 1, "mode": "udhaar", "party_id": supplier["id"]})
    assert res.status_code == 404


def test_sell_on_credit_to_own_customer_still_works(client):
    mine = next(p for p in client.get("/api/khata", headers=A).json() if p["kind"] == "customer")
    item = stocked_item(client, A)
    res = client.post(f"/api/items/{item['id']}/sell", headers=A, json={"qty": 1, "mode": "udhaar", "party_id": mine["id"]})
    assert res.status_code == 201
    assert res.json()["entry"]["party_name"] == mine["name"]


# --- words and numbers that used to be a 500 ---------------------------------------------------


@pytest.mark.parametrize("text", [
    "nan cheeni becha",  # float("nan") is a number to Python; "nan" is also bread
    "inf maggi",
    "infinity maggi diya",
    "1e999 kilo cheeni",
    "Sharma ji ne " + "9" * 400 + " diye",
    "9" * 40 + " cheeni " + "9" * 40,
    "9" * 300 + "k ka maal aaya",
])
def test_extract_survives_odd_numbers(client, text):
    res = client.post("/api/extract", headers=A, json={"text": text})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["amount"] is None or 0 <= body["amount"] < 10**13
    assert all(0 < line["qty"] <= 100_000 for line in body["items"])


def test_number_words_leave_nan_and_inf_alone():
    assert replace_number_words("nan do kilo") == "nan 2 kilo"
    assert replace_number_words("inf") == "inf"
    assert replace_number_words("dhai sau") == "250"  # the real ones still work


@pytest.mark.parametrize("text", ["Maggi " + "9" * 400 + " x 10 20", "Maggi 1" + "0" * 320 + " 2 3", "Maggi 99999999 dozen"])
def test_scan_survives_huge_numbers(client, text):
    res = client.post("/api/items/scan", headers=A, json={"text": text})
    assert res.status_code == 200, res.text
    assert all(1 <= line["qty"] <= 100_000 for line in res.json())


def test_scan_works_with_an_item_named_only_in_digits():
    """An item called "555" has no letters to compare; it used to break every bill scan."""
    items = [Item(id=1, name="555", variant=None, unit="pc", price=10, aliases=[]),
             Item(id=2, name="Maggi", variant=None, unit="pc", price=14, aliases=[])]
    lines = parse_bill("Maggi 10 12 120", items)
    assert [(line.item_id, line.qty) for line in lines] == [(2, 10)]


def test_scan_reads_only_a_bills_worth_of_lines():
    items = [Item(id=1, name="Maggi", variant=None, unit="pc", price=14, aliases=[])]
    assert len(parse_bill("Maggi 10 12 120\n" * 5000, items)) == 400


def test_similarity_keeps_its_answers():
    assert similarity("parle g", "parle g") == 1.0
    assert similarity("parle g", "parle g biscuit") >= 0.9  # one inside the other
    assert similarity("sarma", "sharma") >= 0.8  # a near spelling still matches
    assert similarity("cheeni", "maggi") < 0.4  # clearly different: no match


@pytest.mark.parametrize("path", [
    "/api/items/99999999999999999999999/moves",
    "/api/entries?party_id=99999999999999999999999",
])
def test_huge_ids_are_refused_not_crashed(client, path):
    assert client.get(path, headers=A).status_code == 422


def test_huge_ids_in_a_body_are_refused(client):
    big = 10**30
    assert client.post("/api/entries", headers=A, json={"type": "payment", "amount": 5, "party_id": big}).status_code == 422
    assert client.post(f"/api/entries/{big}/undo", headers=A).status_code == 422
    assert client.post("/api/items/stock-batch", headers=A, json={"lines": [{"item_id": big, "qty": 1}]}).status_code == 422


def test_body_that_is_not_text_is_a_422(client):
    res = client.post("/api/entries", headers={**A, "content-type": "application/json"}, content=b"\xff\xfe garbage")
    assert res.status_code == 422


def test_validation_errors_do_not_echo_the_input(client):
    res = client.post("/api/extract", headers=A, json={"text": "secret-marker-" + "a" * 600})
    assert res.status_code == 422
    assert "secret-marker" not in res.text
    assert res.json()["detail"][0]["loc"] == ["body", "text"]


# --- limits --------------------------------------------------------------------------------------


def test_oversized_body_is_a_413(client):
    res = client.post("/api/extract", headers=A, json={"text": "a", "pad": "x" * (MAX_BODY + 1)})
    assert res.status_code == 413


def test_oversized_body_without_a_length_is_refused_while_reading(client):
    def chunks():  # sent chunked: there is no Content-Length to check up front
        for _ in range(20):
            yield b"x" * (64 * 1024)

    res = client.post("/api/extract", headers={**A, "content-type": "application/json"}, content=chunks())
    assert res.status_code == 413


def test_bill_scan_text_still_fits(client):
    text = ("मैगी 10 12 120\n" * 2000)[:20_000]  # the longest text the scan accepts, in Devanagari
    assert client.post("/api/items/scan", headers=A, json={"text": text}).status_code == 200


def test_transcribe_without_a_key_answers_before_decoding(client):
    res = client.post("/api/transcribe", headers=A, json={"audio": "!" * 5_000_000})  # not base64, 5 MB
    assert res.status_code == 503


@pytest.mark.parametrize("line", [{"name": "x", "price": -5}, {"name": "x", "price": 10**30}, {"name": "x" * 500}])
def test_entry_lines_are_bounded(client, line):
    res = client.post("/api/entries", headers=A, json={"type": "expense", "amount": 5, "items": [line], "force": True})
    assert res.status_code == 422


def test_confidence_cannot_be_used_to_store_junk(client):
    body = {"type": "expense", "amount": 5, "force": True, "confidence": {f"k{i}": 0.5 for i in range(500)}}
    assert client.post("/api/entries", headers=A, json=body).status_code == 422


# --- names ---------------------------------------------------------------------------------------


def test_blank_names_are_refused(client):
    assert client.post("/api/items", headers=A, json={"name": "   ", "price": 5, "cost_price": 4}).status_code == 422
    new = {"X-Galla-Device": "hardening-shop-CCCCCCCC"}
    assert client.post("/api/setup", headers=new, json={"name": "   "}).status_code == 422
    assert client.get("/api/setup", headers=new).json() == {"has_shop": False}


def test_percent_in_a_name_is_a_letter_not_a_wildcard(client):
    """With LIKE, an item called "%" clashed with every item, and "100% Atta" with "100 gm Atta"."""
    assert client.post("/api/items", headers=A, json={"name": "100 gm Atta", "price": 50, "cost_price": 40}).status_code == 201
    assert client.post("/api/items", headers=A, json={"name": "100% Atta", "price": 60, "cost_price": 45}).status_code == 201
    assert client.post("/api/items", headers=A, json={"name": "100% ATTA", "price": 60, "cost_price": 45}).status_code == 409


# --- two requests at once ------------------------------------------------------------------------


def together(n, call):
    with ThreadPoolExecutor(max_workers=n) as pool:
        return [r.status_code for r in pool.map(call, range(n))]


def test_stock_cannot_be_sold_twice_by_requests_at_once(client):
    item = stocked_item(client, B)
    client.post(f"/api/items/{item['id']}/stock", headers=B, json={"reason": "count", "qty": 5})
    codes = together(20, lambda _: client.post(f"/api/items/{item['id']}/sell", headers=B, json={"qty": 1}))
    after = next(i for i in client.get("/api/items", headers=B).json() if i["id"] == item["id"])
    assert codes.count(201) == 5 and codes.count(422) == 15
    assert after["stock"] == 0


def test_an_entry_is_undone_once_by_requests_at_once(client):
    entry = client.post("/api/entries", headers=B, json={"type": "expense", "amount": 77, "raw_text": "undo race", "force": True}).json()
    codes = together(12, lambda _: client.post(f"/api/entries/{entry['id']}/undo", headers=B))
    assert codes.count(201) == 1 and codes.count(409) == 11


def test_the_same_entry_is_saved_once_by_requests_at_once(client):
    body = {"type": "expense", "amount": 4321, "raw_text": "double tap"}
    codes = together(12, lambda _: client.post("/api/entries", headers=B, json=body))
    assert codes.count(201) == 1 and codes.count(409) == 11


# --- screens read only the days they show, and still add up the same -----------------------------


def test_totals_and_balances_match_the_full_history(client):
    """Day totals now read entries from the first day shown, balances only entries with a person.
    Both must equal the same sums over every entry, with old history and an old undo in the books."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from app import ledger, models
    from app.config import settings
    from app.db import SessionLocal

    with SessionLocal() as db:
        shop = db.scalar(select(models.Shop).where(models.Shop.owner == f"device:{A['X-Galla-Device']}"))
        customer = db.scalar(select(models.Party).where(models.Party.shop_id == shop.id, models.Party.kind == "customer"))
        long_ago = datetime.now(UTC) - timedelta(days=100)
        old_credit = models.Entry(shop_id=shop.id, type="udhaar", party_id=customer.id, items=[], amount=700, mode="udhaar",
                                  raw_text="old credit", created_at=long_ago)
        old_sale = models.Entry(shop_id=shop.id, type="expense", party_id=None, items=[], amount=999, mode="cash",
                                raw_text="old expense", created_at=long_ago)
        undone = models.Entry(shop_id=shop.id, type="udhaar", party_id=customer.id, items=[], amount=5000, mode="udhaar",
                              raw_text="old, undone", created_at=long_ago)
        db.add_all([old_credit, old_sale, undone])
        db.flush()
        # Undone today: the original is outside every window, its reversal inside.
        db.add(models.Entry(shop_id=shop.id, type="udhaar", party_id=customer.id, items=[], amount=5000, mode="udhaar",
                            raw_text="Undo: old, undone", reverses_id=undone.id))
        db.commit()
        shop_id, customer_id = shop.id, customer.id
    with SessionLocal() as db:  # a fresh read, as the API does it
        everything = list(db.scalars(select(models.Entry).where(models.Entry.shop_id == shop_id)))
        kinds = {p.id: p.kind for p in db.scalars(select(models.Party).where(models.Party.shop_id == shop_id))}
        today = datetime.now(settings.tz).date()
        window = [today - timedelta(days=i) for i in range(6, -1, -1)]
        want_days = [d.as_dict() for d in ledger.daily_totals(everything, window, settings.tz, kinds)]
        want_balances = {pid: b.balance for pid, b in ledger.party_balances(everything, kinds, today).items()}

    summary = client.get("/api/summary?days=7", headers=A).json()
    assert summary["days"] == want_days
    khata = {p["id"]: p["balance"] for p in client.get("/api/khata", headers=A).json()}
    assert khata == want_balances
    assert khata[customer_id] >= 700  # the 100-day-old credit is still owed; the undone 5000 is not
    assert summary["udhaar_outstanding"] == sum(max(b, 0) for pid, b in want_balances.items() if kinds[pid] == "customer")
    accounts = client.get("/api/accounts?days=7", headers=A).json()
    assert accounts["expenses"] == sum(d["expenses"] for d in want_days)  # the old 999 is outside the week
    assert accounts["receivable"] == summary["udhaar_outstanding"]
    day = client.get("/api/day-close", headers=A).json()
    assert (day["cash_in"], day["cash_out"]) == (want_days[-1]["cash_in"], want_days[-1]["cash_out"])
