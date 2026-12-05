import type { FeedbackCategory } from '../../shared/feedbackCategories.ts';
import type { RefundStatus, ReturnStatus } from '../../shared/returnsRefunds.ts';

export type OrderStatus =
  | 'ORDER_PLACED'
  | 'PAYMENT_CONFIRMED'
  | 'PROCESSING'
  | 'SHIPPED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface EcommerceUser {
  id: number;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  address?: string;
  phone?: string;
  firebase_uid?: string | null;
  photo_url?: string;
  auth_provider?: string;
  created_at?: string;
}

export interface Product {
  id: number;
  name: string;
  sku: string;
  category: string;
  price: number;
  stock: number;
  description: string;
  specs: string[];
  image_url: string;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id?: number;
  order_id?: string;
  product_id: number;
  product_name: string;
  unit_price: number;
  quantity: number;
}

export interface OrderStatusHistoryEntry {
  id: number;
  status: OrderStatus;
  payment_status: string;
  created_at: string;
  reason?: string | null;
}

export interface Order {
  id: string;
  user_id: number;
  customer_name: string;
  customer_email: string;
  shipping_address: string;
  total_amount: number;
  status: OrderStatus;
  payment_status: 'PENDING' | 'PAID' | 'REFUNDED';
  payment_method: string;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  status_history?: OrderStatusHistoryEntry[];
  demo_eligible?: boolean;
  demo_progression_scheduled?: boolean;
}

export interface EmailNotificationLog {
  id: number;
  order_id: string;
  recipient_email: string;
  sender_email: string;
  subject: string;
  body_text: string;
  order_status: OrderStatus;
  delivery_mode: string;
  status: string;
  error_message: string;
  created_at: string;
}

export interface FeedbackInvitation {
  invitation_id: string;
  order_id: string | null;
  category: FeedbackCategory;
  custom_question: string | null;
  custom_message: string | null;
  status: string;
  created_at: string;
  sent_at: string | null;
  expires_at: string;
  order_status: string | null;
  items: Array<{ product_name: string; quantity: number }>;
  review_submitted: boolean;
  review_rating: number | null;
  review_feedback: string | null;
  review_created_at: string | null;
}

export interface ReturnRequestItem {
  id: number;
  order_item_id: number;
  product_name: string;
  quantity: number;
  unit_price: number;
  requested_return_amount: number;
}

export interface ReturnStatusHistoryEntry {
  previous_status: ReturnStatus | null;
  new_status: ReturnStatus;
  changed_at: string;
  reason: string | null;
  changed_by_email: string;
}

export interface ReturnRequestRecord {
  id: string;
  order_id: string;
  user_id: number;
  customer_name: string;
  customer_email: string;
  reason: string;
  description: string;
  status: ReturnStatus;
  created_at: string;
  updated_at: string;
  refund_reference: string | null;
  refund_amount: number | null;
  refund_currency: string | null;
  refund_status: RefundStatus | null;
  refund_created_at: string | null;
  refund_completed_at: string | null;
  transaction_reference: string | null;
  items: ReturnRequestItem[];
  history: ReturnStatusHistoryEntry[];
}

export interface EligibleReturnOrder {
  id: string;
  created_at: string;
  total_amount: number;
  currency: string;
  items: Array<{
    order_item_id: number;
    product_name: string;
    unit_price: number;
    quantity: number;
    requested_quantity: number;
    remaining_quantity: number;
  }>;
}

export interface PhishingUser {
  id: number;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  firebase_uid?: string | null;
  photo_url?: string;
  auth_provider?: string;
  created_at?: string;
}

export type FinalVerdict = 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';
export type CommunicationCategory =
  | 'ORDER_AND_DELIVERY'
  | 'FEEDBACK_AND_REVIEWS'
  | 'PAYMENTS_AND_INVOICES'
  | 'RETURNS_AND_REFUNDS'
  | 'UNKNOWN';

export interface FeedbackVerification {
  api_available: boolean;
  invitation_found: boolean;
  order_found: boolean;
  order_reference_required: boolean;
  order_delivery_required: boolean;
  ownership_verified: boolean;
  actual_order_id: string | null;
  actual_order_status: string | null;
  order_delivered: boolean;
  invitation_category: FeedbackCategory | null;
  claimed_category_matches: boolean;
  invitation_status: string | null;
  invitation_valid: boolean;
  claimed_order_matches: boolean;
  approved_link_matches: boolean;
  approved_feedback_url: string | null;
  expires_at: string | null;
  explanation: string;
}

export interface PaymentInvoiceVerification {
  api_available: boolean;
  transaction_found: boolean;
  invoice_found: boolean;
  transaction_reference_matches: boolean;
  invoice_number_matches: boolean;
  records_match: boolean;
  order_found: boolean;
  customer_ownership_verified: boolean;
  amount_matches: boolean;
  currency_matches: boolean;
  transaction_status: string | null;
  transaction_paid: boolean;
  claimed_payment_status_matches: boolean;
  invoice_status: string | null;
  invoice_status_valid: boolean;
  invoice_date: string | null;
  invoice_date_matches: boolean;
  actual_amount: number | null;
  actual_currency: string | null;
  explanation: string;
}

