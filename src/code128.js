// Code 128 subset B encoder (printable ASCII 32-126), rendered as inline SVG.
// No dependency: the width table below is the standard Code 128 pattern set
// (values 0-106, each 6 module widths summing to 11; stop is 7 widths / 13).
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
  '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
  '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
  '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** Symbol values for a Code 128-B payload: [start, ...data, checksum, stop]. */
export function code128Values(value) {
  const text = String(value ?? '');
  if (!text) throw new Error('kode barcode kosong');
  const data = [...text].map(char => {
    const code = char.codePointAt(0);
    if (code < 32 || code > 126) throw new Error(`karakter tidak didukung barcode: ${char}`);
    return code - 32;
  });
  const checksum = (START_B + data.reduce((sum, v, i) => sum + v * (i + 1), 0)) % 103;
  return [START_B, ...data, checksum, STOP];
}

/** Bar runs [{x, width}] in modules, including 10-module quiet zones. */
export function code128Bars(value) {
  const bars = [];
  let x = 10; // quiet zone
  for (const symbol of code128Values(value)) {
    [...PATTERNS[symbol]].forEach((digit, i) => {
      const width = Number(digit);
      if (i % 2 === 0) bars.push({ x, width });
      x += width;
    });
  }
  return { bars, modules: x + 10 };
}

/** Inline SVG barcode. Caller renders the human-readable code separately. */
export function code128Svg(value, { height = 48, label = '' } = {}) {
  const { bars, modules } = code128Bars(value);
  const rects = bars.map(bar => `<rect x="${bar.x}" y="0" width="${bar.width}" height="${height}"/>`).join('');
  const safeLabel = String(label).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const aria = label ? ` role="img" aria-label="${safeLabel}"` : ' aria-hidden="true"';
  return `<svg class="barcode" viewBox="0 0 ${modules} ${height}" preserveAspectRatio="none"${aria}><rect width="${modules}" height="${height}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}
