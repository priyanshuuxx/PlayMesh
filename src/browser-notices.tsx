import { useEffect, useRef } from 'react';
import { api, type Data } from './shared';
export function BrowserNotices({ me }: { me: Data | null }) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    last.current = null;
    if (
      !me?.profile.desktopAlerts ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    )
      return;
    let live = true,
      running = false;
    const poll = async () => {
      if (running) return;
      running = true;
      try {
        const records: Data[] = await api('/notifications');
        if (!live || !records.length) return;
        const newest = records[0].id,
          previous = last.current;
        last.current = newest;
        if (!previous || previous === newest) return;
        const now = new Date(),
          time =
            String(now.getHours()).padStart(2, '0') +
            ':' +
            String(now.getMinutes()).padStart(2, '0'),
          { quietFrom, quietUntil } = me.profile;
        if (
          quietFrom &&
          quietUntil &&
          (quietFrom < quietUntil
            ? time >= quietFrom && time < quietUntil
            : quietFrom > quietUntil && (time >= quietFrom || time < quietUntil))
        )
          return;
        const index = records.findIndex((r) => r.id === previous);
        const unread = records.slice(0, index < 0 ? 1 : index).filter((r) => !r.seen);
        if (unread.length) {
          const note = new Notification('PlayMesh', {
            body: unread.length === 1 ? unread[0].body : unread.length + ' new notifications',
            tag: 'playmesh-notices',
          });
          note.onclick = () => {
            window.focus();
            window.location.assign('/notifications');
          };
        }
      } catch {
        /* The in-app notification centre remains available. */
      } finally {
        running = false;
      }
    };
    void poll();
    const timer = setInterval(poll, 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [me?.id, me?.profile.desktopAlerts, me?.profile.quietFrom, me?.profile.quietUntil]);
  return null;
}
