"""What can the suggestions really do? (only for the check report)

Before the app gets tiers, this measures whether they mean anything:

1. Predictions "from the past" for as many of your books as possible: the books are split into time slices;
   each slice is estimated only with the books before it (as in real life).
2. Five tiers: the books in five equal groups by estimate. Per group: how many got 4 or 5 stars from you.
   If that rises clearly from tier 1 to tier 5, the tiers mean something.
3. Order: do your favourites come first? (rank correlation, 0 = chance, 1 = perfect)
4. Which features matter: the same computation without single feature groups, and every single feature on
   its own ("Was bei dir zählt": rank correlation with your stars; near 0 = says nothing about you).
5. How you rate over time: average per year and whether "average of your last 50 books" fits better.
6. Hit or miss instead of exact stars (class_test): for the suggestions it matters whether a book becomes a
   favourite or falls through, not 4.2 against 4.5. A classifier learned for exactly that, again only from earlier
   books, against the online rating alone and against the star estimate's order (AUC: 0.5 = chance, 1 = perfect).
"""

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.base import clone
from sklearn.model_selection import TimeSeriesSplit

from features import read_date
from models import MODELS, clamp, learn

LIKED = 4         # from this many stars on you liked a book
TIERS = 5
SECTIONS = 6       # time slices: the first one is only for learning
RECENT = 50          # "average of your last 50 books"

# feature groups (column prefix → name) for the "without …" test
GROUPS = {
    "Buch-DNA-Achsen": lambda c: c.startswith("dna_"),
    "Schlagwörter": lambda c: c.startswith("tag_"),
    "Hardcover (Online-Bewertung)": lambda c: c.startswith("online_"),
    "Autor:in-Schnitt": lambda c: c.startswith("autor_"),
    "Inhalt (ähnliche Bücher)": lambda c: c.startswith("inhalt_"),
    "Zeitraum (wann gelesen, dein Schnitt zuletzt)": lambda c: c.startswith("zeit_"),
    "Leute wie du": lambda c: c.startswith("leute_"),
    "Themen": lambda c: c.startswith("thema_"),
    "Zeit der Handlung, Erzählform, Originalsprache": lambda c: c.startswith(("era_", "pov_", "lang_")),
    "Seiten, Jahr, Hörbuch, Sprache, Reihe": lambda c: c in ("seiten_log", "erschienen", "hoerbuch", "englisch", "spaeterer_band"),
}


def from_the_past(model, X, y):
    """An estimate for every book from the second slice on, learned only from earlier books. → (index, estimate)"""
    index, values = [], []
    for learn_part, check in TimeSeriesSplit(n_splits=SECTIONS - 1).split(X):
        learned = clone(model).fit(X.iloc[learn_part], y[learn_part])
        index.extend(check)
        values.extend(clamp(learned.predict(X.iloc[check])))
    return np.array(index), np.array(values)


def tiers(estimation, stars):
    """Five equal groups by estimate → [{stufe, buecher, gefallen, anteil, schnitt, ab}]"""
    order = np.argsort(estimation, kind="stable")
    parts = np.array_split(order, TIERS)
    result = []
    for i, part in enumerate(parts):
        if not len(part):
            continue
        liked = int((stars[part] >= LIKED).sum())
        result.append({"stufe": i + 1, "books": int(len(part)), "liked": liked, "share": liked / len(part),
                         "mean_value": float(stars[part].mean()), "ab": float(estimation[part].min())})
    return result


def metrics(estimation, stars):
    """Order and separation of an estimate."""
    rank = spearmanr(estimation, stars).statistic if len(set(estimation)) > 1 else 0.0
    st = tiers(estimation, stars)
    return {
        "mae": float(np.abs(estimation - stars).mean()),
        "rank": float(0.0 if np.isnan(rank) else rank),
        "top": st[-1]["share"] if st else None,     # share liked in the best tier
        "bottom": st[0]["share"] if st else None,     # … in the worst
        "tiers": st,
    }


def ratings_over_time(books):
    """Your average stars per year (by date read) → [{jahr, buecher, schnitt}]"""
    years = {}
    for b in books:
        d = read_date(b)
        if len(d) >= 4:
            years.setdefault(d[:4], []).append(b["stars"])
    return [{"year": j, "books": len(s), "mean_value": float(np.mean(s))} for j, s in sorted(years.items())]


def rolling_mean(y, index):
    """Estimate = average of your last LAST books before (and for comparison: average of all books before)."""
    last = np.array([y[max(0, i - RECENT):i].mean() for i in index])
    all_items = np.array([y[:i].mean() for i in index])
    return last, all_items


