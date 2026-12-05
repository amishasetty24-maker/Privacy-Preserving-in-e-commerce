import React, { useEffect, useMemo, useState } from 'react';
import {
  ShoppingBag,
  Search,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  Truck,
  PackageCheck,
  CreditCard,
  Mail,
  User as UserIcon,
  ArrowRight,
  Copy,
  Download,
  ShieldCheck,
  XCircle,
  Clock,
  Cloud,
  Star,
} from 'lucide-react';
import {
  ecommerceApi,
  ECOM_TOKEN_KEY,
  getEcommerceToken,
  setEcommerceToken,
} from '../../api/client.ts';
import { GoogleSignInButton } from '../../components/GoogleSignInButton.tsx';
import { useFirebase } from '../../contexts/FirebaseContext.tsx';
import type {
  EcommerceUser,
  EmailNotificationLog,
  FeedbackInvitation,
  Order,
  Product,
  ReturnRequestRecord,
} from '../../types/index.ts';
import { getFeedbackCategory } from '../../../shared/feedbackCategories.ts';
import { EcommerceAdminPortal } from './EcommerceAdminPortal.tsx';
import { buildTrackingTimeline, getEffectiveTrackingStatus } from './orderTracking.ts';
import { ReturnsPage } from './ReturnsPage.tsx';
import {
  getCustomerLandingPage,
  getInitialEcommercePage,
  shouldRedirectFeedbackToLogin,
  type EcommercePage,
} from './feedbackRoute.ts';

interface CartEntry {
  product: Product;
  quantity: number;
}

const RETURN_STATUS_LABELS: Record<ReturnRequestRecord['status'], string> = {
  REQUESTED: 'Return requested',
  APPROVED: 'Return approved',
  REJECTED: 'Return rejected',
  RETURN_RECEIVED: 'Return received by store',
  REFUND_PENDING: 'Refund initiated',
  REFUNDED: 'Refund completed',
};

