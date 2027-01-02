"""AI for the book brief, only for what no database has.

  - no short description (the description comes from Hardcover, sources.py),
  - Gemini answers in a fixed JSON format (responseSchema): Google checks the format itself, so broken
    answers are rare,
  - what Hardcover already knows (series, year) is part of the question, the AI only confirms or corrects it.
Asked: original title, English and German title, whether a series builds on itself, book DNA
(8 axes and tags), countries. Year and author's birth year only as a fallback when Hardcover does not know them.

Order: Gemini (newest models first; 404 = model is gone, does not count), then Groq.
"""

import json
import os
import re
import time
import urllib.error

from connection import GEMINI, _models, _post, gemini_ready

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "moonshotai/kimi-k2-instruct", "qwen/qwen3-32b"]
GEMINI_ATTEMPTS = 5          # this many Gemini models per request (404 does not count; 503 = overloaded is common)
MIN_AGE = 12               # at least this old to publish a book
COUNTRY = re.compile(r"^[A-Z]{2}$")

_blocked = set()            # models with their limit reached or that do not exist (for this run)
_no_thinking_fails = set()


def groq_ready():
    return bool(os.environ.get("GROQ_API_KEY"))


def ready():
    return gemini_ready() or groq_ready()


# ------------------------------------------------------------ Question

DESCRIPTION_CHARS = 400   # this much of the Hardcover description goes into the question


def ask(books, axis_list, tags_vocab, max_tags):
    """books: [{title, author, year, hc: {series, volume, year}}] → text of the question"""
    rows = []
    for i, b in enumerate(books, 1):
        hc = b.get("hc") or {}
        knowledge = []
        if b.get("original"):
            knowledge.append(f"Originaltitel „{b['original']}“")
        if b.get("other"):   # mixed up before (editions.py)
            knowledge.append(f"ein anderes Buch als „{b['other']}“, mit anderem Originaltitel")
        if hc.get("series"):
            knowledge.append(f"Reihe „{hc['series']}“" + (f" Band {hc['volume']:g}" if hc.get("volume") else ""))
        if hc.get("year"):
            knowledge.append(f"erschienen {hc['year']}")
        # send the Hardcover summary along, so the AI can place less known books too
        text = " ".join(str(hc.get("description") or "").split())
        if text:
            knowledge.append(f"Inhalt: {text[:DESCRIPTION_CHARS]}")
        extra = f" [Bekannt: {', '.join(knowledge)}]" if knowledge else ""
        year = f" ({b['year']})" if b.get("year") else ""
        rows.append(f"{i}. \"{b['title']}\" – {b.get('author') or 'unbekannt'}{year}{extra}")
    axes_text = "\n".join(f"{i}. {a['left']} (1) bis {a['right']} (5)" for i, a in enumerate(axis_list, 1))
    return f"""Du bist eine erfahrene Buchhändlerin und Literaturwissenschaftlerin. Erstelle für jedes Buch einen kurzen Steckbrief.
Wenn du ein Buch nicht sicher kennst: "k": 0 und sonst nichts raten.

Felder:
"n": Nummer aus der Liste, "t": der Titel genau so, wie er in der Liste steht
"k": 1, wenn du das Buch sicher kennst, sonst 0
"o": Originaltitel (Erstausgabe in der Originalsprache), "en": Titel der englischen Ausgabe, "de": Titel der deutschen Ausgabe ("" wenn es keine gibt)
"r", "b": Nur wenn die Bände aufeinander aufbauen (Fortsetzungen): "r" = Name der Reihe in der Originalsprache, "b" = Band.
Lose Reihen (viele Krimis, Scheibenwelt) und Einzelbände: "r": "", "b": 0. Was schon bekannt ist, steht in [eckigen Klammern] und stimmt; steht dort eine Inhaltsangabe, nutze sie für "a" und "s".
"j": Jahr der Erstveröffentlichung, "g": Geburtsjahr der Autor:in (unbekannt: 0)
"a": {len(axis_list)} Zahlen von 1 bis 5, wie sich das Buch liest:
{axes_text}
"s": 0 bis {max_tags} Schlagwörter, nur aus dieser Liste: {", ".join(tags_vocab)}
"h": Geburtsland der Autor:in, "l": Länder der Handlung (höchstens zwei, [] bei erfundener Welt oder ohne Schauplatz), als ISO-Code ("DE", "US", "GB")

Bücher:
{chr(10).join(rows)}"""


