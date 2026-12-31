import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { EmptyMoment } from '@/src/ui';
import { colors } from '@/src/theme';
import { memoryBookIsPublic, Trip, useTravel } from '@/src/store';
import { MemoryJournal } from '@/src/memory-journal';
import { canAddMemoryPhoto } from '@/src/lib/entitlements';

const normalise = (value: string) => value.trim().toLocaleLowerCase('en-US');

export default function CountryMemoryBook() {
  const params = useLocalSearchParams<{ country: string; tripId?: string }>();
  const { trips, setMemoryCaption, setMemoryLayout, removeMemory, addPhoto, memoryBooksPublicByDefault, setTripMemoryBookVisibility, isPlus } = useTravel();
  const country = Array.isArray(params.country) ? params.country[0] : params.country;
  const tripId = Array.isArray(params.tripId) ? params.tripId[0] : params.tripId;
  // Keep the existing country URL working for old links. New shelf entries
  // provide a trip id, so every trip has its own journal.
  const trip = tripId ? trips.find((item) => item.id === tripId) : trips.find((item) => normalise(item.country) === normalise(country || ''));
  const journalIndex = trip ? Math.max(trips.filter((item) => Boolean(item.city.trim() || item.country.trim())).findIndex((item) => item.id === trip.id), 0) : 0;
  const toggleVisibility = (selected: Trip) => setTripMemoryBookVisibility(selected.id, memoryBookIsPublic(selected, memoryBooksPublicByDefault) ? 'private' : 'public');

  if (!trip) return <View style={s.page}><EmptyMoment style={s.empty} title="This journal is waiting for its trip" copy="Return to the shelf and choose another travel journal." actionTitle="Back to journals" icon="arrow-back" onPress={() => router.replace('/memory-book' as never)}/></View>;
  const requestPhoto = async (page?: number) => {
    if (!canAddMemoryPhoto(trip.memories.length, 1, isPlus)) {
      router.push({ pathname: '/premium', params: { after: 'tabs', reason: 'photo-limit' } } as never);
      return;
    }
    const result = await addPhoto(trip.id, page);
    if (result === 'limit') router.push({ pathname: '/premium', params: { after: 'tabs', reason: 'photo-limit' } } as never);
  };
  return <MemoryJournal trip={trip} coverIndex={journalIndex} isPlus={isPlus} isPublic={memoryBookIsPublic(trip, memoryBooksPublicByDefault)} onAddMemory={requestPhoto} onSaveCaption={(memoryId, caption) => setMemoryCaption(trip.id, memoryId, caption)} onSaveLayout={(memoryId, layout) => setMemoryLayout(trip.id, memoryId, layout)} onRemoveMemory={(memoryId) => removeMemory(trip.id, memoryId)} onChangeVisibility={() => toggleVisibility(trip)}/>;
}

const s = StyleSheet.create({ page: { flex: 1, justifyContent: 'center', padding: 22, backgroundColor: colors.background }, empty: { backgroundColor: '#F7F0E4', borderColor: '#E9DDCF' } });
