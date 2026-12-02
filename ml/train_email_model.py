#!/usr/bin/env python3
"""
Email Phishing Classifier Training Script
- Uses Pandas + scikit-learn (TF-IDF Vectorizer + Logistic Regression)
- Strictly trained on email data (Safe Email vs Phishing Email)
- Exports vocabulary, IDF values, coefficients, intercept, and real test metrics to JSON
  so Node.js backend inference matches Python training preprocessing identically.
"""
import html
import json
import os
import re
from datetime import datetime, timezone

import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
)
from sklearn.model_selection import train_test_split

BASE_DIR = os.path.dirname(__file__)
DATA_PATH = os.path.join(BASE_DIR, "data", "Phishing_Email.csv")
EXPORT_PATH = os.path.join(BASE_DIR, "model_export.json")

TOKEN_PATTERN = r"(?u)\b[a-zA-Z0-9_]{2,}\b"


def clean_email_text(raw_text: str) -> str:
    """
    Deterministic preprocessing shared with Node.js inference:
    1. Unescape HTML entities
    2. Strip <script> and <style> blocks
    3. Remove HTML tags
    4. Lowercase and collapse whitespace
    """
    if not isinstance(raw_text, str):
        return ""
    text = html.unescape(raw_text)
    text = re.sub(r"<script[^>]*>[\s\S]*?</script>", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"<style[^>]*>[\s\S]*?</style>", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.lower()
    text = re.sub(r"\s+", " ", text).strip()
    return text


def main():
    if not os.path.exists(DATA_PATH):
        raise FileNotFoundError(
            f"Email dataset not found at {DATA_PATH}. Run ml/download_dataset.py first."
        )

    print(f"Loading dataset from {DATA_PATH}...")
    df = pd.read_csv(DATA_PATH)
    df = df.dropna(subset=["Email Text", "Email Type"]).copy()

    # Map labels: Phishing Email -> 1, Safe Email -> 0
    df["label"] = df["Email Type"].apply(
        lambda v: 1 if str(v).strip().lower() == "phishing email" else 0
    )
    df["cleaned_text"] = df["Email Text"].apply(clean_email_text)
    df = df[df["cleaned_text"].str.len() > 5].copy()

    total_samples = int(len(df))
    phishing_count = int((df["label"] == 1).sum())
    safe_count = int((df["label"] == 0).sum())
    print(f"Dataset loaded: {total_samples} emails ({safe_count} safe, {phishing_count} phishing)")

    X_train, X_test, y_train, y_test = train_test_split(
        df["cleaned_text"],
        df["label"],
        test_size=0.2,
        random_state=42,
        stratify=df["label"],
    )

    vectorizer = TfidfVectorizer(
        lowercase=True,
        token_pattern=TOKEN_PATTERN,
        ngram_range=(1, 2),
        min_df=5,
        max_df=0.95,
        max_features=12000,
        sublinear_tf=False,
        norm="l2",
    )

    X_train_tfidf = vectorizer.fit_transform(X_train)
    X_test_tfidf = vectorizer.transform(X_test)

    clf = LogisticRegression(
        max_iter=1000,
        C=2.0,
        class_weight="balanced",
        random_state=42,
    )
    clf.fit(X_train_tfidf, y_train)

    y_pred = clf.predict(X_test_tfidf)
    y_prob = clf.predict_proba(X_test_tfidf)[:, 1]

    acc = float(accuracy_score(y_test, y_pred))
    prec = float(precision_score(y_test, y_pred, zero_division=0))
    rec = float(recall_score(y_test, y_pred, zero_division=0))
    f1 = float(f1_score(y_test, y_pred, zero_division=0))
    cm = confusion_matrix(y_test, y_pred).tolist()

    print("\n=== Evaluation Metrics (Held-out 20% Test Split) ===")
    print(f"Accuracy:  {acc:.4f}")
    print(f"Precision: {prec:.4f}")
    print(f"Recall:    {rec:.4f}")
    print(f"F1-score:  {f1:.4f}")
    print(f"Confusion Matrix [[TN, FP], [FN, TP]]: {cm}")
    print("\n" + classification_report(y_test, y_pred, target_names=["Safe Email", "Phishing Email"]))

    # Export vocabulary, IDF, coefficients, intercept, and metrics for Node.js inference
    feature_names = vectorizer.get_feature_names_out().tolist()
    vocab_map = {term: int(idx) for idx, term in enumerate(feature_names)}
    idf_values = [round(float(v), 8) for v in vectorizer.idf_.tolist()]
    coefficients = [round(float(v), 8) for v in clf.coef_[0].tolist()]
    intercept = float(clf.intercept_[0])

    # Include a couple sample test predictions so Node.js can verify parity at boot
    sample_checks = []
    for text_val, prob_val in list(zip(X_test.tolist(), y_prob.tolist()))[:5]:
        sample_checks.append({
            "text_snippet": text_val[:200],
            "sklearn_phishing_prob": round(float(prob_val), 8),
        })

    export_payload = {
        "model_type": "LogisticRegression + TfidfVectorizer",
        "dataset_name": "Phishing_Email.csv (Email Phishing Corpus - Safe vs Phishing Emails)",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "preprocessing": {
            "lowercase": True,
            "strip_html": True,
            "token_pattern": "[a-z0-9_]{2,}",
            "ngram_range": [1, 2],
            "sublinear_tf": False,
            "norm": "l2",
        },
        "dataset_stats": {
            "total_emails": total_samples,
            "safe_emails": safe_count,
            "phishing_emails": phishing_count,
            "train_size": int(len(X_train)),
            "test_size": int(len(X_test)),
        },
        "metrics": {
            "accuracy": round(acc, 4),
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1_score": round(f1, 4),
            "confusion_matrix": cm,
        },
        "vocabulary": vocab_map,
        "idf": idf_values,
        "coefficients": coefficients,
        "intercept": round(intercept, 8),
        "sample_checks": sample_checks,
    }

    with open(EXPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(export_payload, f)

    print(f"\nExported trained model to {EXPORT_PATH} ({os.path.getsize(EXPORT_PATH)} bytes)")


if __name__ == "__main__":
    main()
