#!/usr/bin/env python3
"""Train a compact character TF-IDF/logistic intent model for TypeScript inference."""
import argparse, hashlib, importlib.util, json, sys, unicodedata
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score

validator_path = Path(__file__).with_name("validate-assistant-dataset.py")
spec = importlib.util.spec_from_file_location("assistant_dataset_validator", validator_path)
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)
INTENTS = ["find_screening", "recommend_movie", "find_seats", "unknown"]

def normalize(text):
    text = unicodedata.normalize("NFD", text.casefold()).replace("đ", "d")
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn")

def macro_f1(y_true, y_pred):
    return float(f1_score(y_true, y_pred, labels=INTENTS, average="macro", zero_division=0))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--train", required=True, type=Path)
    parser.add_argument("--validation", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--allow-synthetic", action="store_true", help="Only for a clearly marked prototype artifact")
    args = parser.parse_args()
    errors, rows = validator.validate([args.train, args.validation])
    if errors:
        parser.error("Dataset validation failed: " + "; ".join(errors))
    train = [row for _, row in rows if row["split"] == "train"]
    validation = [row for _, row in rows if row["split"] == "validation"]
    if any(row["split"] == "test" for _, row in rows):
        parser.error("Test rows must be stored separately and are never accepted by the trainer")
    if any(row["split"] != "train" for _, row in validator.validate([args.train])[1]):
        parser.error("--train must point to a train-only JSONL file")
    if any(row["split"] != "validation" for _, row in validator.validate([args.validation])[1]):
        parser.error("--validation must point to a validation-only JSONL file")
    if not train or not validation: parser.error("Both train and validation rows are required; a test split is never accepted")
    sources = {row["source"] for row in train + validation}
    if len(sources) != 1 or (sources != {"human"} and not args.allow_synthetic):
        parser.error("Human data is required unless --allow-synthetic is explicitly supplied for a prototype")
    if set(INTENTS) - {row["intent"] for row in train}:
        parser.error("Training rows must cover all four intent labels")

    vectorizer = TfidfVectorizer(analyzer="char", ngram_range=(2, 5), strip_accents="unicode", lowercase=True,
                                 sublinear_tf=True, max_features=16000, norm="l2")
    x_train = vectorizer.fit_transform([normalize(row["text"]) for row in train])
    x_val = vectorizer.transform([normalize(row["text"]) for row in validation])
    classifier = LogisticRegression(class_weight="balanced", max_iter=1200, random_state=17, solver="lbfgs")
    y_train, y_val = [row["intent"] for row in train], [row["intent"] for row in validation]
    classifier.fit(x_train, y_train)
    probabilities = classifier.predict_proba(x_val)
    class_index = {label: index for index, label in enumerate(classifier.classes_)}
    threshold_candidates = sorted({0.0, *[round(float(value), 2) for row in probabilities for value in row]})
    best_threshold, best_score = 0.0, -1.0
    for threshold in threshold_candidates:
        predictions = [classifier.classes_[row.argmax()] if row.max() >= threshold else "unknown" for row in probabilities]
        score = macro_f1(y_val, predictions)
        if score > best_score or (score == best_score and threshold < best_threshold): best_threshold, best_score = threshold, score

    vocab = vectorizer.vocabulary_
    ordered = sorted(vocab, key=lambda gram: vocab[gram])
    artifact = {
        "schemaVersion": 1, "status": "trained", "trainingSource": next(iter(sources)),
        "normalizationVersion": "nfd-strip-marks-v1", "ngramRange": [2, 5],
        "trainingRows": len(train), "validationRows": len(validation), "classes": list(classifier.classes_),
        "ngrams": ordered, "idf": vectorizer.idf_.tolist(), "coefficients": classifier.coef_.tolist(),
        "intercepts": classifier.intercept_.tolist(), "confidenceThreshold": best_threshold,
        "validation": {"accuracy": float(accuracy_score(y_val, classifier.predict(x_val))), "macroF1": macro_f1(y_val, classifier.predict(x_val)), "abstentionThresholdMacroF1": best_score},
    }
    canonical = json.dumps(artifact, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    artifact["sha256"] = hashlib.sha256(canonical).hexdigest()
    payload = json.dumps(artifact, ensure_ascii=False, separators=(",", ":")) + "\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(payload, encoding="utf-8")
    print(json.dumps({"output": str(args.output), "source": artifact["trainingSource"], "trainRows": len(train), "validationRows": len(validation),
                      "validationAccuracy": artifact["validation"]["accuracy"], "validationMacroF1": artifact["validation"]["macroF1"],
                      "confidenceThreshold": best_threshold, "artifactBytes": args.output.stat().st_size,
                      "under2MiB": args.output.stat().st_size < 2 * 1024 * 1024,
                      "sha256": artifact["sha256"], "warning": "Validation is not a held-out test result; this script never accepts a test split."}, indent=2))
    return 0

if __name__ == "__main__": sys.exit(main())
