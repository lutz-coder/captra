"""Book databases: Hardcover, without AI.

What is in a database comes from there, not from the AI. Hardcover has almost everything we need:
  - the search (title + author) → rating, number of ratings, readers, year, pages, moods …
    The same format as server/hardcover.js (table hardcover_books); the app reads it unchanged.
  - the details (up to 25 books per request) → description (for the content fingerprints), series with volume
    number, first publication year, birth year of the author.
The AI (ki.py) is then only needed for what no database has: the book DNA, whether a series builds on itself,
countries and titles in other languages.

Hardcover's rules: at most 60 requests per minute, only book data (no data of other people).
Title rules as in the app: search with the original title first, the German one only as a fallback.
"""

import html
import json
import re
import time
import unicodedata

from connection import hardcover

PAUSE = 1.1                 # Sekunden zwischen zwei Hardcover-Anfragen (60 pro Minute erlaubt)
LIMIT_WAIT = 60           # on error 429 wait this long …
LIMIT_MAX = 5        # … at most this many times per run
FEW_RATINGS = 50      # few ratings for the original title: also search with the German title (like server/hardcover.js)
TAG = 24 * 3600 * 1000
KEEP = 60 * TAG         # found: 60 days
RETRY = 14 * TAG    # not found: search again after 14 days
DETAILS_PER_REQUEST = 25

SEARCH = """query Search($q: String!) {
  search(query: $q, query_type: "Book", per_page: 5, page: 1) { results }
}"""

# details with birth year; if Hardcover does not know the field, go on without it (DETAILS_OHNE_GEBURT)
DETAILS = """query Details($ids: [Int!]) {
  books(where: {id: {_in: $ids}}) {
    id title release_year description
    book_series { position series { name primary_books_count } }
    contributions { author { name born_year } }
  }
}"""
# primary_books_count: how many main volumes the series has (real series ≥ 2); without it if Hardcover does not know it
OPTIONAL_FIELDS = (" born_year", " primary_books_count")


# ------------------------------------------------------------ compare titles (like server/blurb.js, cover_sources.js)

READING = re.compile(r"lekt(u|ü)re|interpretation|erl(ä|ae)uterung|summary|study guide|analyse|zusammenfassung|königs", re.I)


def search_title(title):
    """'»Mama, bitte lern Deutsch«: Unser …' → 'Mama, bitte lern Deutsch' (like searchTitle)"""
    t = re.sub(r"\s*\([^)]*\)\s*$", "", title or "")
    t = re.sub(r"[»«„“”\"'‚‘’›‹]", "", t)
    t = re.split(r"\s*[:–—]\s+|\s*:\s*", t)[0]
    t = re.split(r"\s+/\s+|\s+-\s+", t)[0]
    return t.strip() or (title or "").strip()


def last_name(author):
    parts = (author or "").split()
    return parts[-1] if parts else ""


def normal_title(title):
    t = unicodedata.normalize("NFD", search_title(title).lower())
    t = "".join(c for c in t if not unicodedata.combining(c)).replace("ß", "ss")
    return re.sub(r"[\W_]+", " ", t).strip()   # every script (Cyrillic, Japanese …), not only a–z


VOLUME = re.compile(r"(?:#\s*|\b(?:band|book|teil|vol\.?|volume|tome)\s+|\s)(\d{1,2})(?=\s*(?:$|[:\-–—.,)]|\s))", re.I)


def volumes(title):
    """Volume numbers 1 to 30 in a title ("… 3: Der hohe Lord", "(Series, #3)", "Band 3") → {3}"""
    return {int(n) for n in VOLUME.findall(str(title or "")) if 1 <= int(n) <= 30}


def same_book(found, found_authors, title, author):
    """Does a search result match your book? (like sameBook in server/blurb.js)"""
    will, has = normal_title(title), normal_title(found)
    if not will or not has:
        return False
    if READING.search(found or "") and not READING.search(title or ""):
        return False
    if has != will and not has.startswith(will + " ") and not will.startswith(has + " "):
        return False
    # "Die Gilde der Schwarzen Magier 3: Der hohe Lord" is shortened to the series name above. If the hit has a volume
    # number that the searched title lacks, it is a different book (volume 1 is fine, "Eragon" = "Eragon (Eragon, #1)").
    if any(n > 1 for n in volumes(found) - volumes(title)):
        return False
    name = normal_title(last_name(author))
    if not name:
        return True
    return any(name in normal_title(a).split() for a in (found_authors or []) if isinstance(a, str))


def series_only(found, found_authors, title, author):
    """Is the hit a volume of a series named like the searched title?"""
    will, has = normal_title(title), normal_title(found)
    if len(will) < 6 or not has.startswith(will + " ") or not volumes(found):
        return False
    name = normal_title(last_name(author))
    return not name or any(name in normal_title(a).split() for a in (found_authors or []) if isinstance(a, str))


def short_title(title):
    """'Eragon (Eragon, #1)' → 'Eragon' (like shortTitle in public/js/data/books.js)"""
    if title.endswith(")") and " (" in title:
        return title[:title.rindex(" (")]
    return title


