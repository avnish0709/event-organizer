"""Lazy, process-cached TorchVision detector with real COCO predictions."""

from __future__ import annotations

from functools import lru_cache
from threading import Lock
from typing import Any

MODEL_NAME = "torchvision-ssdlite320-mobilenet-v3-large-coco"
MODEL_VERSION = "torchvision-0.25.0/COCO_V1"
SUPPORTED_CLASSES = frozenset({"person", "chair", "bench", "couch", "potted plant", "dining table", "tv"})
MIN_CONFIDENCE = 0.25


class TorchVisionObjectDetector:
    """CPU-first SSDLite. CUDA is used automatically when a CUDA wheel/GPU exists."""

    def __init__(self) -> None:
        import torch
        from torchvision.models.detection import SSDLite320_MobileNet_V3_Large_Weights, ssdlite320_mobilenet_v3_large

        from app.core.config import get_settings

        self.torch = torch
        torch.hub.set_dir(get_settings().model_cache_dir)
        self.weights = SSDLite320_MobileNet_V3_Large_Weights.COCO_V1
        self.model = ssdlite320_mobilenet_v3_large(weights=self.weights, progress=False).eval()
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model.to(self.device)
        self.categories = self.weights.meta["categories"]
        self.transforms = self.weights.transforms()

    def predict(self, image: Any) -> list[dict[str, Any]]:
        tensor = self.transforms(image).to(self.device)
        with self.torch.inference_mode():
            output = self.model([tensor])[0]
        results: list[dict[str, Any]] = []
        for label, score, box in zip(output["labels"].tolist(), output["scores"].tolist(), output["boxes"].tolist()):
            class_name = str(self.categories[label])
            if class_name not in SUPPORTED_CLASSES or score < MIN_CONFIDENCE:
                continue
            results.append({"className": class_name, "confidence": float(score), "boundingBox": [float(part) for part in box]})
        return results


_model_lock = Lock()


@lru_cache(maxsize=1)
def get_detector() -> TorchVisionObjectDetector:
    """Load pretrained weights at first use, then reuse the same model in-process."""
    with _model_lock:
        return TorchVisionObjectDetector()
