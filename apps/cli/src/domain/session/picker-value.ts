/**
 * Decode a picker result value into an episode/season number. Reserved tokens
 * (switch-season), empty strings, and non-numeric payloads are not episodes —
 * they cancel instead of becoming NaN or episode 1 downstream.
 */
export function parsePickerValue(value: string | null | undefined): number | null {
  if (!value || !/^-?\d+$/.test(value.trim())) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}