def schema(tags_vocab, axes_count=8, max_tags=8):
    """Fixed answer format for Gemini (responseSchema).

        With maximum lengths: for "Die Frau in Weiß" Gemini listed every tag until the answer broke off.
    """
    text, number_value = {"type": "STRING"}, {"type": "INTEGER"}
    # "a" and "s" are required: without that, newer models (gemini-3.8-flash, December 2026) left the axes out ("a": null)
    return {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["n", "t", "k", "a", "s"], "properties": {
        "n": number_value, "t": text, "k": number_value, "o": text, "en": text, "de": text, "r": text, "b": {"type": "NUMBER"}, "j": number_value, "g": number_value,
        "a": {"type": "ARRAY", "items": number_value, "minItems": axes_count, "maxItems": axes_count},
        "s": {"type": "ARRAY", "items": {"type": "STRING", "enum": list(tags_vocab)}, "maxItems": max_tags},
        "h": text, "l": {"type": "ARRAY", "items": text, "maxItems": 2}}}}


# ------------------------------------------------------------ Reading the answer

def _plain(text):
    t = str(text or "").lower().strip()
    t = re.sub(r"^(der|die|das|ein|eine|the|a|an|le|la|les|el)\s+", "", t)
    import unicodedata
    t = "".join(c for c in unicodedata.normalize("NFKD", t) if not unicodedata.combining(c))
    t = re.sub(r"\([^)]*\)", "", t)
    return re.sub(r"[\W_]", "", t)   # letters of every script count (Cyrillic, Japanese …), not only a–z


def same_title(said, asked):
    """Does the answer belong to the book asked about? (like sameTitle in server/series_check.js)"""
    a, b = _plain(said), _plain(asked)
    if len(a) < 4 or len(b) < 4:
        return a == b and len(a) > 0
    return a == b or a.startswith(b) or b.startswith(a)


def entries(text):
    """The entries of the answer as a list, even when it is cut off or wrapped."""
    raw = re.sub(r",\s*([\]}])", r"\1", str(text or ""))
    try:
        payload = json.loads(raw[raw.index("["):raw.rindex("]") + 1]) if "[" in raw else json.loads(raw)
        if isinstance(payload, dict):
            payload = next((v for v in payload.values() if isinstance(v, list)), [])
        if isinstance(payload, list):
            return [d for d in payload if isinstance(d, dict)]
    except ValueError:
        pass
    aus = []
    for part in re.findall(r"\{[^{}]*\}", raw):   # object by object (contains lists, but no {})
        try:
            d = json.loads(part)
        except ValueError:
            continue
        if isinstance(d, dict) and "n" in d:
            aus.append(d)
    return aus


def _text(v, at_most):
    return v.strip()[:at_most] if isinstance(v, str) else ""


def _whole(v):
    try:
        return int(round(float(v)))
    except (TypeError, ValueError):
        return 0


def axis_values(a):
    """The axes as numbers. Gemini keeps to the format; Groq (no fixed format) also answers with an object
    {"Schwere": 4, …}, with "4" as text or with the list one level deeper. All of that counts."""
    if isinstance(a, dict):
        a = list(a.values())
    if isinstance(a, list) and len(a) == 1 and isinstance(a[0], (list, dict)):
        return axis_values(a[0])
    if isinstance(a, str):
        a = re.findall(r"\d+(?:[.,]\d+)?", a)
    if not isinstance(a, list):
        return []
    values = []
    for v in a:
        if isinstance(v, dict):   # [{"Schwere": 4}, …] or [{"axis": 1, "value": 4}, …]: the last number in it
            v = ([x for x in v.values() if isinstance(x, (int, float)) and not isinstance(x, bool)] or [None])[-1]
        elif isinstance(v, str):   # "4", "4/5", "4 (eher schwer)"
            found = re.findall(r"\d+(?:[.,]\d+)?", v)
            v = found[0] if found else None
        try:
            values.append(float(str(v).replace(",", ".")))
        except (TypeError, ValueError):
            return []
    return values


