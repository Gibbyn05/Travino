import { useLocalSearchParams } from 'expo-router';
import { InviteLanding } from '@/src/invite-landing';

export default function InviteRoute() {
  const { token } = useLocalSearchParams<{ token?: string | string[] }>();
  return <InviteLanding token={token}/>;
}
