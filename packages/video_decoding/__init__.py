"""Streaming video decoding primitives for SmartStore AI."""

from .core import (
    DecodingError,
    RawVideoDecoder,
    analyze_frame_timing,
    encoded_to_region,
    extract_stereo_regions,
    make_frame_record,
    region_to_encoded,
    run_decoding_contract,
    validate_contract,
    validate_crop_rectangle,
)

__all__ = [
    "DecodingError",
    "RawVideoDecoder",
    "analyze_frame_timing",
    "encoded_to_region",
    "extract_stereo_regions",
    "make_frame_record",
    "region_to_encoded",
    "run_decoding_contract",
    "validate_contract",
    "validate_crop_rectangle",
]