const ProductImage: React.FC<{ src: string; alt: string; className?: string }> = ({
  src,
  alt,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div
        className={`bg-stone-200 flex flex-col items-center justify-center text-stone-500 p-4 ${className}`}
      >
        <ShoppingBag className="w-8 h-8 mb-2 opacity-60" />
        <span className="text-xs text-center font-medium">{alt}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export const EcommerceApp: React.FC<{
  initialTrackOrderId?: string;
  initialFeedbackInvitationId?: string;
  onSendEmailToPhishingChecker: (rawEmail: string) => void;
}> = ({ initialTrackOrderId, initialFeedbackInvitationId, onSendEmailToPhishingChecker }) => {
  const {
    firebaseUser,
    authReady,
    authError,
    googleSignInLoading,
    cloudOrders,
    signInWithGoogle,
    signOutFirebase,
    syncAppUserProfile,
    syncOrderCreated,
    syncOrderPaid,
  } = useFirebase();
  const [page, setPage] = useState<EcommercePage>(() =>
    getInitialEcommercePage(
      initialFeedbackInvitationId,
      initialTrackOrderId,
      window.location.hash
    )
  );
  const [user, setUser] = useState<EcommerceUser | null>(null);
  const [authInitializing, setAuthInitializing] = useState<boolean>(() => Boolean(getEcommerceToken()));
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [pdpQty, setPdpQty] = useState(1);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  const [cart, setCart] = useState<CartEntry[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notifications, setNotifications] = useState<EmailNotificationLog[]>([]);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [trackInput, setTrackInput] = useState(initialTrackOrderId || '');
  const [trackedOrder, setTrackedOrder] = useState<Order | null>(null);
  const [trackedReturnRequests, setTrackedReturnRequests] = useState<ReturnRequestRecord[]>([]);
  const [trackedReturnOrderId, setTrackedReturnOrderId] = useState<string | null>(null);
  const [trackedReturnError, setTrackedReturnError] = useState('');
  const [feedbackInvitation, setFeedbackInvitation] = useState<FeedbackInvitation | null>(null);
  const [feedbackInvitationError, setFeedbackInvitationError] = useState('');
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  const [flashMessage, setFlashMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Auth form fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regPhone, setRegPhone] = useState('');

  // Checkout / Profile fields
  const [checkoutAddress, setCheckoutAddress] = useState('');
  const [checkoutMethod, setCheckoutMethod] = useState('Simulated Card •••• 4242');
  const [profileName, setProfileName] = useState('');
  const [profileAddress, setProfileAddress] = useState('');
  const [profilePhone, setProfilePhone] = useState('');

  const loadProducts = async () => {
    try {
      const res = await ecommerceApi.get<{ products: Product[] }>('/products');
      setProducts(res.products);
    } catch {
      // handled gracefully
    }
  };

  const loadCustomerWorkspace = async () => {
    try {
      const [ordRes, notifRes] = await Promise.all([
        ecommerceApi.get<{ orders: Order[] }>('/orders', true),
        ecommerceApi.get<{ notifications: EmailNotificationLog[] }>('/notifications', true),
      ]);
      setOrders(ordRes.orders);
      setNotifications(notifRes.notifications);
    } catch {
      // ignore if not logged in
    }
  };

  useEffect(() => {
    loadProducts();
    const token = getEcommerceToken();
    if (token) {
      ecommerceApi
        .get<{ user: EcommerceUser }>('/auth/me', true)
        .then((res) => {
          setUser(res.user);
          setProfileName(res.user.name);
          setProfileAddress(res.user.address || '');
          setProfilePhone(res.user.phone || '');
          setCheckoutAddress(res.user.address || '');
          if (res.user.role === 'admin') {
            setPage('admin');
          } else {
            loadCustomerWorkspace();
            if (initialFeedbackInvitationId) setPage('feedback');
          }
        })
        .catch(() => {
          setEcommerceToken(null);
        })
        .finally(() => {
          setAuthInitializing(false);
        });
    } else {
      setAuthInitializing(false);
    }
  }, []);

  useEffect(() => {
    const clearSession = () => {
      setUser(null);
      setOrders([]);
      setNotifications([]);
      setTrackedOrder(null);
      setActiveOrder(null);
      setFeedbackInvitation(null);
      setFeedbackInvitationError('');
      setPage((current) =>
        ['admin', 'checkout', 'feedback', 'notifications', 'orders', 'payment', 'profile', 'returns'].includes(
          current
        )
          ? 'login'
          : current
      );
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== ECOM_TOKEN_KEY) return;
      if (!event.newValue) {
        clearSession();
        return;
      }

      const token = event.newValue;
      void ecommerceApi
        .get<{ user: EcommerceUser }>('/auth/me', true)
        .then(({ user: nextUser }) => {
          if (getEcommerceToken() !== token) return;
          setUser(nextUser);
          setProfileName(nextUser.name);
          setProfileAddress(nextUser.address || '');
          setProfilePhone(nextUser.phone || '');
          setCheckoutAddress(nextUser.address || '');
          if (nextUser.role === 'admin') {
            setPage('admin');
          } else {
            void loadCustomerWorkspace();
            setPage((current) => (current === 'admin' ? getCustomerLandingPage(undefined, cart.length > 0) : current));
          }
        })
        .catch(() => {
          if (getEcommerceToken() === token) {
            setEcommerceToken(null);
            clearSession();
            setErrorMessage('Your Kanso Goods session is no longer valid. Please sign in again.');
          }
        });
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [cart.length]);

  useEffect(() => {
    if (
      page === 'feedback' &&
      shouldRedirectFeedbackToLogin(
        initialFeedbackInvitationId,
        authInitializing,
        user?.role
      )
    ) {
      setPage('login');
    }
  }, [page, initialFeedbackInvitationId, authInitializing, user]);

  useEffect(() => {
    if (page !== 'feedback' || !initialFeedbackInvitationId || user?.role !== 'customer') {
      return;
    }

    let active = true;
    setFeedbackLoading(true);
    setFeedbackInvitation(null);
    setFeedbackInvitationError('');
    ecommerceApi
      .get<{ invitation: FeedbackInvitation }>(
        `/feedback-invitations/${encodeURIComponent(initialFeedbackInvitationId)}`,
        true
      )
      .then((res) => {
        if (active) {
          setFeedbackInvitation(res.invitation);
          setFeedbackRating(res.invitation.review_rating || 5);
        }
      })
      .catch((error) => {
        if (active) {
          setFeedbackInvitationError(
            error instanceof Error ? error.message : 'Unable to load feedback invitation.'
          );
        }
      })
      .finally(() => {
        if (active) setFeedbackLoading(false);
      });

    return () => {
      active = false;
    };
  }, [page, initialFeedbackInvitationId, user]);

  useEffect(() => {
    if (initialTrackOrderId) {
      setTrackInput(initialTrackOrderId);
      setPage('track');
    }
  }, [initialTrackOrderId]);

  useEffect(() => {
    if (page !== 'track' || !user || !trackedOrder) return;
    let active = true;
    const refreshTrackedOrder = async () => {
      try {
        const res = await ecommerceApi.get<{ order: Order }>(
          `/orders/${encodeURIComponent(trackedOrder.id)}`,
          true
        );
        if (active) {
          setTrackedOrder((current) =>
            current?.id === res.order.id
              ? { ...res.order, items: res.order.items || current.items }
              : current
          );
        }
      } catch {
        // Keep the last known tracking status during brief connection failures.
      }
    };
    const timer = window.setInterval(refreshTrackedOrder, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [page, user, trackedOrder?.id]);

  useEffect(() => {
    if (page !== 'track' || !user || !trackedOrder) return;
    let active = true;
    const orderId = trackedOrder.id;
    setTrackedReturnOrderId(orderId);
    setTrackedReturnRequests([]);
    setTrackedReturnError('');
    void ecommerceApi
      .get<{ return_requests: ReturnRequestRecord[] }>(
        `/orders/${encodeURIComponent(orderId)}/returns`,
        true
      )
      .then(({ return_requests }) => {
        if (active) setTrackedReturnRequests(return_requests);
      })
      .catch((error: unknown) => {
        if (active) {
          setTrackedReturnError(
            error instanceof Error
              ? `Return & refund status could not be loaded: ${error.message}`
              : 'Return & refund status could not be loaded.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [page, user?.id, trackedOrder?.id]);

  useEffect(() => {
    if (
      page !== 'track' ||
      !user ||
      !initialTrackOrderId ||
      trackInput !== initialTrackOrderId ||
      trackedOrder?.id === initialTrackOrderId
    ) {
      return;
    }
    let active = true;
    void ecommerceApi
      .get<{ order: Order }>(`/orders/${encodeURIComponent(initialTrackOrderId)}`, true)
      .then(({ order }) => {
        if (active) setTrackedOrder(order);
      })
      .catch((error: unknown) => {
        if (active) {
          setTrackedOrder(null);
          setErrorMessage(error instanceof Error ? error.message : 'Unable to locate order.');
        }
      });
    return () => {
      active = false;
    };
  }, [page, user?.id, initialTrackOrderId, trackInput, trackedOrder?.id]);

  useEffect(() => {
    if (authInitializing) return;

    if (user && (page === 'login' || page === 'register')) {
      if (user.role === 'admin') {
        setPage('admin');
      } else {
        setPage(getCustomerLandingPage(initialFeedbackInvitationId, cart.length > 0));
      }
      return;
    }

    const protectedCustomerPages: EcommercePage[] = [
      'checkout',
      'payment',
      'orders',
      'notifications',
      'profile',
    ];
    if (protectedCustomerPages.includes(page) && (!user || user.role !== 'customer')) {
      setErrorMessage('Please sign in to your customer account to access this section.');
      setPage('login');
    }
  }, [authInitializing, user, page, cart.length]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchCat = categoryFilter === 'All' || p.category === categoryFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [products, categoryFilter, searchQuery]);

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [cart]
  );

  const addToCart = (product: Product, qty = 1) => {
    setErrorMessage('');
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        return prev.map((c) =>
          c.product.id === product.id
            ? { ...c, quantity: Math.min(product.stock, c.quantity + qty) }
            : c
        );
      }
      return [...prev, { product, quantity: Math.min(product.stock, qty) }];
    });
    setFlashMessage(`Added ${product.name} to your cart.`);
  };

  const updateCartQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.product.id === productId
            ? { ...c, quantity: Math.min(c.product.stock, c.quantity + delta) }
            : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const handleCustomerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await ecommerceApi.post<{ token: string; user: EcommerceUser }>('/auth/login', {
        email: loginEmail,
        password: loginPassword,
      });
      setEcommerceToken(res.token);
      setUser(res.user);
      setProfileName(res.user.name);
      setProfileAddress(res.user.address || '');
      setProfilePhone(res.user.phone || '');
      setCheckoutAddress(res.user.address || '');
      await loadCustomerWorkspace();
      setPage(cart.length > 0 ? 'cart' : 'shop');
      setFlashMessage(`Welcome back, ${res.user.name}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Login failed.');
    }
  };

  const handleCustomerRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await ecommerceApi.post<{ token: string; user: EcommerceUser }>(
        '/auth/register',
        {
          name: regName,
          email: regEmail,
          password: regPassword,
          address: regAddress,
          phone: regPhone,
        }
      );
      setEcommerceToken(res.token);
      setUser(res.user);
      setProfileName(res.user.name);
      setProfileAddress(regAddress);
      setProfilePhone(regPhone);
      setCheckoutAddress(regAddress);
      await loadCustomerWorkspace();
      setPage(getCustomerLandingPage(initialFeedbackInvitationId, false));
      setFlashMessage('Account registered successfully.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Registration failed.');
    }
  };

  const handleGoogleCustomerAuth = async () => {
    if (googleAuthBusy || googleSignInLoading) {
      return;
    }
    setErrorMessage('');
    setFlashMessage('');
    setGoogleAuthBusy(true);
    try {
      const outcome = await signInWithGoogle();
      if (!outcome.ok) {
        setErrorMessage(outcome.error);
        return;
      }

      try {
        const res = await ecommerceApi.post<{ token: string; user: EcommerceUser }>(
          '/auth/google',
          { idToken: outcome.idToken }
        );
        setEcommerceToken(res.token);
        setUser(res.user);
        setProfileName(res.user.name);
        setProfileAddress(res.user.address || '');
        setProfilePhone(res.user.phone || '');
        setCheckoutAddress(res.user.address || '');
        await loadCustomerWorkspace();
        void syncAppUserProfile('ecommerce_users', outcome.user).catch(() => {});
        setPage(getCustomerLandingPage(initialFeedbackInvitationId, cart.length > 0));
        setFlashMessage(`Signed in to Kanso Goods as ${res.user.name}.`);
      } catch (backendErr) {
        await signOutFirebase().catch(() => {});
        setErrorMessage(
          backendErr instanceof Error
            ? backendErr.message
            : 'Unable to complete Kanso Goods Google Sign-In.'
        );
      }
    } finally {
      setGoogleAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setEcommerceToken(null);
    setUser(null);
    setOrders([]);
    setNotifications([]);
    setTrackedOrder(null);
    setActiveOrder(null);
    if (firebaseUser) {
      void signOutFirebase().catch(() => {});
    }
    setFlashMessage('Signed out of Kanso Goods.');
    setPage('home');
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initialFeedbackInvitationId || user?.role !== 'customer') return;

    setErrorMessage('');
    setFlashMessage('');
    setFeedbackSubmitting(true);
    try {
      await ecommerceApi.post(
        `/feedback-invitations/${encodeURIComponent(initialFeedbackInvitationId)}/reviews`,
        { rating: feedbackRating, feedback: feedbackText },
        true
      );
      setFeedbackInvitation((current) =>
        current ? { ...current, status: 'COMPLETED', review_submitted: true, review_rating: feedbackRating } : current
      );
      setFlashMessage('Thank you. Your feedback has been recorded.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to submit feedback.');
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await ecommerceApi.post<{
        order: Order;
        items: Order['items'];
        email_notification?: {
          delivered: boolean;
          deliveryMode: string;
          messageId: string | null;
          errorMessage: string;
        };
      }>(
        '/orders',
        {
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          shippingAddress: checkoutAddress,
          paymentMethod: checkoutMethod,
        },
        true
      );
      const createdOrder: Order = { ...res.order, items: res.items };
      setActiveOrder(createdOrder);
      setCart([]);
      await Promise.all([loadProducts(), loadCustomerWorkspace()]);
      if (firebaseUser) {
        try {
          await syncOrderCreated({
            orderId: createdOrder.id,
            customerName: user?.name || 'Customer',
            totalAmount: createdOrder.total_amount,
            itemCount: createdOrder.items.reduce((sum, item) => sum + item.quantity, 0),
          });
        } catch (syncErr) {
          setErrorMessage(
            syncErr instanceof Error ? syncErr.message : 'Unable to sync order to Firestore.'
          );
        }
      }
      setPage('payment');
      if (res.email_notification?.delivered) {
        setFlashMessage(
          `Order ${createdOrder.id} placed and confirmation email accepted by SMTP server. Complete simulated payment below.`
        );
      } else {
        setFlashMessage(
          `Order ${createdOrder.id} placed. Complete simulated payment below.`
        );
        if (res.email_notification?.errorMessage) {
          setErrorMessage(
            `Order email logged in history, but SMTP delivery failed: ${res.email_notification.errorMessage}`
          );
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to place order.');
    }
  };

  const handleSimulatedPayment = async (orderId: string) => {
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await ecommerceApi.post<{
        order: Order;
        email_notification?: {
          delivered: boolean;
          deliveryMode: string;
          messageId: string | null;
          errorMessage: string;
        };
      }>(`/orders/${orderId}/pay`, {}, true);
      setActiveOrder((prev) => (prev ? { ...prev, ...res.order } : res.order));
      await loadCustomerWorkspace();
      if (firebaseUser) {
        try {
          await syncOrderPaid(orderId);
        } catch (syncErr) {
          setErrorMessage(
            syncErr instanceof Error ? syncErr.message : 'Unable to sync payment to Firestore.'
          );
        }
      }
      setTrackedOrder({ ...res.order, items: activeOrder?.items || [] });
      setTrackInput(orderId);
      rememberTrackedOrder(orderId);
      setPage('track');
      if (res.email_notification?.delivered) {
        setFlashMessage(
          `Simulated payment confirmed for ${orderId}. Confirmation email was accepted by the SMTP server.`
        );
      } else {
        setFlashMessage(
          `Simulated payment confirmed for ${orderId}. Email content saved to Email Notification History.`
        );
        setErrorMessage(
          `Payment recorded, but external SMTP email delivery failed: ${
            res.email_notification?.errorMessage || 'Mail server did not accept the message.'
          }`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Payment confirmation failed.');
    }
  };

  const rememberTrackedOrder = (orderId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('app', 'ecommerce');
    url.searchParams.set('track', orderId);
    window.history.replaceState({}, '', url.toString());
  };

  const handleLookupOrder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMessage('');
    if (!trackInput.trim()) return;
    try {
      const res = await ecommerceApi.get<{ order: Order }>(
        `/orders/${encodeURIComponent(trackInput.trim())}`,
        true
      );
      setTrackedOrder(res.order);
      rememberTrackedOrder(res.order.id);
    } catch (err) {
      setTrackedOrder(null);
      setErrorMessage(err instanceof Error ? err.message : 'Unable to locate order.');
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await ecommerceApi.put<{ user: EcommerceUser }>('/profile', {
        name: profileName,
        address: profileAddress,
        phone: profilePhone,
      });
      setUser(res.user);
      setCheckoutAddress(res.user.address || '');
      setFlashMessage('Profile details saved.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  };

  const buildRawEml = (n: EmailNotificationLog) => {
    return [
      `From: Kanso Goods <${n.sender_email}>`,
      `To: ${n.recipient_email}`,
      `Subject: ${n.subject}`,
      `Date: ${new Date(n.created_at).toUTCString()}`,
      `MIME-Version: 1.0`,
      `Content-Type: text/plain; charset=UTF-8`,
      ``,
      n.body_text,
    ].join('\n');
  };

  const downloadEmlFile = (n: EmailNotificationLog) => {
    const eml = buildRawEml(n);
    const blob = new Blob([eml], { type: 'message/rfc822' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${n.order_id}_${n.order_status}.eml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const trackingTimeline = trackedOrder
    ? buildTrackingTimeline(
        trackedOrder,
        trackedReturnOrderId === trackedOrder.id ? trackedReturnRequests : []
      )
    : [];

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-zinc-900 font-body-store">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-stone-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setPage('home')}
            className="font-display-store text-xl font-bold tracking-tight text-zinc-900 whitespace-nowrap shrink-0"
          >
            Kanso Goods
          </button>

          {page !== 'admin' && (
  <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-600">
            <button
              type="button"
              onClick={() => setPage('shop')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 ${
                page === 'shop' || page === 'product' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Catalog
            </button>
            <button
              type="button"
              onClick={() => setPage(user?.role === 'customer' ? 'orders' : 'login')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 ${
                page === 'orders' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              My Orders
            </button>
            <button
              type="button"
              onClick={() => setPage(user?.role === 'customer' ? 'returns' : 'login')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 ${
                page === 'returns' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Returns
            </button>
            <button
              type="button"
              onClick={() => setPage('track')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 ${
                page === 'track' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Track Order
            </button>
            <button
              type="button"
              onClick={() => setPage(user?.role === 'customer' ? 'notifications' : 'login')}
              className={`hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0 ${
                page === 'notifications' ? 'text-zinc-900 underline underline-offset-4' : ''
              }`}
            >
              Email History
            </button>
            {user?.role === 'admin' && (
  <button
    type="button"
    onClick={() => setPage('admin')}
    className="hover:text-zinc-900 transition-colors whitespace-nowrap shrink-0"
  >
    Store Admin
  </button>
)}
          </nav>
        )}
          <div className="flex items-center gap-3 shrink-0">
            {user?.role === 'customer' ? (
              <button
                type="button"
                onClick={() => setPage('profile')}
                className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-900 whitespace-nowrap shrink-0"
              >
                {user.photo_url ? (
                  <img
                    src={user.photo_url}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded-full object-cover border border-stone-300"
                  />
                ) : (
                  <UserIcon className="w-3.5 h-3.5" />
                )}
                {user.name.split(' ')[0]}
              </button>
            ) : (
              !user && (
                <button
                  type="button"
                  onClick={() => setPage('login')}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 border border-stone-300 rounded-lg hover:bg-stone-50 whitespace-nowrap shrink-0"
                >
                  <UserIcon className="w-3.5 h-3.5" />
                  Sign In
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => setPage('cart')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Cart ({cartCount})
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Secondary Quick Nav */}
      <div className="md:hidden border-b border-stone-200 bg-white px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-zinc-600">
        <button type="button" onClick={() => setPage('shop')} className="whitespace-nowrap shrink-0">
          Catalog
        </button>
        <button
          type="button"
          onClick={() => setPage(user?.role === 'customer' ? 'orders' : 'login')}
          className="whitespace-nowrap shrink-0"
        >
          My Orders
        </button>
        <button
          type="button"
          onClick={() => setPage(user?.role === 'customer' ? 'returns' : 'login')}
          className="whitespace-nowrap shrink-0"
        >
          Returns
        </button>
        <button type="button" onClick={() => setPage('track')} className="whitespace-nowrap shrink-0">
          Track
        </button>
        <button
          type="button"
          onClick={() => setPage(user?.role === 'customer' ? 'notifications' : 'login')}
          className="whitespace-nowrap shrink-0"
        >
          Emails
        </button>
        <button type="button" onClick={() => setPage('admin')} className="whitespace-nowrap shrink-0">
          Admin
        </button>
      </div>

      {/* Global Feedback Banner */}
      {(flashMessage || errorMessage) && page !== 'admin' && (
        <div className="max-w-7xl mx-auto px-6 pt-4">
          {flashMessage && (
            <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {flashMessage}
              </span>
              <button
                type="button"
                onClick={() => setFlashMessage('')}
                className="text-xs font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {errorMessage && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage('')}
                className="text-xs font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* PAGE: ADMIN PORTAL */}
      {page === 'admin' && (
        <EcommerceAdminPortal
          adminUser={user?.role === 'admin' ? user : null}
          onAdminLogin={(admin) => {
            setUser(admin);
            setFlashMessage('');
            setErrorMessage('');
          }}
          onLogout={handleLogout}
          onBackToStore={() => setPage('home')}
        />
      )}

      {/* PAGE: HOME */}
      {page === 'home' && (
        <main>
          <section className="max-w-7xl mx-auto px-6 py-12 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-5 flex flex-col justify-center">
                <p className="text-xs font-medium text-amber-800 mb-3">
                  Studio Hardware &amp; Workspace Objects
                </p>
                <h1
                  className="font-display-store font-semibold text-zinc-900 tracking-tight leading-[1.08] mb-5"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
                >
                  Precision tools built for calm, focused desks.
                </h1>
                <p className="text-base text-zinc-600 leading-relaxed mb-8 max-w-lg">
                  Machined aluminum audio instruments, mechanical keyboards, and architectural lighting
                  crafted in small batches with real-time verified order notifications.
                </p>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setPage('shop')}
                    className="inline-flex items-center gap-2 px-6 py-3 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 transition-colors"
                  >
                    Browse Collection
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  {!user ? (
                    <button
                      type="button"
                      onClick={() => setPage('login')}
                      className="px-5 py-3 text-sm font-medium text-zinc-800 border border-stone-300 rounded-lg hover:bg-white transition-colors"
                    >
                      Customer Sign In
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPage('orders')}
                      className="px-5 py-3 text-sm font-medium text-zinc-800 border border-stone-300 rounded-lg hover:bg-white transition-colors"
                    >
                      View My Orders
                    </button>
                  )}
                </div>
              </div>
              <div className="lg:col-span-7">
                <div className="h-full min-h-[320px] rounded-xl overflow-hidden border border-stone-200 bg-stone-100">
                  <ProductImage
                    src="/src/assets/images/hero_kanso_studio_1794837523838.jpg"
                    alt="Kanso Goods minimalist workspace hardware showcase"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Featured Products */}
          <section className="max-w-7xl mx-auto px-6 py-12 border-t border-stone-200">
            <div className="flex items-end justify-between mb-8">
              <div>
                <h2 className="font-display-store text-2xl font-semibold text-zinc-900">
                  Featured Objects
                </h2>
                <p className="text-sm text-zinc-600 mt-1">
                  In-stock hardware ready for verified studio dispatch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPage('shop')}
                className="text-sm font-medium text-amber-800 hover:underline whitespace-nowrap shrink-0"
              >
                View All Products
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {products.slice(0, 3).map((product) => (
                <div
                  key={product.id}
                  className="bg-white border border-stone-200 rounded-xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProduct(product);
                      setPdpQty(1);
                      setPage('product');
                    }}
                    className="aspect-[4/3] w-full bg-stone-100 overflow-hidden text-left"
                  >
                    <ProductImage
                      src={product.image_url}
                      alt={product.name}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="p-5 flex-1 flex flex-col">
                    <div className="text-xs text-zinc-500 mb-1.5">
                      <span>{product.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono-data">{product.sku}</span>
                    </div>
                    <h3 className="text-base font-semibold text-zinc-900 mb-2">{product.name}</h3>
                    <div className="mt-auto pt-3 flex items-center justify-between border-t border-stone-100">
                      <span className="font-mono-data tabular-nums text-base font-semibold text-zinc-900">
                        ${product.price.toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => addToCart(product, 1)}
                        className="px-3.5 py-1.5 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800"
                      >
                        Add to Cart
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Craftsmanship & Order Integrity Section */}
          <section className="max-w-7xl mx-auto px-6 py-12 border-t border-stone-200">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 mb-2">
                  Genuine Order Emails
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Every order placement, payment confirmation, and shipping update dispatches a
                  signed order notification with your unique Order ID and live tracking URL.
                </p>
              </div>
              <div>
                <h3 className="text-base font-semibold text-zinc-900 mb-2">
                  End-to-End Fulfillment Tracking
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Track every stage from ORDER_PLACED through PAYMENT_CONFIRMED, SHIPPED,
                  OUT_FOR_DELIVERY, and DELIVERED inside your isolated customer portal.
                </p>
              </div>
              <div>
                <h3 className="text-base font-semibold text-zinc-900 mb-2">
                  Phishing Verification Ready
                </h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Suspicious shipping emails can be verified through AegisMail without exposing your
                  passwords, payment methods, or private customer account records.
                </p>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* PAGE: PRODUCT LISTING */}
      {page === 'shop' && (
        <main className="max-w-7xl mx-auto px-6 py-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
            <div>
              <h1 className="font-display-store text-3xl font-semibold text-zinc-900">
                Studio Catalog
              </h1>
              <p className="text-sm text-zinc-600 mt-1">
                Filter by craft category or search hardware specifications.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search products..."
                  className="pl-9 pr-4 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900 w-60"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-stone-200/70 rounded-lg">
                {['All', 'Audio', 'Keyboards', 'Lighting', 'Deskware'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      categoryFilter === cat
                        ? 'bg-white text-zinc-900 shadow-sm'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredProducts.map((product) => (
              <div
                key={product.id}
                className="bg-white border border-stone-200 rounded-xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedProduct(product);
                    setPdpQty(1);
                    setPage('product');
                  }}
                  className="aspect-[4/3] w-full bg-stone-100 overflow-hidden text-left"
                >
                  <ProductImage
                    src={product.image_url}
                    alt={product.name}
                    className="w-full h-full object-cover"
                  />
                </button>
                <div className="p-5 flex-1 flex flex-col">
                  <div className="text-xs text-zinc-500 mb-1.5">
                    <span>{product.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono-data">{product.sku}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{product.stock > 0 ? `${product.stock} in stock` : 'Out of stock'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProduct(product);
                      setPdpQty(1);
                      setPage('product');
                    }}
                    className="text-left text-base font-semibold text-zinc-900 hover:text-amber-800 mb-2"
                  >
                    {product.name}
                  </button>
                  <p className="text-sm text-zinc-600 line-clamp-2 mb-4">{product.description}</p>
                  <div className="mt-auto pt-3 flex items-center justify-between border-t border-stone-100">
                    <span className="font-mono-data tabular-nums text-base font-semibold text-zinc-900">
                      ${product.price.toFixed(2)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProduct(product);
                          setPdpQty(1);
                          setPage('product');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-zinc-700 border border-stone-300 rounded-lg hover:bg-stone-50"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        disabled={product.stock <= 0}
                        onClick={() => addToCart(product, 1)}
                        className="px-3.5 py-1.5 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-40"
                      >
                        Add to Cart
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {filteredProducts.length === 0 && (
            <div className="py-16 text-center bg-white border border-stone-200 rounded-xl">
              <p className="text-sm text-zinc-600">No products match your search or filter.</p>
            </div>
          )}
        </main>
      )}

      {/* PAGE: PRODUCT DETAILS (PDP) */}
      {page === 'product' && selectedProduct && (
        <main className="max-w-6xl mx-auto px-6 py-10">
          <button
            type="button"
            onClick={() => setPage('shop')}
            className="text-xs font-medium text-zinc-600 hover:text-zinc-900 mb-6 inline-block"
          >
            ← Back to Catalog
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-7 bg-white border border-stone-200 rounded-xl overflow-hidden aspect-[4/3]">
              <ProductImage
                src={selectedProduct.image_url}
                alt={selectedProduct.name}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="lg:col-span-5 bg-white border border-stone-200 rounded-xl p-7">
              <div className="text-xs text-zinc-500 mb-2">
                <span>{selectedProduct.category}</span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono-data">{selectedProduct.sku}</span>
                <span aria-hidden="true"> · </span>
                <span>{selectedProduct.stock > 0 ? `${selectedProduct.stock} available` : 'Sold out'}</span>
              </div>
              <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-3">
                {selectedProduct.name}
              </h1>
              <p className="font-mono-data tabular-nums text-2xl font-semibold text-zinc-900 mb-4">
                ${selectedProduct.price.toFixed(2)}
              </p>
              <p className="text-sm text-zinc-600 leading-relaxed mb-6">
                {selectedProduct.description}
              </p>

              {selectedProduct.specs.length > 0 && (
                <div className="mb-6 pt-5 border-t border-stone-200">
                  <h2 className="text-xs font-semibold text-zinc-900 mb-3">Specifications</h2>
                  <ul className="space-y-2 text-sm text-zinc-600">
                    {selectedProduct.specs.map((spec, idx) => (
                      <li key={idx} className="flex items-center gap-2">
                        <span className="text-amber-800">•</span>
                        <span>{spec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex items-center gap-4 pt-5 border-t border-stone-200">
                <div className="flex items-center border border-stone-300 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPdpQty((q) => Math.max(1, q - 1))}
                    className="p-2.5 text-zinc-600 hover:text-zinc-900"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="px-4 font-mono-data tabular-nums text-sm font-medium">
                    {pdpQty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPdpQty((q) => Math.min(selectedProduct.stock, q + 1))}
                    className="p-2.5 text-zinc-600 hover:text-zinc-900"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={selectedProduct.stock <= 0}
                  onClick={() => {
                    addToCart(selectedProduct, pdpQty);
                    setPage('cart');
                  }}
                  className="flex-1 py-3 px-5 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-40"
                >
                  Add to Cart
                </button>
              </div>
            </div>
          </div>
        </main>
      )}

      {/* PAGE: SHOPPING CART */}
      {page === 'cart' && (
        <main className="max-w-4xl mx-auto px-6 py-10">
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-6">
            Shopping Cart
          </h1>

          {cart.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-xl p-12 text-center">
              <p className="text-sm text-zinc-600 mb-5">Your shopping cart is currently empty.</p>
              <button
                type="button"
                onClick={() => setPage('shop')}
                className="px-5 py-2.5 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Explore Products
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-8 bg-white border border-stone-200 rounded-xl divide-y divide-stone-200">
                {cart.map((item) => (
                  <div key={item.product.id} className="p-5 flex items-center gap-4">
                    <div className="w-20 h-16 rounded-lg overflow-hidden bg-stone-100 shrink-0">
                      <ProductImage
                        src={item.product.image_url}
                        alt={item.product.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-900 truncate">
                        {item.product.name}
                      </h3>
                      <p className="text-xs text-zinc-500 font-mono-data">
                        ${item.product.price.toFixed(2)} each
                      </p>
                    </div>
                    <div className="flex items-center border border-stone-300 rounded-lg">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.product.id, -1)}
                        className="p-1.5 text-zinc-600 hover:text-zinc-900"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-3 text-xs font-mono-data tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.product.id, 1)}
                        className="p-1.5 text-zinc-600 hover:text-zinc-900"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.product.id, -item.quantity)}
                      className="p-2 text-zinc-400 hover:text-red-600"
                      title="Remove item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-4 bg-white border border-stone-200 rounded-xl p-6 h-fit">
                <h2 className="text-base font-semibold text-zinc-900 mb-4">Order Summary</h2>
                <div className="space-y-2 text-sm border-b border-stone-200 pb-4 mb-4">
                  <div className="flex justify-between text-zinc-600">
                    <span>Subtotal ({cartCount} items)</span>
                    <span className="font-mono-data tabular-nums">${cartSubtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-600">
                    <span>Verified Studio Shipping</span>
                    <span>Complimentary</span>
                  </div>
                </div>
                <div className="flex justify-between text-base font-semibold text-zinc-900 mb-6">
                  <span>Total</span>
                  <span className="font-mono-data tabular-nums">${cartSubtotal.toFixed(2)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!user || user.role !== 'customer') {
                      setFlashMessage('Please sign in as a customer to complete checkout.');
                      setPage('login');
                    } else {
                      setPage('checkout');
                    }
                  }}
                  className="w-full py-3 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
                >
                  Proceed to Checkout
                </button>
              </div>
            </div>
          )}
        </main>
      )}

      {/* PAGE: CHECKOUT */}
      {page === 'checkout' && user?.role === 'customer' && (
        <main className="max-w-3xl mx-auto px-6 py-10">
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-6">Checkout</h1>
          <form
            onSubmit={handlePlaceOrder}
            className="bg-white border border-stone-200 rounded-xl p-7 space-y-6"
          >
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 mb-3">Customer &amp; Delivery</h2>
              <p className="text-xs text-zinc-500 mb-4">
                Order notifications will be addressed to {user.email}.
              </p>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Shipping Address
              </label>
              <textarea
                rows={3}
                required
                value={checkoutAddress}
                onChange={(e) => setCheckoutAddress(e.target.value)}
                placeholder="Street address, suite, city, state, postal code"
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Payment Method
              </label>
              <select
                value={checkoutMethod}
                onChange={(e) => setCheckoutMethod(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg bg-white"
              >
                <option value="Simulated Card •••• 4242">Simulated Card •••• 4242</option>
                <option value="Simulated Bank Transfer">Simulated Bank Transfer</option>
                <option value="Demo Test Order (Simulated)">Demo Test Order (Simulated)</option>
              </select>
            </div>

            <div className="pt-4 border-t border-stone-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-zinc-500">Order Total</p>
                <p className="text-xl font-mono-data tabular-nums font-semibold text-zinc-900">
                  ${cartSubtotal.toFixed(2)}
                </p>
              </div>
              <button
                type="submit"
                className="px-6 py-3 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Place Order
              </button>
            </div>
          </form>
        </main>
      )}

      {/* PAGE: SIMULATED PAYMENT */}
      {page === 'payment' && activeOrder && (
        <main className="max-w-xl mx-auto px-6 py-12">
          <div className="bg-white border border-stone-200 rounded-xl p-8">
            <div className="flex items-center gap-2 text-amber-800 text-xs font-medium mb-2">
              <CreditCard className="w-4 h-4" />
              Simulated Payment Gateway
            </div>
            <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-2">
              Confirm Payment for {activeOrder.id}
            </h1>
            <p className="text-sm text-zinc-600 mb-6">
              Your order has been placed with status{' '}
              <span className="font-mono-data font-medium text-zinc-900">{activeOrder.status}</span>.
              Confirm the simulated payment below to transition to{' '}
              <span className="font-mono-data font-medium text-zinc-900">PAYMENT_CONFIRMED</span> and
              dispatch your confirmation email.
            </p>

            <div className="bg-stone-50 border border-stone-200 rounded-lg p-4 mb-6 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-600">Order ID</span>
                <span className="font-mono-data font-medium text-zinc-900">{activeOrder.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-600">Payment Method</span>
                <span className="text-zinc-900">{activeOrder.payment_method}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Amount Due</span>
                <span className="font-mono-data tabular-nums">
                  ${activeOrder.total_amount.toFixed(2)}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={() => handleSimulatedPayment(activeOrder.id)}
                className="flex-1 py-3 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Confirm Simulated Payment
              </button>
              <button
                type="button"
                onClick={() => setPage('orders')}
                className="py-3 px-4 border border-stone-300 text-sm font-medium text-zinc-700 rounded-lg hover:bg-stone-50"
              >
                Pay Later in My Orders
              </button>
            </div>
          </div>
        </main>
      )}

      {/* PAGE: FEEDBACK INVITATION */}
      {page === 'feedback' && (
        <main className="max-w-3xl mx-auto px-6 py-10">
          <div className="bg-white border border-stone-200 rounded-xl p-7">
            <div className="flex items-center gap-3 mb-2">
              <Star className="w-5 h-5 text-amber-700" />
              <h1 className="font-display-store text-2xl font-semibold text-zinc-900">
                Feedback and Reviews
              </h1>
            </div>
            <p className="text-sm text-zinc-600 mb-6">
              Share your feedback with Kanso Goods using this private invitation.
            </p>

            {!user || user.role !== 'customer' ? (
              <div className="p-4 rounded-lg bg-stone-50 border border-stone-200 text-sm text-zinc-700">
                Sign in to the customer account that received this invitation to continue.
                <button
                  type="button"
                  onClick={() => setPage('login')}
                  className="ml-2 text-amber-800 font-medium underline"
                >
                  Sign in
                </button>
              </div>
            ) : feedbackLoading ? (
              <p className="text-sm text-zinc-600">Loading your invitation…</p>
            ) : feedbackInvitation ? (
              <>
                <div className="mb-6 p-4 rounded-lg bg-stone-50 border border-stone-200 text-sm">
                  {feedbackInvitation.order_id && (
                    <>
                      <p className="font-mono-data font-semibold text-zinc-900">
                        Order {feedbackInvitation.order_id}
                      </p>
                      <p className="text-xs text-zinc-600 mt-1">
                        {feedbackInvitation.items
                          .map((item) => `${item.product_name} × ${item.quantity}`)
                          .join(', ')}
                      </p>
                    </>
                  )}
                  <p className="font-medium text-zinc-900">
                    {getFeedbackCategory(feedbackInvitation.category)?.label || feedbackInvitation.category}
                  </p>
                  <ul className="mt-2 list-disc pl-5 text-xs text-zinc-600 space-y-1">
                    {getFeedbackCategory(feedbackInvitation.category)?.questions.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ul>
                  {feedbackInvitation.custom_question && (
                    <p className="mt-3 font-medium text-zinc-800">
                      {feedbackInvitation.custom_question}
                    </p>
                  )}
                  {feedbackInvitation.custom_message && (
                    <p className="mt-2 text-xs text-zinc-600">{feedbackInvitation.custom_message}</p>
                  )}
                  <p className="text-xs text-zinc-500 mt-2">
                    Invitation expires {new Date(feedbackInvitation.expires_at).toLocaleString()}.
                  </p>
                </div>

                {feedbackInvitation.review_submitted ? (
                  <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
                    Feedback already submitted. Thank you.
                    {feedbackInvitation.review_rating && (
                      <span className="ml-2">Your rating: {feedbackInvitation.review_rating}/5</span>
                    )}
                    {feedbackInvitation.review_feedback && (
                      <p className="mt-2">{feedbackInvitation.review_feedback}</p>
                    )}
                  </div>
                ) : feedbackInvitation.status !== 'SENT' ||
                  !Number.isFinite(new Date(feedbackInvitation.expires_at).getTime()) ||
                  new Date(feedbackInvitation.expires_at).getTime() <= Date.now() ? (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
                    This feedback invitation is not active. It may have expired or been revoked.
                  </div>
                ) : (
                  <form onSubmit={handleSubmitFeedback} className="space-y-5">
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 mb-2">
                        Your rating
                      </label>
                      <select
                        value={feedbackRating}
                        onChange={(event) => setFeedbackRating(Number(event.target.value))}
                        className="w-full sm:w-48 px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg"
                      >
                        {[5, 4, 3, 2, 1].map((rating) => (
                          <option key={rating} value={rating}>
                            {rating} / 5
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 mb-2">
                        Comments (optional)
                      </label>
                      <textarea
                        value={feedbackText}
                        onChange={(event) => setFeedbackText(event.target.value)}
                        maxLength={2000}
                        rows={5}
                        placeholder="Tell us about your experience."
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg resize-y"
                      />
                      <p className="text-[11px] text-zinc-500 mt-1">
                        {feedbackText.length}/2000 characters
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={feedbackSubmitting}
                      className="px-5 py-2.5 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {feedbackSubmitting ? 'Submitting…' : 'Submit Feedback'}
                    </button>
                  </form>
                )}
              </>
            ) : (
              <div
                role="alert"
                className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900"
              >
                {feedbackInvitationError ||
                  'The invitation could not be loaded. Confirm you are signed in to the customer account that owns it.'}
              </div>
            )}
          </div>
        </main>
      )}

      {/* PAGE: MY ORDERS */}
      {page === 'orders' && user?.role === 'customer' && (
        <main className="max-w-5xl mx-auto px-6 py-10">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="font-display-store text-2xl font-semibold text-zinc-900">My Orders</h1>
              <p className="text-sm text-zinc-600">
                Complete order history isolated to {user.email}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPage('shop')}
              className="px-4 py-2 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800"
            >
              Continue Shopping
            </button>
          </div>

          <div className="mb-6 bg-white border border-stone-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Cloud className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-zinc-900">
                  Firebase Cloud Order Sync
                </p>
                <p className="text-xs text-zinc-600 mt-0.5">
                  {firebaseUser
                    ? `Signed in with Google (${firebaseUser.email}) · ${cloudOrders.length} order(s) synced live in Firestore.`
                    : authReady
                    ? 'Sign in with Google to sync new orders and payment updates to your private Firestore cloud record.'
                    : 'Initializing Firebase connection...'}
                </p>
                {authError && <p className="text-xs text-red-700 mt-1">{authError}</p>}
              </div>
            </div>
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void signOutFirebase()}
                className="px-3.5 py-2 border border-stone-300 text-xs font-medium text-zinc-700 rounded-lg hover:bg-stone-50"
              >
                Disconnect Google
              </button>
            ) : (
              <button
                type="button"
                disabled={!authReady || googleSignInLoading}
                onClick={async () => {
                  const res = await signInWithGoogle();
                  if (res.ok) {
                    void syncAppUserProfile('ecommerce_users', res.user).catch(() => {});
                  } else {
                    setErrorMessage(res.error);
                  }
                }}
                className="px-4 py-2 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-50"
              >
                {googleSignInLoading ? 'Connecting...' : 'Connect Google Sync'}
              </button>
            )}
          </div>

          <div className="space-y-4">
            {orders.map((order) => (
              <div key={order.id} className="bg-white border border-stone-200 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-stone-100">
                  <div>
                    <p className="font-mono-data text-sm font-semibold text-zinc-900">{order.id}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Placed {new Date(order.created_at).toLocaleString()} · {order.payment_method}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono-data text-xs font-semibold text-amber-800">
                      {order.status}
                    </span>
                    <span className="font-mono-data tabular-nums text-base font-semibold text-zinc-900">
                      ${order.total_amount.toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="py-3 text-sm text-zinc-600 space-y-1">
                  {order.items.map((item, i) => (
                    <div key={i} className="flex justify-between">
                      <span>
                        {item.product_name} × {item.quantity}
                      </span>
                      <span className="font-mono-data tabular-nums">
                        ${(item.unit_price * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-end gap-3">
                  {order.status === 'ORDER_PLACED' && order.payment_status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveOrder(order);
                        setPage('payment');
                      }}
                      className="px-4 py-2 bg-amber-700 text-white text-xs font-medium rounded-lg hover:bg-amber-800"
                    >
                      Complete Payment
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setTrackInput(order.id);
                      setTrackedOrder(order);
                      rememberTrackedOrder(order.id);
                      setPage('track');
                    }}
                    className="px-4 py-2 border border-stone-300 text-xs font-medium text-zinc-800 rounded-lg hover:bg-stone-50"
                  >
                    Track Order
                  </button>
                </div>
              </div>
            ))}
            {orders.length === 0 && (
              <div className="bg-white border border-stone-200 rounded-xl p-10 text-center text-sm text-zinc-500">
                You have not placed any orders yet.
              </div>
            )}
          </div>
        </main>
      )}

      {page === 'returns' && user?.role === 'customer' && (
        <ReturnsPage key={user.id} user={user} onBack={() => setPage('orders')} />
      )}

      {/* PAGE: ORDER TRACKING */}
      {page === 'track' && (
        <main className="max-w-3xl mx-auto px-6 py-10">
          <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-2">
            Order Tracking
          </h1>
          <p className="text-sm text-zinc-600 mb-6">
            Enter your unique Kanso Goods Order ID to inspect verified fulfillment status.
          </p>
          <p className="text-xs text-amber-800 mb-5">
            Demo tracking statuses are simulations only and do not indicate actual shipment or delivery.
          </p>

          <form onSubmit={handleLookupOrder} className="flex gap-3 mb-8">
            <input
              type="text"
              value={trackInput}
              onChange={(e) => setTrackInput(e.target.value)}
              placeholder="e.g. ORD-KG-10482"
              className="flex-1 px-4 py-2.5 text-sm font-mono-data bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-zinc-900"
            />
            <button
              type="submit"
              className="px-5 py-2.5 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              Track Order
            </button>
          </form>

          {!user && (
            <div className="bg-white border border-stone-200 rounded-xl p-6 text-sm text-zinc-600">
              Please{' '}
              <button
                type="button"
                onClick={() => setPage('login')}
                className="text-amber-800 font-medium underline"
              >
                sign in to your customer account
              </button>{' '}
              to securely look up your order tracking details.
            </div>
          )}

          {trackedOrder && (
            <div className="bg-white border border-stone-200 rounded-xl p-7">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-stone-200">
                <div>
                  <p className="text-xs text-zinc-500">Order Reference</p>
                  <h2 className="font-mono-data text-xl font-semibold text-zinc-900">
                    {trackedOrder.id}
                  </h2>
                </div>
                <div className="text-right">
                  <p className="text-xs text-zinc-500">Current Status</p>
                  <p className="font-mono-data text-sm font-semibold text-amber-800">
                    {getEffectiveTrackingStatus(trackedOrder)}
                  </p>
                </div>
              </div>

              <div className="my-8 space-y-4">
                {trackingTimeline.map((step, index) => (
                  <React.Fragment key={step.key}>
                    {step.kind === 'return' &&
                      trackingTimeline[index - 1]?.kind !== 'return' && (
                        <h3 className="pt-2 text-xs font-semibold tracking-widest text-zinc-500">
                          RETURN &amp; REFUND
                        </h3>
                      )}
                    <div className="flex items-start gap-4">
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                          step.rejected
                            ? 'border-red-300 bg-red-50 text-red-700'
                            : step.completed
                              ? 'border-zinc-900 bg-zinc-900 text-white'
                              : 'border-stone-300 bg-stone-100 text-zinc-400'
                        }`}
                      >
                        {step.rejected ? (
                          <XCircle className="h-4 w-4" />
                        ) : step.label === 'SHIPPED' || step.label === 'OUT_FOR_DELIVERY' ? (
                          <Truck className="h-4 w-4" />
                        ) : step.label === 'DELIVERED' ? (
                          <PackageCheck className="h-4 w-4" />
                        ) : step.completed ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <Clock className="h-4 w-4" />
                        )}
                      </div>
                      <div className="flex flex-1 flex-wrap items-start justify-between gap-2">
                        <div>
                          <p
                            className={`font-mono-data text-xs font-semibold ${
                              step.rejected
                                ? 'text-red-800'
                                : step.completed
                                  ? 'text-zinc-900'
                                  : 'text-zinc-400'
                            }`}
                          >
                            {step.label}
                          </p>
                          {step.requestId && (
                            <p className="mt-1 text-xs text-zinc-500">
                              Return request {step.requestId}
                            </p>
                          )}
                          {step.kind === 'cancellation' && step.reason && (
                            <p className="mt-1 text-sm text-red-800">
                              Cancellation reason: {step.reason}
                            </p>
                          )}
                        </div>
                        {step.timestamp && (
                          <time className="text-xs text-zinc-500" dateTime={step.timestamp}>
                            {new Date(step.timestamp).toLocaleString()}
                          </time>
                        )}
                      </div>
                    </div>
                  </React.Fragment>
                ))}
              </div>

              {trackedReturnError && trackedReturnOrderId === trackedOrder.id && (
                <p role="alert" className="mb-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  {trackedReturnError}
                </p>
              )}

              {trackedReturnOrderId === trackedOrder.id && trackedReturnRequests.length > 0 && (
                <section
                  aria-labelledby="return-refund-status-heading"
                  className="my-6 border-y border-stone-200 py-5"
                >
                  <h3
                    id="return-refund-status-heading"
                    className="mb-4 text-lg font-semibold text-zinc-900"
                  >
                    Return &amp; Refund Status
                  </h3>
                  <div className="space-y-4">
                    {trackedReturnRequests.map((request) => {
                      const latestStatus = request.history[request.history.length - 1];
                      return (
                        <article
                          key={request.id}
                          className="rounded-lg border border-stone-200 bg-stone-50 p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h4 className="font-mono-data text-sm font-semibold text-zinc-900">
                                Return request {request.id}
                              </h4>
                              <p className="mt-1 text-sm font-medium text-zinc-800">
                                Latest status: {RETURN_STATUS_LABELS[request.status]}
                              </p>
                            </div>
                            <time
                              className="text-xs text-zinc-500"
                              dateTime={latestStatus?.changed_at || request.updated_at}
                            >
                              {new Date(latestStatus?.changed_at || request.updated_at).toLocaleString()}
                            </time>
                          </div>

                          <div className="mt-3">
                            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                              Returned items
                            </p>
                            <ul className="mt-1 space-y-1 text-sm text-zinc-700">
                              {request.items.map((item) => (
                                <li key={item.id}>
                                  {item.product_name} × {item.quantity}
                                </li>
                              ))}
                            </ul>
                          </div>

                          <ol className="mt-4 space-y-2 border-t border-stone-200 pt-3">
                            {request.history.map((entry, index) => (
                              <li
                                key={`${entry.new_status}-${entry.changed_at}-${index}`}
                                className="text-sm text-zinc-700"
                              >
                                <span className="font-medium">
                                  {RETURN_STATUS_LABELS[entry.new_status]}
                                </span>
                                <span className="ml-2 text-xs text-zinc-500">
                                  {new Date(entry.changed_at).toLocaleString()}
                                </span>
                                {entry.new_status === 'REJECTED' && entry.reason && (
                                  <p className="mt-1 text-sm text-red-800">
                                    Rejection reason: {entry.reason}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ol>

                          {(request.refund_reference ||
                            request.refund_status ||
                            request.refund_amount !== null) && (
                            <div className="mt-4 border-t border-stone-200 pt-3 text-sm text-zinc-700">
                              <p className="font-semibold text-zinc-900">Refund details</p>
                              {request.refund_reference && (
                                <p>Refund reference: {request.refund_reference}</p>
                              )}
                              {request.refund_amount !== null && request.refund_currency && (
                                <p>
                                  Refund amount: {request.refund_currency}{' '}
                                  {request.refund_amount.toFixed(2)}
                                </p>
                              )}
                              {request.refund_status && (
                                <p>Refund status: {request.refund_status}</p>
                              )}
                              {request.refund_created_at && (
                                <p>
                                  Refund initiated:{' '}
                                  {new Date(request.refund_created_at).toLocaleString()}
                                </p>
                              )}
                              {request.refund_completed_at && (
                                <p>
                                  Refund completed:{' '}
                                  {new Date(request.refund_completed_at).toLocaleString()}
                                </p>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              <div className="pt-5 border-t border-stone-200 text-sm">
                <p className="text-xs font-medium text-zinc-500 mb-2">
                  Shipping to: {trackedOrder.shipping_address}
                </p>
                {trackedOrder.items.map((it, idx) => (
                  <div key={idx} className="flex justify-between py-1 text-zinc-700">
                    <span>
                      {it.product_name} × {it.quantity}
                    </span>
                    <span className="font-mono-data tabular-nums">
                      ${(it.unit_price * it.quantity).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      )}

      {/* PAGE: EMAIL NOTIFICATION HISTORY */}
      {page === 'notifications' && user?.role === 'customer' && (
        <main className="max-w-5xl mx-auto px-6 py-10">
          <div className="mb-6">
            <h1 className="font-display-store text-2xl font-semibold text-zinc-900">
              Email Notification History
            </h1>
            <p className="text-sm text-zinc-600 mt-1">
              Every order notification generated by Nodemailer for {user.email}. You can inspect,
              download as <span className="font-mono-data">.eml</span>, or forward directly into
              AegisMail to verify authenticity.
            </p>
          </div>

          <div className="space-y-4">
            {notifications.map((n) => (
              <div key={n.id} className="bg-white border border-stone-200 rounded-xl p-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-stone-100">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-zinc-500 mb-1">
                      <Mail className="w-3.5 h-3.5" />
                      <span>From: {n.sender_email}</span>
                      <span aria-hidden="true">·</span>
                      <span>To: {n.recipient_email}</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(n.created_at).toLocaleString()}</span>
                    </div>
                    <h2 className="text-base font-semibold text-zinc-900">{n.subject}</h2>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-mono-data font-medium text-zinc-800">{n.order_status}</div>
                    <div
                      className={`font-mono-data font-medium ${
                        n.status === 'SENT_VIA_SMTP' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {n.status}
                    </div>
                  </div>
                </div>

                {n.error_message && (
                  <div className="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    Delivery failure note: {n.error_message}
                  </div>
                )}

                <pre className="mt-4 p-4 bg-stone-50 border border-stone-200 rounded-lg text-xs text-zinc-700 whitespace-pre-wrap font-mono-data leading-relaxed">
                  {n.body_text}
                </pre>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onSendEmailToPhishingChecker(buildRawEml(n))}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-zinc-900 text-white text-xs font-medium rounded-lg hover:bg-zinc-800"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Verify in AegisMail
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadEmlFile(n)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-stone-300 text-xs font-medium text-zinc-700 rounded-lg hover:bg-stone-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download .eml
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(buildRawEml(n));
                      setFlashMessage('Raw email copied to clipboard.');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-stone-300 text-xs font-medium text-zinc-700 rounded-lg hover:bg-stone-50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Raw Email
                  </button>
                </div>
              </div>
            ))}
            {notifications.length === 0 && (
              <div className="bg-white border border-stone-200 rounded-xl p-10 text-center text-sm text-zinc-500">
                No email notifications recorded yet. Place an order to generate real notifications.
              </div>
            )}
          </div>
        </main>
      )}

      {/* PAGE: CUSTOMER PROFILE */}
      {page === 'profile' && user?.role === 'customer' && (
        <main className="max-w-xl mx-auto px-6 py-10">
          <div className="bg-white border border-stone-200 rounded-xl p-7">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                {user.photo_url ? (
                  <img
                    src={user.photo_url}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-full object-cover border border-stone-300"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-stone-100 border border-stone-300 flex items-center justify-center text-zinc-600">
                    <UserIcon className="w-5 h-5" />
                  </div>
                )}
                <div>
                  <h1 className="font-display-store text-2xl font-semibold text-zinc-900">
                    Customer Profile
                  </h1>
                  <p className="text-xs text-zinc-500 mt-0.5">{user.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3.5 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50"
              >
                Log Out
              </button>
            </div>

            <form onSubmit={handleUpdateProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Default Shipping Address
                </label>
                <textarea
                  rows={3}
                  value={profileAddress}
                  onChange={(e) => setProfileAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Save Profile
              </button>
            </form>

            <div className="mt-6 pt-6 border-t border-stone-200">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-900 flex items-center gap-1.5">
                    <Cloud className="w-4 h-4 text-amber-700" />
                    Firebase Cloud Backup
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {firebaseUser
                      ? `Connected as ${firebaseUser.email} (${cloudOrders.length} synced orders)`
                      : 'Optional Google Sign-In to back up order summaries to Firestore.'}
                  </p>
                </div>
                {firebaseUser ? (
                  <button
                    type="button"
                    onClick={() => void signOutFirebase()}
                    className="px-3 py-1.5 text-xs font-medium border border-stone-300 rounded-lg hover:bg-stone-50"
                  >
                    Sign Out Google
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!authReady || googleSignInLoading}
                    onClick={async () => {
                      const res = await signInWithGoogle();
                      if (res.ok) {
                        void syncAppUserProfile('ecommerce_users', res.user).catch(() => {});
                      } else {
                        setErrorMessage(res.error);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {googleSignInLoading ? 'Signing in...' : 'Sign In with Google'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </main>
      )}

      {/* PAGE: CUSTOMER LOGIN */}
      {page === 'login' && (
        <main className="max-w-md mx-auto px-6 py-12">
          <div className="bg-white border border-stone-200 rounded-xl p-8">
            <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-2">
              Customer Sign In
            </h1>
            <p className="text-sm text-zinc-600 mb-6">
              Sign in to place orders, track deliveries, and view email notifications.
            </p>

            <GoogleSignInButton
              variant="light"
              label="Continue with Google"
              loading={googleAuthBusy || googleSignInLoading}
              disabled={!authReady}
              onClick={() => void handleGoogleCustomerAuth()}
            />

            <div className="my-5 flex items-center gap-3 text-xs text-zinc-400">
              <span className="h-px flex-1 bg-stone-200" />
              <span>or continue with email</span>
              <span className="h-px flex-1 bg-stone-200" />
            </div>

            <form onSubmit={handleCustomerLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Sign In
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-stone-200 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setLoginEmail('alex.rivera@example.com');
                  setLoginPassword('CustomerPass!2026');
                }}
                className="text-amber-800 font-medium hover:underline"
              >
                Fill Demo Customer
              </button>
              <button
                type="button"
                onClick={() => setPage('register')}
                className="text-zinc-700 hover:text-zinc-900 font-medium"
              >
                Create Account
              </button>
            </div>
          </div>
        </main>
      )}

      {/* PAGE: CUSTOMER REGISTER */}
      {page === 'register' && (
        <main className="max-w-md mx-auto px-6 py-12">
          <div className="bg-white border border-stone-200 rounded-xl p-8">
            <h1 className="font-display-store text-2xl font-semibold text-zinc-900 mb-2">
              Customer Registration
            </h1>
            <p className="text-sm text-zinc-600 mb-6">
              Create your Kanso Goods shopper account.
            </p>

            <GoogleSignInButton
              variant="light"
              label="Continue with Google"
              loading={googleAuthBusy || googleSignInLoading}
              disabled={!authReady}
              onClick={() => void handleGoogleCustomerAuth()}
            />

            <div className="my-5 flex items-center gap-3 text-xs text-zinc-400">
              <span className="h-px flex-1 bg-stone-200" />
              <span>or register with email</span>
              <span className="h-px flex-1 bg-stone-200" />
            </div>

            <form onSubmit={handleCustomerRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Password (min 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Shipping Address
                </label>
                <input
                  type="text"
                  value={regAddress}
                  onChange={(e) => setRegAddress(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-zinc-900 text-white text-sm font-medium rounded-lg hover:bg-zinc-800"
              >
                Register Customer Account
              </button>
            </form>
            <div className="mt-5 pt-4 border-t border-stone-200 text-center text-xs text-zinc-600">
              Already registered?{' '}
              <button
                type="button"
                onClick={() => setPage('login')}
                className="text-zinc-900 font-medium underline"
              >
                Sign In
              </button>
            </div>
          </div>
        </main>
      )}

      <footer className="mt-16 border-t border-stone-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>Kanso Goods — Studio Hardware &amp; Workspace Objects</span>
          <span>Isolated Storefront Database · Authenticated Order Verification API</span>
        </div>
      </footer>
    </div>
  );
};
