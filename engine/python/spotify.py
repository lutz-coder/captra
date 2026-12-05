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


def fits(title, author, name, names):
    """Found entry (name, list of authors/artists) = the searched book?"""
    searched = set(words(title))
    if not searched or not searched <= set(words(name)):
        return False
    last_name = (str(author or "").split() or [""])[-1].lower()
    return not last_name or any(last_name in n.lower() for n in names)


def search_spotify(title, author):
    """→ {"art": "Album", "name": …, "link": …} or None. Only albums: Spotify's audiobook section runs on
    Premium hours, which family accounts do not get; audiobook albums are free to listen to."""
    last_name = (str(author or "").split() or [""])[-1]
    q = urllib.parse.quote(f"{' '.join(words(title)[:6])} {last_name}".strip())
    request = urllib.request.Request(f"https://api.spotify.com/v1/search?q={q}&type=album&market=DE&limit=10",
                                     headers={"Authorization": f"Bearer {_access()}"})
    with urllib.request.urlopen(request, timeout=20) as answer:
        payload = json.load(answer)
    for a in (payload.get("albums") or {}).get("items") or []:
        if a and fits(title, author, a.get("name", ""), [k.get("name", "") for k in a.get("artists") or []]):
            return {"match_kind": "Album", "name": a.get("name", ""), "link": (a.get("external_urls") or {}).get("spotify", "")}
    return None


def check(books, log=print):
    """For a list [{title, author}] → list of the same length with hits (or None); None without any keys."""
    if not ready():
        return None
    result = []
    for b in books:
        try:
            result.append(search_spotify(b.get("title", ""), b.get("author", "")))
        except Exception as error:
            log(f"Spotify: one book not checked ({type(error).__name__})")   # no title: the log is public
            result.append({"error": str(error)[:120]})
        time.sleep(PAUSE)
    return result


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
            if now - z["checked"] < REMEMBER_DAYS * 86400_000:
                saved[z["key"]] = json.loads(z["data"])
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
