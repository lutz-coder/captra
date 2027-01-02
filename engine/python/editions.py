"""What your own editions say about themselves: looked up by ISBN, where nobody has to guess which book is meant.

The AI named the original title of every book, and Hardcover was searched with that title. When the AI mixed up two
books by one author ("Lieben lernen" by bell hooks is "Communion", not "All About Love"), Hardcover repeated the slip,
and with it the year, the volume and the book DNA belonged to another book. An ISBN belongs to exactly one edition:
  1. German National Library (DNB) for German editions (ISBN 978-3): German title, author, original language, and the
     original title where the record names it (MARC 240, for about a fifth of the translations).
  2. Hardcover by ISBN: the book with its year of first publication.
Each book is asked once. Then find_wrong compares this with what the AI said. A book with a wrong original is forgotten
(brief, facts, DNA, Hardcover) and looked up again in the same run, this time with the right original title.

Table book_editions: key (as in book_briefs), isbn, dnb 1/0, original, language (of the original, "en"), title_de, author,
hc (Hardcover id, 0 = not found, -1 = not asked), hc_title, hc_year, truth (original title that replaced a wrong one),
judged (version of the rules it was judged with, 0 = not yet), checked.
"""

import json
import urllib.parse
from collections import Counter
from difflib import SequenceMatcher

import dnb
from dnb import PAUSE, SRU, fetch, records
from sources import normal_title, same_book

PER_NIGHT = 600        # editions per night
DNB_BATCH = 10         # ISBNs per DNB request
HC_BATCH = 25          # ISBNs per Hardcover request
MINUTES = 4            # at most this much of the lookup time
RETRY_DAYS = 90        # an edition neither source knows is asked again after this many days
FIXES_PER_NIGHT = 60   # wrong books forgotten and asked again per night
YEARS_APART = 2        # from this difference on two years mean two books (a year apart happens between sources)
RULES = 4              # version of the rules below: raised when they change, then every edition is judged again
SINCE_LANGUAGE = 3     # since these rules Hardcover alone corrects only without a recorded language (ask_again)

TABLE = ("CREATE TABLE IF NOT EXISTS book_editions (key TEXT PRIMARY KEY, isbn TEXT NOT NULL, dnb INTEGER NOT NULL, original TEXT NOT NULL, "
         "language TEXT NOT NULL, title_de TEXT NOT NULL, author TEXT NOT NULL, hc INTEGER NOT NULL, hc_title TEXT NOT NULL, "
         "hc_year INTEGER NOT NULL, truth TEXT NOT NULL, judged INTEGER NOT NULL, checked INTEGER NOT NULL)")
COLUMNS = ["key", "isbn", "dnb", "original", "language", "title_de", "author", "hc", "hc_title", "hc_year", "truth", "judged", "checked"]

EDITIONS = """query Editions($isbns: [String!]) {
  editions(where: {isbn_13: {_in: $isbns}}) { isbn_13 book { id title release_year users_count } }
}"""

# uniform titles that name a collection, not the original
COLLECTIONS = {"werke", "sammlung", "romane", "erzahlungen", "briefe", "gedichte", "ausgewahlte werke"}


def dnb_url(isbns):
    query = " or ".join(f"num={i}" for i in isbns)
    params = {"version": "1.1", "operation": "searchRetrieve", "query": query, "recordSchema": "MARC21-xml", "maximumRecords": "50"}
    return f"{SRU}?{urllib.parse.urlencode(params)}"


def is_german(isbn):
    return isbn.startswith("9783")


def alike(a, b):
    """The same title, roughly: one contains the other, or nearly all longer words of the shorter one are in the other
    ("Kingdom of the Cursed" and "Kingdom of the Feared" share half of them and are two books)"""
    a, b = normal_title(a), normal_title(b)
    if not a or not b:
        return False
    if f" {a} " in f" {b} " or f" {b} " in f" {a} ":
        return True
    few, many = sorted(({w for w in t.split() if len(w) >= 4} for t in (a, b)), key=len)
    shared = sum(any(SequenceMatcher(None, w, v).ratio() >= 0.8 for v in many) for w in few)   # spelling differs a little
    return bool(few) and shared * 4 >= len(few) * 3


def _original(record):
    """The original title of a record, '' when it names none (or only a collection or the German title again)"""
    original = record["original"]
    if normal_title(original) in COLLECTIONS or normal_title(original) == normal_title(record["title"]):
        return ""
    return original