def work_key(title, author):
    """Like candidateKey/workKey in the app: title without series, only letters and digits | last name in lower case."""
    t = unicodedata.normalize("NFC", short_title(str(title or "")).lower())
    return f"{''.join(c for c in t if c.isalnum())}|{last_name(author).lower()}"


# ------------------------------------------------------------ search (format like server/hardcover.js matchHardcover)

def _number(v):
    try:
        return float(v) if v is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def _words(items, at_most=10):
    aus = []
    for t in items if isinstance(items, list) else []:
        t = t.get("tag") if isinstance(t, dict) else t
        if isinstance(t, str) and t.strip():
            aus.append(t.strip()[:60])
    return aus[:at_most]


def hits(payload, title, author):
    """The matching book from the Hardcover search; among several the one with the most ratings."""
    result = ((payload or {}).get("search") or {}).get("results")
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except ValueError:
            result = None
    docs = [(h or {}).get("document") or {} for h in ((result or {}).get("hits") or [])]
    matching = [d for d in docs if same_book(d.get("title"), d.get("author_names") or d.get("contributions") or [], title, author)]
    if not matching:
        # If Hardcover only finds volumes of a series by the same author with the same name ("Die Gilde der Schwarzen
        # Magier 3: Der hohe Lord" for "Die Gilde der Schwarzen Magier"), the searched title is the name of the series
        if any(series_only(d.get("title"), d.get("author_names") or [], title, author) for d in docs):
            return {"series_only": True}
        return None
    d = max(matching, key=lambda d: _number(d.get("ratings_count")))
    isbns = [str(i) for i in (d.get("isbns") or []) if len(str(i)) == 13]
    image = (d.get("image") or {}).get("url") if isinstance(d.get("image"), dict) else ""
    cached = d.get("cached_tags") if isinstance(d.get("cached_tags"), dict) else {}
    return {
        "rating": round(_number(d.get("rating")), 2), "ratings": int(_number(d.get("ratings_count"))),
        "readers": int(_number(d.get("users_count"))), "year": int(_number(d.get("release_year"))), "pages": int(_number(d.get("pages"))),
        "isbn": next((i for i in isbns if i.startswith("9783")), isbns[0] if isbns else ""),
        "slug": str(d.get("slug") or "")[:120], "image": image if isinstance(image, str) and image.startswith("https://") else "",
        "id": int(_number(d.get("id"))),
        "moods": _words(d.get("moods") or cached.get("Mood")), "genres": _words(d.get("genres") or cached.get("Genre")),
        "warnings": _words(d.get("content_warnings") or cached.get("Content Warning")),
    }


SERIES_SEARCH = """query SeriesSearch($q: String!) {
  search(query: $q, query_type: "Series", per_page: 5, page: 1) { results }
}"""
GOODREADS_SERIES = re.compile(r"\(([^()]+?),?\s*#(\d+(?:\.\d+)?)\)\s*$")


def goodreads_series(title):
    """'Himmel und Hölle (Noughts & Crosses, #1)' → 'Noughts & Crosses'; '' without a series"""
    match = GOODREADS_SERIES.search(str(title or ""))
    return match.group(1).strip() if match else ""


def _search_docs(payload):
    result = ((payload or {}).get("search") or {}).get("results")
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except ValueError:
            result = None
    return [(h or {}).get("document") or {} for h in ((result or {}).get("hits") or [])]


def _series_name(name):
    return normal_title(re.sub(r"\s(?:&|and|und)\s", " ", str(name or ""), flags=re.I))


def author_of_series(payload, name):
    """Author of a series from Hardcover's series search: only when every series of exactly this name has the same
    author, else '' (no guess)"""
    wanted = _series_name(name)
    authors = {str(d.get("author_name") or (d.get("author") or {}).get("name") or "").strip()
               for d in _search_docs(payload) if wanted and _series_name(d.get("name")) == wanted}
    return next(iter(authors)) if len(authors) == 1 else ""


def author_by_title(payload, title):
    """Author for a title alone (no author known): only hits with exactly this title; among them the most read.
    → name or '' (also '' when the most read hits name different authors with similar counts)"""
    docs = _search_docs(payload)
    wanted = normal_title(title)
    same = [d for d in docs if wanted and normal_title(d.get("title")) == wanted and (d.get("author_names") or [])]
    if not same:
        return ""
    same.sort(key=lambda d: -_number(d.get("users_count")))
    first = same[0]
    name = str(first["author_names"][0]).strip()
    # two different authors with about as many readers: unclear, better none
    rival = next((d for d in same[1:] if str(d["author_names"][0]).strip() != name), None)
    if rival and _number(rival.get("users_count")) * 2 > _number(first.get("users_count")):
        return ""
    return name


def _with_original(b):
    o = (b.get("original") or "").strip()
    return bool(o) and o.lower() != (b.get("title") or "").lower()


CHECK_VERSION = 1   # hits with a volume number check (sources.same_book, series_only)