def comparison(X, y, real):
    """compare all models with the same honest estimates (each book only with earlier ones)."""
    rows = []
    for name, (model, settings) in MODELS.items():
        m, _ = learn(clone(model), settings, X, y)
        _, s = from_the_past(m, X, y)
        k = metrics(s, real)
        rows.append({"name": name, "mae": k["mae"], "rank": k["rank"], "top": k["top"], "bottom": k["bottom"]})
    # without the author average it was better, so the two best computations also run without it
    without_author = [c for c in X.columns if not c.startswith("autor_")]
    if len(without_author) < len(X.columns):
        for z in sorted([z for z in rows if not z["name"].startswith("Durchschnitt")], key=lambda z: -z["rank"])[:2]:
            model, settings = MODELS[z["name"]]
            m, _ = learn(clone(model), settings, X[without_author], y)
            _, s = from_the_past(m, X[without_author], y)
            k = metrics(s, real)
            rows.append({"name": f"{z['name']} ohne Autor:in-Schnitt", "mae": k["mae"], "rank": k["rank"], "top": k["top"], "bottom": k["bottom"]})
    return sorted(rows, key=lambda z: -z["rank"])


def choose_by_order(X, y):
    """Which model sorts your books best (each book estimated only with earlier ones)? The suggestions and
"Passt das zu dir?" use the estimate to SORT, so the order counts, not the smallest error: with the error the
average often wins, and on real data Ridge was chosen although it sorted almost like chance (0.07 vs. 0.24).
    → (name, rows of comparison) or (None, rows) when no real model beats chance."""
    index, _ = from_the_past(clone(MODELS["Durchschnitt (zum Vergleich)"][0]), X, y)
    rows = comparison(X, y, y[index])
    real = [z for z in rows if z["name"] in MODELS and not z["name"].startswith("Durchschnitt") and z["rank"] == z["rank"]]
    best = max(real, key=lambda z: z["rank"], default=None)
    return (best["name"] if best and best["rank"] > 0 else None), rows


def people_alone(X, y):
    """How well does "Leute wie du" alone predict your stars? For comparison the online rating on the same books."""
    values = X["people_like_you"].to_numpy(dtype=float)
    da = ~np.isnan(values)
    if da.sum() < 10:
        return {"books": int(da.sum())}
    stars = y[da]
    result = {"books": int(da.sum()), "rank": float(spearmanr(values[da], stars).statistic)}
    if "online_bewertung" in X.columns:
        online = X["online_bewertung"].to_numpy(dtype=float)[da]
        ok = ~np.isnan(online)
        if ok.sum() >= 10:
            result["rang_online"] = float(spearmanr(online[ok], stars[ok]).statistic)
    plus, minus = values[da] > 0.15, values[da] < -0.15
    result["plus"] = {"books": int(plus.sum()), "share": float((stars[plus] >= LIKED).mean()) if plus.any() else None}
    result["minus"] = {"books": int(minus.sum()), "share": float((stars[minus] >= LIKED).mean()) if minus.any() else None}
    return result


SAYS_NOTHING = 0.05   # |rank correlation| below this: the feature says nothing about your stars
MIN_BOOKS = 15        # a feature needs at least this many of your books with a value


def single_features(X, y):
    """Every feature on its own: how strongly does it go with your stars?
    → {"plus": [(column, r, books)], "minus": [...], "nothing": [columns], "checked": n}, strongest first"""
    rows = []
    for c in X.columns:
        values = X[c].to_numpy(dtype=float)
        ok = ~np.isnan(values)
        if ok.sum() < MIN_BOOKS or np.unique(values[ok]).size < 2:
            continue
        # yes/no columns need some books on both sides
        if np.unique(values[ok]).size == 2 and min((values[ok] == v).sum() for v in np.unique(values[ok])) < 5:
            continue
        r = float(spearmanr(values[ok], y[ok]).statistic)
        if np.isnan(r):
            continue
        rows.append((c, r, int(ok.sum())))
    strong = [z for z in rows if abs(z[1]) >= SAYS_NOTHING]
    return {"plus": sorted([z for z in strong if z[1] > 0], key=lambda z: -z[1]),
            "minus": sorted([z for z in strong if z[1] < 0], key=lambda z: z[1]),
            "nothing": sorted(z[0] for z in rows if abs(z[1]) < SAYS_NOTHING), "checked": len(rows)}