def _empty(book, now):
    return {"key": book["key"], "isbn": book["isbn"], "dnb": 0, "original": "", "language": "", "title_de": "", "author": "",
            "hc": -1, "hc_title": "", "hc_year": 0, "truth": "", "judged": 0, "checked": now}


def _todo(books, saved, now):
    def open_(b):
        row = saved.get(b["key"])
        if not row or row["isbn"] != b["isbn"] or row["hc"] < 0:
            return True
        return not row["dnb"] and not row["hc"] and now - row["checked"] > RETRY_DAYS * 864e5
    return [b for b in books if b.get("isbn") and open_(b)]


def look_up(d1, write, hc, books, saved, now, clock, end, sleep, get=fetch):
    """Asks DNB and Hardcover for editions not asked yet, adds them to saved. → report"""
    report = {"asked": 0, "dnb": 0, "originals": 0, "hardcover": 0, "found": 0}
    todo = _todo(books, saved, now)
    report["pending"] = max(0, len(todo) - PER_NIGHT)
    rows = {b["key"]: dict(saved[b["key"]]) if (saved.get(b["key"]) or {}).get("isbn") == b["isbn"] else _empty(b, now) for b in todo[:PER_NIGHT]}
    # books already answered by the DNB only wait for Hardcover
    german = [b for b in todo[:PER_NIGHT] if is_german(b["isbn"]) and not rows[b["key"]]["dnb"]] if get else []
    skipped = set()
    for i in range(0, len(german), DNB_BATCH):
        part = german[i:i + DNB_BATCH]
        if clock() >= end or "error" in report:
            skipped.update(b["key"] for b in part)
            continue
        try:
            found = {}
            for r in records(get(dnb_url([b["isbn"] for b in part]))):
                for isbn in r["isbns"]:   # several records of one edition: the one naming the original counts
                    if isbn not in found or (_original(r) and not _original(found[isbn])):
                        found[isbn] = r
        except Exception as error:   # network, throttled, broken XML: again next night
            report["error"] = f"DNB: {str(error)[:180]}"
            skipped.update(b["key"] for b in part)
            continue
        for b in part:
            r = found.get(b["isbn"])
            if r:
                rows[b["key"]].update(dnb=1, original=_original(r), language=r["language"], title_de=r["title"], author=(r["authors"] or [""])[0])
                report["dnb"] += 1
                report["originals"] += bool(_original(r))
        sleep(PAUSE)
    done = [r for key, r in rows.items() if key not in skipped]
    for i in range(0, len(done) if hc else 0, HC_BATCH):
        if clock() >= end:
            break
        part = done[i:i + HC_BATCH]
        try:
            answer = (hc.ask(EDITIONS, {"isbns": [r["isbn"] for r in part]}) or {}).get("editions") or []
        except Exception as error:
            report["error"] = f"Hardcover: {str(error)[:180]}"
            break
        best = {}
        for e in answer:
            book = e.get("book") or {}
            old = best.get(e.get("isbn_13"))
            if book.get("id") and (not old or (book.get("users_count") or 0) > (old.get("users_count") or 0)):
                best[e["isbn_13"]] = book
        for r in part:
            book = best.get(r["isbn"]) or {}
            r.update(hc=int(book.get("id") or 0), hc_title=str(book.get("title") or ""), hc_year=int(book.get("release_year") or 0))
            report["hardcover"] += bool(book)
    for r in done:
        r["checked"] = now
        saved[r["key"]] = r
    report["asked"] = len(done)
    report["found"] = sum(bool(r["dnb"] or r["hc"] > 0) for r in done)   # by at least one of the two
    store(d1, write, done)
    return report


def store(d1, write, rows):
    write(d1, "INSERT OR REPLACE INTO book_editions", COLUMNS, [[r[c] for c in COLUMNS] for r in rows])