def read(text, title, this_year, axes_count, tags_vocab, max_tags):
    """→ {number: answer} (only matching titles). Answer: {known, original, en, de, year, born, series_ki, dna, authorCountry, setting}"""
    result = {}
    for e in entries(text):
        n = _whole(e.get("n"))
        if not (1 <= n <= len(title)):
            continue
        # also a match when the AI names the title in the other language ("o", "en", "de" belong to the book of the
        # answer, so shifted answers are still dropped)
        if not any(same_title(e.get(f), title[n - 1]) for f in ("t", "o", "en", "de")):
            continue   # shifted: ask again next time
        if not _whole(e.get("k")):
            result[n] = {"known": False}
            continue
        axis_list = axis_values(e.get("a"))
        valid = len(axis_list) == axes_count and all(1 <= v <= 5 for v in axis_list)
        tags = []
        for t in e.get("s") or []:
            t = str(t).lower().strip()
            if t in tags_vocab and t not in tags:
                tags.append(t)
        born = _whole(e.get("g"))
        born = born if born and -3000 <= born <= this_year - MIN_AGE else 0
        year = _whole(e.get("j"))
        year = year if year and -3000 <= year <= this_year else 0
        if year and born and year < born + MIN_AGE:
            year = 0
        try:
            volume = float(e.get("b") or 0)
        except (TypeError, ValueError):
            volume = 0
        series = _text(e.get("r"), 120)
        countries = []
        for c in e.get("l") or []:
            c = str(c).upper()
            if COUNTRY.match(c) and c not in countries:
                countries.append(c)
        country = str(e.get("h") or "").upper()
        result[n] = {
            "known": True, "original": _text(e.get("o"), 200), "en": _text(e.get("en"), 200), "de": _text(e.get("de"), 200),
            "year": year, "born": born,
            "series_ki": {"name": series, "n": volume} if series and 0 < volume <= 100 else None,
            "dna": {"known": valid, "axes": [round(v * 2) / 2 for v in axis_list] if valid else [], "tags": tags[:max_tags]},
            "authorCountry": country if COUNTRY.match(country) else "", "setting": countries[:2],
        }
    return result


def sample(text):
    """A short sample of an answer that could not be read, for the check report"""
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    if not t:
        return "leere Antwort"
    return f"„{t}“" if len(t) <= 160 else f"{len(t)} Zeichen, „{t[:100]} … {t[-50:]}“"


# ------------------------------------------------------------ Providers

def _reason(error):
    """Gemini's own words for a 400 (e.g. which part of the answer format it rejects), short"""
    text = str(getattr(error, "msg", "") or "")
    found = re.search(r'"message":\s*"([^"]{1,160})', text)
    return " ".join((found.group(1) if found else text[-120:]).split())


