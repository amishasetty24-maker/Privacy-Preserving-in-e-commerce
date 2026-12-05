import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Upload,
  FileText,
  History,
  LogOut,
  Cpu,
  Link2,
  PackageCheck,
  UserCheck,
  Download,
  Lock,
  Cloud,
  Mail,
  CreditCard,
} from 'lucide-react';
import { getPhishingToken, phishingApi, setPhishingToken } from '../../api/client.ts';
import { GoogleSignInButton } from '../../components/GoogleSignInButton.tsx';
import { useFirebase } from '../../contexts/FirebaseContext.tsx';
import { AUTHORIZED_KANSO_SENDER } from '../../../shared/officialSender.ts';
import type {
  AnalysisHistoryItem,
  MlModelInfo,
  PhishingAnalysisResult,
  PhishingUser,
} from '../../types/index.ts';

type PhishingPage = 'dashboard' | 'history' | 'login' | 'register';

const PRESET_GENUINE_EMAIL = `From: Kanso Goods <${AUTHORIZED_KANSO_SENDER}>
To: alex.rivera@example.com
Subject: [Kanso Goods] Order Shipped — Order ORD-KG-10482

Hello Alex Rivera,

Your order has shipped and is currently in transit with our carrier.

Website: Kanso Goods
Order ID: ORD-KG-10482
Current Order Status: SHIPPED

Order Details:
- Kanso Studio Monitor Headphones x 1 ($329.00)
Total Amount: $329.00

Track your order anytime at:
https://kansogoods.com/orders/ORD-KG-10482`;

const PRESET_SPOOFED_PHISHING_EMAIL = `From: Kanso Support Team <alerts@kanso-g00ds-verify.xyz>
To: alex.rivera@example.com
Subject: URGENT: Your Order ORD-KG-10482 Has Been CANCELLED - Immediate Action Required

Dear Customer,

We detected unusual billing activity and your order ORD-KG-10482 has been CANCELLED.
Current Order Status: CANCELLED

To avoid permanent account suspension and claim your $329.00 refund immediately, verify your credit card credentials and password within 2 hours at:
http://192.168.45.12/kanso-refund-verify/login-check?order=ORD-KG-10482

Failure to verify your account immediately will result in a penalty fee.`;

const PRESET_UNKNOWN_SENDER_EMAIL = `From: Dispatch Desk <updates@regional-parcel-notice.org>
To: alex.rivera@example.com
Subject: Delivery schedule notice for your recent shipment

Hello,

A carrier attempted to schedule a drop-off window for your recent parcel. Please confirm your delivery window with customer support.

No order ID was attached to this courtesy reminder.`;

