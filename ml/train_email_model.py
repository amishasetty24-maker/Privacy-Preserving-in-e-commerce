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
import math
import os
import re
from datetime import datetime, timezone

import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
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
CURATED_SAMPLE_WEIGHT = 40.0

# Paired training examples teach the model how ordinary order language differs
# from credential-harvesting and payment-lure messages in the same context.
TRANSACTIONAL_EXAMPLES = [
    ("[Kanso Goods] Order received", "We received order ORD-KG-18420. Your payment is pending and the order is queued for processing.", 0),
    ("Payment confirmed for your order", "Payment for order ORD-KG-71652 was confirmed. The order is now being prepared for dispatch.", 0),
    ("Your package has shipped", "Order ORD-KG-24018 shipped today. You can view the delivery progress from your account.", 0),
    ("Delivery update for order ORD-KG-59307", "The carrier has your package. The estimated delivery date is Thursday.", 0),
    ("Your order is out for delivery", "Order ORD-KG-81736 is with the local courier and is scheduled for delivery today.", 0),
    ("Order delivered", "The carrier marked order ORD-KG-36195 as delivered. Contact support from the store website if you need help.", 0),
    ("Order cancellation confirmation", "Order ORD-KG-40831 has been cancelled. The payment status and refund information are available in your account.", 0),
    ("Refund completed", "The refund for order ORD-KG-93371 is complete. Please allow your payment provider time to post it.", 0),
    ("We are preparing your items", "Your order ORD-KG-15284 is processing. We will send another update when it is dispatched.", 0),
    ("Payment received", "We received payment for order ORD-KG-67029. No further action is needed.", 0),
    ("A delivery status update", "The delivery estimate for your order has changed. Check the order page in the store account for current details.", 0),
    ("Your purchase receipt", "Order ORD-KG-30962 is confirmed. The receipt and item summary are available in your Kanso Goods account.", 0),
    ("Order update: processing", "We are preparing the items from order ORD-KG-75103. We will notify you when the package ships.", 0),
    ("Your refund is being processed", "A refund was initiated for order ORD-KG-48276. The status will update in your account when complete.", 0),
    ("Shipment delivered successfully", "The carrier confirmed delivery of order ORD-KG-20548. Thank you for shopping with us.", 0),
    ("Order ORD-KG-64018: payment status", "Your payment is confirmed and the order is now in the fulfillment queue.", 0),
    ("Dispatch notice", "Order ORD-KG-11864 has left our fulfillment center. Delivery tracking is available from the order page.", 0),
    ("Your order has been placed", "We have received order ORD-KG-57209. We will email you again when its payment and processing status changes.", 0),
    ("Delivery window updated", "The carrier updated the delivery window for order ORD-KG-81427. No action is required.", 0),
    ("Refund status update", "The refund for order ORD-KG-36951 is still processing. We will send a confirmation when it is completed.", 0),
    ("Your order is confirmed", "Order ORD-KG-97063 is confirmed. You can review its status by opening the store app directly.", 0),
    ("Package is with the courier", "The package for order ORD-KG-45108 is out for delivery. The carrier expects to arrive today.", 0),
    ("Payment could not be completed", "Payment for order ORD-KG-30274 is still pending. Open the store app directly to review payment options.", 0),
    ("Order update from customer support", "We updated the delivery estimate for order ORD-KG-82517. Your order remains in transit.", 0),
    ("[Kanso Goods] Action required: payment failed", "Your order ORD-KG-18420 is on hold. Verify your card and password at http://account-check.example.invalid to avoid cancellation.", 1),
    ("Urgent payment confirmation needed", "Your payment for order ORD-KG-71652 failed. Sign in at http://secure-payment.example.invalid and enter your card details now.", 1),
    ("Delivery blocked: confirm your identity", "The courier cannot deliver order ORD-KG-24018. Reply with your password and one-time code to reschedule.", 1),
    ("Package held pending a fee", "Your delivery for order ORD-KG-59307 is blocked. Pay a small release fee at http://parcel-fee.example.invalid immediately.", 1),
    ("Your order will be cancelled today", "Order ORD-KG-81736 will be cancelled unless you verify your account credentials at http://kanso-login.example.invalid within one hour.", 1),
    ("Delivery failed - sign in now", "We could not deliver order ORD-KG-36195. Submit your account password and card number through this link to arrange redelivery.", 1),
    ("Refund claim requires verification", "Your refund for order ORD-KG-40831 is ready. Provide your banking login and card details at http://refund-claim.example.invalid.", 1),
    ("Refund suspended", "The refund for order ORD-KG-93371 is suspended. Send your one-time code and payment details to release the funds.", 1),
    ("Order processing stopped", "We paused order ORD-KG-15284. Confirm your password and full payment details at http://order-review.example.invalid to resume processing.", 1),
    ("Payment received - secure your account", "We received payment for order ORD-KG-67029. Sign in through this link and confirm your password to prevent account closure.", 1),
    ("Final delivery warning", "Your order is waiting at the depot. Pay the overdue fee at http://delivery-charge.example.invalid or the package will be returned.", 1),
    ("Purchase receipt problem", "Order ORD-KG-30962 has a billing issue. Open http://billing-fix.example.invalid and enter your card number to keep the order.", 1),
    ("Processing requires account review", "Order ORD-KG-75103 cannot ship until you verify your identity, password, and payment card using the attached link.", 1),
    ("Refund initiated - claim it now", "A refund was initiated for order ORD-KG-48276. Submit your bank account credentials and verification code to receive it.", 1),
    ("Delivery completed - dispute immediately", "Your order ORD-KG-20548 was delivered. If you did not receive it, disclose your password and card details at http://delivery-dispute.example.invalid.", 1),
    ("Payment status is pending", "Your order ORD-KG-64018 may be cancelled. Log in at http://kanso-support.example.invalid and provide your password to confirm payment.", 1),
    ("Shipment notice - verify address", "The package for order ORD-KG-11864 cannot be dispatched. Reply with your home address, phone, and account password.", 1),
    ("Confirm your order now", "Order ORD-KG-57209 is not complete. Click http://confirm-order.example.invalid and enter your login and card details immediately.", 1),
    ("Delivery window confirmation required", "To keep the delivery window for order ORD-KG-81427, send the one-time code you just received to this address.", 1),
    ("Refund status requires action", "The refund for order ORD-KG-36951 is pending. Pay a processing charge at http://refund-status.example.invalid and enter your banking password.", 1),
    ("Your order is confirmed - account locked", "Order ORD-KG-97063 is confirmed, but your account will be suspended unless you verify your password at http://account-unlock.example.invalid.", 1),
    ("Courier could not reach you", "The package for order ORD-KG-45108 is waiting. Send your card number and security code to arrange a second delivery attempt.", 1),
    ("Payment could not be completed", "Your order ORD-KG-30274 is unpaid. Avoid cancellation by entering your card details and password at http://payment-retry.example.invalid.", 1),
    ("Delivery estimate changed - action required", "Your order ORD-KG-82517 is delayed. Confirm your account credentials and pay the re-delivery fee through this external link.", 1),
    ("Payment confirmed for your purchase", "Your payment for order ORD-KG-12574 is confirmed. The receipt and current status are available by opening the store app directly.", 0),
    ("Your paid order is being prepared", "Order ORD-KG-23685 is paid and being prepared. We will email you when delivery tracking is available.", 0),
    ("Order payment status: PAID", "Payment for order ORD-KG-34796 has been received. No reply or additional account verification is needed.", 0),
    ("Your order receipt is ready", "Order ORD-KG-45807 is confirmed and the receipt is available in your account. We will not ask for your password by email.", 0),
    ("Delivery update for your paid order", "The carrier has the package for order ORD-KG-56918. Check the delivery estimate from the store website or app.", 0),
    ("Payment confirmation and tracking", "Your payment for order ORD-KG-67038 is confirmed. Dispatch and delivery updates will appear on the order page.", 0),
    ("Payment confirmed - unlock your receipt", "Your payment for order ORD-KG-12574 is confirmed. Sign in at http://receipt-unlock.example.invalid and enter your password and card number to open the receipt.", 1),
    ("Order payment completed - verify now", "Payment for order ORD-KG-23685 was received. Confirm your account password and one-time code at http://order-verify.example.invalid to prevent a refund.", 1),
    ("Delivery tracking suspended", "The package for order ORD-KG-34796 is in transit. Your tracking is locked; enter your login and card details at http://track-login.example.invalid to view delivery.", 1),
    ("Your confirmed order needs payment review", "Order ORD-KG-45807 is confirmed. Reply with your card security code and account password to release the shipment.", 1),
    ("Payment received - prevent account closure", "Your payment for order ORD-KG-56918 was received. Verify your credentials and pay a release fee at http://payment-release.example.invalid immediately.", 1),
    ("Delivery update - confirm your payment", "Order ORD-KG-67038 is ready for delivery. Submit your bank login and one-time code at http://delivery-confirm.example.invalid to confirm payment.", 1),
]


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


