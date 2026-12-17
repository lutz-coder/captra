"""Readers like you: do people who rated your books the way you did predict your stars? (report only)

Neither book DNA nor the AI's reading criteria nor its red flags beat "online rating plus your usual deviation"
(about 0.73 stars off). They all describe the book. This test asks people instead: in goodbooks-10k
(github.com/zygmuntz/goodbooks-10k, six million ratings of 53,424 readers for the 10,000 most rated books on
Goodreads) find the readers who rated your books like you, and take their stars for the next book.

Step by step, as in the other tests:
  - Your rated books found in the data set (by title as shelved and the English title from the brief), in reading
    order. Each book is guessed only from the books you read before it (at least MIN_BEFORE).
  - Readers who rated the book and at least MIN_COMMON of your earlier books; the closer their stars to yours on
    those books (centred on each reader's own average), the more they count (the best NEIGHBOURS).
  - Compared on the same books with the online rating (as today, learned from your books before) and with the mean
    of both. Error = stars off on average, order = rank correlation with your stars.

The ratings are not stored anywhere: the engine workflow keeps the downloaded files in GitHub's cache
(GOODBOOKS_DIR) and reads them each night. Without the folder the test says so and stops.
"""

import os
from pathlib import Path

import numpy as np

from features import read_date
from sources import work_key

MIN_COMMON = 5      # a reader counts only with at least this many of your earlier books rated
MIN_BEFORE = 20     # a book is guessed only after this many of your books were found before it
NEIGHBOURS = 50     # the closest readers who rated the book
SHRINK = 5          # few shared books weigh less: similarity × common / (common + SHRINK)
MIN_TESTED = 20     # fewer guessed books: no verdict


def load(folder):
    """→ (book index by goodbooks key, sparse matrix readers × books with 1–5 stars) or None without the files"""
    import pandas as pd
    from scipy import sparse
    from goodbooks import read_books
    folder = Path(folder or "")
    if not (folder / "books.csv").exists() or not (folder / "ratings.csv").exists():
        return None
    books = read_books(folder / "books.csv")
    index = {}
    for i, b in enumerate(books):
        for k in (b["key"], b["alt"]):
            if k and k not in index:
                index[k] = i
    r = pd.read_csv(folder / "ratings.csv", dtype={"user_id": np.int32, "book_id": np.int32, "rating": np.int8})
    matrix = sparse.csr_matrix((r["rating"].to_numpy(np.float32), (r["user_id"].to_numpy() - 1, r["book_id"].to_numpy() - 1)),
                               shape=(int(r["user_id"].max()), len(books)))
    return index, matrix


def matched(inp, index):
    """Your rated books found in the data set, in reading order: [(book, data set column)] (each column once)"""
    out, seen = [], set()
    for b in sorted([b for b in inp["books"] if b.get("stars") is not None and read_date(b)], key=read_date):
        titles = [b.get("title"), (b.get("titles") or {}).get("en")]
        column = next((index[k] for k in (work_key(t, b.get("author")) for t in titles if t) if k in index), None)
        if column is not None and column not in seen:
            seen.add(column)
            out.append((b, column))
    return out


def reader_means(matrix):
    return matrix.sum(1).A1 / np.maximum(matrix.getnnz(1), 1)


def guess(matrix, by_column, column, before, means=None):
    """Stars for the book in column from the readers who rated it and your earlier books like you.
    before: [(column, your stars)], means: each reader's average stars. → stars or None (no such readers)"""
    means = reader_means(matrix) if means is None else means
    cols = np.array([c for c, _ in before])
    mine = np.array([s for _, s in before], dtype=float)
    readers = by_column[column].indices
    if not len(readers):
        return None
    theirs = matrix[readers][:, cols].toarray()            # readers × your earlier books, 0 = not rated
    rated = theirs > 0
    common = rated.sum(1)
    keep = common >= MIN_COMMON
    if not keep.any():
        return None
    theirs, rated, common, readers = theirs[keep], rated[keep], common[keep], readers[keep]
    their_mean = means[readers]
    mine_c = np.where(rated, mine - mine.mean(), 0)
    theirs_c = np.where(rated, theirs - their_mean[:, None], 0)
    distance = np.abs(mine_c - theirs_c).sum(1) / common   # stars apart on the shared books, each centred
    weight = np.maximum(0.0, 1 - distance / 2) * common / (common + SHRINK)
    top = np.argsort(-weight)[:NEIGHBOURS]
    w = weight[top]
    if w.sum() <= 0:
        return None
    their_star = matrix[readers[top], column].toarray().ravel()
    return float(np.clip(mine.mean() + (w * (their_star - their_mean[top])).sum() / w.sum(), 1, 5))


