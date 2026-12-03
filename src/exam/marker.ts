/**
 * Corner marker: a bullseye drawn identically in the PDF (vector) and in the
 * PNG asset used by CropOnMarkers template matching.
 */
export const MARKER_PATTERN = {
  outer: 1.0,
  ring: 0.72,
  center: 0.42,
};

export async function createMarkerBlob(size = 256): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const r = (size / 2) * 0.98;
  const disk = (radius: number, color: string) => {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  disk(r * MARKER_PATTERN.outer, "#000000");
  disk(r * MARKER_PATTERN.ring, "#ffffff");
  disk(r * MARKER_PATTERN.center, "#000000");

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode marker PNG"));
    }, "image/png");
  });
}