def select_threshold(y_true, probabilities, sample_weight=None):
    """Choose the validation threshold that maximizes F1, breaking ties by precision."""
    candidates = sorted(set([0.0, 1.0, *[float(value) for value in probabilities]]))
    best = None
    for threshold in candidates:
        predictions = [int(value >= threshold) for value in probabilities]
        precision = precision_score(y_true, predictions, sample_weight=sample_weight, zero_division=0)
        recall = recall_score(y_true, predictions, sample_weight=sample_weight, zero_division=0)
        f1 = f1_score(y_true, predictions, sample_weight=sample_weight, zero_division=0)
        candidate = (f1, precision, threshold)
        if best is None or candidate > best:
            best = candidate
    return best[2]


def calibrated_probability(raw_score, slope, intercept):
    logit = slope * float(raw_score) + intercept
    if logit >= 0:
        return 1.0 / (1.0 + math.exp(-logit))
    exp_logit = math.exp(logit)
    return exp_logit / (1.0 + exp_logit)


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
    base_safe_count = int((df["label"] == 0).sum())
    base_phishing_count = int((df["label"] == 1).sum())

    curated = pd.DataFrame(
        [
            {
                "Email Text": f"{subject}. {body}",
                "label": label,
                "sample_weight": CURATED_SAMPLE_WEIGHT
                * (base_safe_count / base_phishing_count if label == 0 else 1.0),
            }
            for subject, body, label in TRANSACTIONAL_EXAMPLES
        ]
    )
    curated["cleaned_text"] = curated["Email Text"].apply(clean_email_text)
    df["sample_weight"] = 1.0
    df = pd.concat(
        [
            df[["cleaned_text", "label", "sample_weight"]],
            curated[["cleaned_text", "label", "sample_weight"]],
        ],
        ignore_index=True,
    )

    total_samples = int(len(df))
    phishing_count = int((df["label"] == 1).sum())
    safe_count = int((df["label"] == 0).sum())
    print(
        f"Dataset loaded: {total_samples} emails ({safe_count} safe, "
        f"{phishing_count} phishing; includes {len(TRANSACTIONAL_EXAMPLES)} curated transactional examples)"
    )

    X_train, X_holdout, y_train, y_holdout, weights_train, weights_holdout = train_test_split(
        df["cleaned_text"],
        df["label"],
        df["sample_weight"],
        test_size=0.4,
        random_state=42,
        stratify=df["label"],
    )
    X_calibration, X_tuning_test, y_calibration, y_tuning_test, weights_calibration, weights_tuning_test = train_test_split(
        X_holdout,
        y_holdout,
        weights_holdout,
        test_size=0.5,
        random_state=43,
        stratify=y_holdout,
    )
    X_threshold, X_test, y_threshold, y_test, weights_threshold, weights_test = train_test_split(
        X_tuning_test,
        y_tuning_test,
        weights_tuning_test,
        test_size=0.5,
        random_state=44,
        stratify=y_tuning_test,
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
    clf = LogisticRegression(
        max_iter=1000,
        C=2.0,
        class_weight="balanced",
        random_state=42,
    )
    clf.fit(X_train_tfidf, y_train, sample_weight=weights_train)

    calibration_scores = clf.decision_function(vectorizer.transform(X_calibration)).reshape(-1, 1)
    calibrator = LogisticRegression(C=1.0, solver="lbfgs", max_iter=1000)
    calibrator.fit(calibration_scores, y_calibration, sample_weight=weights_calibration)
    calibration_slope = float(calibrator.coef_[0][0])
    calibration_intercept = float(calibrator.intercept_[0])

    threshold_scores = clf.decision_function(vectorizer.transform(X_threshold))
    threshold_probabilities = [
        calibrated_probability(score, calibration_slope, calibration_intercept)
        for score in threshold_scores
    ]
    phishing_threshold = select_threshold(
        y_threshold, threshold_probabilities, sample_weight=weights_threshold
    )

    test_scores = clf.decision_function(vectorizer.transform(X_test))
    y_prob = [
        calibrated_probability(score, calibration_slope, calibration_intercept)
        for score in test_scores
    ]
    y_pred = [int(probability >= phishing_threshold) for probability in y_prob]

    acc = float(accuracy_score(y_test, y_pred))
    prec = float(precision_score(y_test, y_pred, zero_division=0))
    rec = float(recall_score(y_test, y_pred, zero_division=0))
    f1 = float(f1_score(y_test, y_pred, zero_division=0))
    cm = confusion_matrix(y_test, y_pred).tolist()

    print("\n=== Evaluation Metrics (Independent Held-out 10% Test Split) ===")
    print(f"Accuracy:  {acc:.4f}")
    print(f"Precision: {prec:.4f}")
    print(f"Recall:    {rec:.4f}")
    print(f"F1-score:  {f1:.4f}")
    print(f"Confusion Matrix [[TN, FP], [FN, TP]]: {cm}")
    print(
        f"Threshold selected on separate validation split: {phishing_threshold:.6f} "
        f"(calibration split={len(X_calibration)}, threshold split={len(X_threshold)})"
    )

    calibration_probabilities = [
        calibrated_probability(score, calibration_slope, calibration_intercept)
        for score in calibration_scores.ravel()
    ]
    transactional_probabilities = [
        calibrated_probability(
            clf.decision_function(vectorizer.transform([clean_email_text(f"{subject}. {body}")]))[0],
            calibration_slope,
            calibration_intercept,
        )
        for subject, body, _ in TRANSACTIONAL_EXAMPLES
    ]
    transaction_labels = [label for _, _, label in TRANSACTIONAL_EXAMPLES]
    transaction_predictions = [
        int(probability >= phishing_threshold) for probability in transactional_probabilities
    ]
    print(
        "Curated transaction examples: "
        f"precision={precision_score(transaction_labels, transaction_predictions, zero_division=0):.4f}, "
        f"recall={recall_score(transaction_labels, transaction_predictions, zero_division=0):.4f}, "
        f"f1={f1_score(transaction_labels, transaction_predictions, zero_division=0):.4f}, "
        f"confusion_matrix={confusion_matrix(transaction_labels, transaction_predictions).tolist()}"
    )

    # Export vocabulary, IDF, coefficients, intercept, and metrics for Node.js inference
    feature_names = vectorizer.get_feature_names_out().tolist()
    vocab_map = {term: int(idx) for idx, term in enumerate(feature_names)}
    idf_values = [round(float(v), 8) for v in vectorizer.idf_.tolist()]
    coefficients = [round(float(v), 8) for v in clf.coef_[0].tolist()]
    intercept = float(clf.intercept_[0])

    # Curated samples stay short and synthetic so the exported probabilities are safe
    # to use for Python-to-Node parity checks.
    sample_checks = []
    parity_indices = [0, len(TRANSACTIONAL_EXAMPLES) // 2, 1, len(TRANSACTIONAL_EXAMPLES) // 2 + 1]
    for index in parity_indices:
        subject, body, _ = TRANSACTIONAL_EXAMPLES[index]
        text_val = clean_email_text(f"{subject}. {body}")
        raw_score = clf.decision_function(vectorizer.transform([text_val]))[0]
        prob_val = calibrated_probability(raw_score, calibration_slope, calibration_intercept)
        sample_checks.append({
            "text_snippet": text_val,
            "sklearn_phishing_prob": round(float(prob_val), 8),
        })

    export_payload = {
        "model_type": "LogisticRegression + TfidfVectorizer",
        "dataset_name": "Phishing_Email.csv + curated transactional/phishing email examples",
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
            "calibration_size": int(len(X_calibration)),
            "threshold_validation_size": int(len(X_threshold)),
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
        "calibration": {
            "method": "Platt scaling",
            "slope": round(calibration_slope, 8),
            "intercept": round(calibration_intercept, 8),
            "threshold_validation_f1": round(
                float(f1_score(
                    y_threshold,
                    [int(value >= phishing_threshold) for value in threshold_probabilities],
                    sample_weight=weights_threshold,
                    zero_division=0,
                )),
                4,
            ),
        },
        "phishing_threshold": round(float(phishing_threshold), 8),
        "sample_checks": sample_checks,
    }

    with open(EXPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(export_payload, f)

    print(f"\nExported trained model to {EXPORT_PATH} ({os.path.getsize(EXPORT_PATH)} bytes)")


if __name__ == "__main__":
    main()
