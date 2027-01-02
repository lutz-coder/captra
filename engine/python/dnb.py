"""German titles only when the German National Library (DNB) knows them.

The AI names a German title for every work (book brief → table works, title_de). Sometimes it makes one up: a
plausible translation of a book that never came out in German. The DNB collects everything published in German,
so its catalogue answers "is there a German edition with this title?". Every night a few works are checked (SRU
interface, free, no key; MARC21 records, metadata CC0):
  - found: the German title stays, plus ISBN, publisher and year of the German edition;
  - not found: the app shows the original or English title instead (engine/compute.mjs, server/work_groups.js).
A work not found is checked again after RETRY_DAYS (new translations appear). A failed request saves nothing.

Table dnb_titles: work (as works.work), title_de (the title checked), found 1/0, isbn, publisher, year, checked.
"""

import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from connection import USER_AGENT
from sources import last_name, normal_title, same_book, search_title

SRU = "https://services.dnb.de/sru/dnb"
PER_NIGHT = 120        # works per night (the DNB throttles fast series of requests)
PAUSE = 1.0            # seconds between requests
RETRY_DAYS = 60        # a title not found is checked again after this many days
SEARCH_FIXED = 1797379200000   # 4.21.2: the search was a phrase (and "?" a wildcard); titles not found before are checked again
CQL_SPECIAL = re.compile(r'[?*#"\\^=<>()/!]')   # masking and syntax characters of the DNB's search language (CQL)
MINUTES = 4            # at most this much of the lookup time

TABLE = ("CREATE TABLE IF NOT EXISTS dnb_titles (work TEXT PRIMARY KEY, title_de TEXT NOT NULL, found INTEGER NOT NULL, "
         "isbn TEXT NOT NULL, publisher TEXT NOT NULL, year INTEGER NOT NULL, checked INTEGER NOT NULL)")

INDEX = "CREATE INDEX IF NOT EXISTS dnb_titles_found ON dnb_titles (found)"   # the engine reads only the ones not found

# original language as in the book DNA (MARC 041 $h has three letters)
LANGUAGES = {"eng": "en", "ger": "de", "fre": "fr", "spa": "es", "ita": "it", "por": "pt", "dut": "nl", "swe": "sv", "nor": "no",
             "dan": "da", "fin": "fi", "ice": "is", "rus": "ru", "ukr": "uk", "pol": "pl", "cze": "cs", "hun": "hu", "rum": "ro",
             "tur": "tr", "gre": "el", "grc": "el", "lat": "la", "ara": "ar", "heb": "he", "per": "fa", "jpn": "ja", "kor": "ko", "chi": "zh"}

MARC = "{http://www.loc.gov/MARC21/slim}"


def _words(text):
    """'Ist das ein Mensch?' → ['Ist', 'das', 'ein', 'Mensch']: only words, so nothing is read as CQL syntax
("?" and "*" are wildcards there)"""
    return re.findall(r"\w+", CQL_SPECIAL.sub(" ", text or ""))


def search_url(title, author):
    # every word on its own (tit=Mein and tit=Name …): a quoted phrase found nothing for many titles that exist
    # ("Mein Name ist Rot" by Pamuk: 0 records as a phrase, 9 word by word)
    words = _words(search_title(title))[:8]
    query = " and ".join(f"tit={w}" for w in words)
    name = _words(last_name(author))
    if name:
        query += f" and per={name[-1]}"
    params = {"version": "1.1", "operation": "searchRetrieve", "query": query, "recordSchema": "MARC21-xml", "maximumRecords": "20"}
    return f"{SRU}?{urllib.parse.urlencode(params)}"


def _subfields(record, tag, code):
    # the DNB puts control characters around an article left out when sorting ("\x98Die\x9c Gilde …")
    return [re.sub(r"[\x80-\x9f]", "", sf.text or "").strip() for df in record.iter(f"{MARC}datafield") if df.get("tag") == tag
            for sf in df.iter(f"{MARC}subfield") if sf.get("code") == code]


