// Presentation metadata and fallback display prices only. Payment amounts are
// authoritative in public.subscription_catalog (migration 20261128090000).
// Plans follow the Vestry Hub quotation (27 Oct 2026): prices are VAT inclusive,
// no free plan, no member / staff / branch caps (stored as 1,000,000).

export const UNLIMITED = 1_000_000;
export const isUnlimited = (n: number | null | undefined) => Number(n ?? 0) >= UNLIMITED;

export const SETUP_FEE_KES = 10_000;
export const SMS_SENDER_FEE_KES = 9_280;

const COMMON = [
  'Member registration and records',
  'Attendance recording and summaries',
  'Finance records: income, expenses and giving',
  'M-Pesa giving: IntaSend or Safaricom Daraja',
  'Dashboards and reports',
  'Groups, ministries, services and events',
  'Users, roles and permissions',
  'Unlimited members, staff and branches',
];

export const PLANS = {
  normal: {
    productCode: 'plan_normal',
    name: 'Normal',
    price: 10500,
    priceLabel: 'KSh 10,500/mo',
    color: '#0ea5e9',
    legacy: false,
    member_limit: UNLIMITED,
    staff_limit: UNLIMITED,
    branch_limit: UNLIMITED,
    storage_limit_gb: 20,
    sms_credits: 0,
    email_credits: 0,
    ai_credits: 0,
    mpesa_giving: true,
    sermon_ai: false,
    bestFor: 'Churches that want solid records and reports',
    features: [...COMMON, '20 GB storage'],
    excluded: ['SMS', 'Automated email', 'AI assistant'],
  },
  growth: {
    productCode: 'plan_growth',
    name: 'Growth',
    price: 13000,
    priceLabel: 'KSh 13,000/mo',
    color: '#7c3aed',
    legacy: false,
    member_limit: UNLIMITED,
    staff_limit: UNLIMITED,
    branch_limit: UNLIMITED,
    storage_limit_gb: 50,
    sms_credits: 0,
    email_credits: 1000,
    ai_credits: 0,
    mpesa_giving: true,
    sermon_ai: false,
    bestFor: 'Churches that also want to message members',
    features: ['Everything in Normal', 'Automated email: 1,000 per month', 'Gmail / external email, where supported', 'SMS with your own credits', '50 GB storage'],
    excluded: ['AI assistant'],
  },
  pro: {
    productCode: 'plan_pro',
    name: 'Pro',
    price: 16500,
    priceLabel: 'KSh 16,500/mo',
    color: '#f97316',
    legacy: false,
    member_limit: UNLIMITED,
    staff_limit: UNLIMITED,
    branch_limit: UNLIMITED,
    storage_limit_gb: 100,
    sms_credits: 0,
    email_credits: 3000,
    ai_credits: 300,
    mpesa_giving: true,
    sermon_ai: true,
    bestFor: 'Churches that also want AI-assisted insight',
    features: ['Everything in Growth', 'Automated email: 3,000 per month', 'AI assistant, summaries and report drafting: 300 requests per month', '100 GB storage'],
    excluded: [],
  },
  // Legacy plans: kept only so churches created before billing keep their current
  // access (user decision 28 Nov). Not sold any more.
  free: {
    productCode: 'plan_free',
    name: 'Legacy',
    price: 0,
    priceLabel: 'Legacy account',
    color: '#64748b',
    legacy: true,
    member_limit: 100,
    staff_limit: 3,
    branch_limit: 1,
    storage_limit_gb: 2,
    sms_credits: 0,
    email_credits: 100,
    ai_credits: 0,
    mpesa_giving: true,
    sermon_ai: false,
    bestFor: '',
    features: ['Your current access is unchanged'],
    excluded: [],
  },
  basic: {
    productCode: 'plan_basic',
    name: 'Basic (legacy)',
    price: 2499,
    priceLabel: 'Legacy plan',
    color: '#64748b',
    legacy: true,
    member_limit: 200,
    staff_limit: 7,
    branch_limit: 3,
    storage_limit_gb: 10,
    sms_credits: 100,
    email_credits: 500,
    ai_credits: 0,
    mpesa_giving: true,
    sermon_ai: false,
    bestFor: '',
    features: ['Your current access is unchanged'],
    excluded: [],
  },
} as const;

export type PlanKey = keyof typeof PLANS;
export const SELLABLE_PLANS = ['normal', 'growth', 'pro'] as const satisfies readonly PlanKey[];

export const ADD_ONS = [
  { key: 'email_addons', productCode: 'addon_email_500', label: 'Extra Emails', unit: '500 emails', price: 100, amount: 500, icon: '📧' },
  { key: 'ai_addons', productCode: 'addon_ai_20', label: 'Extra AI Requests', unit: '20 AI requests', price: 300, amount: 20, icon: '🤖' },
] as const;