def _words4(text):
    return {w for w in normal_title(text).split() if len(w) >= 4}


def _matches_address(slug, b):
    address = _words4(str(slug or "").replace("-", " "))
    if not address:
        return True   # without an address nothing can be said
    return bool(address & (_words4(b.get("title")) | _words4(b.get("original"))))


def pending(books, saved, now):
    """Which books must Hardcover search (again)? Like cachedHardcover: found 60 days, not found 14 days,
    again when the original title has become known or the moods are missing."""
    todo = []
    for b in books:
        row = saved.get(b["key"])
        payload = json.loads(row["data"]) if row else None
        found = payload if payload and not payload.get("none") else None
        missed = _with_original(b) and not (payload and (payload.get("withOriginal") or payload.get("orig")))
        without_mood = found is not None and not isinstance(found.get("moods"), list)
        # old hits (from before the volume number check) whose Hardcover address shares no longer word with the title
        # ("the-high-lord" for "Die Gilde der Schwarzen Magier"): search once more
        if found is not None and found.get("checked_version", 0) < CHECK_VERSION and not _matches_address(found.get("slug"), b):
            without_mood = True
        fresh = row and now - row["checked"] < (KEEP if found else RETRY) and not missed and not without_mood
        if not fresh:
            todo.append(b)
    return todo


class Hardcover:
    """Hardcover requests with a pause and patience on error 429. query(query, variables) → data (replaceable in tests)."""

    def __init__(self, run_query=hardcover, pause=PAUSE, wait=LIMIT_WAIT, sleep=time.sleep, log=print):
        self.run_query, self.pause, self.wait, self.sleep, self.log = run_query, pause, wait, sleep, log
        self.requests = 0
        self.limits = 0
        self.missing_fields = set()   # optional detail fields Hardcover does not know (OPTIONAL_FIELDS)

    def ask(self, query, variables):
        while True:
            if self.requests:
                self.sleep(self.pause)
            self.requests += 1
            try:
                return self.run_query(query, variables)
            except Exception as error:
                if "429" in str(error) and self.limits < LIMIT_MAX:
                    self.limits += 1
                    self.log(f"Hardcover: limit reached, waiting {self.wait} s ({self.limits}/{LIMIT_MAX})")
                    self.sleep(self.wait)
                    continue
                raise

    def search(self, title, author):
        return hits(self.ask(SEARCH, {"q": f"{title} {author}"[:200]}), title, author)

    def book(self, b):
        """First with the original title; with few ratings also with the own title (the one with more counts)."""
        mit = _with_original(b)
        series = False

        def search_spotify(title):
            nonlocal series
            t = self.search(title, b["author"])
            if t and t.get("series_only"):
                series = True
                return None
            return t
        found = search_spotify(b["original"] if mit else b["title"])
        if mit and (not found or found["ratings"] < FEW_RATINGS):
            other = search_spotify(b["title"])
            if other and (not found or other["ratings"] > found["ratings"]):
                found = other
        if found:
            return {**found, "orig": mit, "checked_version": CHECK_VERSION}
        return {"none": True, "withOriginal": mit, **({"series": True} if series else {})}

    def details(self, ids):
        """→ {id: {beschreibung, jahr, reihe, band, geboren}} for up to DETAILS_PRO_ANFRAGE books"""
        if not ids:
            return {}
        while True:
            query = DETAILS
            for field in self.missing_fields:
                query = query.replace(field, "")
            try:
                payload = self.ask(query, {"ids": ids})
                break
            except Exception as error:
                field = next((f for f in OPTIONAL_FIELDS if f.strip() in str(error) and f not in self.missing_fields), None)
                if not field:
                    raise
                self.missing_fields.add(field)   # field does not exist: go on without it
        return {int(_number(b.get("id"))): read_details(b) for b in (payload or {}).get("books") or []}


def plain_text(text, at_most=900):
    """Remove HTML and line breaks, cut at the end of a sentence."""
    t = re.sub(r"<[^>]+>", " ", html.unescape(str(text or "")))
    t = re.sub(r"\s+", " ", t).strip()
    if len(t) > at_most:
        pieces = t[:at_most]
        end = pieces.rfind(". ")
        t = pieces[:end + 1] if end > at_most // 2 else pieces
    return t


def read_details(b):
    series_list = [r for r in (b.get("book_series") or []) if (r.get("series") or {}).get("name")]
    # the series with a volume number first (Hardcover sometimes lists a book in several series)
    series_list.sort(key=lambda r: _number(r.get("position")) <= 0)
    series = series_list[0] if series_list else None
    author = next(((c.get("author") or {}) for c in (b.get("contributions") or []) if (c.get("author") or {}).get("name")), {})
    return {
        "description": plain_text(b.get("description")),
        "year": int(_number(b.get("release_year"))),
        "series": str(series["series"]["name"])[:120] if series else "",
        "volume": _number(series.get("position")) if series else 0,
        "volumes": int(_number((series["series"] or {}).get("primary_books_count"))) if series else 0,
        "born": int(_number(author.get("born_year"))),
    }
