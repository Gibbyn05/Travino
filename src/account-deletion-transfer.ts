export type TransferMember = {
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  status: 'active' | 'removed';
};

export type TransferTrip = {
  tripId: string;
  title: string;
  ownerId: string;
  members: TransferMember[];
};

export type TransferSelection = { tripId: string; recipientId: string };

export function eligibleTransferMembers(trip: TransferTrip, userId: string) {
  return trip.members.filter((member) => member.status === 'active' && member.userId !== userId && member.role === 'member');
}

export function validateTransferSelections(trips: TransferTrip[], userId: string, selections: TransferSelection[]) {
  const byTrip = new Map(selections.map((selection) => [selection.tripId, selection.recipientId]));
  const errors: Array<{ tripId: string; code: 'missing_recipient' | 'invalid_recipient' | 'not_owner' | 'duplicate_selection'; message: string }> = [];
  if (selections.length !== byTrip.size) {
    errors.push({ tripId: '', code: 'duplicate_selection', message: 'Each owned trip must have one recipient.' });
  }
  for (const trip of trips) {
    if (trip.ownerId !== userId) {
      errors.push({ tripId: trip.tripId, code: 'not_owner', message: 'The current user no longer owns this trip.' });
      continue;
    }
    const recipientId = byTrip.get(trip.tripId);
    if (!recipientId) {
      errors.push({ tripId: trip.tripId, code: 'missing_recipient', message: 'Choose an active member to take over this trip.' });
      continue;
    }
    if (!eligibleTransferMembers(trip, userId).some((member) => member.userId === recipientId)) {
      errors.push({ tripId: trip.tripId, code: 'invalid_recipient', message: 'The selected recipient is no longer an active member of this trip.' });
    }
  }
  for (const selection of selections) {
    if (!trips.some((trip) => trip.tripId === selection.tripId)) {
      errors.push({ tripId: selection.tripId, code: 'invalid_recipient', message: 'The selected trip is not owned by this account.' });
    }
  }
  return errors;
}

export function buildTransferPreview(trips: TransferTrip[], userId: string, selections: TransferSelection[] = []) {
  const errors = validateTransferSelections(trips, userId, selections);
  return {
    trips: trips.map((trip) => ({
      tripId: trip.tripId,
      title: trip.title,
      eligibleMembers: eligibleTransferMembers(trip, userId),
      selectedRecipientId: selections.find((selection) => selection.tripId === trip.tripId)?.recipientId ?? null,
    })),
    errors,
    canContinue: errors.length === 0 && trips.every((trip) => eligibleTransferMembers(trip, userId).length > 0),
  };
}

export function remainingTransferSelections(selections: TransferSelection[], completedTripIds: string[]) {
  const completed = new Set(completedTripIds);
  return selections.filter((selection) => !completed.has(selection.tripId));
}

