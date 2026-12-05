export const FEEDBACK_CATEGORIES = [
  {
    value: 'WEBSITE_EXPERIENCE',
    label: 'Website Experience',
    questions: [
      'How easy was it to navigate our website?',
      'Was the website functionality satisfactory?',
    ],
  },
  {
    value: 'PRODUCT_QUALITY',
    label: 'Product Quality',
    questions: [
      'How satisfied were you with the product quality?',
      'Did the product match its description?',
    ],
  },
  {
    value: 'PAYMENT_EXPERIENCE',
    label: 'Payment Experience',
    questions: [
      'Was the checkout process easy?',
      'Was payment confirmation clear?',
    ],
  },
  {
    value: 'DELIVERY_EXPERIENCE',
    label: 'Delivery Experience',
    questions: [
      'Was the delivery completed on time?',
      'Was the package in good condition?',
    ],
  },
  {
    value: 'CUSTOMER_SUPPORT',
    label: 'Customer Support',
    questions: [
      'Was your issue resolved?',
      'Were our support services helpful?',
    ],
  },
  {
    value: 'OVERALL_EXPERIENCE',
    label: 'Overall Experience',
    questions: ['How satisfied are you with Kanso Goods overall?'],
  },
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]['value'];

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return FEEDBACK_CATEGORIES.some((category) => category.value === value);
}

export function getFeedbackCategory(value: string) {
  return FEEDBACK_CATEGORIES.find((category) => category.value === value);
}
