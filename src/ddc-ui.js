const ddcClasses = ['Umum', 'Filsafat', 'Agama', 'Sosial', 'Bahasa', 'Sains', 'Teknologi', 'Seni', 'Sastra', 'Sejarah'];
const ddcCode = value => /^(\d{3})(?:\.(\d)\d*)?$/.exec(value?.trim() ?? '');
export const isDdcClass = value => /^\d$/.test(value);
export const ddcClassOf = value => ddcCode(value)?.[1][0];
export const ddcClassLabel = digit => `${ddcClasses[digit]} (${digit}00)`;

export function shortDdc(value) {
  const code = ddcCode(value);
  if (!code) return value;
  const [, whole, decimal] = code;
  // Keep the DDC prefix, including leading zeros, rather than rounding the code.
  return decimal === undefined ? whole : `${whole}.${decimal}`;
}
