import json
import pytest
from app.models import Game
from scripts.export_collection import games_to_json

pytestmark = pytest.mark.unit


def test_games_to_json_is_sorted_and_complete():
    games = [
        Game(id=2, name="Zebra", year=2020, mechanics=["A"]),
        Game(id=1, name="apple", year=2019, mechanics=["B", "C"]),
    ]
    out = games_to_json(games)
    data = json.loads(out)

    # Sorted case-insensitively by name.
    assert [g["name"] for g in data] == ["apple", "Zebra"]
    # Full Game shape preserved.
    assert data[0]["id"] == 1
    assert data[0]["mechanics"] == ["B", "C"]
    assert "thumbnail" in data[0]


# ── Expansion → base game link ───────────────────────────────────────────────

import asyncio

from app.bgg import _parse_expands, fetch_game_links


def test_game_expands_defaults_to_empty_list():
    assert Game(id=1, name="Azul").expands == []


def test_games_to_json_includes_expands():
    games = [
        Game(id=1, name="Wingspan"),
        Game(id=2, name="Wingspan: European Expansion", expands=[266192]),
    ]
    data = json.loads(games_to_json(games))
    assert data[0]["expands"] == []
    assert data[1]["expands"] == [266192]


def test_parse_expands_reads_base_game_ids():
    links = {
        "expandsboardgame": [
            {"name": "Ark Nova", "objecttype": "thing", "objectid": "342942"},
            {"name": "Other", "objecttype": "thing", "objectid": 7},
        ]
    }
    assert _parse_expands(links) == [342942, 7]


def test_parse_expands_tolerates_missing_and_malformed():
    assert _parse_expands({}) == []
    assert _parse_expands({"expandsboardgame": None}) == []
    assert _parse_expands({"expandsboardgame": [{"name": "x"}, {"objectid": "abc"}, {"objectid": "5"}]}) == [5]


class _FakeResponse:
    status_code = 200

    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


class _FakeClient:
    def __init__(self, payload):
        self._payload = payload

    async def get(self, *args, **kwargs):
        return _FakeResponse(self._payload)


def test_fetch_game_links_reads_base_game_ids():
    payload = {
        "item": {
            "links": {
                "boardgamecategory": [{"name": "Expansion for Base-game"}],
                "expandsboardgame": [{"name": "Wingspan", "objectid": "266192"}],
            }
        }
    }
    game = asyncio.run(
        fetch_game_links(_FakeClient(payload), Game(id=290448, name="Wingspan: European Expansion"))
    )
    assert game.expands == [266192]
    assert game.categories == ["Expansion for Base-game"]


def test_fetch_game_links_base_game_has_no_expands():
    payload = {"item": {"links": {"boardgamemechanic": [{"name": "Hand Management"}]}}}
    game = asyncio.run(fetch_game_links(_FakeClient(payload), Game(id=266192, name="Wingspan")))
    assert game.expands == []
