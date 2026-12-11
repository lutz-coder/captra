"""Is the book on Spotify?

Asks the official Spotify Web API (album search in the German catalogue). Many German audiobooks
are there as an "album" and free to listen to; "Hörbuch" is Spotify's own audiobook section.
Keys: GitHub secrets SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET (developer app on developer.spotify.com).
Without keys nothing is asked.
"""

import base64
import json
import os
import re
import time
import urllib.parse
import urllib.request

PAUSE = 0.3
_token = {}

FILLER_WORDS = {"der", "die", "das", "the", "a", "an", "und", "and", "of", "of", "ein", "eine", "hörbuch", "audiobook",
                "roman", "part", "volume", "folge", "ungekürzt", "gekürzt", "lesung", "unabridged"}


def ready():
    return bool(os.environ.get("SPOTIFY_CLIENT_ID") and os.environ.get("SPOTIFY_CLIENT_SECRET"))


def _access():
    if _token.get("until", 0) > time.time() + 30:
        return _token["value"]
    ident = base64.b64encode(f"{os.environ['SPOTIFY_CLIENT_ID']}:{os.environ['SPOTIFY_CLIENT_SECRET']}".encode()).decode()
    request = urllib.request.Request("https://accounts.spotify.com/api/token", data=b"grant_type=client_credentials",
                                     headers={"Authorization": f"Basic {ident}", "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        payload = json.load(answer)
    _token.update(value=payload["access_token"], until=time.time() + int(payload.get("expires_in", 3600)))
    return _token["value"]


def words(text):
    text = re.sub(r"\(.*?\)|\[.*?\]", " ", str(text or "").lower())
    text = re.split(r"[:–—-]\s", text)[0]   # drop the subtitle
    return [w for w in re.findall(r"[a-zäöüß0-9]+", text) if w not in FILLER_WORDS]


_SUFFIXES = {"jr", "jr.", "sr", "sr.", "ii", "iii"}


def last_name(author):
    """"Kurt Vonnegut Jr." → "Vonnegut" (a suffix is no name)"""
    parts = [p for p in str(author or "").replace(",", " ").split() if p.lower() not in _SUFFIXES]
    return parts[-1] if parts else ""


def fits(title, author, name, names):
    """Found entry (name, list of authors/artists) = the searched book? A radio play ("Hörspiel") is not the book."""
    if "hörspiel" in str(name or "").lower():
        return False
    searched = set(words(title))
    if not searched or not searched <= set(words(name)):
        return False
    last = last_name(author).lower()
    return not last or any(last in n.lower() for n in names)


# words in an album name that say which language the audiobook is in
_GERMAN = re.compile(r"\b(lesung|hörbuch|ungekürzt|ungekürzte|gekürzt|gekürzte|fassung|ausgabe|roman|band|teil)\b", re.I)
_ENGLISH = re.compile(r"\b(unabridged|abridged|a novel|book \d+)\b", re.I)


def album_language(name, title_de, title_en):
    """"de", "en" or "" (unknown) for a found album: by the words in its name, else by the title it matched when the
    German and the English title differ"""
    if _GERMAN.search(name or ""):
        return "de"
    if _ENGLISH.search(name or ""):
        return "en"
    if words(title_de) != words(title_en):
        if set(words(title_de)) <= set(words(name)):
            return "de"
        if set(words(title_en)) <= set(words(name)):
            return "en"
    return ""


def search_spotify(title, author):
    """→ [{"match_kind": "Album", "name": …, "link": …}, …] every album that fits (best first). Only albums: Spotify's
    audiobook section runs on Premium hours, which family accounts do not get; audiobook albums are free to listen to."""
    q = urllib.parse.quote(f"{' '.join(words(title)[:6])} {last_name(author)}".strip())
    request = urllib.request.Request(f"https://api.spotify.com/v1/search?q={q}&type=album&market=DE&limit=10",
                                     headers={"Authorization": f"Bearer {_access()}"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        payload = json.load(answer)
    return [{"match_kind": "Album", "name": a.get("name", ""), "link": (a.get("external_urls") or {}).get("spotify", "")}
            for a in (payload.get("albums") or {}).get("items") or []
            if a and fits(title, author, a.get("name", ""), [k.get("name", "") for k in a.get("artists") or []])]


def titles_of(b):
    """the German and the English title of a suggestion (the app shows one of them, ui/titles.js)"""
    t = b.get("titles") or {}
    return t.get("de") or b.get("title", ""), t.get("en") or b.get("title", "")


def find(b):
    """One book → {"de": hit or None, "en": hit or None, "any": hit or None}. Searches with the German and (if it
    differs) the English title; an album of unknown language counts for both."""
    title_de, title_en = titles_of(b)
    found = {"de": None, "en": None, "any": None}
    queries = [title_de] + ([title_en] if words(title_en) != words(title_de) else [])
    for i, title in enumerate(queries):
        if i:
            time.sleep(PAUSE)
        for hit in search_spotify(title, b.get("author", "")):
            lang = album_language(hit["name"], title_de, title_en)
            found["any"] = found["any"] or hit
            for code in ([lang] if lang else ["de", "en"]):
                found[code] = found[code] or {**hit, "lang": code}
    return found


def check(books, log=print):
    """For a list [{title, author, titles}] → list of the same length with find() results; None without any keys."""
    if not ready():
        return None
    result = []
    for b in books:
        try:
            result.append(find(b))
        except Exception as error:
            log(f"Spotify: one book not checked ({type(error).__name__})")   # no title: the log is public
            result.append({"error": str(error)[:120]})
        time.sleep(PAUSE)
    return result


def apply(b, found):
    """Puts a find() result on a suggestion: b["spotify"] = an album in any language (or None), b["spotify_lang"] =
    {"de": …, "en": …} for the language switch on Vorschläge (ui/pages/recs.js)."""
    if found is not None and "error" in found:
        b["spotify"] = found
        return
    found = found or {}
    b["spotify"] = found.get("any")
    b["spotify_lang"] = {"de": found.get("de"), "en": found.get("en")}


# remember results for 30 days (table spotify_alben), so the engine does not ask the same every night
REMEMBER_DAYS = 30


def check_saved(books, d1, log=print):
    """Like check, but with a memory in D1. books: [{key, title, author}] → list of the same length or None."""
    if not ready():
        return None
    if d1("CREATE TABLE IF NOT EXISTS spotify_albums (key TEXT PRIMARY KEY, data TEXT NOT NULL, checked INTEGER NOT NULL)") is None:
        return check(books, log)
    now = int(time.time() * 1000)
    key_list = sorted({b["key"] for b in books if b.get("key")})
    saved = {}
    for part in range(0, len(key_list), 90):
        pieces = key_list[part:part + 90]
        for z in d1(f"SELECT key, data, checked FROM spotify_albums WHERE key IN ({','.join('?' * len(pieces))})", pieces) or []:
            data = json.loads(z["data"])
            # only results of this kind of search (per language, since 4.17.1); older ones are searched again
            if now - z["checked"] < REMEMBER_DAYS * 86400_000 and isinstance(data, dict) and "any" in data:
                saved[z["key"]] = data
    result = []
    for b in books:
        if b.get("key") in saved:
            result.append(saved[b["key"]])
            continue
        hits = check([b], log)[0]
        if hits is not None and "error" in hits:
            result.append(hits)
            continue
        d1("INSERT OR REPLACE INTO spotify_albums (key, data, checked) VALUES (?, ?, ?)", [b["key"], json.dumps(hits), now])
        saved[b["key"]] = hits
        result.append(hits)
    return result