export const PhishingApp: React.FC<{
  incomingEmailText?: string;
  onConsumeIncomingEmail?: () => void;
}> = ({ incomingEmailText, onConsumeIncomingEmail }) => {
  const {
    firebaseUser,
    authReady,
    authError,
    googleSignInLoading,
    cloudAnalyses,
    signInWithGoogle,
    signOutFirebase,
    syncAppUserProfile,
    syncPhishingAnalysis,
  } = useFirebase();
  const [page, setPage] = useState<PhishingPage>('dashboard');
  const [user, setUser] = useState<PhishingUser | null>(null);
  const [authInitializing, setAuthInitializing] = useState<boolean>(() => Boolean(getPhishingToken()));
  const [googleAuthBusy, setGoogleAuthBusy] = useState(false);
  const [modelInfo, setModelInfo] = useState<MlModelInfo | null>(null);

  // Input state
  const [inputMode, setInputMode] = useState<'paste' | 'eml'>('paste');
  const [emailText, setEmailText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // Result & History
  const [analysisResult, setAnalysisResult] = useState<PhishingAnalysisResult | null>(null);
  const [history, setHistory] = useState<AnalysisHistoryItem[]>([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [flashMessage, setFlashMessage] = useState('');

  // Auth form fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  const loadHistory = async () => {
    try {
      const res = await phishingApi.get<{ history: AnalysisHistoryItem[] }>('/history', true);
      setHistory(res.history);
    } catch {
      // handled when unauthenticated
    }
  };

  useEffect(() => {
    phishingApi
      .get<MlModelInfo>('/model-info')
      .then(setModelInfo)
      .catch(() => {});

    const token = getPhishingToken();
    if (token) {
      phishingApi
        .get<{ user: PhishingUser }>('/auth/me', true)
        .then((res) => {
          if (res.user.role === 'admin') {
            window.location.replace('/security-admin');
            return;
          }
          setUser(res.user);
          loadHistory();
        })
        .catch(() => setPhishingToken(null))
        .finally(() => setAuthInitializing(false));
    } else {
      setAuthInitializing(false);
    }
  }, []);

  useEffect(() => {
    if (authInitializing) return;

    if (user && (page === 'login' || page === 'register')) {
      setPage('dashboard');
      return;
    }

    if (page === 'history' && (!user || user.role !== 'customer')) {
      setErrorMessage('Please sign in to your AegisMail account to view analysis history.');
      setPage('login');
    }
  }, [authInitializing, user, page]);

  useEffect(() => {
    if (incomingEmailText) {
      setInputMode('paste');
      setEmailText(incomingEmailText);
      setPage('dashboard');
      setFlashMessage('Email loaded from Kanso Goods notification history. Click Analyze Email to verify.');
      onConsumeIncomingEmail?.();
    }
  }, [incomingEmailText, onConsumeIncomingEmail]);

  const handleCustomerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await phishingApi.post<{ token: string; user: PhishingUser }>('/auth/login', {
        email: loginEmail,
        password: loginPassword,
      });
      setPhishingToken(res.token);
      setUser(res.user);
      await loadHistory();
      setPage('dashboard');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Login failed.');
    }
  };

  const handleCustomerRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setFlashMessage('');
    try {
      const res = await phishingApi.post<{ token: string; user: PhishingUser }>(
        '/auth/register',
        { name: regName, email: regEmail, password: regPassword }
      );
      setPhishingToken(res.token);
      setUser(res.user);
      await loadHistory();
      setPage('dashboard');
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
        const res = await phishingApi.post<{ token: string; user: PhishingUser }>(
          '/auth/google',
          { idToken: outcome.idToken }
        );
        setPhishingToken(res.token);
        setUser(res.user);
        await loadHistory();
        void syncAppUserProfile('phishing_users', outcome.user).catch(() => {});
        setPage('dashboard');
        setFlashMessage(`Signed in to AegisMail as ${res.user.name}.`);
      } catch (backendErr) {
        await signOutFirebase().catch(() => {});
        setErrorMessage(
          backendErr instanceof Error
            ? backendErr.message
            : 'Unable to complete AegisMail Google Sign-In.'
        );
      }
    } finally {
      setGoogleAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setPhishingToken(null);
    setUser(null);
    setHistory([]);
    setAnalysisResult(null);
    if (firebaseUser) {
      void signOutFirebase().catch(() => {});
    }
    setFlashMessage('Signed out of AegisMail.');
    setPage('login');
  };

  const handleAnalyze = async () => {
    setErrorMessage('');
    setFlashMessage('');
    if (!user || user.role !== 'customer') {
      setErrorMessage('Please sign in to your AegisMail customer account to analyze emails.');
      setPage('login');
      return;
    }

    setAnalyzing(true);
    try {
      let analysisOutput: PhishingAnalysisResult;
      if (inputMode === 'paste') {
        const res = await phishingApi.post<{ analysis: PhishingAnalysisResult }>(
          '/analyze',
          { emailText },
          true
        );
        analysisOutput = res.analysis;
      } else {
        if (!selectedFile) {
          throw new Error('Please choose a .eml file before clicking Analyze Email.');
        }
        const formData = new FormData();
        formData.append('emlFile', selectedFile);
        const res = await phishingApi.uploadEml<{ analysis: PhishingAnalysisResult }>(
          '/analyze-eml',
          formData
        );
        analysisOutput = res.analysis;
      }
      setAnalysisResult(analysisOutput);
      await loadHistory();
      if (firebaseUser) {
        try {
          await syncPhishingAnalysis({
            analysisId: `scan-${Date.now()}`,
            senderEmail: analysisOutput.extracted.sender_email,
            subject: analysisOutput.extracted.subject,
            finalResult: analysisOutput.final_result,
            mlLabel:
              analysisOutput.checks.ml_analysis.prediction === 'PHISHING' ? 'PHISHING' : 'SAFE',
            mlProbability: analysisOutput.checks.ml_analysis.phishing_probability ?? 0,
            urlRiskLevel: analysisOutput.checks.url_analysis.overall_risk,
            orderVerificationChecked: analysisOutput.checks.order_verification.checked,
          });
        } catch (syncErr) {
          setErrorMessage(
            syncErr instanceof Error ? syncErr.message : 'Unable to sync scan summary to Firestore.'
          );
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Email analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const downloadSampleEml = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'message/rfc822' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const inspectHistoryRecord = (item: AnalysisHistoryItem) => {
    setAnalysisResult({
      final_result: item.final_result,
      communication_category:
        item.checks.communication_category ||
        item.communication_category ||
        (item.order_id ? 'ORDER_AND_DELIVERY' : 'UNKNOWN'),
      classification_explanation:
        item.reasons[0] || 'Classification details are not available for this saved analysis.',
      reasons: item.reasons,
      ai_explanation: item.reasons.join(' '),
      extracted: {
        sender_email: item.sender_email,
        recipient_email: item.recipient_email,
        subject: item.subject,
        body_preview: '(Body not retained in storage to preserve email privacy.)',
        urls: item.urls,
        order_id: item.order_id || null,
        claimed_status: item.claimed_status || null,
        claimed_status_raw: item.claimed_status || null,
        claimed_event: item.claimed_status || null,
        email_date: null,
        reply_to: '',
        claimed_amount: null,
        claimed_currency: null,
        claimed_payment_status: null,
        transaction_reference: null,
        invoice_number: null,
        invoice_date: null,
        return_request_id: null,
        refund_reference: null,
        claimed_return_status: null,
        claimed_refund_status: null,
        claimed_refund_amount: null,
        claimed_refund_currency: null,
        claimed_return_reason: null,
      },
      checks: item.checks,
    });
    setPage('dashboard');
  };

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 font-body-sec">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-[#0F172A] border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setPage('dashboard')}
            className="font-display-sec text-xl font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
          >
            AegisMail
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <button
              type="button"
              onClick={() => setPage('dashboard')}
              className={`hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 ${
                page === 'dashboard' ? 'text-sky-400' : ''
              }`}
            >
              Email Analyzer
            </button>
            <button
              type="button"
              onClick={() => setPage(user?.role === 'customer' ? 'history' : 'login')}
              className={`hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 ${
                page === 'history' ? 'text-sky-400' : ''
              }`}
            >
              Analysis History
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <>
                <div className="hidden sm:flex items-center gap-2">
                  {user.photo_url && (
                    <img
                      src={user.photo_url}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded-full object-cover border border-slate-700"
                    />
                  )}
                  <span className="text-xs text-slate-300 truncate max-w-[180px]">
                    {user.email}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setPage('login')}
                className="px-4 py-2 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400 whitespace-nowrap shrink-0"
              >
                Customer Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Secondary Quick Nav */}
      <div className="md:hidden border-b border-slate-800 bg-[#0F172A] px-4 py-2 flex items-center gap-5 text-xs font-medium text-slate-400">
        <button type="button" onClick={() => setPage('dashboard')} className="whitespace-nowrap shrink-0">
          Analyzer
        </button>
        <button
          type="button"
          onClick={() => setPage(user?.role === 'customer' ? 'history' : 'login')}
          className="whitespace-nowrap shrink-0"
        >
          History
        </button>
      </div>

      {/* Global Alerts */}
      {(flashMessage || errorMessage) && (
        <div className="max-w-7xl mx-auto px-6 pt-5">
          {flashMessage && (
            <div className="p-3.5 rounded-lg bg-sky-950/60 border border-sky-700 text-sm text-sky-200 flex items-center justify-between gap-3">
              <span>{flashMessage}</span>
              <button
                type="button"
                onClick={() => setFlashMessage('')}
                className="text-xs underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {errorMessage && (
            <div className="p-3.5 rounded-lg bg-red-950/60 border border-red-700 text-sm text-red-200 flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage('')}
                className="text-xs underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* PAGE: CUSTOMER LOGIN */}
      {page === 'login' && (
        <main className="max-w-md mx-auto px-6 py-12">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-8">
            <h1 className="font-display-sec text-2xl font-semibold text-slate-50 mb-2">
              AegisMail Customer Sign In
            </h1>
            <p className="text-sm text-slate-400 mb-6">
              Sign in to scan emails, verify store order claims, and inspect your private detection
              history.
            </p>

            <GoogleSignInButton
              variant="dark"
              label="Continue with Google"
              loading={googleAuthBusy || googleSignInLoading}
              disabled={!authReady}
              onClick={() => void handleGoogleCustomerAuth()}
            />

            <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
              <span className="h-px flex-1 bg-slate-800" />
              <span>or continue with email</span>
              <span className="h-px flex-1 bg-slate-800" />
            </div>

            <form onSubmit={handleCustomerLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg focus:outline-none focus:border-sky-500"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-sky-500 text-slate-950 text-sm font-semibold rounded-lg hover:bg-sky-400"
              >
                Sign In
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setLoginEmail('alex.rivera@example.com');
                  setLoginPassword('SecurityPass!2026');
                }}
                className="text-sky-400 hover:underline font-medium"
              >
                Fill Demo Customer
              </button>
              <button
                type="button"
                onClick={() => setPage('register')}
                className="text-slate-300 hover:text-white font-medium"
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
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-8">
            <h1 className="font-display-sec text-2xl font-semibold text-slate-50 mb-2">
              Create AegisMail Account
            </h1>
            <p className="text-sm text-slate-400 mb-6">
              Register with the same email you use at Kanso Goods to verify order ownership.
            </p>

            <GoogleSignInButton
              variant="dark"
              label="Continue with Google"
              loading={googleAuthBusy || googleSignInLoading}
              disabled={!authReady}
              onClick={() => void handleGoogleCustomerAuth()}
            />

            <div className="my-5 flex items-center gap-3 text-xs text-slate-500">
              <span className="h-px flex-1 bg-slate-800" />
              <span>or register with email</span>
              <span className="h-px flex-1 bg-slate-800" />
            </div>

            <form onSubmit={handleCustomerRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
                <input
                  type="email"
                  required
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Password (min 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-sky-500 text-slate-950 text-sm font-semibold rounded-lg hover:bg-sky-400"
              >
                Register Account
              </button>
            </form>
            <div className="mt-5 pt-4 border-t border-slate-800 text-center text-xs text-slate-400">
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => setPage('login')}
                className="text-sky-400 font-medium underline"
              >
                Sign In
              </button>
            </div>
          </div>
        </main>
      )}

      {/* PAGE: CUSTOMER DASHBOARD (ANALYZER + RESULT) */}
      {page === 'dashboard' && (
        <main className="max-w-7xl mx-auto px-6 py-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-800">
            <div>
              <p className="text-xs font-medium text-sky-400 mb-1">
                Privacy-Preserving Email Verification
              </p>
              <h1 className="font-display-sec text-3xl font-semibold text-slate-50">
                Email Phishing Detection Workspace
              </h1>
              <p className="text-sm text-slate-400 mt-1 max-w-2xl">
                Combines TF-IDF + Logistic Regression classification, trusted sender verification,
                static URL inspection, and authenticated Kanso Goods order cross-checking.
              </p>
            </div>
            {modelInfo?.model_ready && modelInfo.metrics && (
              <div className="text-xs text-slate-400 font-mono-data">
                ML Model Ready · {modelInfo.dataset_stats?.total_emails} Emails ·{' '}
                {(modelInfo.metrics.accuracy * 100).toFixed(2)}% Test Accuracy
              </div>
            )}
          </div>

          {!user && (
            <div className="mt-6 p-5 bg-[#111827] border border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Lock className="w-5 h-5 text-sky-400 shrink-0" />
                <div>
                  <p className="text-sm font-medium text-slate-100">
                    Sign in required to analyze emails and verify orders
                  </p>
                  <p className="text-xs text-slate-400">
                    Order verification checks ownership against your authenticated email address.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPage('login')}
                  className="px-4 py-2 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setPage('register')}
                  className="px-4 py-2 border border-slate-700 text-slate-200 text-xs font-medium rounded-lg hover:bg-slate-800"
                >
                  Register
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 mt-8">
            {/* LEFT: Submission Panel */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                <div className="flex items-center justify-between gap-3 mb-5">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setInputMode('paste')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        inputMode === 'paste'
                          ? 'bg-slate-800 text-slate-50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Paste Email
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('eml')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        inputMode === 'eml'
                          ? 'bg-slate-800 text-slate-50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload .eml
                    </button>
                  </div>
                </div>

                {inputMode === 'paste' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-2">
                      Full Email Headers &amp; Body
                    </label>
                    <textarea
                      rows={12}
                      value={emailText}
                      onChange={(e) => setEmailText(e.target.value)}
                      placeholder={`From: orders@kansogoods.com\nTo: you@example.com\nSubject: Order Update\n\nPaste complete email headers and body here...`}
                      className="w-full p-3.5 text-xs font-mono-data bg-slate-950 border border-slate-800 text-slate-200 rounded-lg focus:outline-none focus:border-sky-500 leading-relaxed"
                    />
                  </div>
                ) : (
                  <div className="border-2 border-dashed border-slate-700 rounded-xl p-8 text-center bg-slate-950/60">
                    <Upload className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                    <p className="text-sm font-medium text-slate-200 mb-1">
                      Select an email file in .eml format
                    </p>
                    <p className="text-xs text-slate-400 mb-4">
                      Parsed safely on the backend (max 1 MB). Attachments and links are never
                      executed.
                    </p>
                    <input
                      type="file"
                      accept=".eml,message/rfc822"
                      onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                      className="block w-full text-xs text-slate-300 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-100 hover:file:bg-slate-700 cursor-pointer"
                    />
                    {selectedFile && (
                      <p className="mt-3 text-xs font-mono-data text-sky-400">
                        Selected: {selectedFile.name} ({Math.ceil(selectedFile.size / 1024)} KB)
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={analyzing}
                  onClick={handleAnalyze}
                  className="mt-5 w-full py-3 px-4 bg-sky-500 text-slate-950 text-sm font-semibold rounded-lg hover:bg-sky-400 transition-colors disabled:opacity-50"
                >
                  {analyzing ? 'Analyzing Email...' : 'Analyze Email'}
                </button>

                {/* Quick Test Scenario Helpers */}
                <div className="mt-6 pt-5 border-t border-slate-800">
                  <p className="text-xs font-medium text-slate-400 mb-3">
                    Load Test Email Scenarios
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('paste');
                        setEmailText(PRESET_GENUINE_EMAIL);
                      }}
                      className="text-left px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-emerald-300 hover:border-emerald-700"
                    >
                      1. Genuine Order Shipped Email (ORD-KG-10482)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('paste');
                        setEmailText(PRESET_SPOOFED_PHISHING_EMAIL);
                      }}
                      className="text-left px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-red-300 hover:border-red-700"
                    >
                      2. Spoofed Cancellation Phishing Email (ORD-KG-10482)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('paste');
                        setEmailText(PRESET_UNKNOWN_SENDER_EMAIL);
                      }}
                      className="text-left px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-amber-300 hover:border-amber-700"
                    >
                      3. Unknown Sender Without Order ID
                    </button>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadSampleEml('spoofed_phishing_sample.eml', PRESET_SPOOFED_PHISHING_EMAIL)
                      }
                      className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Sample .eml File
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT: Detection Result & 4-Check Breakdown */}
            <div className="lg:col-span-7">
              {!analysisResult ? (
                <div className="bg-[#111827] border border-slate-800 rounded-xl p-10 text-center">
                  <ShieldCheck className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                  <h2 className="text-base font-semibold text-slate-200 mb-2">
                    Ready for 4-Check Security Inspection
                  </h2>
                  <p className="text-sm text-slate-400 max-w-md mx-auto">
                    Submit raw email text or upload a <span className="font-mono-data">.eml</span>{' '}
                    file on the left to inspect ML classification, sender trust, URL safety, and
                    live e-commerce order verification.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Final Result Banner (Strictly GREEN / RED / YELLOW) */}
                  <div
                    className={`rounded-xl border p-6 ${
                      analysisResult.final_result === 'VERIFIED'
                        ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-100'
                        : analysisResult.final_result === 'SUSPICIOUS'
                        ? 'bg-red-950/60 border-red-500/50 text-red-100'
                        : 'bg-amber-950/60 border-amber-500/50 text-amber-100'
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      {analysisResult.final_result === 'VERIFIED' ? (
                        <ShieldCheck className="w-8 h-8 text-emerald-400 shrink-0 mt-0.5" />
                      ) : analysisResult.final_result === 'SUSPICIOUS' ? (
                        <ShieldAlert className="w-8 h-8 text-red-400 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-8 h-8 text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="text-xs font-mono-data uppercase tracking-wider opacity-80 mb-1">
                          A. Final Classification
                        </p>
                        <h2 className="font-display-sec text-2xl font-bold mb-2">
                          {analysisResult.final_result}
                        </h2>
                        <p className="text-sm mb-3">
                          <span className="font-semibold">Why:</span>{' '}
                          {analysisResult.classification_explanation || analysisResult.ai_explanation}
                        </p>
                        <ul className="space-y-1.5 text-sm">
                          {analysisResult.reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>

                  {/* Extracted Email Summary */}
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
                    <h3 className="text-sm font-semibold text-slate-100 mb-4">
                      Extracted Email Metadata
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <span className="text-slate-400 block mb-0.5">Sender Email</span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.sender_email || 'Not found'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Recipient Email</span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.recipient_email || 'Not specified'}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-400 block mb-0.5">Subject</span>
                        <span className="text-slate-100">
                          {analysisResult.extracted.subject || 'No subject'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Detected Communication Category</span>
                        <span className="font-mono-data text-slate-100">
                          {(analysisResult.communication_category ||
                            analysisResult.checks.communication_category ||
                            'UNKNOWN') === 'PAYMENTS_AND_INVOICES'
                            ? 'Payments and Invoices'
                            : (analysisResult.communication_category ||
                                analysisResult.checks.communication_category ||
                                'UNKNOWN') === 'RETURNS_AND_REFUNDS'
                              ? 'Returns and Refunds'
                            : (analysisResult.communication_category ||
                                analysisResult.checks.communication_category ||
                                'UNKNOWN').replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Extracted Order ID</span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.order_id || 'None'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">
                          Claimed Status vs Actual Status
                        </span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.claimed_status || 'None'} /{' '}
                          {analysisResult.checks.order_verification.actual_status || 'N/A'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Claimed Event</span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.claimed_event || analysisResult.extracted.claimed_status || 'None'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block mb-0.5">Claimed Amount</span>
                        <span className="font-mono-data text-slate-100">
                          {analysisResult.extracted.claimed_amount !== null
                            ? `${analysisResult.extracted.claimed_currency || ''} ${analysisResult.extracted.claimed_amount.toFixed(2)}`
                            : 'Not present'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 4 Individual Checks */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Check 1: Sender Verification */}
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                          <UserCheck className="w-4 h-4 text-sky-400" />
                          C. Sender Verification
                        </span>
                        <span
                          className={`font-mono-data text-xs font-semibold ${
                            analysisResult.checks.sender_verification.trusted
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {analysisResult.checks.sender_verification.trusted
                            ? 'AUTHENTICATION PASS'
                            : 'NOT FULLY AUTHENTICATED'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {analysisResult.checks.sender_verification.explanation}
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-300">
                        <span className="col-span-2">Received sender: {analysisResult.checks.sender_verification.sender_email || 'NOT AVAILABLE'}</span>
                        <span className="col-span-2">Authorized sender: {analysisResult.checks.sender_verification.authorized_sender || 'NOT AVAILABLE'}</span>
                        <span>Exact match: {analysisResult.checks.sender_verification.exact_authorized_sender ? 'YES' : 'NO'}</span>
                        <span>Original headers: {analysisResult.checks.sender_verification.original_headers_available ? 'AVAILABLE' : 'NOT AVAILABLE'}</span>
                        <span className="col-span-2 font-semibold text-slate-200">D. Email Authentication</span>
                        <span>Authentication-Results: {analysisResult.checks.sender_verification.authentication_results_available ? 'AVAILABLE' : 'NOT AVAILABLE'}</span>
                        <span>Header From alignment: {analysisResult.checks.sender_verification.header_from_alignment || 'NOT AVAILABLE'}</span>
                        <span>SPF: {analysisResult.checks.sender_verification.spf}</span>
                        <span>DKIM: {analysisResult.checks.sender_verification.dkim}</span>
                        <span>DMARC: {analysisResult.checks.sender_verification.dmarc}</span>
                      </div>
                    </div>

                    {/* Check 2: ML Analysis */}
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                          <Cpu className="w-4 h-4 text-sky-400" />
                          F. Phishing Analysis — ML Prediction
                        </span>
                        <span
                          className={`font-mono-data text-xs font-semibold ${
                            analysisResult.checks.ml_analysis.prediction === 'PHISHING'
                              ? 'text-red-400'
                              : analysisResult.checks.ml_analysis.prediction === 'LEGITIMATE'
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {analysisResult.checks.ml_analysis.prediction}
                          {analysisResult.checks.ml_analysis.confidence !== null
                            ? ` (${(analysisResult.checks.ml_analysis.confidence * 100).toFixed(1)}%)`
                            : ''}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {analysisResult.checks.ml_analysis.explanation}
                      </p>
                      <p className="text-[11px] text-slate-300 mt-2">
                        ML phishing probability:{' '}
                        {analysisResult.checks.ml_analysis.phishing_probability === null
                          ? 'NOT AVAILABLE'
                          : `${(analysisResult.checks.ml_analysis.phishing_probability * 100).toFixed(1)}%`}
                      </p>
                    </div>

                    {/* Check 3: Order Verification */}
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                          <PackageCheck className="w-4 h-4 text-sky-400" />
                          E. Order Verification
                        </span>
                        <span
                          className={`font-mono-data text-xs font-semibold ${
                            analysisResult.checks.order_verification.status_matches === false
                              ? 'text-red-400'
                              : analysisResult.checks.order_verification.status_matches === true
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {!analysisResult.checks.order_verification.checked
                            ? 'NO ORDER ID'
                            : !analysisResult.checks.order_verification.api_available
                            ? 'API UNAVAILABLE'
                            : analysisResult.checks.order_verification.ownership_mismatch
                            ? 'OWNERSHIP MISMATCH'
                            : !analysisResult.checks.order_verification.order_found
                            ? 'NOT FOUND'
                            : analysisResult.checks.order_verification.status_matches === false
                            ? 'MISMATCH'
                            : analysisResult.checks.order_verification.status_matches === true
                            ? 'MATCHED'
                            : 'FOUND'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        {analysisResult.checks.order_verification.explanation}
                      </p>
                      <div className="mt-3 text-[11px] text-slate-300 space-y-1">
                        <p>Order ID exists: {analysisResult.checks.order_verification.order_exists == null ? 'NOT AVAILABLE' : analysisResult.checks.order_verification.order_exists ? 'YES' : 'NO'}</p>
                        <p>Account ownership: {analysisResult.checks.order_verification.ownership_mismatch ? 'MISMATCH' : analysisResult.checks.order_verification.ownership_verified === null ? 'NOT AVAILABLE' : analysisResult.checks.order_verification.ownership_verified ? 'PASS' : 'FAIL'}</p>
                        <p>Historical event match: {analysisResult.checks.order_verification.historical_event_match === null ? 'NOT AVAILABLE' : analysisResult.checks.order_verification.historical_event_match ? 'PASS' : 'FAIL'}</p>
                        <p>Claimed event: {analysisResult.checks.order_verification.claimed_event || analysisResult.extracted.claimed_event || 'NOT AVAILABLE'}</p>
                        <p>Actual current status: {analysisResult.checks.order_verification.actual_status || 'NOT AVAILABLE'}</p>
                        <p>Historical statuses: {analysisResult.checks.order_verification.historical_statuses.length ? analysisResult.checks.order_verification.historical_statuses.map((entry) => entry.status).join(' → ') : 'NOT AVAILABLE'}</p>
                        <p>Payment status: {analysisResult.checks.order_verification.payment_status || 'NOT AVAILABLE'}</p>
                        <p>Claimed payment status: {analysisResult.checks.order_verification.claimed_payment_status || 'NOT INCLUDED'}</p>
                        <p>Payment status match: {analysisResult.checks.order_verification.payment_status_matches == null ? 'NOT AVAILABLE' : analysisResult.checks.order_verification.payment_status_matches ? 'PASS' : 'FAIL'}</p>
                        <p>Amount/currency match: {analysisResult.checks.order_verification.amount_matches === null ? 'NOT AVAILABLE' : analysisResult.checks.order_verification.amount_matches ? 'PASS' : 'FAIL'}</p>
                        {analysisResult.checks.order_verification.actual_amount !== null && (
                          <p>Database amount: {analysisResult.checks.order_verification.actual_currency || 'USD'} {analysisResult.checks.order_verification.actual_amount.toFixed(2)}</p>
                        )}
                      </div>
                    </div>

                    {analysisResult.communication_category === 'FEEDBACK_AND_REVIEWS' && (
                      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 md:col-span-2">
                        <div className="flex items-center justify-between mb-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                            <Mail className="w-4 h-4 text-sky-400" />
                            Feedback Invitation Verification
                          </span>
                          <span
                            className={`font-mono-data text-xs font-semibold ${
                              analysisResult.checks.feedback_verification?.invitation_valid &&
                              analysisResult.checks.feedback_verification?.approved_link_matches &&
                                analysisResult.checks.feedback_verification?.claimed_category_matches &&
                                (!analysisResult.checks.feedback_verification?.order_delivery_required ||
                                  analysisResult.checks.feedback_verification?.order_delivered) &&
                              analysisResult.checks.feedback_verification?.ownership_verified
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {analysisResult.checks.feedback_verification?.api_available
                              ? analysisResult.checks.feedback_verification?.invitation_valid &&
                                analysisResult.checks.feedback_verification?.approved_link_matches &&
                                analysisResult.checks.feedback_verification?.claimed_category_matches &&
                                (!analysisResult.checks.feedback_verification?.order_delivery_required ||
                                  analysisResult.checks.feedback_verification?.order_delivered) &&
                                analysisResult.checks.feedback_verification?.ownership_verified
                                ? 'VERIFIED'
                                : 'NOT VERIFIED'
                              : 'API UNAVAILABLE'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {analysisResult.checks.feedback_verification?.explanation ||
                            'Feedback invitation verification was not available.'}
                        </p>
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                          <span>
                            Order reference:{' '}
                            {analysisResult.checks.feedback_verification?.order_reference_required
                              ? analysisResult.checks.feedback_verification?.order_found
                                ? 'VERIFIED'
                                : 'NOT FOUND'
                              : 'NOT REQUIRED'}
                          </span>
                          <span>Customer ownership: {analysisResult.checks.feedback_verification?.ownership_verified ? 'PASS' : 'FAIL'}</span>
                          <span>
                            Order delivery:{' '}
                            {analysisResult.checks.feedback_verification?.order_delivery_required
                              ? analysisResult.checks.feedback_verification?.order_delivered
                                ? 'PASS'
                                : 'FAIL'
                              : 'NOT REQUIRED'}
                          </span>
                          <span>Invitation category: {analysisResult.checks.feedback_verification?.invitation_category || 'NOT AVAILABLE'}</span>
                          <span>Category matches: {analysisResult.checks.feedback_verification?.claimed_category_matches ? 'PASS' : 'FAIL'}</span>
                          <span>Invitation exists: {analysisResult.checks.feedback_verification?.invitation_found ? 'YES' : 'NO'}</span>
                          <span>Invitation status: {analysisResult.checks.feedback_verification?.invitation_status || 'NOT AVAILABLE'}</span>
                          <span>Invitation valid / unexpired: {analysisResult.checks.feedback_verification?.invitation_valid ? 'PASS' : 'FAIL'}</span>
                          <span>
                            Order reference matches:{' '}
                            {analysisResult.checks.feedback_verification?.order_reference_required
                              ? analysisResult.checks.feedback_verification?.claimed_order_matches
                                ? 'PASS'
                                : 'FAIL'
                              : 'NOT REQUIRED'}
                          </span>
                          <span>Approved link matches: {analysisResult.checks.feedback_verification?.approved_link_matches ? 'PASS' : 'FAIL'}</span>
                          {analysisResult.checks.feedback_verification?.expires_at && (
                            <span>Expires: {new Date(analysisResult.checks.feedback_verification.expires_at).toLocaleString()}</span>
                          )}
                          {analysisResult.checks.feedback_verification?.approved_feedback_url && (
                            <span className="sm:col-span-2 break-all">
                              Approved destination: {analysisResult.checks.feedback_verification.approved_feedback_url}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {analysisResult.communication_category === 'PAYMENTS_AND_INVOICES' && (
                      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 md:col-span-2">
                        <div className="flex items-center justify-between mb-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                            <CreditCard className="w-4 h-4 text-sky-400" />
                            Payments and Invoices Verification
                          </span>
                          <span
                            className={`font-mono-data text-xs font-semibold ${
                              analysisResult.checks.payment_invoice_verification?.api_available &&
                              analysisResult.checks.payment_invoice_verification.transaction_found &&
                              analysisResult.checks.payment_invoice_verification.invoice_found &&
                              analysisResult.checks.payment_invoice_verification.records_match &&
                              analysisResult.checks.payment_invoice_verification.order_found &&
                              analysisResult.checks.payment_invoice_verification.customer_ownership_verified &&
                              analysisResult.checks.payment_invoice_verification.amount_matches &&
                              analysisResult.checks.payment_invoice_verification.currency_matches &&
                              analysisResult.checks.payment_invoice_verification.transaction_paid &&
                              analysisResult.checks.payment_invoice_verification.claimed_payment_status_matches &&
                              analysisResult.checks.payment_invoice_verification.invoice_status_valid &&
                              analysisResult.checks.payment_invoice_verification.invoice_date_matches
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {!analysisResult.checks.payment_invoice_verification?.api_available
                              ? 'API UNAVAILABLE'
                              : analysisResult.checks.payment_invoice_verification.transaction_found &&
                                analysisResult.checks.payment_invoice_verification.invoice_found &&
                                analysisResult.checks.payment_invoice_verification.records_match &&
                                analysisResult.checks.payment_invoice_verification.order_found &&
                                analysisResult.checks.payment_invoice_verification.customer_ownership_verified &&
                                analysisResult.checks.payment_invoice_verification.amount_matches &&
                                analysisResult.checks.payment_invoice_verification.currency_matches &&
                                analysisResult.checks.payment_invoice_verification.transaction_paid &&
                                analysisResult.checks.payment_invoice_verification.claimed_payment_status_matches &&
                                analysisResult.checks.payment_invoice_verification.invoice_status_valid &&
                                analysisResult.checks.payment_invoice_verification.invoice_date_matches
                              ? 'VERIFIED'
                              : 'NOT VERIFIED'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {analysisResult.checks.payment_invoice_verification?.explanation ||
                            'Payment and invoice verification was not available.'}
                        </p>
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                          <span>
                            Transaction reference ({analysisResult.extracted.transaction_reference || 'NOT FOUND'}):{' '}
                            {analysisResult.checks.payment_invoice_verification?.transaction_found &&
                            analysisResult.checks.payment_invoice_verification.transaction_reference_matches
                              ? 'VERIFIED'
                              : 'FAILED'}
                          </span>
                          <span>
                            Invoice number ({analysisResult.extracted.invoice_number || 'NOT FOUND'}):{' '}
                            {analysisResult.checks.payment_invoice_verification?.invoice_found &&
                            analysisResult.checks.payment_invoice_verification.invoice_number_matches
                              ? 'VERIFIED'
                              : 'FAILED'}
                          </span>
                          <span>
                            Order verification ({analysisResult.extracted.order_id || 'NOT FOUND'}):{' '}
                            {analysisResult.checks.payment_invoice_verification?.order_found ? 'PASS' : 'FAIL'}
                          </span>
                          <span>
                            Customer ownership:{' '}
                            {analysisResult.checks.payment_invoice_verification?.customer_ownership_verified
                              ? 'PASS'
                              : 'FAIL'}
                          </span>
                          <span>
                            Amount comparison:{' '}
                            {analysisResult.checks.payment_invoice_verification?.amount_matches
                              ? 'PASS'
                              : 'FAIL'}
                          </span>
                          <span>
                            Currency comparison:{' '}
                            {analysisResult.checks.payment_invoice_verification?.currency_matches
                              ? 'PASS'
                              : 'FAIL'}
                          </span>
                          <span>
                            Database amount:{' '}
                            {analysisResult.checks.payment_invoice_verification?.actual_amount !== null &&
                            analysisResult.checks.payment_invoice_verification?.actual_amount !== undefined
                              ? `${analysisResult.checks.payment_invoice_verification.actual_currency || 'USD'} ${analysisResult.checks.payment_invoice_verification.actual_amount.toFixed(2)}`
                              : 'NOT AVAILABLE'}
                          </span>
                          <span>
                            Payment status:{' '}
                            {analysisResult.checks.payment_invoice_verification?.transaction_status || 'NOT AVAILABLE'}
                            {' / '}
                            {analysisResult.extracted.claimed_payment_status || 'NOT CLAIMED'}
                            {' — '}
                            {analysisResult.checks.payment_invoice_verification?.claimed_payment_status_matches
                              ? 'MATCH'
                              : 'MISMATCH'}
                          </span>
                          <span>
                            Invoice status:{' '}
                            {analysisResult.checks.payment_invoice_verification?.invoice_status || 'NOT AVAILABLE'}
                            {' — '}
                            {analysisResult.checks.payment_invoice_verification?.invoice_status_valid
                              ? 'VALID'
                              : 'INVALID'}
                          </span>
                          <span>
                            Invoice date: claimed {analysisResult.extracted.invoice_date || 'NOT CLAIMED'}
                            {' / stored '}
                            {analysisResult.checks.payment_invoice_verification?.invoice_date || 'NOT AVAILABLE'}
                            {' — '}
                            {analysisResult.extracted.invoice_date
                              ? analysisResult.checks.payment_invoice_verification?.invoice_date_matches
                                ? 'MATCH'
                                : 'MISMATCH'
                              : 'NOT CLAIMED'}
                          </span>
                        </div>
                      </div>
                    )}

                    {analysisResult.communication_category === 'RETURNS_AND_REFUNDS' && (
                      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 md:col-span-2">
                        <div className="flex items-center justify-between mb-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                            <PackageCheck className="w-4 h-4 text-sky-400" />
                            Returns and Refunds Verification
                          </span>
                          <span
                            className={`font-mono-data text-xs font-semibold ${
                              analysisResult.checks.returns_refunds_verification?.api_available &&
                              analysisResult.checks.returns_refunds_verification.verified
                                ? 'text-emerald-400'
                                : analysisResult.checks.returns_refunds_verification?.api_available
                                  ? 'text-amber-400'
                                  : 'text-red-400'
                            }`}
                          >
                            {!analysisResult.checks.returns_refunds_verification?.api_available
                              ? 'API UNAVAILABLE'
                              : analysisResult.checks.returns_refunds_verification.verified
                                ? 'VERIFIED'
                                : 'NOT VERIFIED'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {analysisResult.checks.returns_refunds_verification?.explanation ||
                            'Returns and refunds verification was not available.'}
                        </p>
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                          <span>
                            Return request ({analysisResult.extracted.return_request_id || 'NOT FOUND'}):{' '}
                            {analysisResult.checks.returns_refunds_verification?.return_request_found &&
                            analysisResult.checks.returns_refunds_verification.return_request_id_matches
                              ? 'VERIFIED'
                              : 'FAILED'}
                          </span>
                          <span>
                            Order ownership ({analysisResult.extracted.order_id || 'NOT FOUND'}):{' '}
                            {analysisResult.checks.returns_refunds_verification?.order_ownership_verified
                              ? 'PASS'
                              : 'FAIL'}
                          </span>
                          <span>
                            Customer ownership:{' '}
                            {analysisResult.checks.returns_refunds_verification?.customer_ownership_verified
                              ? 'PASS'
                              : 'FAIL'}
                          </span>
                          <span>
                            Return status: claimed {analysisResult.extracted.claimed_return_status || 'NOT CLAIMED'}
                            {' / stored '}
                            {analysisResult.checks.returns_refunds_verification?.return_status || 'NOT AVAILABLE'}
                            {' — '}
                            {analysisResult.checks.returns_refunds_verification?.return_status_matches
                              ? 'MATCH'
                              : 'MISMATCH'}
                          </span>
                          <span>
                            Refund reference ({analysisResult.extracted.refund_reference || 'NOT CLAIMED'}):{' '}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? analysisResult.checks.returns_refunds_verification.refund_reference_verified
                                ? 'VERIFIED'
                                : 'FAILED'
                              : 'NOT CLAIMED'}
                          </span>
                          <span>
                            Refund amount and currency:{' '}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? analysisResult.checks.returns_refunds_verification.refund_amount_matches &&
                                analysisResult.checks.returns_refunds_verification.refund_currency_matches
                                ? 'MATCH'
                                : 'MISMATCH'
                              : 'NOT CLAIMED'}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? ` · claimed ${analysisResult.extracted.claimed_refund_currency || 'NO CURRENCY'} ${analysisResult.extracted.claimed_refund_amount?.toFixed(2) ?? 'NO AMOUNT'}`
                              : ''}
                            {analysisResult.checks.returns_refunds_verification?.actual_refund_amount !== null &&
                            analysisResult.checks.returns_refunds_verification?.actual_refund_amount !== undefined
                              ? ` · ${analysisResult.checks.returns_refunds_verification.actual_refund_currency || 'USD'} ${analysisResult.checks.returns_refunds_verification.actual_refund_amount.toFixed(2)}`
                              : ''}
                          </span>
                          <span>
                            Refund status:{' '}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? `${analysisResult.extracted.claimed_refund_status || 'NOT CLAIMED'} / ${analysisResult.checks.returns_refunds_verification.refund_status || 'NOT AVAILABLE'} — ${analysisResult.checks.returns_refunds_verification.refund_status_matches ? 'MATCH' : 'MISMATCH'}`
                              : 'NOT CLAIMED'}
                          </span>
                          <span>
                            Original transaction reference ({analysisResult.extracted.transaction_reference || 'NOT CLAIMED'}):{' '}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? analysisResult.checks.returns_refunds_verification.original_transaction_reference_verified
                                ? 'VERIFIED'
                                : 'FAILED'
                              : 'NOT CLAIMED'}
                          </span>
                          <span>
                            Refundable balance:{' '}
                            {analysisResult.checks.returns_refunds_verification?.refund_required
                              ? analysisResult.checks.returns_refunds_verification.refundable_balance_valid
                                ? 'VALID'
                                : 'INVALID'
                              : 'NOT CLAIMED'}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Check 4: URL Analysis */}
                    <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                          <Link2 className="w-4 h-4 text-sky-400" />
                          F. Phishing Analysis — URL Inspection
                        </span>
                        <span
                          className={`font-mono-data text-xs font-semibold ${
                            analysisResult.checks.url_analysis.overall_risk === 'DANGEROUS' ||
                            analysisResult.checks.url_analysis.overall_risk === 'SUSPICIOUS'
                              ? 'text-red-400'
                              : analysisResult.checks.url_analysis.overall_risk === 'LOW_RISK'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {analysisResult.checks.url_analysis.overall_risk}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed mb-2">
                        {analysisResult.checks.url_analysis.summary}
                      </p>
                      <div className="text-[11px] text-slate-300 mb-2">
                        <span className="font-semibold">Suspicious content indicators: </span>
                        {analysisResult.checks.content_analysis?.suspicious_indicators.length
                          ? analysisResult.checks.content_analysis.suspicious_indicators.join('; ')
                          : 'None detected'}
                      </div>
                      {analysisResult.checks.url_analysis.findings.length > 0 && (
                        <div className="space-y-2 mt-2 pt-2 border-t border-slate-800">
                          {analysisResult.checks.url_analysis.findings.map((f, idx) => (
                            <div key={idx} className="text-[11px]">
                              <div className="font-mono-data text-slate-300 break-all">
                                {f.url}
                              </div>
                              {f.flags.length > 0 && (
                                <div className="text-red-300 mt-0.5">{f.flags.join(' · ')}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
                    <h3 className="text-sm font-semibold text-slate-100 mb-2">Deterministic Explanation</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {analysisResult.ai_explanation}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      )}

      {/* PAGE: CUSTOMER ANALYSIS HISTORY */}
      {page === 'history' && user?.role === 'customer' && (
        <main className="max-w-6xl mx-auto px-6 py-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h1 className="font-display-sec text-2xl font-semibold text-slate-50 flex items-center gap-2">
                <History className="w-5 h-5 text-sky-400" />
                Analysis History
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Privacy-preserving history isolated to {user.email}. Raw email bodies are not stored.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPage('dashboard')}
              className="px-4 py-2 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400"
            >
              New Analysis
            </button>
          </div>

          <div className="mb-6 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Cloud className="w-5 h-5 text-sky-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-slate-100">
                  Firebase Cloud Audit Sync
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {firebaseUser
                    ? `Signed in with Google (${firebaseUser.email}) · ${cloudAnalyses.length} privacy-preserving scan summaries synced in Firestore.`
                    : authReady
                    ? 'Sign in with Google to sync domain-only scan verdicts to your private Firestore collection.'
                    : 'Initializing Firebase connection...'}
                </p>
                {authError && <p className="text-xs text-red-400 mt-1">{authError}</p>}
              </div>
            </div>
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void signOutFirebase()}
                className="px-3.5 py-2 border border-slate-700 text-xs font-medium text-slate-300 rounded-lg hover:bg-slate-800"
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
                    void syncAppUserProfile('phishing_users', res.user).catch(() => {});
                  } else {
                    setErrorMessage(res.error);
                  }
                }}
                className="px-4 py-2 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400 disabled:opacity-50"
              >
                {googleSignInLoading ? 'Connecting...' : 'Connect Google Sync'}
              </button>
            )}
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                    <th className="py-3 px-4">Analyzed At</th>
                    <th className="py-3 px-4">Sender</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Order ID</th>
                    <th className="py-3 px-4">ML</th>
                    <th className="py-3 px-4">Outcome</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 text-xs">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-900/60">
                      <td className="py-3 px-4 font-mono-data text-slate-400 whitespace-nowrap">
                        {new Date(item.analyzed_at).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono-data text-slate-300">
                        {item.sender_email || 'unknown'}
                      </td>
                      <td className="py-3 px-4 text-slate-200 max-w-[220px] truncate">
                        {item.subject || '(No subject)'}
                      </td>
                      <td className="py-3 px-4 font-mono-data text-slate-300">
                        {item.order_id || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono-data text-slate-300">
                        {item.ml_prediction}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-mono-data font-semibold ${
                            item.final_result === 'VERIFIED'
                              ? 'text-emerald-400'
                              : item.final_result === 'SUSPICIOUS'
                              ? 'text-red-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {item.final_result}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => inspectHistoryRecord(item)}
                          className="text-sky-400 hover:underline font-medium"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                  {history.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        No email analyses in your history yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      )}

      <footer className="mt-16 border-t border-slate-800 bg-[#0F172A]">
        <div className="max-w-7xl mx-auto px-6 py-7 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <span>AegisMail — Privacy-Preserving Email Phishing Detection</span>
          <span>
            TF-IDF + Logistic Regression · Static URL Inspection · Authenticated Order API
          </span>
        </div>
      </footer>
    </div>
  );
};
