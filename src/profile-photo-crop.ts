export type ProfilePhotoCropInput = {
  sourceWidth: number;
  sourceHeight: number;
  cropSize: number;
  baseScale: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
};

export type ProfilePhotoCropRect = {
  originX: number;
  originY: number;
  width: number;
  height: number;
};

/** Returns an integer square crop that is always inside the source bitmap. */
export function profilePhotoCropRect(input: ProfilePhotoCropInput): ProfilePhotoCropRect {
  const sourceWidth = Math.max(1, Math.floor(Number(input.sourceWidth) || 0));
  const sourceHeight = Math.max(1, Math.floor(Number(input.sourceHeight) || 0));
  const shortestSide = Math.min(sourceWidth, sourceHeight);
  const scale = Math.max(Number.EPSILON, Number(input.baseScale) * Number(input.zoom));
  const requestedSize = Number(input.cropSize) / scale;
  const cropSize = Math.max(1, Math.min(shortestSide, Math.round(requestedSize)));
  const maxOriginX = Math.max(0, sourceWidth - cropSize);
  const maxOriginY = Math.max(0, sourceHeight - cropSize);
  const requestedOriginX = (sourceWidth - cropSize) / 2 - Number(input.offsetX || 0) / scale;
  const requestedOriginY = (sourceHeight - cropSize) / 2 - Number(input.offsetY || 0) / scale;
  const originX = Math.max(0, Math.min(maxOriginX, Math.round(requestedOriginX)));
  const originY = Math.max(0, Math.min(maxOriginY, Math.round(requestedOriginY)));

  return { originX, originY, width: cropSize, height: cropSize };
}
