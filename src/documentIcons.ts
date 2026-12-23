export type RenewalIconName =
  | 'passport' | 'id' | 'medical' | 'pet' | 'pass' | 'membership' | 'card' | 'registration'
  | 'pollution' | 'shield' | 'money' | 'home' | 'contract' | 'industry' | 'regulatory'
  | 'certificate' | 'globe' | 'lock' | 'key' | 'vehicle' | 'bike' | 'truck' | 'document';

type DocumentIconType = { icon: RenewalIconName; keywords: string[] };

/** Material Design Icons assignments; specific document names win over broad matches. */
const DOCUMENT_ICON_TYPES: DocumentIconType[] = [
  { icon: 'passport', keywords: ['passport', 'visa', 'residence permit', 'travel document', 'international driving permit', 'work permit'] },
  { icon: 'id', keywords: ['driving license', 'driving licence', ' dl ', 'idp', 'professional license', 'professional certification', 'student id', 'employee id', 'senior citizen card', 'disability certificate', 'udid', 'caste certificate', 'identity card', 'id card', 'license', 'licence'] },
  { icon: 'medical', keywords: ['medical fitness certificate', 'health card', 'medical card', 'vaccination', 'prescription', 'first aid', 'cpr', 'health', 'medical', 'disability'] },
  { icon: 'pet', keywords: ['pet license', 'pet licence', 'pet vaccination', 'pet'] },
  { icon: 'pass', keywords: ['train concession pass', 'transit season pass', 'fastag yearly pass', 'concession pass', 'visitor pass', 'entry pass', 'bus pass', 'metro pass', 'season pass', 'pass'] },
  { icon: 'membership', keywords: ['professional membership renewal', 'gym membership', 'club card', 'library card', 'membership'] },
  { icon: 'registration', keywords: ['vehicle registration certificate', 'vehicle registration', 'registration certificate (rc)', 'registration certificate', 'rc book', ' rc '] },
  { icon: 'pollution', keywords: ['pollution under control', 'pollution certificate', 'puc certificate', 'puc'] },
  { icon: 'shield', keywords: ['motor insurance', 'health insurance', 'term insurance', 'life insurance', 'travel insurance', 'property insurance', 'home insurance', 'insurance policy', 'insurance', 'bank guarantee', 'guarantee', 'guaranty', 'policy'] },
  { icon: 'card', keywords: ['forex', 'prepaid travel card', 'gift or store card', 'debit card', 'credit card', 'fastag', 'health card', 'medical card', 'senior citizen card', 'product warranty card', 'share certificate', 'card'] },
  { icon: 'money', keywords: ['fixed deposit', ' fd ', 'letter of credit', ' lc ', 'earnest money deposit', ' emd ', 'performance security', 'income certificate', 'bank guarantee', ' bg ', 'security deposit', 'road tax certificate', 'road tax', 'tax assessment', 'deposit', 'financial'] },
  { icon: 'home', keywords: ['rental agreement', 'lease agreement', 'property tax assessment', 'property tax', 'property insurance', 'home insurance', 'borewell connection', 'water connection', 'society share', 'maintenance agreement', 'rental', 'lease', 'property', 'home'] },
  { icon: 'contract', keywords: ['power of attorney', ' poa ', 'non-disclosure agreement', ' nda ', 'service level agreement', ' sla ', 'annual maintenance contract', ' amc ', 'employment contract', 'vendor contract', 'supplier contract', 'rental agreement', 'lease agreement', 'maintenance agreement', 'agreement', 'contract'] },
  { icon: 'certificate', keywords: ['product warranty', 'annual maintenance contract', 'warranty'] },
  { icon: 'industry', keywords: ['fire extinguisher service', 'boiler operating', 'lift/elevator operating', 'electrical safety inspection', 'gas connection inspection', 'lpg inspection', ' lpg ', 'factory license', 'factory licence', 'fire safety', 'industrial', 'weights and measures stamping'] },
  { icon: 'regulatory', keywords: ['pollution control board', 'authorized economic operator', ' aeo ', 'private security agency', ' psara ', 'shop and establishment', 'import export code', ' iec ', 'contract labour license', 'contract labour licence', ' clra ', 'excise', 'customs bonded', 'trade license', 'trade licence', 'commercial vehicle permit', 'fssai', 'drug license', 'drug licence', 'liquor license', 'liquor licence', 'bis certification', ' bis ', 'iso certification', ' iso ', 'trademark registration', 'patent registration', 'copyright registration', 'rera registration', ' rera ', 'sebi intermediary', ' sebi ', 'irdai intermediary', ' irdai ', 'rbi intermediary', ' rbi ', 'apeda board', ' apeda ', 'spice board', 'tea board', 'rcmc', 'fire safety noc', ' noc ', ' cte ', ' cto ', 'compliance certificate', 'audit certificate', 'exemption certificate', 'caste certificate', 'regulatory', 'compliance', 'clearance', 'license', 'licence', 'permit', 'registration', 'assessment'] },
  { icon: 'certificate', keywords: ['vehicle fitness certificate', 'vehicle fitness', 'medical fitness certificate', 'disability certificate', 'fire extinguisher service certificate', 'boiler operating certificate', 'professional certification', 'certificate', 'certification', 'inspection', 'stamping', 'fitness'] },
  { icon: 'globe', keywords: ['domain name registration', 'domain name', 'domain'] },
  { icon: 'lock', keywords: ['code-signing certificate', 'digital signature', ' dsc ', 'oauth certificate', 'software subscription renewal', 'software subscription', 'software license', 'software licence', 'antivirus license', 'antivirus licence', 'ssl certificate', 'security certificate', 'oauth', 'digital', 'software', 'antivirus', 'ssl'] },
  { icon: 'key', keywords: ['api key', 'api token', 'access token', 'key', 'token'] },
];

export function documentAppearance(title: string): { icon: RenewalIconName; background: string } {
  const normalized = ` ${title.trim().toLocaleLowerCase()} `;
  const titleWords = new Set(normalized.split(/[^a-z0-9]+/).filter(Boolean));
  if (['truck', 'lorry'].some((word) => titleWords.has(word))) {
    return { icon: 'truck', background: '#edf3ed' };
  }
  if (['bike', 'motorbike', 'motorcycle', 'scooter'].some((word) => titleWords.has(word)) || (titleWords.has('two') && titleWords.has('wheeler'))) {
    return { icon: 'bike', background: '#edf3ed' };
  }
  if (titleWords.has('car')) {
    return { icon: 'vehicle', background: '#edf3ed' };
  }
  const matches = DOCUMENT_ICON_TYPES.flatMap((type) => type.keywords
    .filter((keyword) => normalized.includes(keyword.toLocaleLowerCase()))
    .map((keyword) => ({ type, keyword })))
    .sort((a, b) => b.keyword.length - a.keyword.length);
  return { icon: matches[0]?.type.icon ?? 'document', background: '#edf3ed' };
}
