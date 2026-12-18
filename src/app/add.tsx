// chipflip://add?code=ABC123 — opened from a shared friend link.
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { friendLink } from '@/lib/friendLink';

export default function AddFriendLink() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  useEffect(() => {
    friendLink.receive(code);
  }, [code]);
  return <Redirect href="/" />;
}