export interface ReturnsRefundsVerification {
  api_available: boolean;
  verified: boolean;
  return_request_found: boolean;
  return_request_id_matches: boolean;
  order_ownership_verified: boolean;
  customer_ownership_verified: boolean;
  return_status: string | null;
  return_status_matches: boolean;
  refund_required: boolean;
  refund_reference_found: boolean;
  refund_reference_verified: boolean;
  refund_amount_matches: boolean;
  refund_currency_matches: boolean;
  refund_status: string | null;
  refund_status_matches: boolean;
  original_transaction_reference_verified: boolean;
  refundable_balance_valid: boolean;
  actual_refund_amount: number | null;
  actual_refund_currency: string | null;
  explanation: string;
}

export interface PhishingAnalysisResult {
  final_result: FinalVerdict;
  communication_category?: CommunicationCategory;
  classification_explanation?: string;
  reasons: string[];
  ai_explanation: string;
  extracted: {
    sender_email: string;
    recipient_email: string;
    subject: string;
    body_preview: string;
    urls: string[];
    feedback_invitation_id?: string | null;
    feedback_url?: string | null;
    order_id: string | null;
    claimed_status: string | null;
    claimed_status_raw: string | null;
    claimed_event: string | null;
    email_date: string | null;
    reply_to: string;
    claimed_amount: number | null;
    claimed_currency: string | null;
    claimed_payment_status: 'PENDING' | 'PAID' | 'REFUNDED' | null;
    transaction_reference: string | null;
    invoice_number: string | null;
    invoice_date: string | null;
    return_request_id?: string | null;
    refund_reference?: string | null;
    claimed_return_status?: string | null;
    claimed_refund_status?: 'PENDING' | 'COMPLETED' | 'FAILED' | null;
    claimed_refund_amount?: number | null;
    claimed_refund_currency?: string | null;
    claimed_return_reason?: string | null;
  };
  checks: {
    sender_verification: {
      sender_email: string;
      authorized_sender?: string;
      trusted: boolean;
      exact_authorized_sender: boolean;
      original_headers_available: boolean;
      authentication_results_available?: boolean;
      header_from_alignment?: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
      spf: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
      dkim: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
      dmarc: 'PASS' | 'FAIL' | 'NOT_AVAILABLE';
      organization_name: string | null;
      explanation: string;
    };
    ml_analysis: {
      model_ready: boolean;
      prediction: 'PHISHING' | 'LEGITIMATE' | 'UNAVAILABLE';
      confidence: number | null;
      phishing_probability: number | null;
      explanation: string;
      top_signals: Array<{ term: string; weight: number; direction: 'phishing' | 'legitimate' }>;
      decision_threshold: number | null;
    };
    url_analysis: {
      total_urls: number;
      overall_risk: 'NONE' | 'SAFE' | 'LOW_RISK' | 'SUSPICIOUS' | 'DANGEROUS';
      findings: Array<{
        url: string;
        hostname: string;
        risk: string;
        flags: string[];
      }>;
      summary: string;
    };
    content_analysis?: {
      suspicious_indicators: string[];
    };
    feedback_verification?: FeedbackVerification | null;
    payment_invoice_verification?: PaymentInvoiceVerification | null;
    returns_refunds_verification?: ReturnsRefundsVerification | null;
    communication_category?: CommunicationCategory;
    order_verification: {
      checked: boolean;
      api_available: boolean;
      order_id: string | null;
      order_exists?: boolean | null;
      order_found: boolean | null;
      ownership_mismatch?: boolean;
      actual_status: string | null;
      claimed_status: string | null;
      claimed_event?: string | null;
      status_matches: boolean | null;
      ownership_verified: boolean | null;
      payment_status: 'PENDING' | 'PAID' | 'REFUNDED' | null;
      claimed_payment_status?: 'PENDING' | 'PAID' | 'REFUNDED' | null;
      payment_status_matches?: boolean | null;
      actual_amount: number | null;
      actual_currency?: string | null;
      amount_matches: boolean | null;
      historical_statuses: Array<{
        status: string;
        payment_status?: string | null;
        timestamp: string;
      }>;
      historical_event_match: boolean | null;
      explanation: string;
    };
  };
}

export interface AnalysisHistoryItem {
  id: number;
  source_type: 'pasted_text' | 'eml_upload';
  sender_email: string;
  recipient_email: string;
  subject: string;
  urls: string[];
  order_id: string;
  claimed_status: string;
  actual_status: string;
  order_found: number | null;
  status_matches: number | null;
  sender_verified: number;
  ml_prediction: string;
  ml_confidence: number | null;
  url_risk_level: string;
  final_result: FinalVerdict;
  reasons: string[];
  checks: PhishingAnalysisResult['checks'];
  communication_category: CommunicationCategory;
  analyzed_at: string;
}

export interface MlModelInfo {
  model_ready: boolean;
  error?: string;
  model_type?: string;
  dataset_name?: string;
  trained_at?: string;
  vocabulary_size?: number;
  dataset_stats?: {
    total_emails: number;
    safe_emails: number;
    phishing_emails: number;
    train_size: number;
    test_size: number;
  };
  metrics?: {
    accuracy: number;
    precision: number;
    recall: number;
    f1_score: number;
    confusion_matrix: number[][];
  };
  calibration?: {
    method: string;
    slope: number;
    intercept: number;
    threshold_validation_f1: number;
  };
  phishing_threshold?: number;
}

export interface SmtpStatusSummary {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  from: string;
  user_configured: boolean;
  pass_configured: boolean;
  missing_vars: string[];
}

export interface SmtpTestResult {
  success: boolean;
  connection_verified: boolean;
  accepted: boolean;
  recipient: string;
  message_id: string | null;
  smtp_response: string | null;
  error: string | null;
}

