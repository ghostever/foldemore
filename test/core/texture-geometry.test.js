import test from 'node:test';
import assert from 'node:assert/strict';
import {
  imagePixelToFace,
  facePointToImagePixel,
  imageUVToFace,
  facePointToImageUV,
  solveTexturePins,
  fitTextureTransform,
  mirrorX,
} from '../../src/core/texture.js';

test('image pixel and face coordinates round-trip with rotation/scale', () => {
  const t = { cx: 10, cy: -4, scale: 0.5, angle: 0.3 };
  const face = imagePixelToFace(t, 20, -10);
  const pixel = facePointToImagePixel(t, face[0], face[1]);
  assert.ok(Math.abs(pixel[0] - 20) < 1e-9);
  assert.ok(Math.abs(pixel[1] + 10) < 1e-9);
});

test('image uv maps to face and back', () => {
  const face = {
    imageWidth: 200,
    imageHeight: 100,
    transform: { cx: 50, cy: 20, scale: 0.25, angle: 0 },
  };
  const p = imageUVToFace(face, 0.75, 0.2);
  const uv = facePointToImageUV(face, p[0], p[1]);
  assert.ok(Math.abs(uv[0] - 0.75) < 1e-9);
  assert.ok(Math.abs(uv[1] - 0.2) < 1e-9);
});

test('two pins solve exact similarity with rotation/scale', () => {
  const face = {
    imageWidth: 100,
    imageHeight: 50,
    transform: { cx: 0, cy: 0, scale: 1, angle: 0 },
    pins: [
      { image: [0.2, 0.3], target: [10, 20] },
      { image: [0.8, 0.7], target: [80, 30] },
    ],
  };
  const solved = solveTexturePins(face);
  assert.equal(solved.ok, true);
  const t = solved.transform;
  for (const pin of face.pins) {
    const p = imageUVToFace({ ...face, transform: t }, pin.image[0], pin.image[1]);
    assert.ok(Math.hypot(p[0] - pin.target[0], p[1] - pin.target[1]) < 1e-9);
  }
});

test('pins too close and missing pins are rejected', () => {
  assert.equal(solveTexturePins({ imageWidth: 10, imageHeight: 10, pins: [] }).ok, false);
  assert.equal(
    solveTexturePins({
      imageWidth: 10,
      imageHeight: 10,
      pins: [
        { image: [0.5, 0.5], target: [1, 1] },
        { image: [0.5, 0.5], target: [2, 2] },
      ],
    }).ok,
    false,
  );
});

test('fit transform centers and mirrors B around content axis', () => {
  const t = fitTextureTransform(100, 50, { minX: -50, maxX: 150, minY: 0, maxY: 100 });
  assert.equal(t.cx, 50);
  assert.equal(t.cy, 50);
  assert.ok(t.scale > 0);
  assert.equal(mirrorX(10, 50), 90);
});

test('horizontal/vertical flips round-trip and pin solve keeps anchors', () => {
  const t = { cx: 4, cy: -2, scale: 0.5, angle: 0.2, flipX: true, flipY: true };
  const pixel = [23, -11];
  const face = imagePixelToFace(t, pixel[0], pixel[1]);
  const back = facePointToImagePixel(t, face[0], face[1]);
  assert.ok(Math.abs(back[0] - pixel[0]) < 1e-9);
  assert.ok(Math.abs(back[1] - pixel[1]) < 1e-9);
  const faceData = {
    imageWidth: 100,
    imageHeight: 80,
    transform: { cx: 0, cy: 0, scale: 1, angle: 0, flipX: true, flipY: false },
    pins: [
      { image: [0.1, 0.2], target: [-10, 30] },
      { image: [0.9, 0.7], target: [40, -10] },
    ],
  };
  const solved = solveTexturePins(faceData);
  assert.equal(solved.ok, true);
  const withTransform = { ...faceData, transform: solved.transform };
  for (const pin of faceData.pins) {
    const p = imageUVToFace(withTransform, pin.image[0], pin.image[1]);
    assert.ok(Math.hypot(p[0] - pin.target[0], p[1] - pin.target[1]) < 1e-9);
  }
});
