"""Models for the star estimate and an honest look-back test.

Honest means: the model learns only from the older 80 % of your books and is checked on the newest 20 %.
Which model (and which setting) wins is decided ONLY with the older 80 % (cross-validation split by time).
"""

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer

# keep_empty_features: a feature without any value in this profile (e.g. no read dates: "zeit_lesejahr") is kept as
# 0 instead of dropped with a warning in the log; a constant column changes nothing in the model.
from sklearn.linear_model import Ridge
from sklearn.model_selection import GridSearchCV, TimeSeriesSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.base import BaseEstimator, RegressorMixin, TransformerMixin, clone
from sklearn.dummy import DummyRegressor


class DropEmptyColumns(BaseEstimator, TransformerMixin):
    """Leave out columns that are empty while learning.

    The earliest books have no value for "Leute wie du", for example. Gradient boosting crashes on a completely
    empty column ("window shape cannot be larger than input array shape").
    """

    def fit(self, X, y=None):
        values = np.asarray(X, dtype=float)
        self.keep_ = ~np.all(np.isnan(values), axis=0)
        return self

    def transform(self, X):
        return np.asarray(X, dtype=float)[:, self.keep_]


class OnlinePlusDeviation(BaseEstimator, RegressorMixin):
    """Two steps, because taste is personal.

    1. What everyone says: your stars from the online rating alone.
    2. Your taste: where you deviate from step 1, from all other features (book DNA, content, author …).
    The estimate is the sum. Step 2 therefore only learns what is different about you.
    """

    def __init__(self, alpha=30.0):
        self.alpha = alpha

    def _split(self, X):
        online = [c for c in X.columns if c.startswith("online_")]
        rest = [c for c in X.columns if c not in online]
        return online, rest

    def fit(self, X, y):
        self.online_, self.rest_ = self._split(X)
        mean = float(np.mean(y))
        if self.online_:
            self.crowd_ = make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), Ridge(alpha=1.0)).fit(X[self.online_], y)
            basis = self.crowd_.predict(X[self.online_])
        else:
            self.crowd_ = None
            basis = np.full(len(y), mean)
        self.mean_ = mean
        self.taste_ = make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), StandardScaler(), Ridge(alpha=self.alpha)).fit(X[self.rest_], y - basis)
        return self

    def predict(self, X):
        basis = self.crowd_.predict(X[self.online_]) if self.crowd_ is not None else np.full(len(X), self.mean_)
        return basis + self.taste_.predict(X[self.rest_])

# name → (model, settings to try)
MODELS = {
    "Durchschnitt (zum Vergleich)": (DummyRegressor(strategy="mean"), {}),
    "Ridge (lineares Modell)": (
        make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), StandardScaler(), Ridge()),
        {"ridge__alpha": [1, 3, 10, 30, 100, 300]},
    ),
    "Online + deine Abweichung": (OnlinePlusDeviation(), {"alpha": [10, 30, 100, 300]}),
    "Random Forest": (
        make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), RandomForestRegressor(n_estimators=300, random_state=1, n_jobs=-1)),
        {"randomforestregressor__min_samples_leaf": [3, 8, 15], "randomforestregressor__max_features": [0.3, 0.6]},
    ),
    "Gradient Boosting": (
        make_pipeline(DropEmptyColumns(), HistGradientBoostingRegressor(random_state=1)),
        {"histgradientboostingregressor__learning_rate": [0.03, 0.08], "histgradientboostingregressor__max_depth": [2, 3],
         "histgradientboostingregressor__min_samples_leaf": [10, 25], "histgradientboostingregressor__max_iter": [150]},
    ),
}


def learn(model, settings, X, y, folds=4):
    """Best setting by cross-validation split by time (always past → future), then learn with it."""
    if not settings:
        return model.fit(X, y), {}
    search = GridSearchCV(model, settings, cv=TimeSeriesSplit(n_splits=folds), scoring="neg_mean_absolute_error", n_jobs=-1)
    search.fit(X, y)
    return search.best_estimator_, search.best_params_


def clamp(values):
    return np.clip(values, 1.0, 5.0)


def backtest(X, y, ids, test_ids):
    """Learn all models with the older books and check them on the newest.

    → [{name, mae, params}] (best first, without the average) and all results
    """
    test = np.array([i in set(test_ids) for i in ids])
    if test.sum() < 10 or (~test).sum() < 30:
        return []
    results = []
    for name, (model, settings) in MODELS.items():
        learned, params = learn(model, settings, X[~test], y[~test])
        error = np.abs(clamp(learned.predict(X[test])) - y[test])
        results.append({"name": name, "mae": float(error.mean()), "params": params, "getestet": int(test.sum())})
    return sorted(results, key=lambda e: e["mae"])


def best_model(results):
    """The best real model; if none is better than the average, the average."""
    return results[0]["name"] if results else "Durchschnitt (zum Vergleich)"


def final(name, X, y):
    """Learn the chosen model with all books (settings again by cross-validation)."""
    model, settings = MODELS[name]
    learned, params = learn(model, settings, X, y)
    return learned, params


def top_features(learned, columns, count=8):
    """What pulls the model most (only readable directly for the linear model)."""
    ridge = getattr(learned, "named_steps", {}).get("ridge") if hasattr(learned, "named_steps") else None
    if ridge is None:
        return []
    pairs = sorted(zip(columns, ridge.coef_), key=lambda p: -abs(p[1]))[:count]
    return [{"merkmal": s, "wirkung": round(float(w), 3)} for s, w in pairs]
