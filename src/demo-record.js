export const INSTALL_DEMO = { title: 'Contoh Buku Demo', author: 'Tim Perpustakaan', kind: 'demo' };

// Older installers stored the same placeholder as a regular book.
export const isDemoRecord = ({ kind, title, author }) => kind === INSTALL_DEMO.kind ||
  (kind === 'book' && title === INSTALL_DEMO.title && author === INSTALL_DEMO.author);
