import { useState } from 'react';
import { DateField, Field, Sheet } from './forms';
import { Trip, useTravel } from './store';
import { isoTripDate, validTripDates } from './trip-planning';
import { PrimaryButton } from './ui';

export function TripDatesSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const { updateTrip } = useTravel();
  const [start, setStart] = useState(isoTripDate(trip.startDate));
  const [end, setEnd] = useState(isoTripDate(trip.endDate));
  const [startTime, setStartTime] = useState(trip.startTime ?? '09:00');
  const validStartTime = /^([01]?\d|2[0-3]):[0-5]\d$/.test(startTime.trim());
  const save = () => {
    if (!validTripDates(start, end) || !validStartTime) return;
    updateTrip(trip.id, { startDate: start, endDate: end, startTime: startTime.trim() });
    onClose();
  };
  return <Sheet visible title="Trip dates" onClose={onClose}>
    <DateField value={start} onChangeText={(value) => { setStart(value); if (end && end < value) setEnd(''); }} placeholder="Choose date" label="Departure"/>
    <Field value={startTime} onChangeText={setStartTime} placeholder="Departure time (HH:MM)"/>
    <DateField value={end} onChangeText={setEnd} placeholder="Choose date" label="Return" minDate={start} allowSameDay/>
    <PrimaryButton title="Save dates" icon="checkmark" disabled={!validTripDates(start, end) || !validStartTime} onPress={save}/>
  </Sheet>;
}
