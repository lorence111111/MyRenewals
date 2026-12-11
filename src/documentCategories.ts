export const PROMINENT_CATEGORIES = [
  { name: 'Travel', icon: '✈️', background: '#e9eff7' },
  { name: 'Vehicle', icon: '🚗', background: '#e8f2ed' },
  { name: 'Insurance', icon: '🛡️', background: '#f1ecf8' },
] as const;

type InternalType = { name: string; icon: string; background: string; keywords: string[] };

/** Internal document-type vocabulary used to choose icons without asking users
 * to select a second category. Add aliases here as real user terminology emerges. */
export const INTERNAL_DOCUMENT_TYPES: InternalType[] = [
  { name: 'API Key', icon: '🔑', background: '#f1ecf8', keywords: ['api key', 'api token'] },
  { name: 'Passport', icon: '📕', background: '#f7e9ed', keywords: ['passport'] },
  { name: 'Visa', icon: '🛂', background: '#e9eff7', keywords: ['visa'] },
  { name: 'License', icon: '🪪', background: '#e9eff7', keywords: ['license', 'licence'] },
  { name: 'Card', icon: '💳', background: '#f4eddf', keywords: ['card', 'credit card', 'debit card'] },
  { name: 'Certificate', icon: '📜', background: '#f4eddf', keywords: ['certificate', 'certification'] },
  { name: 'Permit', icon: '🎫', background: '#e8f2ed', keywords: ['permit'] },
  { name: 'Agreement', icon: '📃', background: '#eef1ec', keywords: ['agreement'] },
  { name: 'Contract', icon: '📝', background: '#eef1ec', keywords: ['contract'] },
  { name: 'Lease', icon: '🏠', background: '#e8f2ed', keywords: ['lease', 'rental'] },
  { name: 'Warranty', icon: '🧾', background: '#f4eddf', keywords: ['warranty'] },
  { name: 'Guarantee', icon: '🛡️', background: '#f1ecf8', keywords: ['guaranty', 'guarantee', 'bank guarantee'] },
  { name: 'Clearance', icon: '✅', background: '#e8f2ed', keywords: ['clearance'] },
  { name: 'Regulatory', icon: '⚖️', background: '#eef1ec', keywords: ['regulatory', 'compliance'] },
  { name: 'Domain', icon: '🌐', background: '#e9eff7', keywords: ['domain'] },
  { name: 'Digital', icon: '🔐', background: '#f1ecf8', keywords: ['digital', 'security certificate'] },
  { name: 'Insurance', icon: '🛡️', background: '#f1ecf8', keywords: ['insurance', 'policy'] },
  { name: 'Vehicle Registration', icon: '🚘', background: '#e8f2ed', keywords: ['vehicle registration', 'registration certificate', 'registration', 'rc book', 'rc'] },
  { name: 'Pollution Certificate', icon: '🌿', background: '#e8f2ed', keywords: ['pollution certificate', 'pollution under control', 'pollution', 'puc'] },
  { name: 'Other document', icon: '📄', background: '#eef1ec', keywords: [] },
];

export function matchInternalDocumentType(value: string) {
  const normalized = value.trim().toLocaleLowerCase();
  if (!normalized) return null;
  const matches = INTERNAL_DOCUMENT_TYPES.flatMap((type) =>
    type.keywords
      .filter((keyword) => normalized.includes(keyword))
      .map((keyword) => ({ type, keyword })),
  ).sort((a, b) => b.keyword.length - a.keyword.length);
  return matches[0]?.type ?? null;
}

export function normalizeUserCategory(value: string) {
  const clean = value.trim();
  if (!clean) return '';
  const internal = INTERNAL_DOCUMENT_TYPES.find((type) => type.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
  return internal?.name ?? clean;
}

export function categoryAppearance(category: string) {
  const prominent = PROMINENT_CATEGORIES.find((item) => item.name.toLocaleLowerCase() === category.trim().toLocaleLowerCase());
  if (prominent) return prominent;
  return matchInternalDocumentType(category) ?? { icon: '📁', background: '#eef1ec' };
}

export function documentAppearance(title: string, category: string) {
  return matchInternalDocumentType(title) ?? categoryAppearance(category);
}
