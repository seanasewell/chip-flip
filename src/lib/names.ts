// Display names other players can see. The server refuses names with common
// slurs or profanity; this mirrors that check so the app can say so first.
const BLOCKED = /(fuck|shit|cunt|bitch|nigg|fagg|retard|whore|slut|pussy|penis|vagina|porn|hitler|kkk|twat|wank|asshole|motherf|jizz|dildo|kike|tranny|cumslut)/;
const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

export function nameIsClean(name: string): boolean {
  const s = [...name.toLowerCase()]
    .map((c) => LOOKALIKES[c] ?? c)
    .join('')
    .replace(/[^a-z]/g, '');
  return !BLOCKED.test(s);
}

export const NAME_NOT_ALLOWED = 'That name isn’t allowed. Please pick a different one.';
