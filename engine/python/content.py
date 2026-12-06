"""Content instead of sliders: embeddings for your books and the candidates.

The book DNA (8 sliders) is too coarse for personal taste. Here:
  1. Each book has a short description (themes, setting, tone, style, narrative voice), from the book brief
     (server/briefs.js) or Hardcover. Unknown books get no embedding instead of an invented one.
  2. Gemini turns it into an embedding of 256 numbers. Similar books have similar embeddings.
Both are kept in D1 (table book_content) and only asked for new books.
"""

import json
import time

from connection import d1, gemini_ready, gemini_embeddings

PAUSE = 12              # seconds between two requests: the free limit counts texts and tokens per minute, not requests
PER_RUN = 300           # at most this many new fingerprints per run; the rest comes the next nights
LIMIT_WAIT = 65         # after a 429: wait a minute once, then try the same part again

TABLE = ("CREATE TABLE IF NOT EXISTS book_content (key TEXT PRIMARY KEY, summary TEXT NOT NULL, embedding TEXT NOT NULL, "
           "model TEXT NOT NULL, checked INTEGER NOT NULL)")


MODEL_OF = {}   # key → embedding model (embeddings of different models do not fit together)


def only_one_model(vectors):
    """Keep only the embeddings of the most common model (in case Google switched models)."""
    counter = {}
    for k in vectors:
        counter[MODEL_OF.get(k, "")] = counter.get(MODEL_OF.get(k, ""), 0) + 1
    if len(counter) <= 1:
        return vectors
    most_common = max(counter, key=counter.get)
    return {k: v for k, v in vectors.items() if MODEL_OF.get(k, "") == most_common}


def saved(key_list):
    """Embeddings already stored → {key: [numbers] or None (unknown)}"""
    rows = d1(TABLE) if key_list else None
    if rows is None:
        return {}
    result = {}
    for part in range(0, len(key_list), 90):   # D1 allows at most 100 parameters
        pieces = key_list[part:part + 90]
        for z in d1(f"SELECT key, embedding, model FROM book_content WHERE key IN ({','.join('?' * len(pieces))})", pieces) or []:
            values = json.loads(z["embedding"])
            result[z["key"]] = values or None
            MODEL_OF[z["key"]] = z.get("model") or ""
    return result


def save(key, summary, embedding, model):
    d1("INSERT OR REPLACE INTO book_content (key, summary, embedding, model, checked) VALUES (?, ?, ?, ?, ?)",
       [key, summary, json.dumps([round(v, 4) for v in embedding] if embedding else []), model or "", int(time.time() * 1000)])


def brief_texts(key_list):
    """Short descriptions from the book briefs (server/briefs.js) → {key: text}"""
    texts = {}
    if d1("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'book_briefs'") in (None, []):
        return texts
    work_of = {}
    for part in range(0, len(key_list), 90):
        pieces = key_list[part:part + 90]
        for z in d1(f"SELECT key, work, data FROM book_briefs WHERE key IN ({','.join('?' * len(pieces))})", pieces) or []:
            work_of[z["key"]] = z.get("work") or ""
            text = _short_text(z.get("data"))
            if text:
                texts[z["key"]] = text
    # no description of its own? Then the one of another spelling or language of the same work
    works = sorted({w for k, w in work_of.items() if w and k not in texts})
    for part in range(0, len(works), 90):
        pieces = works[part:part + 90]
        text_of = {}
        for z in d1(f"SELECT work, data FROM book_briefs WHERE work IN ({','.join('?' * len(pieces))})", pieces) or []:
            text = _short_text(z.get("data"))
            if text and z["work"] not in text_of:
                text_of[z["work"]] = text
        for k, w in work_of.items():
            if k not in texts and w in text_of:
                texts[k] = text_of[w]
    return texts


def _short_text(data):
    try:
        payload = json.loads(data or "{}")
    except (TypeError, ValueError):
        return ""
    text = str(payload.get("summary") or "")
    return text if payload.get("known") and len(text) > 40 else ""


WITHOUT_TEXT = set()   # keys without a description (no embedding possible until there is one)
PER_FINGERPRINT = 50   # so viele Texte pro Fingerabdruck-Anfrage


def short_error(error):
    """Google's long JSON error → model, code and the first sentence of its message"""
    import re
    text = str(error)
    message = re.search(r'"message":\s*"([^"\\.]{1,120})', text)
    head = re.match(r"[^{]{0,120}", text).group(0).strip(" :{")
    return f"{head} – {message.group(1)}" if message else text[:160]


def fetch(books, log=print, sleep=time.sleep):
    """Fetch missing embeddings. books: [{key, title, author}].

    The short description comes from the book brief; here only the embedding is made from it. Books without a
    brief come up as soon as their brief is there.
    → ({key: [numbers]} (known ones only), still open, error text or "")
    """
    key_list = sorted({b["key"] for b in books if b.get("key")})
    present = saved(key_list)
    names = {b["key"]: b for b in books if b.get("key")}
    missing = [k for k in key_list if k not in present]
    problem = "" if gemini_ready() or not missing else "kein Gemini-Schlüssel"
    texts = brief_texts(missing) if missing else {}
    with_text = [k for k in missing if k in texts][:PER_RUN]
    if with_text and gemini_ready():
        waited = False
        start = 0
        while start < len(with_text):
            part = with_text[start:start + PER_FINGERPRINT]
            try:
                model, fingerprints = gemini_embeddings([f"{names[k]['title']} by {names[k].get('author', '')}. {texts[k]}" for k in part])
            except Exception as error:
                if "429" in str(error) and not waited:
                    waited = True
                    sleep(LIMIT_WAIT)
                    continue
                problem = f"Fingerabdrücke nicht bekommen: {short_error(error)}"
                log(f"Content: {problem}")
                break
            start += PER_FINGERPRINT
            for k, e in zip(part, fingerprints or []):
                save(k, texts[k], e, model)
                present[k] = e
                MODEL_OF[k] = model or ""
            sleep(PAUSE)
    # counted honestly: "open" are only books with a description (they really come up in the next run);
    # those without one are kept in NO_TEXT (report per profile)
    WITHOUT_TEXT.clear()
    WITHOUT_TEXT.update(k for k in missing if k not in texts and k not in present)
    pending = sum(1 for k in key_list if k not in present and k not in WITHOUT_TEXT)
    return only_one_model({k: v for k, v in present.items() if v}), pending, problem
