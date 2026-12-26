# Hockey Vision Tracker — which files the extension reads

Keep two folders beside `manifest.json`. Nothing else is needed.

## `lib/` — the three local runtime files (copy them in as they are)

- `ort.webgpu.min.js`
- `ort-wasm-simd-threaded.jsep.mjs`
- `ort-wasm-simd-threaded.jsep.wasm`

## `models/` — the detection model files (`.onnx` only)

- `players.onnx`
- `puck.onnx`
- `rink.onnx`
- `jerseys.onnx`
- `new_dots.onnx` — finds the faceoff dots. Optional: without it, faceoffs are still placed, from the rink layout.

A `.pt` file is a PyTorch training file and cannot be read in the browser. Export `new_dots.pt` to `new_dots.onnx` (Ultralytics export), then copy the `.onnx` into `models/`.

All five `.onnx` files sit in the same folder, next to `manifest.json`, with the exact names above.
