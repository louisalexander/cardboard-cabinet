import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCollection, parseLinks, parseWeight, cookieHeader } from "../../server/bgg.js";

const XML = `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<items totalitems="3" termsofuse="https://boardgamegeek.com/xmlapi/termsofuse" pubdate="Sun, 13 Dec 2026 00:00:00 +0000">
<item objecttype="thing" objectid="266192" subtype="boardgame" collid="1">
  <name sortindex="1">Wingspan</name>
  <yearpublished>2019</yearpublished>
  <image>https://cf.geekdo-images.com/a/pic1.jpg</image>
  <thumbnail>https://cf.geekdo-images.com/a/pic1_t.jpg</thumbnail>
  <stats minplayers="1" maxplayers="5" minplaytime="40" maxplaytime="70" playingtime="70" numowned="100">
    <rating value="8.5">
      <usersrated value="90000" />
      <average value="8.03" />
      <bayesaverage value="7.9" />
      <stddev value="1.2" />
      <median value="0" />
    </rating>
  </stats>
  <status own="1" prevowned="0" lastmodified="2024-01-01 00:00:00" />
  <numplays>4</numplays>
</item>
<item objecttype="thing" objectid="13" subtype="boardgame" collid="2">
  <name sortindex="5">The Fox &amp; the &#039;Forest&#039; &#233;</name>
  <stats minplayers="0" maxplayers="0" playingtime="0" numowned="5">
    <rating value="N/A">
      <average value="0" />
      <bayesaverage value="0" />
    </rating>
  </stats>
</item>
<item objecttype="thing" objectid="266192" subtype="boardgame" collid="3">
  <name sortindex="1">Wingspan (second copy)</name>
</item>
</items>`;

test("parseCollection reads every field of an item", () => {
  const games = parseCollection(XML);
  assert.deepEqual(games[0], {
    id: 266192, name: "Wingspan", year: 2019,
    image: "https://cf.geekdo-images.com/a/pic1.jpg",
    thumbnail: "https://cf.geekdo-images.com/a/pic1_t.jpg",
    min_players: 1, max_players: 5, playing_time: 70,
    weight: null, avg_rating: 8.03, bayes_rating: 7.9, my_rating: 8.5,
    mechanics: [], categories: [], designers: [], artists: [], publishers: [], expands: [],
  });
});

test("parseCollection decodes entities, treats 0 and N/A as unknown, drops duplicates", () => {
  const games = parseCollection(XML);
  assert.equal(games.length, 2);
  const fox = games[1];
  assert.equal(fox.name, "The Fox & the 'Forest' é");
  assert.equal(fox.year, null);
  assert.equal(fox.image, null);
  assert.equal(fox.min_players, null);
  assert.equal(fox.playing_time, null);
  assert.equal(fox.avg_rating, null);
  assert.equal(fox.my_rating, null);
});

test("parseCollection of an empty or error document gives no games", () => {
  assert.deepEqual(parseCollection('<items totalitems="0"></items>'), []);
  assert.deepEqual(parseCollection("<errors><error><message>Invalid username specified</message></error></errors>"), []);
});

test("parseLinks pulls names, expansion targets and fallback images", () => {
  const out = parseLinks({
    item: {
      imageurl: "https://img/full.jpg",
      images: { thumb: "https://img/thumb.jpg" },
      links: {
        boardgamemechanic: [{ name: "Hand Management" }, { name: "" }, {}],
        boardgamecategory: [{ name: "Animals" }],
        boardgamedesigner: [{ name: "Elizabeth Hargrave" }],
        boardgameartist: [],
        boardgamepublisher: [{ name: "Stonemaier Games" }],
        expandsboardgame: [{ objectid: "266192" }, { objectid: "x" }, {}],
      },
    },
  });
  assert.deepEqual(out, {
    mechanics: ["Hand Management"], categories: ["Animals"], designers: ["Elizabeth Hargrave"],
    artists: [], publishers: ["Stonemaier Games"], expands: [266192],
    image: "https://img/full.jpg", thumbnail: "https://img/thumb.jpg",
  });
});

test("parseLinks copes with a payload that has no links", () => {
  assert.deepEqual(parseLinks({}), {
    mechanics: [], categories: [], designers: [], artists: [], publishers: [], expands: [],
    image: null, thumbnail: null,
  });
});

test("parseWeight returns null for missing, zero or malformed weights", () => {
  assert.equal(parseWeight({ item: { stats: { avgweight: "2.4514" } } }), 2.4514);
  assert.equal(parseWeight({ item: { stats: { avgweight: "0" } } }), null);
  assert.equal(parseWeight({ item: { stats: { avgweight: "abc" } } }), null);
  assert.equal(parseWeight({}), null);
  assert.equal(parseWeight(null), null);
});

test("cookieHeader keeps name=value pairs and skips deleted cookies", () => {
  assert.equal(
    cookieHeader(["SessionID=abc123; Path=/; HttpOnly", "bggusername=me; Path=/", "old=deleted; Max-Age=0"]),
    "SessionID=abc123; bggusername=me"
  );
});
