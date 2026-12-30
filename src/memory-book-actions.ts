export function memoryRemovalPrompt(readOnly: boolean) {
  return readOnly ? null : 'Remove this photo?';
}

export function canRemoveMemory(readOnly: boolean, layoutEditing: boolean) {
  return !readOnly && layoutEditing;
}

export function viewerStepIndex(current: number, total: number, direction: -1 | 1) {
  const next = current + direction;
  return next >= 0 && next < total ? next : null;
}
