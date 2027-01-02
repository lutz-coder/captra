"""Lookups in Python: databases first, AI only for the rest.

At night (.github/workflows/engine.yml):
  1. JavaScript writes the list of books (node engine/compute.mjs --list engine/list.json):
     which need a brief and which books Hardcover should know.
  2. This program:
     0. Your own editions by ISBN (editions.py): German National Library, then Hardcover. Books the AI mixed up with
        another one are forgotten and looked up again below with the right original title.
     a. Hardcover search for all books without (fresh) Hardcover data → table hardcover_books
     b. Hardcover details for the books without a brief → description, series, year, author's birth year
     c. AI (ai.py) only for book DNA, original title, titles in other languages, whether a series builds on
        itself, countries. What Hardcover knows comes first.
     d. Save like server/briefs.js: tables book_briefs, works, book_facts, book_dna, book_places.
        The Hardcover description goes into the brief as text; content.py makes the embedding from it.
     f2. German titles checked at the German National Library (dnb.py): invented translations are dropped
     g. Book DNA, second round (themes.py): themes, setting in time, narrative form, original language;
        unknown books once more with their description, or through Google Search. A quarter of the time.
  3. JavaScript computes as usual (only reads what was saved here), then compute.py the lanes.

Usage:  python engine/python/lookup.py engine/list.json
Time budget: ENGINE_LOOKUP_MINUTES (default 25), the rest comes up the next night.
"""

import json
import re
import unicodedata
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ai  # noqa: E402
import dnb  # noqa: E402
import editions  # noqa: E402
import themes  # noqa: E402
from sources import DETAILS_PER_REQUEST, SEARCH, SERIES_SEARCH, Hardcover, author_by_title, author_of_series, goodreads_series, normal_title, pending as hardcover_pending, work_key  # noqa: E402
from connection import ReadLimitReached, d1 as d1_real  # noqa: E402
from report import public_log, write_facts, write_report  # noqa: E402

MINUTES = 25
MIN_WORDS = 25         # shorter descriptions are no good for the content embedding
THEMES_SHARE = 0.25    # this share of the time stays for the second DNA round (themes.py)

HC_SERIES = "CREATE TABLE IF NOT EXISTS hc_series (key TEXT PRIMARY KEY, name TEXT NOT NULL, n REAL NOT NULL, checked INTEGER NOT NULL)"
TABLES = [
    "CREATE TABLE IF NOT EXISTS book_briefs (key TEXT PRIMARY KEY, work TEXT NOT NULL, data TEXT NOT NULL, tries INTEGER NOT NULL, checked INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS works (work TEXT PRIMARY KEY, original TEXT NOT NULL, title_en TEXT NOT NULL, title_de TEXT NOT NULL, "
    "author TEXT NOT NULL, year INTEGER NOT NULL, created INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS title_authors (title TEXT PRIMARY KEY, author TEXT NOT NULL, checked INTEGER NOT NULL)",
    HC_SERIES,
]
AUTHOR_RETRY_DAYS = 14   # a title Hardcover did not know: ask again after this many days
# Before 4.24 the title alone gave the author, also for a Goodreads title naming its series ("Himmel und Hölle
# (Noughts & Crosses, #1)" got Alice Munro's "Himmel und Hölle"): rows checked before count no more (compute.mjs too)
TITLE_AUTHORS_SINCE = 1797465600000   # 2026-12-17


# ------------------------------------------------------------ D1 in batches (at most 100 values per request)

def read(d1, table, column, key_list, fields="*"):
    rows = {}
    key_list = list(dict.fromkeys(key_list))
    for i in range(0, len(key_list), 90):
        part = key_list[i:i + 90]
        for z in d1(f"SELECT {fields} FROM {table} WHERE {column} IN ({','.join('?' * len(part))})", part) or []:
            rows[z[column]] = z
    return rows


