import React, { useEffect, useState } from 'react';
import {
  Package,
  Plus,
  Pencil,
  Trash2,
  ClipboardList,
  ShieldAlert,
  Users,
  DollarSign,
  LogOut,
  CheckCircle2,
  XCircle,
  Mail,
  Send,
  Search,
  Star,
  Eye,
  X,
  Play,
  Square,
} from 'lucide-react';
import { ecommerceApi, setEcommerceToken } from '../../api/client.ts';
import type {
  EcommerceUser,
  Order,
  OrderStatus,
  Product,
  SmtpStatusSummary,
  SmtpTestResult,
  ReturnRequestRecord,
} from '../../types/index.ts';
import {
  FEEDBACK_CATEGORIES,
  getFeedbackCategory,
  type FeedbackCategory,
} from '../../../shared/feedbackCategories.ts';

interface AdminStats {
  total_customers: number;
  total_products: number;
  total_orders: number;
  total_revenue: number;
}

interface SecurityEvent {
  id: number;
  actor_email: string;
  event_type: string;
  severity: string;
  details: string;
  created_at: string;
}

interface DemoTrackingSnapshot {
  order_id: string;
  next_status: Extract<OrderStatus, 'SHIPPED' | 'OUT_FOR_DELIVERY' | 'DELIVERED'>;
  scheduled_at: string;
  interval_ms: number;
}

interface FeedbackCustomer {
  id: number;
  name: string;
  email: string;
}

interface AdminFeedbackInvitation {
  invitation_id: string;
  customer_id: number;
  customer_name: string;
  customer_email: string;
  order_id: string | null;
  category: FeedbackCategory;
  custom_question: string | null;
  custom_message: string | null;
  created_at: string;
  sent_at: string | null;
  expires_at: string;
  status: string;
  email_delivery_status: string;
  delivery_error: string;
  feedback_rating: number | null;
  feedback_text: string | null;
  feedback_created_at: string | null;
  feedback_submitted: boolean;
}

const ORDER_STATUSES: OrderStatus[] = [
  'ORDER_PLACED',
  'PAYMENT_CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
];

const GENERATED_PRODUCT_IMAGES = [
  { label: 'Studio Headphones', url: '/src/assets/images/product_studio_headphones_1794837524411.jpg' },
  { label: 'Aluminum Keyboard', url: '/src/assets/images/product_mechanical_keyboard_1794837525591.jpg' },
  { label: 'Brass Task Lamp', url: '/src/assets/images/product_desk_lamp_1794837526009.jpg' },
  { label: 'Desktop DAC / Amp', url: '/src/assets/images/product_dac_amplifier_1794837526235.jpg' },
  { label: 'Leather Laptop Folio', url: '/src/assets/images/product_leather_folio_1794837526615.jpg' },
  { label: 'Desk Mat & Studio Kit', url: '/src/assets/images/hero_kanso_studio_1794837523838.jpg' },
];

