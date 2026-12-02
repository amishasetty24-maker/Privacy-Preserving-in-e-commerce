export type OrderStatus =
  | 'ORDER_PLACED'
  | 'PAYMENT_CONFIRMED'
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

export interface PhishingAnalysisResult {
  final_result: FinalVerdict;
  reasons: string[];
  extracted: {
    sender_email: string;
    recipient_email: string;
    subject: string;
    body_preview: string;
    urls: string[];
    order_id: string | null;
    claimed_status: string | null;
    claimed_status_raw: string | null;
  };
  checks: {
    sender_verification: {
      sender_email: string;
      trusted: boolean;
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
    order_verification: {
      checked: boolean;
      api_available: boolean;
      order_id: string | null;
      order_found: boolean | null;
      actual_status: string | null;
      claimed_status: string | null;
      status_matches: boolean | null;
      ownership_verified: boolean | null;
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