def true_original(edition, book, facts, english="", twin=False):
    """The original title when the one the AI named belongs to another book, else ''.
    facts: row of book_facts (original, year), english: the English title of the brief, book["year"]: from Goodreads,
    twin: the AI named the same original for another book of this author"""
    named = [t for t in ((facts or {}).get("original"), english) if t]
    if not named:
        return ""
    hc_year = edition["hc_year"] if edition["hc_year"] > 1000 else 0
    ai_year, own_year = int((facts or {}).get("year") or 0), int(book.get("year") or 0) or hc_year
    apart = bool(ai_year and own_year) and abs(ai_year - own_year) >= YEARS_APART
    original, language, hc_title = edition["original"], edition["language"], edition["hc_title"]
    if original:
        # other languages and alphabets spell one title in many ways: there the years must disagree too.
        # Language not recorded: a second sign is needed
        certain = language == "en" or apart or (not language and (twin or alike(original, hc_title)))
        return original if certain and not any(alike(original, t) for t in named) else ""
    # Hardcover by ISBN. It may list a translation under its English or French title, so that counts only for English
    # books or when no language is recorded, and never when the AI named the title on your own cover
    if not hc_title or language not in ("", "en") or any(alike(t, hc_title) or alike(t, book["title"]) for t in named):
        return ""
    agrees = bool(hc_year and own_year) and abs(hc_year - own_year) < YEARS_APART
    if alike(hc_title, book["title"]):   # your title is the original itself ("Intermezzo"), unless it is a translation
        # without the AI's year only the brief can tell: it has an English title, and that is not yours either
        return hc_title if not language and agrees and (apart or (not ai_year and english)) else ""
    return hc_title if apart and agrees else ""


def ask_again(d1, write, books, saved):
    """Corrections from before the rules SINCE_LANGUAGE that rest on Hardcover alone (the DNB names no original) lose their truth,
    and the book is asked again without it: after a correction the AI repeats it, so the new rules could never undo it.
    → books; they are judged in the next run, when the new answer is there"""
    doubtful = [b for b in books if (e := saved.get(b["key"])) and e["truth"] and not e["original"] and e["judged"] < SINCE_LANGUAGE]
    for b in doubtful:
        saved[b["key"]]["truth"] = ""
        forget(d1, b)
    store(d1, write, [saved[b["key"]] for b in doubtful])
    return doubtful


def two_books(a, b):
    """Two German editions whose titles in the DNB and on your shelf are all clearly different. Their DNB title can be the one of
    the series ("Die Chroniken von Narnia"), so every title counts. a, b: (edition, book)"""
    (one, book), (other, second) = a, b
    return bool(one["dnb"] and other["dnb"]) and not any(
        alike(t, u) for t in (one["title_de"], book["title"]) for u in (other["title_de"], second["title"]))


def doubles(book, books, facts, saved):
    """Your other books of this author for which the AI named the same original although they are different books:
    at least one of the answers is wrong. Where the DNB names the original it is settled."""
    def name(b):
        return normal_title(b["author"]), normal_title((facts.get(b["key"]) or {}).get("original"))
    mine = name(book)
    return [b for b in books if mine[1] and b["key"] != book["key"] and saved.get(b["key"]) and name(b) == mine
            and two_books((saved[book["key"]], book), (saved[b["key"]], b))]


def find_wrong(d1, read, write, books, saved):
    """Judges every edition once per version of the rules.
    → [{book, truth, before}]: books the AI mixed up, at most FIXES_PER_NIGHT,
      [{book, other}]: books to ask again, told that they are not the other one (doubles)"""
    fresh = [b for b in books if (saved.get(b["key"]) or {"judged": RULES})["judged"] < RULES]
    authors = {normal_title(b["author"]) for b in fresh}
    facts = read(d1, "book_facts", "key", [b["key"] for b in books if normal_title(b["author"]) in authors], "key, original, year")
    briefs = read(d1, "book_briefs", "key", [b["key"] for b in fresh], "key, work, data")
    named = Counter((normal_title(b["author"]), normal_title(facts[b["key"]]["original"])) for b in books if b["key"] in facts)
    wrong, judged, unsure = [], [], {}
    for b in fresh:
        edition = saved[b["key"]]
        if b["key"] not in facts:   # nothing looked up yet: the brief is asked with the right title anyway (hints)
            continue
        brief = briefs.get(b["key"])
        english = _json(brief).get("en") or ""
        twin = named[(normal_title(b["author"]), normal_title(facts[b["key"]]["original"]))] > 1
        truth = true_original(edition, b, facts[b["key"]], english, twin)
        if truth and len(wrong) >= FIXES_PER_NIGHT:
            continue
        edition["judged"] = RULES
        judged.append(edition)
        if truth:
            edition["truth"] = truth
            wrong.append({"book": b, "truth": truth, "before": facts[b["key"]]["original"] or english})
            continue
        if brief:
            _keep_german_title(d1, b, edition, brief["work"])
        for other in doubles(b, books, facts, saved):
            unsure.setdefault(b["key"], {"book": b, "other": other["title"]})
            unsure.setdefault(other["key"], {"book": other, "other": b["title"]})
    store(d1, write, judged)
    corrected = {w["book"]["key"] for w in wrong}
    return wrong, [u for key, u in unsure.items() if key not in corrected and not saved[key]["original"] and not saved[key]["truth"]]


