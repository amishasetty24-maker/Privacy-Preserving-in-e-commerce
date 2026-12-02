#!/usr/bin/env python3
"""
Downloads the genuine labelled Email Phishing dataset (Safe Email vs Phishing Email).
Strictly email-based; does not use any SMS dataset.
"""
import os
import urllib.request

DATASET_URL = "https://huggingface.co/datasets/zefang-liu/phishing-email-dataset/resolve/main/Phishing_Email.csv?download=true"
TARGET_DIR = os.path.join(os.path.dirname(__file__), "data")
TARGET_PATH = os.path.join(TARGET_DIR, "Phishing_Email.csv")


def main():
    os.makedirs(TARGET_DIR, exist_ok=True)
    if os.path.exists(TARGET_PATH) and os.path.getsize(TARGET_PATH) > 1000000:
        print(f"Dataset already present at {TARGET_PATH} ({os.path.getsize(TARGET_PATH)} bytes)")
        return

    print(f"Downloading email phishing dataset from {DATASET_URL}...")
    urllib.request.urlretrieve(DATASET_URL, TARGET_PATH)
    print(f"Saved dataset to {TARGET_PATH} ({os.path.getsize(TARGET_PATH)} bytes)")


if __name__ == "__main__":
    main()