export const EcommerceAdminPortal: React.FC<{
  adminUser: EcommerceUser | null;
  onAdminLogin: (user: EcommerceUser) => void;
  onLogout: () => void;
  onBackToStore: () => void;
}> = ({ adminUser, onAdminLogin, onLogout, onBackToStore }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState<'orders' | 'products' | 'feedback' | 'returns' | 'security' | 'smtp'>('orders');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEvent[]>([]);
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusSummary | null>(null);
  const [smtpRecipient, setSmtpRecipient] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState<SmtpTestResult | null>(null);
  const [smtpRequestError, setSmtpRequestError] = useState('');
  const [statusUpdates, setStatusUpdates] = useState<Record<string, OrderStatus>>({});
  const [demoSchedulers, setDemoSchedulers] = useState<Record<string, DemoTrackingSnapshot>>({});
  const [demoIntervalMs, setDemoIntervalMs] = useState(30_000);
  const [demoOrderSelection, setDemoOrderSelection] = useState('');
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoClock, setDemoClock] = useState(Date.now());
  const [bannerMessage, setBannerMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [feedbackCustomers, setFeedbackCustomers] = useState<FeedbackCustomer[]>([]);
  const [feedbackInvitations, setFeedbackInvitations] = useState<AdminFeedbackInvitation[]>([]);
  const [feedbackSearch, setFeedbackSearch] = useState('');
  const [selectedFeedbackCustomer, setSelectedFeedbackCustomer] = useState('');
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('OVERALL_EXPERIENCE');
  const [feedbackOrderId, setFeedbackOrderId] = useState('');
  const [feedbackQuestion, setFeedbackQuestion] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackCategoryFilter, setFeedbackCategoryFilter] = useState('ALL');
  const [feedbackSubmissionFilter, setFeedbackSubmissionFilter] = useState('ALL');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [expandedFeedbackId, setExpandedFeedbackId] = useState<string | null>(null);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestRecord[]>([]);
  const [returnSearch, setReturnSearch] = useState('');
  const [returnLoading, setReturnLoading] = useState(false);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});

  // Product form modal state
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pCategory, setPCategory] = useState('Audio');
  const [pPrice, setPPrice] = useState('199');
  const [pStock, setPStock] = useState('15');
  const [pDescription, setPDescription] = useState('');
  const [pSpecs, setPSpecs] = useState('');
  const [pImageUrl, setPImageUrl] = useState(GENERATED_PRODUCT_IMAGES[0].url);

  const loadAdminData = async () => {
    try {
      const [statsRes, prodRes, ordRes, secRes, smtpRes, demoRes] = await Promise.all([
        ecommerceApi.get<AdminStats>('/admin/stats', true),
        ecommerceApi.get<{ products: Product[] }>('/products'),
        ecommerceApi.get<{ orders: Order[] }>('/admin/orders', true),
        ecommerceApi.get<{ events: SecurityEvent[] }>('/admin/security-events', true),
        ecommerceApi.get<{ smtp: SmtpStatusSummary }>('/admin/smtp-status', true),
        ecommerceApi.get<{ interval_ms: number; schedulers: DemoTrackingSnapshot[] }>(
          '/admin/demo-tracking',
          true
        ),
      ]);
      setStats(statsRes);
      setProducts(prodRes.products);
      setOrders(ordRes.orders);
      setSecurityEvents(secRes.events);
      setSmtpStatus(smtpRes.smtp);
      setDemoIntervalMs(demoRes.interval_ms);
      setDemoSchedulers(Object.fromEntries(demoRes.schedulers.map((scheduler) => [scheduler.order_id, scheduler])));
      setDemoOrderSelection((current) =>
        current && ordRes.orders.some((order) => order.id === current && order.demo_eligible)
          ? current
          : ordRes.orders.find((order) => order.demo_eligible)?.id || ''
      );
      const nextMap: Record<string, OrderStatus> = {};
      for (const o of ordRes.orders) {
        nextMap[o.id] = o.status;
      }
      setStatusUpdates(nextMap);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load admin data.');
    }
  };

  useEffect(() => {
    if (adminUser?.role === 'admin') {
      loadAdminData();
    }
  }, [adminUser]);

  const hasActiveDemo = Object.keys(demoSchedulers).length > 0;

  const loadFeedbackManagement = async () => {
    const params = new URLSearchParams({
      category: feedbackCategoryFilter,
      submission_status: feedbackSubmissionFilter,
    });
    const customerParams = new URLSearchParams({ search: feedbackSearch });
    const [customerResult, invitationResult] = await Promise.all([
      ecommerceApi.get<{ customers: FeedbackCustomer[] }>(
        `/admin/feedback-customers?${customerParams.toString()}`,
        true
      ),
      ecommerceApi.get<{ invitations: AdminFeedbackInvitation[] }>(
        `/admin/feedback-invitations?${params.toString()}`,
        true
      ),
    ]);
    setFeedbackCustomers(customerResult.customers);
    setFeedbackInvitations(invitationResult.invitations);
    setSelectedFeedbackCustomer((current) =>
      current && customerResult.customers.some((customer) => String(customer.id) === current)
        ? current
        : String(customerResult.customers[0]?.id || '')
    );
  };

  const loadReturnManagement = async () => {
    const params = new URLSearchParams({ search: returnSearch });
    const result = await ecommerceApi.get<{ return_requests: ReturnRequestRecord[] }>(
      `/admin/returns?${params.toString()}`,
      true
    );
    setReturnRequests(result.return_requests);
  };

  useEffect(() => {
    if (tab !== 'returns' || adminUser?.role !== 'admin') return;
    let active = true;
    setReturnLoading(true);
    const timer = window.setTimeout(() => {
      loadReturnManagement()
        .catch((err) => {
          if (active) {
            setErrorMessage(err instanceof Error ? err.message : 'Failed to load return management.');
          }
        })
        .finally(() => {
          if (active) setReturnLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tab, adminUser, returnSearch]);

  const updateReturnStatus = async (
    returnRequestId: string,
    status: 'APPROVED' | 'REJECTED' | 'RETURN_RECEIVED',
    reason?: string
  ) => {
    setErrorMessage('');
    setBannerMessage('');
    try {
      await ecommerceApi.patch(
        `/admin/returns/${encodeURIComponent(returnRequestId)}/status`,
        { status, reason },
        true
      );
      setBannerMessage(`Return request ${returnRequestId} updated to ${status}.`);
      await loadReturnManagement();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to update the return request.');
    }
  };

  const initiateReturnRefund = async (returnRequestId: string) => {
    setErrorMessage('');
    setBannerMessage('');
    try {
      await ecommerceApi.post(`/admin/returns/${encodeURIComponent(returnRequestId)}/refund`, {}, true);
      setBannerMessage(`Simulated refund initiated for return request ${returnRequestId}.`);
      await loadReturnManagement();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to initiate the simulated refund.');
    }
  };

  const completeReturnRefund = async (returnRequestId: string) => {
    setErrorMessage('');
    setBannerMessage('');
    try {
      await ecommerceApi.post(
        `/admin/returns/${encodeURIComponent(returnRequestId)}/refund/complete`,
        {},
        true
      );
      setBannerMessage(`Simulated refund completed for return request ${returnRequestId}.`);
      await loadReturnManagement();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to complete the simulated refund.');
    }
  };

  useEffect(() => {
    if (tab !== 'feedback' || adminUser?.role !== 'admin') return;
    let active = true;
    setFeedbackLoading(true);
    const timer = window.setTimeout(() => {
      loadFeedbackManagement()
        .catch((err) => {
          if (active) {
            setErrorMessage(err instanceof Error ? err.message : 'Failed to load feedback management.');
          }
        })
        .finally(() => {
          if (active) setFeedbackLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    tab,
    adminUser,
    feedbackSearch,
    feedbackCategoryFilter,
    feedbackSubmissionFilter,
  ]);

  const handleSendFeedbackInvitation = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    setBannerMessage('');
    setFeedbackSending(true);
    try {
      const result = await ecommerceApi.post<{
        feedback_invitation: { delivered: boolean; category: FeedbackCategory };
      }>(
        '/admin/feedback-invitations',
        {
          customer_id: Number(selectedFeedbackCustomer),
          category: feedbackCategory,
          custom_question: feedbackQuestion,
          custom_message: feedbackMessage,
          order_id: feedbackOrderId || null,
        },
        true
      );
      if (!result.feedback_invitation.delivered) {
        throw new Error('The SMTP server did not accept the feedback invitation.');
      }
      setBannerMessage(
        `Feedback invitation sent for ${getFeedbackCategory(result.feedback_invitation.category)?.label}.`
      );
      setFeedbackQuestion('');
      setFeedbackMessage('');
      setFeedbackOrderId('');
      await loadFeedbackManagement();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to send feedback invitation.');
      await loadFeedbackManagement().catch((loadError) => {
        setErrorMessage(
          `${err instanceof Error ? err.message : 'Feedback invitation send failed.'} ${
            loadError instanceof Error ? `Feedback list refresh failed: ${loadError.message}` : ''
          }`.trim()
        );
      });
    } finally {
      setFeedbackSending(false);
    }
  };

  const handleRevokeFeedbackInvitation = async (invitationId: string) => {
    setErrorMessage('');
    setBannerMessage('');
    try {
      await ecommerceApi.post(
        `/admin/feedback-invitations/${encodeURIComponent(invitationId)}/revoke`,
        {},
        true
      );
      setBannerMessage('Feedback invitation revoked.');
      await loadFeedbackManagement();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to revoke feedback invitation.');
    }
  };

  useEffect(() => {
    if (!hasActiveDemo || adminUser?.role !== 'admin') return;
    const timer = window.setInterval(async () => {
      try {
        const [ordRes, demoRes] = await Promise.all([
          ecommerceApi.get<{ orders: Order[] }>('/admin/orders', true),
          ecommerceApi.get<{ interval_ms: number; schedulers: DemoTrackingSnapshot[] }>(
            '/admin/demo-tracking',
            true
          ),
        ]);
        setOrders(ordRes.orders);
        setDemoIntervalMs(demoRes.interval_ms);
        setDemoSchedulers(Object.fromEntries(demoRes.schedulers.map((scheduler) => [scheduler.order_id, scheduler])));
        const activeIds = new Set(demoRes.schedulers.map((scheduler) => scheduler.order_id));
        setStatusUpdates((previous) => {
          const next = { ...previous };
          ordRes.orders.forEach((order) => {
            if (activeIds.has(order.id)) next[order.id] = order.status;
          });
          return next;
        });
      } catch {
        // Keep the last known schedule visible if a refresh briefly fails.
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveDemo, adminUser]);

  useEffect(() => {
    if (!hasActiveDemo) return;
    const timer = window.setInterval(() => setDemoClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveDemo]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const res = await ecommerceApi.post<{ token: string; user: EcommerceUser }>('/admin/login', {
        email,
        password,
      });
      setEcommerceToken(res.token);
      onAdminLogin(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Administrator login failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const openAddProduct = () => {
    setEditingProduct(null);
    setPName('');
    setPSku('');
    setPCategory('Audio');
    setPPrice('199');
    setPStock('15');
    setPDescription('');
    setPSpecs('Precision Machined Aluminum, 2-Year Warranty');
    setPImageUrl(GENERATED_PRODUCT_IMAGES[0].url);
    setShowProductForm(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProduct(p);
    setPName(p.name);
    setPSku(p.sku);
    setPCategory(p.category);
    setPPrice(String(p.price));
    setPStock(String(p.stock));
    setPDescription(p.description);
    setPSpecs(p.specs.join(', '));
    setPImageUrl(p.image_url);
    setShowProductForm(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setBannerMessage('');
    const specsList = pSpecs
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (editingProduct) {
        await ecommerceApi.put(`/admin/products/${editingProduct.id}`, {
          name: pName,
          category: pCategory,
          price: Number(pPrice),
          stock: Number(pStock),
          description: pDescription,
          specs: specsList,
          image_url: pImageUrl,
        });
        setBannerMessage(`Updated product "${pName}".`);
      } else {
        await ecommerceApi.post(
          '/admin/products',
          {
            name: pName,
            sku: pSku,
            category: pCategory,
            price: Number(pPrice),
            stock: Number(pStock),
            description: pDescription,
            specs: specsList,
            image_url: pImageUrl,
          },
          true
        );
        setBannerMessage(`Added new product "${pName}".`);
      }
      setShowProductForm(false);
      await loadAdminData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save product.');
    }
  };

  const handleDeleteProduct = async (id: number, name: string) => {
    setErrorMessage('');
    setBannerMessage('');
    try {
      await ecommerceApi.del(`/admin/products/${id}`, true);
      setBannerMessage(`Removed product "${name}".`);
      await loadAdminData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete product.');
    }
  };

  const handleUpdateOrderStatus = async (orderId: string) => {
    setErrorMessage('');
    setBannerMessage('');
    const nextStatus = statusUpdates[orderId];
    try {
      const res = await ecommerceApi.patch<{
        order: Order;
        email_notification: {
          deliveryMode: string;
          delivered: boolean;
          messageId: string | null;
          errorMessage: string;
        };
      }>(`/admin/orders/${orderId}/status`, { status: nextStatus }, true);

      if (res.email_notification.delivered) {
        setBannerMessage(
          `Order ${orderId} updated to ${res.order.status}. Real SMTP email accepted by mail server${
            res.email_notification.messageId ? ` (${res.email_notification.messageId})` : ''
          }.`
        );
      } else {
        setBannerMessage(
          `Order ${orderId} updated to ${res.order.status} and recorded in order history.`
        );
        setErrorMessage(
          `Order status updated, but external SMTP email delivery failed: ${
            res.email_notification.errorMessage || 'Mail server did not accept the message.'
          }`
        );
      }
      await loadAdminData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update order status.');
    }
  };

  const handleStartDemoTracking = async () => {
    if (!demoOrderSelection) return;
    setErrorMessage('');
    setBannerMessage('');
    setDemoBusy(true);
    try {
      const result = await ecommerceApi.post<{
        scheduler: DemoTrackingSnapshot;
        interval_ms: number;
      }>(`/admin/demo-tracking/${encodeURIComponent(demoOrderSelection)}/start`, {}, true);
      setDemoIntervalMs(result.interval_ms);
      setDemoSchedulers((current) => ({ ...current, [result.scheduler.order_id]: result.scheduler }));
      setBannerMessage(
        `Demo tracking started for ${result.scheduler.order_id}. Next simulated status: ${result.scheduler.next_status}.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to start demo tracking.');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleStartDemoAutoTracking = async (orderId: string) => {
    setErrorMessage('');
    setBannerMessage('');
    setDemoBusy(true);
    try {
      const result = await ecommerceApi.post<{
        scheduler: {
          order_id: string;
          next_status: OrderStatus;
          scheduled_at: string;
          interval_ms: number;
        };
      }>(`/admin/orders/${encodeURIComponent(orderId)}/demo-auto-tracking`, {}, true);
      setBannerMessage(
        `Demo Auto Tracking started for ${result.scheduler.order_id}. ${result.scheduler.next_status} is scheduled at ${new Date(result.scheduler.scheduled_at).toLocaleTimeString()}. Simulation only.`
      );
      await loadAdminData();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to start demo auto tracking.');
    } finally {
      setDemoBusy(false);
    }
  };

  const handleStopDemoTracking = async (orderId: string) => {
    setErrorMessage('');
    try {
      await ecommerceApi.post<{ stopped: boolean }>(
        `/admin/demo-tracking/${encodeURIComponent(orderId)}/stop`,
        {},
        true
      );
      setDemoSchedulers((current) => {
        const next = { ...current };
        delete next[orderId];
        return next;
      });
      setBannerMessage(`Demo tracking stopped for ${orderId}. The current order status was not changed.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to stop demo tracking.');
    }
  };

  const handleRunSmtpTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpRequestError('');
    setSmtpResult(null);
    setSmtpTesting(true);
    try {
      const result = await ecommerceApi.post<SmtpTestResult>(
        '/admin/smtp-test',
        { recipientEmail: smtpRecipient },
        true
      );
      setSmtpResult(result);
      await loadAdminData();
    } catch (err) {
      setSmtpRequestError(err instanceof Error ? err.message : 'SMTP test request failed.');
    } finally {
      setSmtpTesting(false);
    }
  };

  const [configStatus, setConfigStatus] = useState<{
    admin_email: string;
    password_configured: boolean;
    password_secret_set?: boolean;
    password_secret_min_len_ok?: boolean;
    env_matches_db_hash?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!adminUser || adminUser.role !== 'admin') {
      ecommerceApi
        .get<{
          admin_email: string;
          password_configured: boolean;
          password_secret_set?: boolean;
          password_secret_min_len_ok?: boolean;
          env_matches_db_hash?: boolean;
        }>('/admin/config-status')
        .then(setConfigStatus)
        .catch(() => {});
    }
  }, [adminUser]);

  if (!adminUser || adminUser.role !== 'admin') {
    return (
      <div className="min-h-[calc(100vh-110px)] flex items-center justify-center px-6 py-12 bg-[#FAF9F6]">
        <div className="w-full max-w-md bg-white border border-stone-200 rounded-xl p-8">
          <p className="text-xs font-medium text-amber-800 mb-2">Store Operations Portal</p>
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-2">
            Kanso Goods Admin Sign In
          </h1>
          <p className="text-sm text-zinc-600 mb-6">
            Authorized store administrators only. Customer accounts cannot access this portal.
          </p>

          {configStatus && !configStatus.password_configured && (
            <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
              Admin password not configured yet. Set{' '}
              <span className="font-mono-data font-semibold">ECOMMERCE_ADMIN_PASSWORD</span>{' '}
              privately in AI Studio Secrets (or run{' '}
              <span className="font-mono-data">npm run setup:admin-passwords</span>) and restart the
              server.
            </div>
          )}

          {configStatus && configStatus.password_configured && configStatus.password_secret_set === false && (
            <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
              <span className="font-mono-data font-semibold">ECOMMERCE_ADMIN_PASSWORD</span> is not
              set in runtime environment secrets. The database still holds an older password hash.
            </div>
          )}

          {configStatus &&
            configStatus.password_secret_set &&
            configStatus.password_secret_min_len_ok === false && (
              <div className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                Notice: The active{' '}
                <span className="font-mono-data font-semibold">ECOMMERCE_ADMIN_PASSWORD</span>{' '}
                secret in AI Studio Secrets is shorter than 8 characters. Use that exact secret to
                sign in, or update it to 8+ characters in AI Studio Secrets and restart the server.
              </div>
            )}

          {configStatus && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-stone-50 border border-stone-200 text-xs text-zinc-700 flex items-center justify-between gap-2">
              <span className="truncate">
                Configured Admin:{' '}
                <span className="font-mono-data font-medium text-zinc-900">
                  {configStatus.admin_email}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setEmail(configStatus.admin_email)}
                className="text-amber-800 hover:underline font-medium whitespace-nowrap shrink-0"
              >
                Use Email
              </button>
            </div>
          )}

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Administrator Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={configStatus?.admin_email || 'admin@kansogoods.com'}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter administrator password"
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>
            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 transition-colors disabled:opacity-50"
            >
              {authLoading ? 'Authenticating...' : 'Sign In to Store Admin'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-stone-200 flex items-center justify-between text-xs text-zinc-500">
            <button
              type="button"
              onClick={() => setEmail(configStatus?.admin_email || 'admin@kansogoods.com')}
              className="text-amber-800 hover:underline font-medium"
            >
              Use Admin Email
            </button>
            <button type="button" onClick={onBackToStore} className="hover:text-zinc-900">
              Return to Storefront
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-stone-200">
        <div>
          <p className="text-xs font-medium text-amber-800">Kanso Goods Operations</p>
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900">
            Store Administration Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-zinc-500">{adminUser.email}</span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-700 border border-stone-300 rounded-lg hover:bg-stone-100 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 my-6">
          <div className="bg-white border border-stone-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Total Customers</span>
              <Users className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-zinc-900 tabular-nums">
              {stats.total_customers}
            </p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Catalog Products</span>
              <Package className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-zinc-900 tabular-nums">
              {stats.total_products}
            </p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Total Orders</span>
              <ClipboardList className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-zinc-900 tabular-nums">{stats.total_orders}</p>
          </div>
          <div className="bg-white border border-stone-200 rounded-xl p-5">
            <div className="flex items-center justify-between text-zinc-500 text-xs mb-2">
              <span>Active Revenue</span>
              <DollarSign className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-zinc-900 tabular-nums">
              ${stats.total_revenue.toFixed(2)}
            </p>
          </div>
        </div>
      )}

      {bannerMessage && (
        <div className="mb-5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{bannerMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {errorMessage}
        </div>
      )}

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="inline-flex items-center gap-1 p-1 bg-stone-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'orders' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Customer Orders ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'products' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Products ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('feedback')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'feedback' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Feedback Management
          </button>
          <button
            type="button"
            onClick={() => setTab('returns')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'returns' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Returns Management
          </button>
          <button
            type="button"
            onClick={() => setTab('security')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'security' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Security Events ({securityEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('smtp')}
            className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === 'smtp' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            SMTP Email Test
          </button>
        </div>

        {tab === 'products' && (
          <button
            type="button"
            onClick={openAddProduct}
            className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        )}
      </div>

      {/* Orders Tab */}
      {tab === 'orders' && (
        <div>
          <div className="mb-5 p-4 border border-amber-200 bg-amber-50/70 rounded-lg">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1">
                <p className="text-xs font-semibold text-amber-900">DEMO ONLY · simulated tracking</p>
                <p className="mt-1 text-xs text-amber-900/80">
                  No package is actually shipped or delivered. Status changes and email history are simulated.
                </p>
              </div>
              <select
                aria-label="Select a test order for demo tracking"
                value={demoOrderSelection}
                onChange={(event) => setDemoOrderSelection(event.target.value)}
                className="min-w-[220px] px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
              >
                <option value="">Select a TEST order</option>
                {orders.filter((order) => order.demo_eligible).map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.id} · {order.status}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleStartDemoTracking}
                disabled={
                  demoBusy ||
                  !demoOrderSelection ||
                  Boolean(demoSchedulers[demoOrderSelection]) ||
                  !['PAYMENT_CONFIRMED', 'SHIPPED', 'OUT_FOR_DELIVERY'].includes(
                    orders.find((order) => order.id === demoOrderSelection)?.status || ''
                  )
                }
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-zinc-900 text-white text-xs font-medium rounded-md hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5" />
                Start Demo Tracking
              </button>
              <span className="text-xs text-zinc-600">
                {Math.round(demoIntervalMs / 1000)} second interval
              </span>
            </div>
            {orders.every((order) => !order.demo_eligible) && (
              <p className="mt-3 text-xs text-zinc-600">No TEST orders are available.</p>
            )}
            {Object.values(demoSchedulers).length > 0 && (
              <div className="mt-4 pt-3 border-t border-amber-200 space-y-2">
                {Object.values(demoSchedulers).map((scheduler) => {
                  const secondsRemaining = Math.max(
                    0,
                    Math.ceil((Date.parse(scheduler.scheduled_at) - demoClock) / 1000)
                  );
                  return (
                    <div
                      key={scheduler.order_id}
                      className="flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <p className="text-zinc-800">
                        <span className="font-mono-data font-semibold">{scheduler.order_id}</span>
                        <span className="mx-2 text-zinc-400">Next simulated status</span>
                        <span className="font-mono-data font-semibold">{scheduler.next_status}</span>
                        <span className="ml-2 text-zinc-600">in {secondsRemaining}s</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => handleStopDemoTracking(scheduler.order_id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-stone-300 bg-white text-zinc-700 rounded-md hover:bg-stone-100"
                      >
                        <Square className="w-3 h-3" />
                        Stop Demo
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-zinc-600">
                  <th className="py-3 px-4">Order ID</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4">Current Status</th>
                  <th className="py-3 px-4">Update &amp; Notify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 text-sm">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-stone-50/70">
                    <td className="py-3.5 px-4 font-mono-data text-xs font-medium text-zinc-900">
                      {order.id}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-zinc-900">{order.customer_name}</div>
                      <div className="text-xs text-zinc-500">{order.customer_email}</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-zinc-600">
                      {order.items.map((it) => `${it.product_name} ×${it.quantity}`).join(', ')}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-data tabular-nums font-medium">
                      ${order.total_amount.toFixed(2)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-mono-data text-xs text-zinc-800">{order.status}</span>
                      {order.demo_progression_scheduled && (
                        <span className="mt-1 block text-[11px] font-medium text-amber-800">
                          Demo auto tracking scheduled
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={statusUpdates[order.id] || order.status}
                          onChange={(e) =>
                            setStatusUpdates((prev) => ({
                              ...prev,
                              [order.id]: e.target.value as OrderStatus,
                            }))
                          }
                          className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                        >
                          {ORDER_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        {order.demo_eligible && (
                          <button
                            type="button"
                            onClick={() => handleStartDemoAutoTracking(order.id)}
                            disabled={
                              demoBusy ||
                              Boolean(order.demo_progression_scheduled) ||
                              Boolean(demoSchedulers[order.id]) ||
                              order.payment_status !== 'PAID' ||
                              order.status !== 'PAYMENT_CONFIRMED'
                            }
                            className="px-3 py-1.5 border border-amber-700 text-amber-900 text-xs font-medium rounded-md hover:bg-amber-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                          >
                            Demo Auto Tracking
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUpdateOrderStatus(order.id)}
                          className="px-3 py-1.5 bg-zinc-900 text-white text-xs font-medium rounded-md hover:bg-zinc-800 whitespace-nowrap shrink-0"
                        >
                          Save &amp; Email
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {orders.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-zinc-500">
                      No customer orders placed yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {tab === 'feedback' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <form
            onSubmit={handleSendFeedbackInvitation}
            className="xl:col-span-5 bg-white border border-stone-200 rounded-xl p-6 space-y-4"
          >
            <div>
              <p className="text-xs font-medium text-amber-800 mb-1">Customer feedback</p>
              <h2 className="font-display-store text-lg font-semibold text-zinc-900">
                Send Feedback Invitation
              </h2>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Find customer</label>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
                <input
                  type="search"
                  value={feedbackSearch}
                  onChange={(event) => setFeedbackSearch(event.target.value)}
                  placeholder="Search name or email"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <select
                required
                value={selectedFeedbackCustomer}
                onChange={(event) => {
                  setSelectedFeedbackCustomer(event.target.value);
                  setFeedbackOrderId('');
                }}
                className="mt-2 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                <option value="">Select a customer</option>
                {feedbackCustomers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name} · {customer.email}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Feedback category
              </label>
              <select
                value={feedbackCategory}
                onChange={(event) => setFeedbackCategory(event.target.value as FeedbackCategory)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                {FEEDBACK_CATEGORIES.map((category) => (
                  <option key={category.value} value={category.value}>
                    {category.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Optional order reference
              </label>
              <select
                value={feedbackOrderId}
                onChange={(event) => setFeedbackOrderId(event.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                <option value="">No order reference</option>
                {orders
                  .filter((order) => String(order.user_id) === selectedFeedbackCustomer)
                  .map((order) => (
                    <option key={order.id} value={order.id}>
                      {order.id} · {order.status}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Custom question (optional)
              </label>
              <textarea
                value={feedbackQuestion}
                onChange={(event) => setFeedbackQuestion(event.target.value)}
                maxLength={500}
                rows={2}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg resize-y"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Optional message
              </label>
              <textarea
                value={feedbackMessage}
                onChange={(event) => setFeedbackMessage(event.target.value)}
                maxLength={2000}
                rows={3}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg resize-y"
              />
            </div>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-4 text-sm">
              <p className="font-medium text-zinc-900">Invitation preview</p>
              <p className="mt-2 text-xs text-zinc-600">
                To: {feedbackCustomers.find(
                  (customer) => String(customer.id) === selectedFeedbackCustomer
                )?.email || 'Select a customer'}
              </p>
              <p className="mt-1 text-xs text-zinc-600">
                Category: {getFeedbackCategory(feedbackCategory)?.label}
              </p>
              <ul className="mt-2 list-disc pl-5 text-xs text-zinc-600 space-y-1">
                {getFeedbackCategory(feedbackCategory)?.questions.map((question) => (
                  <li key={question}>{question}</li>
                ))}
              </ul>
              {feedbackQuestion.trim() && (
                <p className="mt-2 text-xs font-medium text-zinc-800">{feedbackQuestion}</p>
              )}
              {feedbackMessage.trim() && (
                <p className="mt-2 text-xs text-zinc-600">{feedbackMessage}</p>
              )}
              <p className="mt-3 text-xs text-zinc-500">
                A secure, expiring invitation link is generated when sent.
              </p>
            </div>
            <button
              type="submit"
              disabled={
                feedbackSending ||
                feedbackLoading ||
                !selectedFeedbackCustomer ||
                adminUser?.role !== 'admin'
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {feedbackSending ? 'Sending invitation…' : 'Send Feedback Invitation'}
            </button>
          </form>

          <section className="xl:col-span-7 bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-3 p-5 border-b border-stone-200">
              <div>
                <h2 className="font-display-store text-lg font-semibold text-zinc-900">
                  Invitations and Responses
                </h2>
                <p className="text-xs text-zinc-500 mt-1">
                  Customer details and written responses are visible to administrators only.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Filter by feedback category"
                  value={feedbackCategoryFilter}
                  onChange={(event) => setFeedbackCategoryFilter(event.target.value)}
                  className="px-2.5 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="ALL">All categories</option>
                  {FEEDBACK_CATEGORIES.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by feedback submission"
                  value={feedbackSubmissionFilter}
                  onChange={(event) => setFeedbackSubmissionFilter(event.target.value)}
                  className="px-2.5 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="ALL">All submissions</option>
                  <option value="SUBMITTED">Submitted</option>
                  <option value="NOT_SUBMITTED">Not submitted</option>
                </select>
              </div>
            </div>
            {feedbackLoading ? (
              <p className="p-6 text-sm text-zinc-500">Loading feedback records…</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200 bg-stone-50 text-[11px] font-medium text-zinc-600">
                      <th className="py-3 px-3">Customer</th>
                      <th className="py-3 px-3">Category / Created</th>
                      <th className="py-3 px-3">Email / Invitation</th>
                      <th className="py-3 px-3">Feedback</th>
                      <th className="py-3 px-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200 text-xs">
                    {feedbackInvitations.map((invitation) => (
                      <React.Fragment key={invitation.invitation_id}>
                        <tr className="align-top hover:bg-stone-50/70">
                          <td className="py-3 px-3">
                            <p className="font-medium text-zinc-900">{invitation.customer_name}</p>
                            <p className="text-zinc-500">{invitation.customer_email}</p>
                          </td>
                          <td className="py-3 px-3">
                            <p className="text-zinc-900">
                              {getFeedbackCategory(invitation.category)?.label}
                            </p>
                            <p className="mt-1 text-zinc-500">
                              {new Date(invitation.created_at).toLocaleString()}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <p>Email: {invitation.email_delivery_status}</p>
                            <p className="mt-1">Invitation: {invitation.status}</p>
                            {invitation.delivery_error && (
                              <p className="mt-1 max-w-48 text-red-700">{invitation.delivery_error}</p>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            {invitation.feedback_submitted ? (
                              <>
                                <p className="inline-flex items-center gap-1 text-emerald-800">
                                  <Star className="w-3 h-3" />
                                  {invitation.feedback_rating}/5
                                </p>
                                <p className="mt-1 text-zinc-500">
                                  {invitation.feedback_created_at
                                    ? new Date(invitation.feedback_created_at).toLocaleString()
                                    : ''}
                                </p>
                              </>
                            ) : (
                              <span className="text-zinc-500">Not submitted</span>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {invitation.feedback_submitted && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedFeedbackId((current) =>
                                    current === invitation.invitation_id
                                      ? null
                                      : invitation.invitation_id
                                  )
                                }
                                className="inline-flex items-center gap-1 text-amber-800 hover:underline"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {expandedFeedbackId === invitation.invitation_id ? 'Hide' : 'Read'}
                              </button>
                            )}
                            {!invitation.feedback_submitted &&
                              ['PENDING', 'SENT', 'FAILED'].includes(invitation.status) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRevokeFeedbackInvitation(invitation.invitation_id)
                                  }
                                  className="ml-2 text-red-700 hover:underline"
                                >
                                  Revoke
                                </button>
                              )}
                          </td>
                        </tr>
                        {expandedFeedbackId === invitation.invitation_id && (
                          <tr className="bg-stone-50">
                            <td colSpan={5} className="px-4 py-3 text-sm text-zinc-700">
                              <p className="font-medium">Customer response</p>
                              <p className="mt-1 whitespace-pre-wrap">
                                {invitation.feedback_text || 'No written comment.'}
                              </p>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                    {feedbackInvitations.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-sm text-zinc-500">
                          No feedback invitations match these filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Products Tab */}
      {tab === 'products' && (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-zinc-600">
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Price</th>
                  <th className="py-3 px-4 text-right">Stock</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 text-sm">
                {products.map((p) => (
                  <tr key={p.id} className="hover:bg-stone-50/70">
                    <td className="py-3 px-4 font-medium text-zinc-900">{p.name}</td>
                    <td className="py-3 px-4 font-mono-data text-xs text-zinc-500">{p.sku}</td>
                    <td className="py-3 px-4 text-zinc-600">{p.category}</td>
                    <td className="py-3 px-4 text-right font-mono-data tabular-nums">
                      ${p.price.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-data tabular-nums">{p.stock}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditProduct(p)}
                          className="p-1.5 text-zinc-600 hover:text-zinc-900 border border-stone-200 rounded-md"
                          title="Edit Product"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(p.id, p.name)}
                          className="p-1.5 text-red-600 hover:text-red-800 border border-stone-200 rounded-md"
                          title="Delete Product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'returns' && (
        <section className="space-y-5">
          <div className="bg-white border border-stone-200 rounded-xl p-5">
            <label className="relative block max-w-xl">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-zinc-400" />
              <input
                type="search"
                value={returnSearch}
                onChange={(event) => setReturnSearch(event.target.value)}
                placeholder="Search customer name, email, or order ID"
                className="w-full pl-9 pr-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </label>
            <p className="mt-3 text-xs text-zinc-500">
              Refunds are simulated prototype operations; no bank or payment gateway is contacted.
            </p>
          </div>
          {returnLoading ? (
            <div className="bg-white border border-stone-200 rounded-xl p-8 text-sm text-zinc-500">
              Loading return requests...
            </div>
          ) : returnRequests.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-xl p-8 text-sm text-zinc-500">
              No return requests found.
            </div>
          ) : (
            returnRequests.map((request) => (
              <article key={request.id} className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="font-mono-data text-sm font-semibold text-zinc-900">
                      Return {request.id}
                    </h2>
                    <p className="mt-1 text-xs text-zinc-600">
                      {request.customer_name} · {request.customer_email} · Order {request.order_id}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Created {new Date(request.created_at).toLocaleString()}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 bg-amber-50 text-amber-800 rounded-full text-xs font-semibold">
                    {request.status}
                  </span>
                </div>
                <div className="mt-4 grid md:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs font-semibold text-zinc-700">Reason</p>
                    <p className="text-zinc-600">{request.reason}</p>
                    {request.description && <p className="mt-1 text-xs text-zinc-500">{request.description}</p>}
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-zinc-700">Requested items</p>
                    <ul className="text-zinc-600">
                      {request.items.map((item) => (
                        <li key={item.id}>
                          {item.product_name} × {item.quantity} · ${item.requested_return_amount.toFixed(2)}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                {request.refund_reference && (
                  <div className="mt-3 p-3 bg-blue-50 rounded-lg text-xs text-blue-900">
                    Simulated refund {request.refund_reference} · {request.refund_currency} {request.refund_amount?.toFixed(2)} · {request.refund_status}
                    {request.transaction_reference ? ` · Original transaction ${request.transaction_reference}` : ''}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  {request.status === 'REQUESTED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void updateReturnStatus(request.id, 'APPROVED')}
                        className="px-3 py-2 bg-emerald-700 text-white rounded-lg text-xs"
                      >
                        Approve
                      </button>
                      <label className="text-xs text-zinc-600">
                        Rejection reason
                        <input
                          required
                          maxLength={500}
                          value={rejectionReasons[request.id] || ''}
                          onChange={(event) =>
                            setRejectionReasons((current) => ({ ...current, [request.id]: event.target.value }))
                          }
                          className="mt-1 block px-3 py-2 border border-stone-300 rounded-lg"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={!rejectionReasons[request.id]?.trim()}
                        onClick={() =>
                          void updateReturnStatus(request.id, 'REJECTED', rejectionReasons[request.id])
                        }
                        className="px-3 py-2 bg-red-700 text-white rounded-lg text-xs disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {request.status === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => void updateReturnStatus(request.id, 'RETURN_RECEIVED')}
                      className="px-3 py-2 bg-zinc-900 text-white rounded-lg text-xs"
                    >
                      Mark return received
                    </button>
                  )}
                  {request.status === 'RETURN_RECEIVED' && (
                    <button
                      type="button"
                      onClick={() => void initiateReturnRefund(request.id)}
                      className="px-3 py-2 bg-amber-700 text-white rounded-lg text-xs"
                    >
                      Initiate simulated refund
                    </button>
                  )}
                  {request.status === 'REFUND_PENDING' && request.refund_status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() => void completeReturnRefund(request.id)}
                      className="px-3 py-2 bg-emerald-700 text-white rounded-lg text-xs"
                    >
                      Complete simulated refund
                    </button>
                  )}
                </div>
                <div className="mt-4 border-t border-stone-100 pt-3">
                  <p className="text-xs font-semibold text-zinc-700">Request history</p>
                  <ol className="mt-2 space-y-1">
                    {request.history.map((entry, index) => (
                      <li key={`${entry.new_status}-${index}`} className="text-xs text-zinc-500">
                        {entry.new_status} · {entry.changed_by_email} · {new Date(entry.changed_at).toLocaleString()}
                        {entry.reason ? ` · ${entry.reason}` : ''}
                      </li>
                    ))}
                  </ol>
                </div>
              </article>
            ))
          )}
        </section>
      )}

      {/* Security Events Tab */}
      {tab === 'security' && (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200 bg-stone-50 text-xs font-medium text-zinc-600">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Severity</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 text-xs">
                {securityEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-stone-50/70">
                    <td className="py-3 px-4 font-mono-data text-zinc-500 whitespace-nowrap">
                      {new Date(ev.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono-data font-medium text-zinc-900">
                      {ev.event_type}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          ev.severity === 'HIGH'
                            ? 'text-red-700'
                            : ev.severity === 'WARN'
                            ? 'text-amber-700'
                            : 'text-zinc-600'
                        }`}
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {ev.severity}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-zinc-700">{ev.actor_email || 'system'}</td>
                    <td className="py-3 px-4 text-zinc-600">{ev.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SMTP Email Test Tab */}
      {tab === 'smtp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-stone-200 rounded-xl p-6">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-800 mb-2">
              <Mail className="w-4 h-4" />
              Environment Secret Configuration
            </div>
            <h2 className="font-display-store text-lg font-semibold text-zinc-900 mb-1">
              Nodemailer SMTP Transport
            </h2>
            <p className="text-xs text-zinc-600 mb-5">
              Reads <span className="font-mono-data">SMTP_HOST</span>,{' '}
              <span className="font-mono-data">SMTP_PORT</span>,{' '}
              <span className="font-mono-data">SMTP_SECURE</span>,{' '}
              <span className="font-mono-data">SMTP_USER</span>,{' '}
              <span className="font-mono-data">SMTP_PASS</span>, and{' '}
              <span className="font-mono-data">SMTP_FROM</span> from server environment secrets.
              Credentials are never returned to the browser.
            </p>

            {smtpStatus && (
              <div className="space-y-2.5 text-xs border-t border-stone-200 pt-4">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Transport Ready</span>
                  <span
                    className={`font-mono-data font-semibold ${
                      smtpStatus.configured ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {smtpStatus.configured ? 'CONFIGURED' : 'INCOMPLETE'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">SMTP_HOST</span>
                  <span className="font-mono-data text-zinc-900">{smtpStatus.host}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">SMTP_PORT / SMTP_SECURE</span>
                  <span className="font-mono-data tabular-nums text-zinc-900">
                    {smtpStatus.port} / {String(smtpStatus.secure)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">SMTP_FROM</span>
                  <span className="font-mono-data text-zinc-900 truncate max-w-[230px]">
                    {smtpStatus.from}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">SMTP_USER Secret</span>
                  <span className="font-mono-data text-zinc-900">
                    {smtpStatus.user_configured ? 'Set (hidden)' : 'Missing'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">SMTP_PASS Secret</span>
                  <span className="font-mono-data text-zinc-900">
                    {smtpStatus.pass_configured ? 'Set (hidden)' : 'Missing'}
                  </span>
                </div>
                {smtpStatus.missing_vars.length > 0 && (
                  <div className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                    Missing environment variables: {smtpStatus.missing_vars.join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-stone-200 rounded-xl p-6">
            <h2 className="font-display-store text-lg font-semibold text-zinc-900 mb-1">
              Verify Connection &amp; Send Test Email
            </h2>
            <p className="text-xs text-zinc-600 mb-5">
              Verifies the live SMTP TCP/TLS handshake and authentication via{' '}
              <span className="font-mono-data">transporter.verify()</span> before sending a real
              test message to the address below. Delivery is reported as successful only if the SMTP
              server explicitly accepts the recipient.
            </p>

            <form onSubmit={handleRunSmtpTest} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                  Test Recipient Email Address
                </label>
                <input
                  type="email"
                  required
                  value={smtpRecipient}
                  onChange={(e) => setSmtpRecipient(e.target.value)}
                  placeholder="Enter a controlled test inbox address"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900"
                />
              </div>
              <button
                type="submit"
                disabled={smtpTesting}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {smtpTesting ? 'Verifying SMTP & Sending...' : 'Verify SMTP & Send Test Email'}
              </button>
            </form>

            {smtpRequestError && (
              <div className="mt-5 p-4 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{smtpRequestError}</span>
              </div>
            )}

            {smtpResult && (
              <div
                className={`mt-5 p-4 rounded-lg border text-xs space-y-2 ${
                  smtpResult.success
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  {smtpResult.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-700 shrink-0" />
                  )}
                  <span>
                    {smtpResult.success
                      ? `SMTP server accepted test email to ${smtpResult.recipient}`
                      : 'SMTP verification or email delivery failed'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1 font-mono-data">
                  <div>
                    Connection Verified:{' '}
                    <strong>{smtpResult.connection_verified ? 'YES' : 'NO'}</strong>
                  </div>
                  <div>
                    Server Accepted: <strong>{smtpResult.accepted ? 'YES' : 'NO'}</strong>
                  </div>
                </div>

                {smtpResult.message_id && (
                  <div className="font-mono-data">Message ID: {smtpResult.message_id}</div>
                )}
                {smtpResult.smtp_response && (
                  <div className="font-mono-data">SMTP Response: {smtpResult.smtp_response}</div>
                )}
                {smtpResult.error && (
                  <div className="pt-1 font-medium text-red-800">{smtpResult.error}</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      {showProductForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-xl border border-stone-200 p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display-store text-lg font-semibold text-zinc-900">
                {editingProduct ? 'Edit Product' : 'Add New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setShowProductForm(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Product Name</label>
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">SKU</label>
                  <input
                    type="text"
                    required
                    disabled={Boolean(editingProduct)}
                    value={pSku}
                    onChange={(e) => setPSku(e.target.value)}
                    placeholder="KG-AUD-007"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg disabled:bg-stone-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Category</label>
                  <select
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
                  >
                    <option value="Audio">Audio</option>
                    <option value="Keyboards">Keyboards</option>
                    <option value="Lighting">Lighting</option>
                    <option value="Deskware">Deskware</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Price ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={pPrice}
                    onChange={(e) => setPPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Stock</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={pStock}
                    onChange={(e) => setPStock(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Studio Image</label>
                <select
                  value={pImageUrl}
                  onChange={(e) => setPImageUrl(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
                >
                  {GENERATED_PRODUCT_IMAGES.map((img) => (
                    <option key={img.url} value={img.url}>
                      {img.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Description</label>
                <textarea
                  rows={3}
                  required
                  value={pDescription}
                  onChange={(e) => setPDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Specifications (comma-separated)
                </label>
                <input
                  type="text"
                  value={pSpecs}
                  onChange={(e) => setPSpecs(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowProductForm(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 border border-stone-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-zinc-900 rounded-lg hover:bg-zinc-800"
                >
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