def _online(b):
    hc = b.get("hc") or {}
    return float(hc["rating"]) if hc.get("rating") and (hc.get("ratings") or 0) >= 10 else np.nan


def _rho(a, b):
    from scipy.stats import spearmanr
    if np.ptp(a) == 0:
        return None
    r = spearmanr(a, b).correlation
    return None if r is None or np.isnan(r) else float(r)


def test(inp, data):
    """→ {"profile", "rated", "found", "tested", "models": [{"name", "error", "rho"}]}"""
    from sklearn.linear_model import Ridge
    index, matrix = data
    by_column = matrix.T.tocsr()
    means = reader_means(matrix)
    found = matched(inp, index)
    rated = sorted([b for b in inp["books"] if b.get("stars") is not None and read_date(b)], key=read_date)
    position = {id(b): i for i, b in enumerate(rated)}
    rows = []
    for i in range(MIN_BEFORE, len(found)):
        b, column = found[i]
        readers = guess(matrix, by_column, column, [(c, float(x["stars"])) for x, c in found[:i]], means)
        if readers is None:
            continue
        # the online estimate as today: learned from all your books read before this one
        earlier = [x for x in rated[:position[id(b)]] if np.isfinite(_online(x))]
        online = _online(b)
        if len(earlier) >= MIN_BEFORE and np.isfinite(online):
            model = Ridge(alpha=1.0).fit([[_online(x)] for x in earlier], [float(x["stars"]) for x in earlier])
            online_guess = float(np.clip(model.predict([[online]])[0], 1, 5))
        else:
            online_guess = float(np.mean([float(x["stars"]) for x in rated[:position[id(b)]]] or [3.8]))
        rows.append((float(b["stars"]), online_guess, readers))
    out = {"profile": inp.get("profile", "?"), "rated": len(rated), "found": len(found), "tested": len(rows)}
    if len(rows) < MIN_TESTED:
        return out
    truth, online, readers = (np.array(x) for x in zip(*rows))
    out["models"] = [{"name": name, "error": float(np.abs(g - truth).mean()), "rho": _rho(g, truth)}
                     for name, g in (("Online-Bewertung (heute)", online), ("Leser:innen wie du", readers),
                                     ("Mittel aus beiden", (online + readers) / 2))]
    return out


def run(inputs, folder=None):
    """→ dict for report(); every profile, one load of the data set"""
    folder = folder or os.environ.get("GOODBOOKS_DIR", "")
    data = load(folder)
    if data is None:
        return {"error": "goodbooks-Dateien fehlen (GOODBOOKS_DIR)"}
    results = []
    for inp in inputs:
        try:
            results.append(test(inp, data))
        except Exception as error:   # one profile must not stop the others
            results.append({"profile": inp.get("profile", "?"), "error": f"{type(error).__name__}: {str(error)[:150]}"})
    return {"profiles": results}


def _c(value, places=2):
    return "–" if value is None else f"{value:.{places}f}".replace(".", ",")


def report(r):
    """German report part (Discord)"""
    z = ["## Test: Leser:innen wie du (goodbooks, nur Bericht, nicht in der App)", ""]
    if r.get("error"):
        return z + [f"Abgebrochen: {r['error']}", ""]
    z += [f"Jedes Buch nur aus den Büchern davor geschätzt: Leser:innen, die mindestens {MIN_COMMON} deiner früheren "
          f"Bücher ähnlich bewertet haben wie du (die {NEIGHBOURS} ähnlichsten). Kleiner daneben und größere "
          "Reihenfolge = besser.", ""]
    for p in r["profiles"]:
        if p.get("error"):
            z += [f"Profil {p['profile']}: Fehler {p['error']}", ""]
            continue
        head = (f"Profil {p['profile']}: {p['found']} von {p['rated']} bewerteten Büchern in goodbooks, "
                f"{p['tested']} davon geschätzt")
        if not p.get("models"):
            z += [head + f" (zu wenige, ab {MIN_TESTED}).", ""]
            continue
        z += [head + ".", "", "| Schätzung aus | daneben | Reihenfolge |", "|---|---|---|"]
        for m in sorted(p["models"], key=lambda m: m["error"]):
            z.append(f"| {m['name']} | {_c(m['error'])} ★ | {_c(m['rho'])} |")
        by = {m["name"]: m for m in p["models"]}
        gain = by["Online-Bewertung (heute)"]["error"] - min(by["Leser:innen wie du"]["error"], by["Mittel aus beiden"]["error"])
        z += ["", "Ergebnis: " + ("die Leser:innen helfen deutlich" if gain >= 0.05 else "die Leser:innen helfen etwas"
                                  if gain >= 0.02 else "die Leser:innen helfen nicht") + f" ({_c(gain)} ★ weniger daneben).", ""]
    return z
