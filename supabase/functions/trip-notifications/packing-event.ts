export function packingAssignmentDedupeKey(itemId: string, recipientId: string, assignmentVersion: number) {
  return `packing:${itemId}:${recipientId}:${assignmentVersion}`;
}
