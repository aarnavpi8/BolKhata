"""Item words in five languages, asking when a word fits several items, and learning the answer."""

import pytest

from app.itemwords import expanded_names, synonyms
from tests.test_entries import card, client, save_card  # noqa: F401  (client is a fixture)


@pytest.mark.parametrize(
    "spoken, item",
    [
        ("2 kilo khand becha 90 cash", "Cheeni"),  # Gujarati, Roman
        ("2 kilo ખાંડ becha 90 cash", "Cheeni"),  # Gujarati script
        ("2 kilo साखर becha 90 cash", "Cheeni"),  # Marathi
        ("2 kilo shakkar becha 90 cash", "Cheeni"),  # Hinglish
        ("2 kilo sugar sold 90 cash", "Cheeni"),  # English
        ("3 kilo ચોખા becha 150 upi", "Chawal"),
        ("1 kilo tandul becha 60 cash", "Chawal"),
    ],
)
def test_one_item_in_five_languages(client, spoken, item):
    e = card(client, spoken)
    assert e["items"] and e["items"][0]["name"].startswith(item)
    assert e["items"][0]["options"] == []  # sure: no question


@pytest.mark.parametrize("spoken", ["1 kilo daal becha", "2 packet dudh becha"])
def test_a_word_that_fits_several_items_asks_which_one(client, spoken):
    e = card(client, spoken)
    line = e["items"][0]
    assert len(line["options"]) >= 2 and line["heard"]
    assert e["confidence"]["items"] < 0.8  # amber on the card


def test_the_pick_is_remembered(client):
    e = card(client, "1 kilo daal becha")
    line = e["items"][0]
    moong = next(o for o in line["options"] if o["name"].startswith("Moong"))
    e["items"] = [{**line, "item_id": moong["item_id"], "name": moong["name"], "price": moong["price"], "options": []}]
    e["amount"] = moong["price"]  # the card's amount follows the picked item
    assert save_card(client, e, edited=True).status_code == 201
    again = card(client, "1 kilo daal becha 130 cash")["items"][0]
    assert again["name"] == "Moong dal" and again["options"] == []  # learned: no question


def test_word_list_basics():
    assert "साखर" in synonyms("cheeni") and "ખાંડ" in synonyms("sugar")
    assert "dal" in expanded_names(["Toor dal"])  # the general word comes through "dal"


@pytest.mark.parametrize("spoken", ["मैंने, शर्मा जी ने ₹500, आप प्यू।", "Sharma ji ne 500 यू पी आई से दिए", "શર્મા જી એ 500 યુપીઆઈ થી આપ્યા"])
def test_upi_as_dictation_apps_spell_it(client, spoken):
    assert card(client, spoken)["mode"] == "upi"


@pytest.mark.parametrize(
    "spoken, kind, item, mode",
    [
        ("Ramesh 2 kilo চিনি বিক্রি 90 নগদ", "sale", "Cheeni", "cash"),  # Bengali
        ("2 kilo சர்க்கரை விற்றேன் 90 ரொக்கம்", "sale", "Cheeni", "cash"),  # Tamil
        ("2 kilo చక్కెర అమ్మాను 90 యూపీఐ", "sale", "Cheeni", "upi"),  # Telugu
        ("2 kilo ಸಕ್ಕರೆ ಮಾರಿದೆ 90 ನಗದು", "sale", "Cheeni", "cash"),  # Kannada
        ("2 kilo പഞ്ചസാര വിറ്റു 90", "sale", "Cheeni", "cash"),  # Malayalam
        ("2 kilo ਖੰਡ ਵੇਚਿਆ 90 ਨਕਦ", "sale", "Cheeni", "cash"),  # Punjabi
        ("2 kilo ଚିନି ବିକ୍ରି 90", "sale", "Cheeni", "cash"),  # Odia
        ("2 kilo چینی بیچا 90 نقد", "sale", "Cheeni", "cash"),  # Urdu
    ],
)
def test_entries_in_more_languages(client, spoken, kind, item, mode):
    e = card(client, spoken)
    assert e["type"] == kind and e["mode"] == mode
    assert e["items"] and e["items"][0]["name"].startswith(item)