def write(d1, command, columns, rows):
    """Several rows in one request: command = 'INSERT OR REPLACE INTO table'"""
    per = max(1, 100 // len(columns))
    rank = "(" + ",".join("?" * len(columns)) + ")"
    for i in range(0, len(rows), per):
        part = rows[i:i + per]
        d1(f"{command} ({', '.join(columns)}) VALUES {','.join([rank] * len(part))}", [w for z in part for w in z])


# ------------------------------------------------------------ Merge

def book_brief(answer, hc, details, original=""):
    """AI answer + Hardcover → brief in the format of server/briefs.js (the app and compute.mjs read it like that).
    original: original title known from the edition (editions.py), it wins over the AI's."""
    if not answer.get("known"):
        # asked with a description and still unknown: not asked again because of it (server/briefs.js unknownWithBlurb)
        return {"known": False, **({"sources": {"description": True}} if (details or {}).get("description") else {})}
    details = details or {}
    born = details.get("born") or answer.get("born") or 0
    years = [j for j in (details.get("year"), (hc or {}).get("year"), answer.get("year")) if j and (not born or j >= born + ai.MIN_AGE)]
    year = first_year(years)
    # Series: only if the AI says it builds on itself. Volume number from Hardcover if it is the same series.
    series = answer.get("series_ki")
    if series and details.get("series") and details.get("volume", 0) > 0 and _similar(series["name"], details["series"]):
        series = {"name": series["name"], "n": details["volume"]}
    text = details.get("description") or ""
    named = answer.get("original", "")
    return {
        "known": True, "original": original if original and not editions.alike(original, named) else named, "en": answer.get("en", ""), "de": answer.get("de", ""),
        "year": year, "born": born, "series": series, "dna": answer["dna"],
        "authorCountry": answer.get("authorCountry", ""), "setting": answer.get("setting", []),
        "summary": text if len(text.split()) >= MIN_WORDS else "",
        "sources": {"hardcover": bool(hc), "description": bool(text)},
    }


def first_year(years):
    """Year of first publication from several sources (Hardcover details, Hardcover search, AI).
    Hardcover and the AI err towards a new edition rather than earlier, so the earliest one counts. But a year that only
    one source names and that is earlier than two sources agreeing (at most a year apart) is a slip of that source
    ("Tom Sawyer": AI 1864, Hardcover 1876 twice): then the earliest year that two sources share counts."""
    years = sorted(j for j in years if j)
    if not years:
        return 0
    shared = [j for i, j in enumerate(years) if any(abs(j - k) <= 1 for k in years[:i] + years[i + 1:])]
    return shared[0] if shared else years[0]


def _similar(a, b):
    a, b = ai._plain(a), ai._plain(b)
    return bool(a and b) and (a in b or b in a)


def save(d1, books, briefs, now, axes_count=8):
    """Like save() in server/briefs.js. books: [{key, title, author, dnaKey, tries}], briefs: [brief] (same order)"""
    keys = [b["key"] for b in books]
    facts = read(d1, "book_facts", "key", keys, "key")
    old_dna = read(d1, "book_dna", "key", [b["dnaKey"] for b in books], "key, dna")
    old_briefs = read(d1, "book_briefs", "key", keys, "key, data")
    rows = {"book_brief": [], "works": [], "facts": [], "dna": [], "orte": []}
    for b, s in zip(books, briefs):
        # known briefs without valid book DNA are asked again. If the AI then says "I do not know it",
        # the old brief stays (only the try counts)
        old_brief = old_briefs.get(b["key"])
        if not s.get("known") and old_brief:
            try:
                old_data = json.loads(old_brief["data"])
            except (TypeError, ValueError):
                old_data = {}
            if old_data.get("known"):
                s = old_data
        work = work_key(s["original"] if s.get("known") and s.get("original") else b["title"], b["author"])
        rows["book_brief"].append([b["key"], work, json.dumps(s, ensure_ascii=False), (b.get("tries") or 0) + 1, now])
        if not s.get("known"):
            continue
        rows["works"].append([work, s.get("original") or b["title"], s.get("en") or "", s.get("de") or "", b["author"], s.get("year") or 0, now])
        if b["key"] not in facts:
            r = s.get("series")
            rows["facts"].append([b["key"], r["name"] if r else "", r["n"] if r else 0, s.get("original") or "", s.get("year") or 0, s.get("born") or 0, now])
        old = old_dna.get(b["dnaKey"])
        old = json.loads(old["dna"]) if old else None
        old_ok = bool(old and old.get("known") and len(old.get("axes") or []) == axes_count)
        if not old_ok and (s.get("dna") or {}).get("known"):
            value = {**s["dna"], **({"series": s["series"]} if s.get("series") else {})}
            rows["dna"].append([b["dnaKey"], json.dumps(value, ensure_ascii=False), now])
        rows["orte"].append([b["dnaKey"], s.get("authorCountry") or "", ",".join(s.get("setting") or []), now])
    write(d1, "INSERT OR REPLACE INTO book_briefs", ["key", "work", "data", "tries", "checked"], rows["book_brief"])
    write(d1, "INSERT OR IGNORE INTO works", ["work", "original", "title_en", "title_de", "author", "year", "created"], rows["works"])
    for z in rows["works"]:   # add missing languages
        d1("UPDATE works SET title_en = CASE WHEN title_en IS NULL OR title_en = '' THEN ? ELSE title_en END, "
           "title_de = CASE WHEN title_de IS NULL OR title_de = '' THEN ? ELSE title_de END WHERE work = ?", [z[2], z[3], z[0]])
    write(d1, "INSERT OR REPLACE INTO book_facts", ["key", "series", "n", "original", "year", "born", "checked"], rows["facts"])
    write(d1, "INSERT OR REPLACE INTO book_dna", ["key", "dna", "checked"], rows["dna"])
    write(d1, "INSERT OR IGNORE INTO book_places", ["key", "author_country", "setting", "checked"], rows["orte"])
    return sum(1 for s in briefs if s.get("known"))


# ------------------------------------------------------------ Fetch missing descriptions

DESCRIPTIONS_PER_RUN = 250   # this many books per run (10 Hardcover requests)


def fetch_descriptions(d1, hc, now, clock, end, at_most=DESCRIPTIONS_PER_RUN):
    """Known briefs without a short description: get the description from Hardcover (for the content embeddings).

    Books for which Hardcover has nothing (long enough) get a note and are not asked again every night.
    → {"gefragt", "neu", "ohne"}
    """
    result = {"asked": 0, "new": 0, "without": 0}
    without = {}
    for z in d1("SELECT key, data FROM book_briefs") or []:
        try:
            payload = json.loads(z["data"])
        except (TypeError, ValueError):
            continue
        if payload.get("known") and not payload.get("summary") and not payload.get("no_description"):
            without[z["key"]] = payload
    if not without:
        return result
    ids = {}
    for key, z in read(d1, "hardcover_books", "key", list(without), "key, data").items():
        try:
            payload = json.loads(z["data"])
        except (TypeError, ValueError):
            continue
        if payload.get("id") and not payload.get("none"):
            ids.setdefault(payload["id"], []).append(key)
    series = sorted(ids)[:at_most]
    details = {}
    for i in range(0, len(series), DETAILS_PER_REQUEST):
        if clock() > end:
            break
        part = series[i:i + DETAILS_PER_REQUEST]
        try:
            details.update(hc.details(part))
        except Exception as error:
            result["error"] = str(error)[:200]
            break
        result["asked"] += len(part)
        for hc_id in part:
            text = (details.get(hc_id) or {}).get("description") or ""
            for key in ids[hc_id]:
                payload = without[key]
                if len(text.split()) >= MIN_WORDS:
                    payload["summary"] = text
                    result["new"] += 1
                else:
                    payload["no_description"] = now
                    result["without"] += 1
                d1("UPDATE book_briefs SET data = ? WHERE key = ?", [json.dumps(payload, ensure_ascii=False), key])
    return result


# ------------------------------------------------------------ Series from Hardcover

SERIES_PER_RUN = 1000   # 25 books per request
SIZES_PER_RUN = 250     # books asked again a night only for the number of main volumes of their series


def fetch_series(d1, hc, now, clock, end, at_most=SERIES_PER_RUN):
    """Books without a series in book_facts: series and volume from Hardcover (the AI named no series for
    "Eine Woche voller Samstage", volume 1 of the Sams series). A series is only taken when Hardcover names it for
    at least two books by the same author or counts at least two main volumes for it (otherwise it could be a
    publisher's series or a single novel like "Catch-22"). The table hc_series
    remembers which books were asked.
    → {"gefragt", "neu", "offen", "zugeordnet", "einzeln"}
    """
    result = {"asked": 0, "new": 0}
    d1(HC_SERIES)
    saved = {z["key"]: z for z in d1("SELECT key, name, n FROM hc_series") or []}
    # how many main volumes Hardcover counts for a series (primary_books_count): 2 or more = a real series
    d1("CREATE TABLE IF NOT EXISTS hc_series_size (name TEXT PRIMARY KEY, volumes INTEGER NOT NULL, checked INTEGER NOT NULL)")
    sizes = {z["name"]: z["volumes"] for z in d1("SELECT name, volumes FROM hc_series_size") or []}

    def remember_sizes(details):
        rows = [[normal_title(d["series"]), int(d["volumes"]), now] for d in details.values()
                if d.get("series") and d.get("volumes")]
        for name, volumes, _ in rows:
            sizes[name] = volumes
        if rows:
            write(d1, "INSERT OR REPLACE INTO hc_series_size", ["name", "volumes", "checked"], rows)
    # also books with a series from the AI: Hardcover's volume number wins when it names the same series (4.12.1:
    # the AI put "Tom Sawyer" on volume 3 of "Adventures of Tom and Huck", Hardcover knows it is volume 1)
    facts = {z["key"]: z for z in d1("SELECT key, series, n FROM book_facts") or []}
    without = [k for k in facts if k not in saved]
    ids = {}
    for key, z in read(d1, "hardcover_books", "key", without, "key, data").items():
        try:
            payload = json.loads(z["data"])
        except (TypeError, ValueError):
            continue
        if payload.get("id") and not payload.get("none"):
            ids.setdefault(payload["id"], []).append(key)
    series = sorted(ids)[:at_most]
    result["pending"] = max(0, len(ids) - len(series))
    for i in range(0, len(series), DETAILS_PER_REQUEST):
        if clock() > end:
            result["pending"] += len(series) - i
            break
        part = series[i:i + DETAILS_PER_REQUEST]
        try:
            details = hc.details(part)
        except Exception as error:
            result["error"] = str(error)[:200]
            result["pending"] += len(series) - i
            break
        result["asked"] += len(part)
        remember_sizes(details)
        rows = []
        for hc_id in part:
            d = details.get(hc_id) or {}
            volume = d.get("volume") or 0
            good = bool(d.get("series")) and volume >= 1 and float(volume).is_integer()
            # n -1: Hardcover sent nothing for this book (unknown); n 0 with no name: Hardcover knows it, no series
            for key in ids[hc_id]:
                rows.append([key, d.get("series") if good else "", volume if good else (0 if d else -1), now])
                saved[key] = {"key": key, "name": rows[-1][1], "n": rows[-1][2]}
        write(d1, "INSERT OR REPLACE INTO hc_series", ["key", "name", "n", "checked"], rows)
    # at least two books by the same author in the same series → take it into book_facts (only where there is none).
    # Books that already have this series in book_facts count too (the AI knew volumes 2–5, but not volume 1).
    # Then the name is taken from there, so the app puts all volumes in one series.
    def same(a, b):
        a, b = normal_title(a), normal_title(b)
        return bool(a and b) and (a == b or f" {a} " in f" {b} " or f" {b} " in f" {a} ")

    def name_of(key):
        return str(key).split("|")[-1]
    known_ids = {}
    for z in d1("SELECT key, series FROM book_facts WHERE series != ''") or []:
        known_ids.setdefault(name_of(z["key"]), []).append(z["series"])
    # the AI's series and Hardcover's are the same series, but the volume differs: Hardcover's number counts
    for z in saved.values():
        f = facts.get(z["key"])
        if not z["name"] or not f or not f["series"] or not _similar_series(f["series"], z["name"]):
            continue
        if float(z["n"]).is_integer() and z["n"] >= 1 and float(f["n"] or 0) != float(z["n"]):
            d1("UPDATE book_facts SET n = ? WHERE key = ?", [z["n"], z["key"]])
            result["fixed"] = result.get("fixed", 0) + 1
            result.setdefault("korrigiert", []).append(f"{str(z['key']).split('|')[0]} ({f['series']} {_num(f['n'])} → {_num(z['n'])})")
    # A series only the AI knows, while Hardcover knows every one of its books and names no series for any of them
    # ("The Midnight Train" and "The Midnight Library": same author, not a series) → the AI's series is dropped
    by_series = {}
    for key, f in facts.items():
        if f["series"]:
            by_series.setdefault((name_of(key), normal_title(f["series"])), []).append(key)
    for (author, _), keys in by_series.items():
        if all(k in saved and not saved[k]["name"] and float(saved[k]["n"] or 0) == 0 for k in keys):
            for k in keys:
                d1("UPDATE book_facts SET series = '', n = 0 WHERE key = ?", [k])
                result.setdefault("verworfen", []).append(f"{str(k).split('|')[0]} ({facts[k]['series']})")
    new_ones = [z for z in saved.values() if z["name"] and not (facts.get(z["key"]) or {}).get("series")]
    # A series Hardcover names for only one book of yours ("Charlie and the Chocolate Factory") counts once the
    # volume lists confirm a real series with at least two volumes (series_volumes from the AI with total ≥ 2, or
    # series_hardcover). The engine asks for these series (engine/compute.mjs), so it takes one night longer.
    confirmed = _confirmed_series(d1, {_size_key(z["name"], name_of(z["key"])) for z in new_ones})
    # Hardcover's own count of main volumes, asked again for books asked before it was read (SIZES_PER_RUN a night)
    unsized = [z["key"] for z in new_ones if normal_title(z["name"]) not in sizes]
    if unsized:
        hc_ids = {}
        for key, z in read(d1, "hardcover_books", "key", unsized, "key, data").items():
            try:
                hc_id = json.loads(z["data"]).get("id")
            except (TypeError, ValueError):
                hc_id = None
            if hc_id:
                hc_ids[hc_id] = key
        todo = sorted(hc_ids)[:SIZES_PER_RUN]
        for i in range(0, len(todo), DETAILS_PER_REQUEST):
            if clock() > end:
                break
            try:
                remember_sizes(hc.details(todo[i:i + DETAILS_PER_REQUEST]))
            except Exception as error:
                result["error"] = str(error)[:200]
                break
    # A series named like your only book of it ("2666", "David Copperfield", "Watchmen"): Hardcover's count may be the
    # parts or issues the book first came out in. Then only the AI's volume list makes it a series ("Erebos" has
    # "Erebos 2"); such series taken before 4.25 are dropped again.
    def own_name(key, name):
        return re.sub(r"[^a-z0-9]", "", str(key).split("|")[0]) == re.sub(r"[^a-z0-9]", "", normal_title(name))
    by_name = {}
    for key, f in facts.items():
        if f["series"]:
            by_name.setdefault((name_of(key), normal_title(f["series"])), []).append(key)
    named_like = [z for z in saved.values() if z["name"] and own_name(z["key"], z["name"])]
    listed = _confirmed_series(d1, {_size_key(z["name"], name_of(z["key"])) for z in named_like}, hardcover=False)
    parts_of_one = {z["key"]: True for z in named_like if _size_key(z["name"], name_of(z["key"])) not in listed}
    for key in parts_of_one:
        f = facts.get(key)
        if f and f["series"] and normal_title(f["series"]) == normal_title(saved[key]["name"]) \
                and len(by_name.get((name_of(key), normal_title(f["series"])), [])) == 1:
            d1("UPDATE book_facts SET series = '', n = 0 WHERE key = ?", [key])
            f["series"] = ""
            result.setdefault("verworfen", []).append(f"{str(key).split('|')[0]} ({saved[key]['name']}: Teile eines Buchs)")
    for z in new_ones:
        author = name_of(z["key"])
        same_new = sum(1 for y in new_ones if name_of(y["key"]) == author and same(y["name"], z["name"]))
        old = [s for s in known_ids.get(author, []) if same(s, z["name"])]
        show = f"{str(z['key']).split('|')[0]} ({z['name']} {int(z['n'])})"
        real = (sizes.get(normal_title(z["name"])) or 0) >= 2 and not parts_of_one.get(z["key"])
        # named like the book without the AI's list: Hardcover's lists may be its parts too
        listed_ok = z["key"] not in parts_of_one and _size_key(z["name"], author) in confirmed
        if same_new + len(old) < 2 and not listed_ok and not real:
            result.setdefault("single", []).append(show)
            continue
        before_books = d1("SELECT series FROM book_facts WHERE key = ?", [z["key"]]) or []
        if before_books and not before_books[0]["series"]:
            d1("UPDATE book_facts SET series = ?, n = ? WHERE key = ?", [old[0] if old else z["name"], z["n"], z["key"]])
            result["new"] += 1
            result.setdefault("zugeordnet", []).append(show)
    return result


def _size_key(name, author_key):
    """the key of a series in series_volumes / series_hardcover (stats/series.js seriesSizeKey)"""
    plain = "".join(c for c in unicodedata.normalize("NFKD", str(name or "").lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", plain) + "|" + str(author_key or "").strip().split(" ")[-1].lower()


def _confirmed_series(d1, keys, hardcover=True):
    """series keys with a real volume list (at least two volumes) from the AI or (hardcover=True) Hardcover"""
    keys = sorted(k for k in keys if k)
    found = set()
    for i in range(0, len(keys), 50):
        part = keys[i:i + 50]
        marks = ",".join("?" * len(part))
        try:
            found.update(z["key"] for z in d1(f"SELECT key FROM series_volumes WHERE total >= 2 AND key IN ({marks})", part) or [])
            rows = d1(f"SELECT key, data FROM series_hardcover WHERE key IN ({marks})", part) or [] if hardcover else []
        except Exception:
            rows = []   # tables not there (series_hardcover before the deploy with it)
        for z in rows:
            try:
                if (json.loads(z["data"]) or {}).get("total", 0) >= 2:
                    found.add(z["key"])
            except ValueError:
                pass
    return found


def _num(n):
    return str(int(n)) if float(n or 0).is_integer() else str(n)


def _similar_series(a, b):
    """Same series under two names? ("The Adventures of Tom and Huck" / "Adventures of Tom and Huck",
    "Die Chroniken von Narnia" / "The Chronicles of Narnia"): one name contains the other, or a longer word is shared"""
    if _similar(a, b):
        return True
    stop = {"the", "die", "der", "das", "and", "und", "von", "chronicles", "chroniken", "series", "reihe", "saga", "adventures", "abenteuer"}
    wa = {w for w in normal_title(a).split() if len(w) >= 4 and w not in stop}
    wb = {w for w in normal_title(b).split() if len(w) >= 4 and w not in stop}
    return bool(wa & wb)


def answer_short(text):
    """what the AI returned for a rejected single answer (for the report, so the reason is visible)"""
    e = (ai.entries(text) or [{}])[0]
    if not e:
        return " (KI: leere Antwort)"
    title = " / ".join(dict.fromkeys(str(e.get(f) or "").strip() for f in ("t", "o", "en", "de") if str(e.get(f) or "").strip()))
    return f" (KI: „{title[:80]}“{', kennt es nicht' if str(e.get('k')) in ('0', 'False', 'false') else ''})"


# ------------------------------------------------------------ A run

def descriptions_for(d1, hc, books, has_hc):
    """Descriptions for the second DNA round → function [dnaKey…] → {dnaKey: text}.
    From the brief (summary), else from Hardcover details (with the id from hardcover_books)."""
    by_dna = {}
    for b in books:
        by_dna.setdefault(b["dnaKey"], b)

    def get(dna_keys):
        found = {}
        keys = {by_dna[k]["key"]: k for k in dna_keys if k in by_dna}
        for key, z in read(d1, "book_briefs", "key", list(keys), "key, data").items():
            try:
                text = json.loads(z["data"]).get("summary") or ""
            except (TypeError, ValueError):
                text = ""
            if text:
                found[keys[key]] = text
        if not has_hc:
            return found
        ids = {}
        for key, z in read(d1, "hardcover_books", "key", [k for k in keys if keys[k] not in found], "key, data").items():
            try:
                payload = json.loads(z["data"])
            except (TypeError, ValueError):
                continue
            if payload.get("id") and not payload.get("none"):
                ids.setdefault(int(payload["id"]), []).append(keys[key])
        id_list = sorted(ids)
        for i in range(0, len(id_list), DETAILS_PER_REQUEST):
            try:
                details = hc.details(id_list[i:i + DETAILS_PER_REQUEST])
            except Exception:
                break
            for hc_id, d in details.items():
                for k in ids.get(hc_id, []):
                    if d.get("description"):
                        found[k] = d["description"]
        return found
    return get


def run(items, d1=d1_real, hc=None, ask_ai=ai.ask_all, minutes=MINUTES, sleep=time.sleep, log=print, clock=time.time, hardcover_an=None,
        search=themes.grounded, dnb_get=None):
    """→ Bericht (dict). dnb_get: request to the German National Library (default: only with the real database, so tests
never ask it)"""
    end = clock() + minutes * 60
    # the brief round leaves a quarter of the time for the second DNA round, if there is anything to do for it
    brief_end = end - (minutes * 60 * THEMES_SHARE if items.get("dna_more") else 0)
    now = int(items.get("now") or clock() * 1000)
    report = {"hardcover": {"pending": 0, "asked": 0, "found": 0}, "details": 0,
               "book_brief": {"pending": len(items["book_brief"]), "asked": 0, "stored": 0, "unbekannt": 0, "provider": {}, "probleme": []},
               "catalog": items.get("catalog"), "catalogTotal": items.get("catalogTotal")}
    if d1("SELECT 1") is None:
        report["error"] = "keine Zugangsdaten für D1"
        return report
    for sql in TABLES:
        d1(sql)
    hc = hc or Hardcover(sleep=sleep, log=log)
    has_hc = bool(os.environ.get("HARDCOVER_TOKEN")) if hardcover_an is None else hardcover_an

    ki_an = ai.ready() if ask_ai is ai.ask_all else True   # in tests the AI is a stand-in
    dnb_get = dnb_get or (dnb.fetch if d1 is d1_real else None)

    # 0. your own editions by ISBN, before everything that searches by title
    if items.get("editions"):
        report["editions"] = editions.run(d1, read, write, hc if has_hc else None, items, now, clock, end, sleep, dnb_get, can_ask=ki_an)
        report["book_brief"]["pending"] = len(items["book_brief"])

    # a. Hardcover search (your books first, as the list is sorted); at most half the time
    saved = read(d1, "hardcover_books", "key", [b["key"] for b in items["hardcover"]], "key, data, checked")
    todo = hardcover_pending(items["hardcover"], saved, now) if has_hc else []
    report["hardcover"]["pending"] = len(todo)
    halftime = clock() + minutes * 30
    new = []
    for b in todo:
        if clock() > halftime:
            break
        try:
            payload = hc.book(b)
        except Exception as error:
            report["hardcover"]["error"] = str(error)[:200]
            break
        report["hardcover"]["asked"] += 1
        report["hardcover"]["found"] += 0 if payload.get("none") else 1
        new.append([b["key"], json.dumps(payload, ensure_ascii=False), now])
        saved[b["key"]] = {"key": b["key"], "data": new[-1][1], "checked": now}
        if len(new) >= 20:
            write(d1, "INSERT OR REPLACE INTO hardcover_books", ["key", "data", "checked"], new)
            new = []
    write(d1, "INSERT OR REPLACE INTO hardcover_books", ["key", "data", "checked"], new)
    report["hardcover"]["pending"] -= report["hardcover"]["asked"]

    # a2. Titles without an author (e.g. a friend's live shelf): Hardcover by title alone (table title_authors).
    # The engine fills the author in from the next run on, then the book gets a brief and book DNA like all others.
    if items.get("no_author") and has_hc:
        report["authors"] = authors_by_title(d1, hc, items["no_author"], now)

    # b. Hardcover details for the books without a brief
    books = items["book_brief"]
    hc_of = {}
    lacks = [b["key"] for b in books if b["key"] not in saved]
    if lacks:
        saved.update(read(d1, "hardcover_books", "key", lacks, "key, data, checked"))
    for b in books:
        z = saved.get(b["key"])
        payload = json.loads(z["data"]) if z else None
        if payload and not payload.get("none") and payload.get("id"):
            hc_of[b["key"]] = payload
    details = {}
    ids = sorted({d["id"] for d in hc_of.values()})
    if has_hc:
        for i in range(0, len(ids), DETAILS_PER_REQUEST):
            if clock() > end:
                break
            try:
                details.update(hc.details(ids[i:i + DETAILS_PER_REQUEST]))
            except Exception as error:
                report["detailfehler"] = str(error)[:200]
                break
    report["details"] = len(details)
    # Hardcover has no description: the blurb the list brought along (your books the AI did not know, engine/compute.mjs)
    details_of = {}
    for b in books:
        d = details.get((hc_of.get(b["key"]) or {}).get("id")) or {}
        details_of[b["key"]] = d if d.get("description") or not b.get("blurb") else {**d, "description": b["blurb"]}

    # e. descriptions for older briefs (content embeddings)
    # f. series and volume from Hardcover where the AI named none
    # Both before the AI, otherwise they were skipped whenever the AI needed all the time
    if has_hc:
        for name, step in (("beschreibungen", fetch_descriptions), ("series_list", fetch_series)):
            if clock() < end:
                report[name] = step(d1, hc, now, clock, end)
            else:
                report[name] = {"asked": 0, "uebersprungen": True}

    # c. + d. AI in batches, each batch saved right away
    s = report["book_brief"]
    if not ki_an:
        s["probleme"].append("kein KI-Schlüssel")
    provider = "gemini"
    pos = 0
    failures = 0
    size = 999   # after a cut-off answer smaller batches
    retry_keys = set()
    single = []
    s["verworfen"] = []
    while ki_an and clock() < brief_end:
        if pos >= len(books):
            if not single:
                break
            books = books + single   # only for this round (the list from outside stays as it is)
            single = []
            size = 1
        batch = books[pos:pos + min(ai.BATCH.get(provider, 5), size)]
        ask_all = [{**b, "hc": details_of[b["key"]]} for b in batch]
        prompt = ai.ask(ask_all, items["axes"], items["tags"], items.get("maxTags", 8))
        try:
            text, provider, model = ask_ai(prompt, ai.schema(items["tags"], len(items["axes"]), items.get("maxTags", 8)))
        except Exception as error:
            failures += 1
            s["probleme"].append(str(error)[:200])
            if failures >= 4:   # Gemini often reports 503 (overloaded) briefly
                break
            sleep(60 * failures)   # wait out the per-minute limit or overload, longer each time
            continue
        s["provider"][provider] = s["provider"].get(provider, 0) + 1
        answers = ai.read(text, [b["title"] for b in batch], time.gmtime(now / 1000).tm_year, len(items["axes"]), items["tags"], items.get("maxTags", 8))
        if not answers and "abgeschnitten" in model and len(batch) > 1:
            # Answer too long and cut off: ask the same batch again in halves instead of throwing it away;
            # the rest of the run keeps the smaller size
            size = max(1, len(batch) // 2)
            s["halbiert"] = s.get("halbiert", 0) + 1
            ai.wait(provider, sleep)
            continue
        s["asked"] += len(batch)
        pos += len(batch)
        if not answers and not ai.entries(text):   # readable, but no title matches → handled below like a shifted answer
            s["verworfen"] += [b["title"] + (" (KI: nicht lesbar)" if len(batch) == 1 else "") for b in batch if b["key"] in retry_keys]
            s["probleme"].append(f"Antwort nicht verstanden ({model}: {ai.sample(text)})")
            failures += 1
            if failures >= 3:
                break
            ai.wait(provider, sleep)
            continue
        failures = 0
        done = [(b, book_brief(answers[i + 1], hc_of.get(b["key"]), details_of[b["key"]], b.get("original") or ""))
                  for i, b in enumerate(batch) if (i + 1) in answers]
        # books without a matching answer are asked once more one by one at the end of the run, then named in the report
        for i, b in enumerate(batch):
            if (i + 1) in answers:
                continue
            if b["key"] in retry_keys:
                s["verworfen"].append(b["title"] + (answer_short(text) if len(batch) == 1 else ""))
            else:
                retry_keys.add(b["key"])
                single.append(b)
        if done:
            s["stored"] += save(d1, [b for b, _ in done], [x for _, x in done], now, len(items["axes"]))
            s["unbekannt"] += sum(1 for _, x in done if not x.get("known"))
            # known, but the axes were unusable (wrong count or format): asked again next night
            broken = sum(1 for _, x in done if x.get("known") and not (x.get("dna") or {}).get("known"))
            if broken:
                s.setdefault("ohne_dna", {})[provider] = s.get("ohne_dna", {}).get(provider, 0) + broken
                if not s.get("ohne_dna_probe"):   # what the axes looked like (only numbers and keys, for the log)
                    raw = next((e.get("a") for e in ai.entries(text) if e.get("k")), None)
                    s["ohne_dna_probe"] = f"{model}: a = {json.dumps(raw, ensure_ascii=False)[:160]}"
        ai.wait(provider, sleep)
    s["pending"] = len(items["book_brief"]) - s["stored"] - s["unbekannt"]
    s["verworfen"] += [b["title"] for b in single]
    s["probleme"] = s["probleme"][:5]

    # f2. German titles only if the German National Library knows them (dnb.py), a few minutes
    if dnb_get and clock() < end:
        report["dnb"] = dnb.run(d1, now, clock=clock, end=end, sleep=sleep, get=dnb_get)

    # g. Book DNA, second round: themes, time, form, language (themes.py)
    if items.get("dna_more") and ki_an and clock() < end:
        report["themes"] = themes.run(d1, items, descriptions_for(d1, hc, items["dna_more"], has_hc), now, clock, end,
                                      ask_ai=ask_ai, search=search if ask_ai is ai.ask_all else (lambda prompt: ""), sleep=sleep)
    return report


def authors_by_title(d1, hc, titles, now):
    """[{title}] → report {asked, found, names}. Each title once; one not found again after AUTHOR_RETRY_DAYS.
    A Goodreads title naming its series takes the series' author (Hardcover series search), never a same-title book."""
    rows = read(d1, "title_authors", "title", [t["title"] for t in titles], "title, author, checked")
    out = {"asked": 0, "found": 0, "names": []}
    new = []
    for t in titles:
        row = rows.get(t["title"])
        if row and row["checked"] >= TITLE_AUTHORS_SINCE and (row["author"] or now - row["checked"] < AUTHOR_RETRY_DAYS * 86400000):
            continue
        series = goodreads_series(t["title"])
        try:
            if series:
                name = author_of_series(hc.ask(SERIES_SEARCH, {"q": series[:200]}), series)
            else:
                name = author_by_title(hc.ask(SEARCH, {"q": t["title"][:200]}), t["title"])
        except Exception as error:
            out["error"] = str(error)[:200]
            break
        out["asked"] += 1
        if name:
            out["found"] += 1
            out["names"].append(f"{t['title']} – {name}")
        new.append([t["title"], name, now])
    write(d1, "INSERT OR REPLACE INTO title_authors", ["title", "author", "checked"], new)
    return out


PROVIDERS = {"gemini": "Gemini", "groq": "Groq"}


def _some(items, shown=12):
    return ", ".join(items[:shown]) + (f" (+{len(items) - shown})" if len(items) > shown else "")


def _stock(v):
    """[(source, added)] of the book stock: what came in tonight"""
    rows = [(t["name"], t) for t in v.get("themes") or []]
    rows += [(name, v[key]) for key, name in (("hardcover", "Hardcover viel gelesen"), ("hardcoverNew", "Hardcover neu"), ("hardcoverMostRead", "Hardcover meistgelesen"),
                                              ("openlibrary", "Open Library"), ("series", "Bände der Reihen"), ("goodbooks", "goodbooks")) if v.get(key)]
    return [(name, (r.get("added") or 0) + (r.get("popular") or 0), r) for name, r in rows]


def report_text(b):
    """Compact: one row per lookup, then the books it could not settle. Errors stand in the summary (facts)."""
    z = ["## Nachschlagen", ""]
    if b.get("error"):
        return "\n".join(z + [f"Abgebrochen: {b['error']}", ""]) + "\n"
    h, s = b["hardcover"], b["book_brief"]
    a, be, re_, n, t, e = (b.get(k) or {} for k in ("authors", "beschreibungen", "series_list", "dnb", "themes", "editions"))
    who = ", ".join(f"{PROVIDERS.get(k, k)} {n_}" for k, n_ in s["provider"].items())
    rows = [("Deine Ausgaben (ISBN)", e.get("asked", 0), e.get("found", 0), e.get("pending", 0),
             f"DNB {e.get('dnb', 0)}, davon mit Originaltitel {e.get('originals', 0)}, Hardcover {e.get('hardcover', 0)}"),
            ("Hardcover", h["asked"], h["found"], max(0, h["pending"]), f"Details für {b['details']}"),
            ("Autor:in nur über den Titel", a.get("asked", 0), a.get("found", 0), 0, _some(a.get("names") or [], 5)),
            ("Steckbriefe", s["asked"], s["stored"], max(0, s["pending"]),
             f"unbekannt {s['unbekannt']}" + (f", {who}" if who else "") + (f", {s['halbiert']}× Paket halbiert" if s.get("halbiert") else "")),
            ("Beschreibungen", be.get("asked", 0), be.get("new", 0), 0, "übersprungen" if be.get("uebersprungen") else ""),
            ("Reihen", re_.get("asked", 0), re_.get("new", 0), re_.get("pending", 0),
             "übersprungen" if re_.get("uebersprungen") else f"nur ein Buch der Reihe: {len(re_.get('single') or [])}"),
            ("Deutsche Titel (DNB)", n.get("asked", 0), n.get("found", 0), 0, f"nicht gefunden {n.get('missing', 0)}"),
            ("Buch-DNA, zweite Runde", t.get("done", 0) + t.get("unknown", 0), t.get("done", 0),
             max(0, t.get("pending", 0) - t.get("done", 0) - t.get("unknown", 0)), f"aus der Inhaltsangabe {t.get('from_description', 0)}, Google {t.get('searched', 0)}")]
    z += ["| Was | gefragt | neu | offen | |", "|---|---|---|---|---|", *(f"| {' | '.join(str(c) for c in r)} |" for r in rows), ""]
    lists = [("Mit einem anderen Buch verwechselt, neu nachgeschlagen", e.get("corrected")), ("Korrektur unsicher, neu nachgeschlagen", e.get("again")),
             ("Gleicher Originaltitel wie ein anderes Buch, neu nachgeschlagen", e.get("doubles")), ("Ohne passende Antwort", s.get("verworfen")), ("Bandnummer von Hardcover statt KI", re_.get("korrigiert")),
             ("Reihe der KI verworfen", re_.get("verworfen")), ("Reihe zugeordnet", re_.get("zugeordnet")), ("DNB kennt den Titel nicht", n.get("missing_titles"))]
    z += [f"- {name}: {_some(items)}" for name, items in lists if items]
    if s.get("ohne_dna"):
        z.append("- Steckbrief ohne brauchbare DNA: " + ", ".join(f"{PROVIDERS.get(k, k)} {n_}" for k, n_ in s["ohne_dna"].items())
                 + (f", z. B. `{s['ohne_dna_probe']}`" if s.get("ohne_dna_probe") else ""))
    stock = _stock(b.get("catalog") or {})
    if stock:
        z.append("- Vorrat, neu aus: " + ", ".join(f"{name} {added}" for name, added, _ in stock))
    return "\n".join(z) + "\n\n"


def facts(b):
    """Errors and numbers for the summary on top (engine/overview.mjs)"""
    if b.get("error"):
        return {"errors": [f"Nachschlagen: {b['error']}"]}
    s, stock = b["book_brief"], _stock(b.get("catalog") or {})
    parts = [("Ausgaben per ISBN", b.get("editions")), ("Hardcover", b["hardcover"]), ("Autor:in über den Titel", b.get("authors")), ("Beschreibungen", b.get("beschreibungen")), ("Reihen", b.get("series_list")),
             ("DNB", b.get("dnb")), ("Buch-DNA, zweite Runde", b.get("themes")), *((f"Vorrat, {name}", r) for name, _, r in stock), ("Vorrat", b.get("catalog"))]
    errors = [f"{name}: {part['error']}" for name, part in parts if part and part.get("error")]
    errors += [f"Hardcover-Details: {b['detailfehler']}"] if b.get("detailfehler") else []
    errors += [f"Steckbriefe: {p}" for p in s["probleme"]]
    missing = (((b.get("catalog") or {}).get("goodbooks")) or {}).get("missing")
    return {"errors": errors, "todo": ["den Workflow „goodbooks“ auf GitHub einmal von Hand starten"] if missing else [],
            "numbers": {"neue Steckbriefe": s["stored"], "Steckbriefe offen": max(0, s["pending"]), "neu im Vorrat": sum(added for _, added, _ in stock)}}


def main(path):
    if not Path(path).exists():
        public_log("No list, nothing to look up.")
        return None
    items = json.loads(Path(path).read_text())
    b = run(items, minutes=float(os.environ.get("ENGINE_LOOKUP_MINUTES") or MINUTES))
    write_facts(facts(b))
    write_report(report_text(b))   # only in the Discord report: it names books
    public_log(f"Lookup done: Hardcover {b.get('hardcover', {}).get('asked', 0)} asked, briefs {b.get('book_brief', {}).get('stored', 0)} saved"
               f", {sum((b.get('book_brief', {}).get('ohne_dna') or {}).values())} of them without usable book DNA"
               f" (answers: {', '.join(f'{k} {n}' for k, n in (b.get('book_brief', {}).get('provider') or {}).items()) or 'none'}).")
    if b.get("book_brief", {}).get("ohne_dna_probe"):
        public_log(f"Sample of unusable axes: {b['book_brief']['ohne_dna_probe']}")
    return b


if __name__ == "__main__":
    try:
        main(sys.argv[1] if len(sys.argv) > 1 else "engine/list.json")
    except ReadLimitReached as error:   # the engine's share of the D1 day limit is used up: stop, the app keeps the rest
        public_log(f"Stopped: {error}. The rest follows in the next run.")
