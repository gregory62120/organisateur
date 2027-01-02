/** « Aujourd’hui, 09:02 », « Hier, 18:31 », « 30 décembre, 17:20 » ; vide si la date est invalide. */
export function formatMoment(value: unknown, now = new Date()): string {
  const date = new Date(String(value ?? ''));
  if (isNaN(date.getTime())) {
    return '';
  }
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) {
    return `Aujourd’hui, ${time}`;
  }
  if (date.toDateString() === yesterday.toDateString()) {
    return `Hier, ${time}`;
  }
  const day = date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return `${day}, ${time}`;
}