def _gemini(prompt, answer_schema, post=_post):
    """→ (text, model). Error if no model answers."""
    last_one, attempts, all_items = None, 0, []
    for model in _models()[0]:
        if attempts >= GEMINI_ATTEMPTS:
            break
        if model in _blocked:
            continue
        config = {"temperature": 0, "responseMimeType": "application/json", "responseSchema": answer_schema, "maxOutputTokens": 8192}
        if model not in _no_thinking_fails:
            # as little thinking as possible (saves a lot of quota): 2.x with budget 0, newer ones with a low level
            config["thinkingConfig"] = {"thinkingBudget": 0} if re.search(r"gemini-2\.", model) else {"thinkingLevel": "low"}
        try:
            answer = post(f"{GEMINI}/models/{model}:generateContent", {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": config},
                           {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}, time_value=120)
        except urllib.error.HTTPError as error:
            last_one = f"{model}: {error.code}" + (f" ({_reason(error)})" if error.code == 400 else "")
            all_items.append(last_one)
            if error.code == 404:
                _blocked.add(model)    # does not exist (any more): does not count as a try
                continue
            if error.code == 400 and "thinkingConfig" in config:
                _no_thinking_fails.add(model)   # the model does not know this setting: once without
                continue
            attempts += 1
            if error.code == 429:
                _blocked.add(model)
            continue
        except Exception as error:   # timeout, network
            last_one, attempts = f"{model}: {error}", attempts + 1
            continue
        try:
            candidate = answer["candidates"][0]
            text = "".join(t.get("text", "") for t in candidate["content"]["parts"])
        except (KeyError, IndexError, TypeError):
            last_one, attempts = f"{model}: keine Antwort", attempts + 1
            continue
        truncated = candidate.get("finishReason") == "MAX_TOKENS"
        return text, model + (", abgeschnitten" if truncated else "")
    raise RuntimeError(f"Gemini: {', '.join(all_items[-4:]) if all_items else last_one or 'kein Modell'}")


BRIEF_HINT = ('\n\nAntworte nur mit einem JSON-Objekt {"buecher": [ … ein Eintrag pro Buch … ]}. "a" ist eine Liste aus genau '
              'so vielen ganzen Zahlen, wie es Achsen gibt, zum Beispiel "a": [3, 2, 4, 1, 5, 3, 2, 4].')


def _groq(prompt, post=_post, hint=BRIEF_HINT):
    """→ (text, model). hint: added to the question (Groq has no fixed answer format, only JSON)."""
    last_one, all_items = None, []
    for model in GROQ_MODELS:
        if model in _blocked:
            continue
        payload = {"model": model, "messages": [{"role": "user", "content": prompt + hint}], "temperature": 0,
                    "max_tokens": 4000, "response_format": {"type": "json_object"}}
        if "gpt-oss" in model:
            payload["reasoning_effort"] = "low"
        elif "qwen3" in model:
            payload["reasoning_effort"] = "none"
        try:
            answer = post(GROQ_URL, payload, {"Authorization": f"Bearer {os.environ['GROQ_API_KEY']}"}, time_value=90)
            choice = answer["choices"][0]
            text = (choice.get("message") or {}).get("content") or ""
        except urllib.error.HTTPError as error:
            # with the reason (e.g. "error code: 1010" = Cloudflare blocks the client) and all models in the report
            reason = re.sub(r"\s+", " ", str(getattr(error, "msg", "") or ""))[-80:]
            last_one = f"{model}: {error.code}" + (f" ({_reason(error)})" if error.code == 400 else "")
            all_items.append(f"{last_one} ({reason})" if reason and not all_items else last_one)
            if error.code in (400, 404, 429) or (error.code == 403 and "1010" not in reason):
                _blocked.add(model)
            continue
        except Exception as error:
            last_one = f"{model}: {error}"
            continue
        if not text.strip():
            last_one = f"{model}: leere Antwort"
            continue
        return text, model + (", abgeschnitten" if choice.get("finish_reason") == "length" else "")
    raise RuntimeError(f"Groq: {', '.join(all_items) if all_items else last_one or 'kein Modell (alle gesperrt)'}")


PROVIDERS = ("gemini", "groq")


def ask_all(prompt, answer_schema, post=_post, providers=PROVIDERS, groq_hint=BRIEF_HINT):
    """→ (text, provider, model). Gemini first, then Groq; providers: only these may answer (in this order)."""
    error = []
    if "gemini" in providers and gemini_ready():
        try:
            text, model = _gemini(prompt, answer_schema, post)
            return text, "gemini", model
        except RuntimeError as f:
            error.append(str(f))
    if "groq" in providers and groq_ready():
        try:
            text, model = _groq(prompt, post, groq_hint)
            return text, "groq", model
        except RuntimeError as f:
            error.append(str(f))
    raise RuntimeError(" · ".join(error) or "kein KI-Schlüssel")


def forget():
    """For tests: reset blocked models"""
    _blocked.clear()
    _no_thinking_fails.clear()


PAUSE = {"gemini": 4, "groq": 20}         # seconds after a request (free limits per minute)
BATCH = {"gemini": 15, "groq": 5}         # this many books per request


def wait(provider, sleep=time.sleep):
    sleep(PAUSE.get(provider, 5))