def _json(row):
    try:
        return json.loads(row["data"]) if row else {}
    except (TypeError, ValueError):
        return {}


def _keep_german_title(d1, book, edition, work):
    """Your German edition proves the German title: it counts where there was none or one the DNB does not know (dnb.py)"""
    title = edition["title_de"]
    if not edition["dnb"] or not same_book(title, [book["author"]], book["title"], book["author"]):
        return
    d1("UPDATE works SET title_de = ? WHERE work = ? AND (title_de = '' OR work IN (SELECT work FROM dnb_titles WHERE work = ? AND found = 0))",
       [title, work, work])
    d1("UPDATE dnb_titles SET found = 1, title_de = ? WHERE work = ? AND found = 0", [title, work])


def forget(d1, book):
    """Everything looked up for the wrong book"""
    for table in ("book_facts", "book_briefs", "hardcover_books", "hc_series"):
        d1(f"DELETE FROM {table} WHERE key = ?", [book["key"]])
    for table in ("book_dna", "book_places"):
        d1(f"DELETE FROM {table} WHERE key = ?", [book["dnaKey"]])


def hints(items, saved):
    """The right original title for the lookups of this run: the AI (brief) and the Hardcover search"""
    for b in items["book_brief"]:
        edition = saved.get(b["key"])
        if edition and (edition["truth"] or edition["original"]):
            b["original"] = edition["truth"] or edition["original"]
    for b in items["hardcover"]:
        truth = (saved.get(b["key"]) or {}).get("truth")
        if truth and not alike(truth, b.get("original")):
            b["original"] = truth


def _look_up_again(items, book, other=""):
    """Puts a forgotten book on the lists of this run, its Hardcover search without the old original.
    other: the book it was mixed up with (the AI is told, ai.py)"""
    brief = next((b for b in items["book_brief"] if b["key"] == book["key"]), None)
    if not brief:
        brief = {"key": book["key"], "title": book["title"], "author": book["author"], "year": book.get("year") or 0, "dnaKey": book["dnaKey"], "tries": 0}
        items["book_brief"].insert(0, brief)
    if other:
        brief["other"] = other
    items["hardcover"] = [{"key": book["key"], "title": book["title"], "author": book["author"], "original": ""},
                          *(h for h in items["hardcover"] if h["key"] != book["key"])]


def run(d1, read, write, hc, items, now, clock, end, sleep, get=fetch, can_ask=True):
    """Before all other lookups. Changes items (wrong books are added, titles corrected). → report"""
    d1(TABLE)
    d1(dnb.TABLE)
    books = items.get("editions") or []
    saved = read(d1, "book_editions", "key", [b["key"] for b in books])
    report = look_up(d1, write, hc, books, saved, now, clock, min(end, clock() + MINUTES * 60), sleep, get)
    # an author Goodreads did not name
    nameless = [[b["title"], saved[b["key"]]["author"], now] for b in books if not b.get("author") and (saved.get(b["key"]) or {}).get("author")]
    write(d1, "INSERT OR REPLACE INTO title_authors", ["title", "author", "checked"], nameless)
    report["corrected"], report["again"], report["doubles"] = [], [], []
    if can_ask:   # without an AI nothing would come back for what is forgotten here
        named = [b for b in books if b.get("author")]
        again = ask_again(d1, write, named, saved)
        report["again"] = [b["title"] for b in again]
        for b in again:
            _look_up_again(items, b)
        wrong, unsure = find_wrong(d1, read, write, named, saved)
        for w in wrong:
            forget(d1, w["book"])
            _look_up_again(items, w["book"])
            report["corrected"].append(f"{w['book']['title']} (war {w['before']}, ist {w['truth']})")
        for u in unsure:
            forget(d1, u["book"])
            _look_up_again(items, u["book"], u["other"])
            report["doubles"].append(u["book"]["title"])
    hints(items, saved)
    return report
