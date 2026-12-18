"""Fine-tune a token-classification NER model and export it to ONNX.

This script is spawned by the NestJS API (`FinetuneService`) for every
fine-tuning job. It expects a JSONL dataset where each line is:

    {"text": "Rahul Sharma lives in Mumbai",
     "entities": [{"entityType": "PERSON", "start": 0, "end": 12},
                  {"entityType": "LOCATION", "start": 22, "end": 28}]}

Progress is reported on stdout as ``PROGRESS <0-100>`` lines, which the API
turns into the job progress bar.

Typical run (inside the sidecar image):
    python finetune.py --dataset dataset.jsonl --base-model dslim/bert-base-NER \
        --output-dir /models/local-ft/my-ner --epochs 3 --batch-size 8 \
        --learning-rate 5e-5 --max-length 128
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Fine-tune a NER model")
    parser.add_argument("--dataset", required=True)
    parser.add_argument("--base-model", required=True)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=5e-5)
    parser.add_argument("--max-length", type=int, default=128)
    parser.add_argument("--test-size", type=float, default=0.1)
    parser.add_argument("--gradient-accumulation", type=int, default=1)
    parser.add_argument("--warmup-ratio", type=float, default=0.06)
    parser.add_argument("--fp16", action="store_true")
    parser.add_argument("--use-lora", action="store_true")
    parser.add_argument("--early-stopping-patience", type=int, default=2)
    return parser.parse_args()


def load_dataset(path: str) -> list[dict]:
    rows: list[dict] = []
    with open(path, encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            if not isinstance(row.get("text"), str) or not isinstance(row.get("entities"), list):
                raise ValueError(f"line {line_number}: expected text and entities")
            rows.append(row)
    if not rows:
        raise ValueError("dataset is empty")
    return rows


WORD_RE = re.compile(r"\S+")


def words_with_offsets(text: str) -> list[tuple[int, int]]:
    return [(match.start(), match.end()) for match in WORD_RE.finditer(text)]


def entity_type_at(entities: list[dict], position: int) -> str | None:
    for entity in entities:
        if entity["start"] <= position < entity["end"]:
            return str(entity["entityType"])
    return None


def build_label_maps(rows: list[dict]) -> tuple[dict[str, int], dict[int, str]]:
    types = sorted({str(entity["entityType"]) for row in rows for entity in row["entities"]})
    labels = ["O"]
    for entity_type in types:
        labels.extend([f"B-{entity_type}", f"I-{entity_type}"])
    label2id = {label: index for index, label in enumerate(labels)}
    return label2id, {index: label for label, index in label2id.items()}


def main() -> int:
    args = parse_args()

    try:
        import numpy as np
        import torch
        from transformers import (
            AutoModelForTokenClassification,
            AutoTokenizer,
            DataCollatorForTokenClassification,
            EarlyStoppingCallback,
            Trainer,
            TrainerCallback,
            TrainingArguments,
        )
    except ImportError as exc:  # pragma: no cover - depends on the environment
        print(f"ERROR missing training dependency: {exc}", flush=True)
        print(
            "Install them with: pip install -r requirements-finetune.txt",
            flush=True,
        )
        return 2

    rows = load_dataset(args.dataset)
    label2id, id2label = build_label_maps(rows)

    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    model = AutoModelForTokenClassification.from_pretrained(
        args.base_model,
        num_labels=len(label2id),
        id2label=id2label,
        label2id=label2id,
        ignore_mismatched_sizes=True,
    )

    features: list[dict] = []
    for row in rows:
        text: str = row["text"]
        entities: list[dict] = row["entities"]
        words = [text[start:end] for start, end in words_with_offsets(text)]
        offsets = words_with_offsets(text)

        word_labels: list[str] = []
        previous_type: str | None = None
        for start, _end in offsets:
            entity_type = entity_type_at(entities, start)
            if entity_type is None:
                word_labels.append("O")
                previous_type = None
            else:
                prefix = "B" if entity_type != previous_type else "I"
                word_labels.append(f"{prefix}-{entity_type}")
                previous_type = entity_type

        encoded = tokenizer(
            words,
            is_split_into_words=True,
            truncation=True,
            max_length=args.max_length,
        )
        word_ids = encoded.word_ids()
        labels: list[int] = []
        previous_word = None
        for word_id in word_ids:
            if word_id is None:
                labels.append(-100)
            elif word_id != previous_word:
                labels.append(label2id[word_labels[word_id]])
            else:
                # Continuation sub-token: ignored by the loss (HF recipe).
                labels.append(-100)
            previous_word = word_id
        features.append({**encoded, "labels": labels})

    split = max(1, int(len(features) * args.test_size)) if len(features) > 2 else 0
    train_features = features[split:]
    eval_features = features[:split]

    def compute_metrics(eval_prediction) -> dict[str, float]:
        """seqeval precision/recall/F1/accuracy (skipped if seqeval is absent)."""
        try:
            from seqeval.metrics import (
                accuracy_score,
                f1_score,
                precision_score,
                recall_score,
            )
        except ImportError:
            return {}
        predictions, labels = eval_prediction
        predictions = np.argmax(predictions, axis=2)
        true_predictions = [
            [id2label[p] for (p, label) in zip(prediction, reference) if label != -100]
            for prediction, reference in zip(predictions, labels)
        ]
        true_labels = [
            [id2label[label] for (p, label) in zip(prediction, reference) if label != -100]
            for prediction, reference in zip(predictions, labels)
        ]
        return {
            "precision": precision_score(true_labels, true_predictions),
            "recall": recall_score(true_labels, true_predictions),
            "f1": f1_score(true_labels, true_predictions),
            "accuracy": accuracy_score(true_labels, true_predictions),
        }

    class ProgressCallback(TrainerCallback):
        def on_log(self, _args, state, _control, logs=None, **_kwargs) -> None:
            if state.max_steps:
                percent = min(99.0, 100.0 * state.global_step / state.max_steps)
                print(f"PROGRESS {percent:.0f}", flush=True)

    def make_dataset(items: list[dict]):
        class _Dataset(torch.utils.data.Dataset):
            def __len__(self) -> int:
                return len(items)

            def __getitem__(self, index: int) -> dict:
                return {key: torch.tensor(value) for key, value in items[index].items()}

        return _Dataset()

    if args.use_lora:
        try:
            from peft import LoraConfig, TaskType, get_peft_model

            model = get_peft_model(
                model,
                LoraConfig(
                    task_type=TaskType.TOKEN_CLS,
                    r=8,
                    lora_alpha=16,
                    lora_dropout=0.1,
                    target_modules=["query", "value"],
                ),
            )
            model.print_trainable_parameters()
        except ImportError:
            print("WARN peft is not installed; training all parameters", flush=True)

    use_cuda = torch.cuda.is_available()
    has_eval = bool(eval_features)
    training_args = TrainingArguments(
        output_dir=os.path.join(args.output_dir, "_trainer"),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,
        per_device_eval_batch_size=args.batch_size,
        gradient_accumulation_steps=max(1, args.gradient_accumulation),
        learning_rate=args.learning_rate,
        weight_decay=0.01,
        warmup_ratio=args.warmup_ratio,
        logging_steps=1,
        save_strategy="epoch" if has_eval else "no",
        eval_strategy="epoch" if has_eval else "no",
        load_best_model_at_end=has_eval,
        metric_for_best_model="f1" if has_eval else None,
        greater_is_better=True if has_eval else None,
        save_total_limit=1,
        fp16=args.fp16 and use_cuda,
        report_to=[],
        remove_unused_columns=False,
        use_cpu=not use_cuda,
    )

    callbacks = [ProgressCallback()]
    if has_eval and args.early_stopping_patience > 0:
        callbacks.append(EarlyStoppingCallback(early_stopping_patience=args.early_stopping_patience))

    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=make_dataset(train_features),
        eval_dataset=make_dataset(eval_features) if eval_features else None,
        data_collator=DataCollatorForTokenClassification(tokenizer),
        compute_metrics=compute_metrics if has_eval else None,
        callbacks=callbacks,
    )

    print("PROGRESS 1", flush=True)
    trainer.train()

    if args.use_lora:
        try:
            model = trainer.model.merge_and_unload()
            trainer.model = model
        except Exception as exc:  # pragma: no cover - optional dependency
            print(f"WARN could not merge LoRA adapters: {exc}", flush=True)

    os.makedirs(args.output_dir, exist_ok=True)
    trainer.save_model(args.output_dir)
    tokenizer.save_pretrained(args.output_dir)
    with open(os.path.join(args.output_dir, "labels.json"), "w", encoding="utf-8") as handle:
        json.dump(id2label, handle, ensure_ascii=False, indent=2)
    print("PROGRESS 100", flush=True)
    print(f"MODEL SAVED {args.output_dir}", flush=True)

    # Optional ONNX export (needed by the in-process Transformers.js backend).
    try:
        from optimum.exporters.onnx import main_export

        onnx_dir = os.path.join(args.output_dir, "onnx")
        main_export(
            model_name_or_path=args.output_dir,
            output=onnx_dir,
            task="token-classification",
        )
        print(f"ONNX EXPORTED {onnx_dir}", flush=True)
    except Exception as exc:  # pragma: no cover - optional dependency
        print(f"WARN ONNX export skipped: {exc}", flush=True)

    return 0


if __name__ == "__main__":
    sys.exit(main())