def analyze(X, y, books, model_name, params, rows=None):
    """Everything for the check report. X, y sorted by date (as from features.table).
    rows: the comparison of all models if already computed (choose_by_order)."""
    model = clone(MODELS[model_name][0]).set_params(**params)
    index, estimation = from_the_past(model, X, y)
    real = y[index]
    result = {"chosen": model_name, "getestet": int(len(index)), "model": metrics(estimation, real)}
    result["all_items"] = rows if rows is not None else comparison(X, y, real)

    # 2. without single feature groups (same model, settings searched again)
    without = []
    for name, listened in GROUPS.items():
        columns = [c for c in X.columns if not listened(c)]
        if len(columns) == len(X.columns) or not columns:
            continue
        m, _ = learn(clone(MODELS[model_name][0]), MODELS[model_name][1], X[columns], y)
        _, s = from_the_past(m, X[columns], y)
        k = metrics(s, real)
        without.append({"without": name, "mae": k["mae"], "rank": k["rank"], "top": k["top"]})
    result["without"] = without

    # online rating only (how good is "what others like" alone?)
    online = [c for c in X.columns if c.startswith("online_")]
    if online:
        m, _ = learn(clone(MODELS["Ridge (lineares Modell)"][0]), MODELS["Ridge (lineares Modell)"][1], X[online], y)
        _, s = from_the_past(m, X[online], y)
        k = metrics(s, real)
        result["nur_online"] = {"mae": k["mae"], "rank": k["rank"], "top": k["top"]}

    # "Leute wie du" alone, only on books that have a value
    if "people_like_you" in X.columns:
        result["people_alone"] = people_alone(X, y)

    # every single feature on its own
    result["single"] = single_features(X, y)

    # 3. how you rate over time
    last, all_items = rolling_mean(y, index)
    result["schnitt_alle"] = {"mae": float(np.abs(all_items - real).mean())}
    result["schnitt_letzte"] = {"mae": float(np.abs(last - real).mean()), "count": RECENT}
    result["years"] = ratings_over_time(books)
    result["gefallen_gesamt"] = float((real >= LIKED).mean())
    result["classes"] = class_test(X, y, index, estimation)
    return result


# (key, name, test on your stars): what a suggestion should find, and what it should avoid
CLASSES = [("favourite", "Lieblingsbuch (4,5 ★ und mehr)", lambda y: y >= 4.5),
           ("miss", "fällt durch (3 ★ und weniger)", lambda y: y <= 3.0)]
MIN_CLASS = 8      # at least this many books of the class (and of the others) among the tested ones
TOP_SHARE = 0.1    # "of the 10 % most likely"


def _classify_from_the_past(X, target):
    """Probability of the class for every book from the second slice on, learned only from earlier books"""
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    index, values = [], []
    for learn_part, check in TimeSeriesSplit(n_splits=SECTIONS - 1).split(X):
        known = target[learn_part]
        if known.all() or not known.any():
            p = np.full(len(check), known.mean())   # one class only so far: its share
        else:
            model = make_pipeline(SimpleImputer(keep_empty_features=True), StandardScaler(),
                                  LogisticRegression(C=0.3, class_weight="balanced", max_iter=2000))
            p = model.fit(X.iloc[learn_part], known).predict_proba(X.iloc[check])[:, 1]
        index.extend(check)
        values.extend(p)
    return np.array(index), np.array(values)


def _auc(score, target):
    from sklearn.metrics import roc_auc_score
    return float(roc_auc_score(target, score)) if 0 < target.sum() < len(target) and np.ptp(score) > 0 else None


def _top_hits(score, target):
    n = max(1, int(round(len(score) * TOP_SHARE)))
    top = np.argsort(-score, kind="stable")[:n]
    return {"shown": n, "hits": int(target[top].sum())}


def class_test(X, y, index, estimation):
    """→ [{"key", "name", "books", "share", "models": [{"name", "auc", "top"}]}] for favourite and miss"""
    online = [c for c in X.columns if c.startswith("online_")]
    out = []
    for key, name, test in CLASSES:
        target_all = test(y)
        target = target_all[index]
        if target.sum() < MIN_CLASS or (~target).sum() < MIN_CLASS:
            out.append({"key": key, "name": name, "books": int(target.sum())})
            continue
        sign = 1 if key == "favourite" else -1
        scores = {"Sterne-Schätzung (Reihenfolge)": sign * estimation}
        i_all, p_all = _classify_from_the_past(X, target_all)
        scores["eigens dafür gelernt (alle Merkmale)"] = pd.Series(p_all, index=i_all).reindex(index).to_numpy()
        if online:
            i_on, p_on = _classify_from_the_past(X[online], target_all)
            scores["nur Online-Bewertung"] = pd.Series(p_on, index=i_on).reindex(index).to_numpy()
        models = []
        for model_name, score in scores.items():
            score = np.nan_to_num(score, nan=float(np.nanmean(score)) if np.isfinite(score).any() else 0.0)
            models.append({"name": model_name, "auc": _auc(score, target), "top": _top_hits(score, target)})
        out.append({"key": key, "name": name, "books": int(target.sum()), "tested": int(len(target)),
                    "share": float(target.mean()), "models": models})
    return out