def records(xml_text):
    """SRU answer → [{title, authors, isbn, isbns, publisher, year, original, language}] (original: uniform title, often missing)"""
    root = ET.fromstring(xml_text)
    out = []
    for record in root.iter(f"{MARC}record"):
        title = next(iter(_subfields(record, "245", "a")), "")   # main title only ($b is the subtitle)
        title = re.sub(r"\s*[/:;]\s*$", "", title)
        authors = _subfields(record, "100", "a") + _subfields(record, "700", "a")
        # "Hesse, Hermann" → "Hermann Hesse" (same_book compares the last name)
        authors = [" ".join(reversed([p.strip() for p in a.split(",", 1)])) for a in authors]
        isbns = [re.sub(r"[^0-9X]", "", i.split()[0]) for i in _subfields(record, "020", "a") if i.strip()]
        publisher = next(iter(_subfields(record, "264", "b") + _subfields(record, "260", "b")), "")
        years = [int(y) for y in re.findall(r"\b(1[5-9]\d\d|20\d\d)\b", " ".join(_subfields(record, "264", "c") + _subfields(record, "260", "c")))]
        out.append({"title": title, "authors": authors, "isbn": isbns[0] if isbns else "", "isbns": isbns,
                    "publisher": publisher.strip(" ,:;"), "year": min(years) if years else 0,
                    "original": next(iter(_subfields(record, "240", "a")), ""),
                    "language": LANGUAGES.get(next(iter(_subfields(record, "041", "h")), ""), "")})
    return out


def best_match(found, title, author):
    """The first record with the same title (and the author among its people), or None"""
    for r in found:
        if same_book(r["title"], r["authors"], title, author):
            return r
    return None


def fetch(url, timeout=20):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as answer:
        return answer.read().decode("utf-8", errors="replace")


def todo(d1, now, limit=PER_NIGHT):
    """Works with a German title not checked yet (or not found long ago or before the search was fixed, or the title
changed)."""
    retry = max(now - RETRY_DAYS * 864e5, SEARCH_FIXED) if now >= SEARCH_FIXED else now - RETRY_DAYS * 864e5
    return d1("SELECT w.work, w.original, w.title_de, w.author FROM works w LEFT JOIN dnb_titles d ON d.work = w.work "
              "WHERE w.title_de != '' AND (d.work IS NULL OR (d.found = 0 AND d.checked < ?) OR d.title_de != w.title_de) LIMIT ?",
              [retry, limit]) or []


def _save(d1, w, hit, now):
    d1("INSERT OR REPLACE INTO dnb_titles (work, title_de, found, isbn, publisher, year, checked) VALUES (?, ?, ?, ?, ?, ?, ?)",
       [w["work"], w["title_de"], 1 if hit else 0, (hit or {}).get("isbn", ""), (hit or {}).get("publisher", ""), (hit or {}).get("year", 0), now])


def run(d1, now, clock=time.time, end=None, sleep=time.sleep, get=fetch, limit=PER_NIGHT):
    """→ report {asked, found, missing, error}"""
    d1(TABLE)
    d1(INDEX)
    end = min(end or float("inf"), clock() + MINUTES * 60)
    report = {"asked": 0, "found": 0, "missing": 0, "missing_titles": [], "german_original": 0}
    for w in todo(d1, now, limit):
        if normal_title(w["title_de"]) == normal_title(w["original"]):
            _save(d1, w, {"german_original": True}, now)   # written in German: the German title is the original, nothing to check
            report["german_original"] += 1
            continue
        if clock() >= end:
            break
        try:
            hit = best_match(records(get(search_url(w["title_de"], w["author"]))), w["title_de"], w["author"])
        except Exception as error:   # network, throttled, broken XML: nothing saved, again next night
            report["error"] = str(error)[:200]
            break
        report["asked"] += 1
        if hit:
            report["found"] += 1
        else:
            report["missing"] += 1
            report["missing_titles"].append(w["title_de"])
        _save(d1, w, hit, now)
        sleep(PAUSE)
    return report
