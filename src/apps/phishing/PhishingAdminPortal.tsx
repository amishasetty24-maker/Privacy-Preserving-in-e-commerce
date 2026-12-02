import React, { useEffect, useState } from 'react';
import {
  Shield,
  Users,
  MailSearch,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Plus,
  Trash2,
  LogOut,
  Cpu,
  FileWarning,
  Mail,
  Send,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { phishingApi, setPhishingToken } from '../../api/client.ts';
import type {
  MlModelInfo,
  PhishingUser,
  SmtpStatusSummary,
  SmtpTestResult,
} from '../../types/index.ts';

interface PhishingAdminStats {
  total_users: number;
  total_analyzed: number;
  verified_count: number;
  suspicious_count: number;
  unverified_count: number;
}

interface TrustedSender {
  id: number;
  email_address: string;
  domain: string;
  organization_name: string;
  added_by: string;
  created_at: string;
}

interface ActivityItem {
  id: number;
  user_email: string;
  source_type: string;
  sender_email: string;
  order_id: string;
  claimed_status: string;
  actual_status: string;
  ml_prediction: string;
  ml_confidence: number | null;
  url_risk_level: string;
  final_result: 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';
  analyzed_at: string;
}

interface SecurityLogItem {
  id: number;
  actor_email: string;
  event_type: string;
  severity: string;
  details: string;
  created_at: string;
}

export const PhishingAdminPortal: React.FC<{
  adminUser: PhishingUser | null;
  modelInfo: MlModelInfo | null;
  onAdminLogin: (user: PhishingUser) => void;
  onLogout: () => void;
  onBackToUserPortal: () => void;
}> = ({ adminUser, modelInfo, onAdminLogin, onLogout, onBackToUserPortal }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState<'activity' | 'trusted' | 'logs' | 'model' | 'smtp'>('activity');
  const [stats, setStats] = useState<PhishingAdminStats | null>(null);
  const [trustedSenders, setTrustedSenders] = useState<TrustedSender[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [logs, setLogs] = useState<SecurityLogItem[]>([]);
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusSummary | null>(null);
  const [smtpRecipient, setSmtpRecipient] = useState('');
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpResult, setSmtpResult] = useState<SmtpTestResult | null>(null);
  const [smtpRequestError, setSmtpRequestError] = useState('');

  const [newSenderEmail, setNewSenderEmail] = useState('');
  const [newSenderOrg, setNewSenderOrg] = useState('');
  const [banner, setBanner] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const loadAdminWorkspace = async () => {
    try {
      const [statsRes, sendersRes, actRes, logsRes, smtpRes] = await Promise.all([
        phishingApi.get<PhishingAdminStats>('/admin/stats', true),
        phishingApi.get<{ trusted_senders: TrustedSender[] }>('/admin/trusted-senders', true),
        phishingApi.get<{ activity: ActivityItem[] }>('/admin/activity', true),
        phishingApi.get<{ logs: SecurityLogItem[] }>('/admin/logs', true),
        phishingApi.get<{ smtp: SmtpStatusSummary }>('/admin/smtp-status', true),
      ]);
      setStats(statsRes);
      setTrustedSenders(sendersRes.trusted_senders);
      setActivity(actRes.activity);
      setLogs(logsRes.logs);
      setSmtpStatus(smtpRes.smtp);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load security admin data.');
    }
  };

  useEffect(() => {
    if (adminUser?.role === 'admin') {
      loadAdminWorkspace();
    }
  }, [adminUser]);

  const handleRunSmtpTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpRequestError('');
    setSmtpResult(null);
    setSmtpTesting(true);
    try {
      const result = await phishingApi.post<SmtpTestResult>(
        '/admin/smtp-test',
        { recipientEmail: smtpRecipient },
        true
      );
      setSmtpResult(result);
      await loadAdminWorkspace();
    } catch (err) {
      setSmtpRequestError(err instanceof Error ? err.message : 'SMTP test request failed.');
    } finally {
      setSmtpTesting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const res = await phishingApi.post<{ token: string; user: PhishingUser }>('/admin/login', {
        email,
        password,
      });
      setPhishingToken(res.token);
      onAdminLogin(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Security administrator login failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAddTrustedSender = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner('');
    setErrorMsg('');
    try {
      await phishingApi.post(
        '/admin/trusted-senders',
        { email_address: newSenderEmail, organization_name: newSenderOrg },
        true
      );
      setNewSenderEmail('');
      setNewSenderOrg('');
      setBanner('Trusted sender record added.');
      await loadAdminWorkspace();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add trusted sender.');
    }
  };

  const handleRemoveTrustedSender = async (id: number, addr: string) => {
    setBanner('');
    setErrorMsg('');
    try {
      await phishingApi.del(`/admin/trusted-senders/${id}`, true);
      setBanner(`Removed trusted sender ${addr}.`);
      await loadAdminWorkspace();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove trusted sender.');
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
      phishingApi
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
      <div className="min-h-[calc(100vh-120px)] flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-xl p-8">
          <p className="text-xs font-medium text-sky-400 mb-2">Security Operations Portal</p>
          <h1 className="font-display-sec text-2xl font-semibold text-slate-50 mb-2">
            AegisMail Admin Sign In
          </h1>
          <p className="text-sm text-slate-400 mb-6">
            Restricted to provisioned security administrators. Standard customer accounts cannot
            elevate privileges.
          </p>

          {configStatus && !configStatus.password_configured && (
            <div className="mb-4 p-3.5 rounded-lg bg-amber-950/60 border border-amber-700 text-xs text-amber-200 leading-relaxed">
              Admin password not configured yet. Set{' '}
              <span className="font-mono-data font-semibold">PHISHING_ADMIN_PASSWORD</span>{' '}
              privately in AI Studio Secrets (or run{' '}
              <span className="font-mono-data">npm run setup:admin-passwords</span>) and restart the
              server.
            </div>
          )}

          {configStatus && configStatus.password_configured && configStatus.password_secret_set === false && (
            <div className="mb-4 p-3.5 rounded-lg bg-amber-950/60 border border-amber-700 text-xs text-amber-200 leading-relaxed">
              <span className="font-mono-data font-semibold">PHISHING_ADMIN_PASSWORD</span> is not
              set in runtime environment secrets. The database still holds an older password hash.
            </div>
          )}

          {configStatus &&
            configStatus.password_secret_set &&
            configStatus.password_secret_min_len_ok === false && (
              <div className="mb-4 p-3.5 rounded-lg bg-amber-950/60 border border-amber-700 text-xs text-amber-200 leading-relaxed">
                Notice: The active{' '}
                <span className="font-mono-data font-semibold">PHISHING_ADMIN_PASSWORD</span> secret
                in AI Studio Secrets is shorter than 8 characters. Use that exact secret to sign in,
                or update it to 8+ characters in AI Studio Secrets and restart the server.
              </div>
            )}

          {configStatus && (
            <div className="mb-4 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-300 flex items-center justify-between gap-2">
              <span className="truncate">
                Configured Admin:{' '}
                <span className="font-mono-data font-medium text-slate-100">
                  {configStatus.admin_email}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setEmail(configStatus.admin_email)}
                className="text-sky-400 hover:underline font-medium whitespace-nowrap shrink-0"
              >
                Use Email
              </button>
            </div>
          )}

          {authError && (
            <div className="mb-4 p-3 rounded-lg bg-red-950/60 border border-red-800 text-sm text-red-200">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Admin Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={configStatus?.admin_email || 'secadmin@aegismail.io'}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg focus:outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter security admin password"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              type="submit"
              disabled={authLoading}
              className="w-full py-2.5 px-4 bg-sky-500 text-slate-950 text-sm font-semibold rounded-lg hover:bg-sky-400 transition-colors disabled:opacity-50"
            >
              {authLoading ? 'Verifying...' : 'Sign In to Security Admin'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <button
              type="button"
              onClick={() => setEmail(configStatus?.admin_email || 'secadmin@aegismail.io')}
              className="text-sky-400 hover:underline font-medium"
            >
              Use Admin Email
            </button>
            <button type="button" onClick={onBackToUserPortal} className="hover:text-slate-200">
              Back to Analyzer
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-800">
        <div>
          <p className="text-xs font-medium text-sky-400">AegisMail Security Governance</p>
          <h1 className="font-display-sec text-2xl font-semibold text-slate-50">
            Phishing Detection Admin Dashboard
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-slate-400">{adminUser.email}</span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* 5 KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 my-6">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-2">
              <span>Registered Users</span>
              <Users className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-slate-50 tabular-nums">{stats.total_users}</p>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-2">
              <span>Emails Analyzed</span>
              <MailSearch className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-slate-50 tabular-nums">
              {stats.total_analyzed}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-emerald-400 text-xs mb-2">
              <span>Verified</span>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-emerald-400 tabular-nums">
              {stats.verified_count}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-red-400 text-xs mb-2">
              <span>Suspicious</span>
              <ShieldAlert className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-red-400 tabular-nums">
              {stats.suspicious_count}
            </p>
          </div>
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between text-amber-400 text-xs mb-2">
              <span>Unverified</span>
              <AlertTriangle className="w-4 h-4" />
            </div>
            <p className="text-2xl font-semibold text-amber-400 tabular-nums">
              {stats.unverified_count}
            </p>
          </div>
        </div>
      )}

      {banner && (
        <div className="mb-5 p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-700 text-sm text-emerald-200">
          {banner}
        </div>
      )}
      {errorMsg && (
        <div className="mb-5 p-3.5 rounded-lg bg-red-950/60 border border-red-700 text-sm text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Segmented Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg mb-6">
        <button
          type="button"
          onClick={() => setTab('activity')}
          className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            tab === 'activity' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Recent Analysis Activity
        </button>
        <button
          type="button"
          onClick={() => setTab('trusted')}
          className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            tab === 'trusted' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Trusted Senders ({trustedSenders.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            tab === 'logs' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Security &amp; Suspicious Logs ({logs.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('model')}
          className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            tab === 'model' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          ML Model Diagnostics
        </button>
        <button
          type="button"
          onClick={() => setTab('smtp')}
          className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            tab === 'smtp' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          SMTP Email Test
        </button>
      </div>

      {/* Tab: Recent Analysis Activity (Privacy-preserving metadata only) */}
      {tab === 'activity' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>Metadata-Only Audit Stream (Private email bodies are omitted)</span>
            <span>{activity.length} records</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Analyzed At</th>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Sender</th>
                  <th className="py-3 px-4">Order Claim vs Actual</th>
                  <th className="py-3 px-4">ML Classifier</th>
                  <th className="py-3 px-4">Final Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {activity.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-900/60">
                    <td className="py-3 px-4 font-mono-data text-slate-400 whitespace-nowrap">
                      {new Date(item.analyzed_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-slate-300">{item.user_email}</td>
                    <td className="py-3 px-4 font-mono-data text-slate-300">
                      {item.sender_email || 'unknown'}
                    </td>
                    <td className="py-3 px-4 font-mono-data text-slate-300">
                      {item.order_id
                        ? `${item.order_id}: ${item.claimed_status || '—'} / ${
                            item.actual_status || '—'
                          }`
                        : 'No order claim'}
                    </td>
                    <td className="py-3 px-4 font-mono-data text-slate-300">
                      {item.ml_prediction}
                      {item.ml_confidence !== null
                        ? ` (${(item.ml_confidence * 100).toFixed(1)}%)`
                        : ''}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono-data font-semibold ${
                          item.final_result === 'VERIFIED'
                            ? 'text-emerald-400'
                            : item.final_result === 'SUSPICIOUS'
                            ? 'text-red-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {item.final_result === 'VERIFIED' ? (
                          <ShieldCheck className="w-3.5 h-3.5" />
                        ) : item.final_result === 'SUSPICIOUS' ? (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {item.final_result}
                      </span>
                    </td>
                  </tr>
                ))}
                {activity.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No email analyses recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Trusted Senders Management */}
      {tab === 'trusted' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 bg-[#111827] border border-slate-800 rounded-xl p-6 h-fit">
            <h2 className="text-base font-semibold text-slate-100 mb-1">Add Trusted Sender</h2>
            <p className="text-xs text-slate-400 mb-5">
              Only explicitly approved sender addresses pass the Sender Verification check.
            </p>
            <form onSubmit={handleAddTrustedSender} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Sender Email Address
                </label>
                <input
                  type="email"
                  required
                  value={newSenderEmail}
                  onChange={(e) => setNewSenderEmail(e.target.value)}
                  placeholder="billing@kansogoods.com"
                  className="w-full px-3.5 py-2 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Organization Name
                </label>
                <input
                  type="text"
                  required
                  value={newSenderOrg}
                  onChange={(e) => setNewSenderOrg(e.target.value)}
                  placeholder="Kanso Goods Billing"
                  className="w-full px-3.5 py-2 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400"
              >
                <Plus className="w-4 h-4" />
                Add Approved Sender
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Approved Email</th>
                  <th className="py-3 px-4">Organization</th>
                  <th className="py-3 px-4">Added By</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-sm">
                {trustedSenders.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-900/50">
                    <td className="py-3.5 px-4 font-mono-data text-xs text-emerald-400">
                      {s.email_address}
                    </td>
                    <td className="py-3.5 px-4 text-slate-200 text-xs">{s.organization_name}</td>
                    <td className="py-3.5 px-4 text-slate-400 text-xs">{s.added_by}</td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRemoveTrustedSender(s.id, s.email_address)}
                        className="p-1.5 text-red-400 hover:text-red-300 border border-slate-700 rounded-md"
                        title="Remove trusted sender"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Security & Suspicious Activity Logs */}
      {tab === 'logs' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Event Type</th>
                  <th className="py-3 px-4">Severity</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-xs">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-900/60">
                    <td className="py-3 px-4 font-mono-data text-slate-400 whitespace-nowrap">
                      {new Date(l.created_at).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono-data text-slate-200">{l.event_type}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          l.severity === 'HIGH'
                            ? 'text-red-400'
                            : l.severity === 'WARN'
                            ? 'text-amber-400'
                            : 'text-slate-300'
                        }`}
                      >
                        {l.severity === 'HIGH' ? (
                          <FileWarning className="w-3.5 h-3.5" />
                        ) : (
                          <Shield className="w-3.5 h-3.5" />
                        )}
                        {l.severity}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-300">{l.actor_email || 'system'}</td>
                    <td className="py-3 px-4 text-slate-400">{l.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Real ML Model Diagnostics */}
      {tab === 'model' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-6">
          <div className="flex items-center gap-2 text-sky-400 text-xs font-medium mb-2">
            <Cpu className="w-4 h-4" />
            Scikit-Learn Exported Model Telemetry
          </div>
          {modelInfo?.model_ready && modelInfo.metrics && modelInfo.dataset_stats ? (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">{modelInfo.model_type}</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Dataset: {modelInfo.dataset_name} · Vocabulary Size:{' '}
                  <span className="font-mono-data">{modelInfo.vocabulary_size}</span> n-grams
                </p>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
                  <p className="text-xs text-slate-400 mb-1">Test Accuracy</p>
                  <p className="text-xl font-mono-data tabular-nums font-semibold text-emerald-400">
                    {(modelInfo.metrics.accuracy * 100).toFixed(2)}%
                  </p>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
                  <p className="text-xs text-slate-400 mb-1">Precision</p>
                  <p className="text-xl font-mono-data tabular-nums font-semibold text-slate-100">
                    {(modelInfo.metrics.precision * 100).toFixed(2)}%
                  </p>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
                  <p className="text-xs text-slate-400 mb-1">Recall</p>
                  <p className="text-xl font-mono-data tabular-nums font-semibold text-slate-100">
                    {(modelInfo.metrics.recall * 100).toFixed(2)}%
                  </p>
                </div>
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4">
                  <p className="text-xs text-slate-400 mb-1">F1-Score</p>
                  <p className="text-xl font-mono-data tabular-nums font-semibold text-slate-100">
                    {(modelInfo.metrics.f1_score * 100).toFixed(2)}%
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 text-xs space-y-2">
                  <p className="font-semibold text-slate-200">Email Dataset Split</p>
                  <div className="flex justify-between text-slate-400">
                    <span>Total Labelled Emails</span>
                    <span className="font-mono-data text-slate-200">
                      {modelInfo.dataset_stats.total_emails}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Safe Emails / Phishing Emails</span>
                    <span className="font-mono-data text-slate-200">
                      {modelInfo.dataset_stats.safe_emails} / {modelInfo.dataset_stats.phishing_emails}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-400">
                    <span>Train / Test Split (80/20)</span>
                    <span className="font-mono-data text-slate-200">
                      {modelInfo.dataset_stats.train_size} / {modelInfo.dataset_stats.test_size}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 text-xs">
                  <p className="font-semibold text-slate-200 mb-3">
                    Confusion Matrix (Test Set)
                  </p>
                  <div className="grid grid-cols-2 gap-2 font-mono-data text-center">
                    <div className="p-2.5 bg-slate-950 border border-slate-800 rounded">
                      <div className="text-slate-400">True Negative (Safe)</div>
                      <div className="text-base text-emerald-400 font-semibold mt-0.5">
                        {modelInfo.metrics.confusion_matrix[0][0]}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-950 border border-slate-800 rounded">
                      <div className="text-slate-400">False Positive</div>
                      <div className="text-base text-amber-400 font-semibold mt-0.5">
                        {modelInfo.metrics.confusion_matrix[0][1]}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-950 border border-slate-800 rounded">
                      <div className="text-slate-400">False Negative</div>
                      <div className="text-base text-amber-400 font-semibold mt-0.5">
                        {modelInfo.metrics.confusion_matrix[1][0]}
                      </div>
                    </div>
                    <div className="p-2.5 bg-slate-950 border border-slate-800 rounded">
                      <div className="text-slate-400">True Positive (Phish)</div>
                      <div className="text-base text-sky-400 font-semibold mt-0.5">
                        {modelInfo.metrics.confusion_matrix[1][1]}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-amber-300">
              {modelInfo?.error || 'ML model is not yet trained.'}
            </p>
          )}
        </div>
      )}

      {/* Tab: Admin-Only SMTP Verification & Test */}
      {tab === 'smtp' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-6">
            <div className="flex items-center gap-2 text-sky-400 text-xs font-medium mb-2">
              <Mail className="w-4 h-4" />
              Environment Secret Configuration
            </div>
            <h2 className="text-base font-semibold text-slate-100 mb-1">
              Nodemailer SMTP Transport
            </h2>
            <p className="text-xs text-slate-400 mb-5">
              Reads <span className="font-mono-data">SMTP_HOST</span>,{' '}
              <span className="font-mono-data">SMTP_PORT</span>,{' '}
              <span className="font-mono-data">SMTP_SECURE</span>,{' '}
              <span className="font-mono-data">SMTP_USER</span>,{' '}
              <span className="font-mono-data">SMTP_PASS</span>, and{' '}
              <span className="font-mono-data">SMTP_FROM</span> from server environment secrets.
              Credentials are never exposed to the client.
            </p>

            {smtpStatus && (
              <div className="space-y-2.5 text-xs border-t border-slate-800 pt-4">
                <div className="flex justify-between">
                  <span className="text-slate-400">Transport Ready</span>
                  <span
                    className={`font-mono-data font-semibold ${
                      smtpStatus.configured ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {smtpStatus.configured ? 'CONFIGURED' : 'INCOMPLETE'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SMTP_HOST</span>
                  <span className="font-mono-data text-slate-200">{smtpStatus.host}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SMTP_PORT / SMTP_SECURE</span>
                  <span className="font-mono-data tabular-nums text-slate-200">
                    {smtpStatus.port} / {String(smtpStatus.secure)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SMTP_FROM</span>
                  <span className="font-mono-data text-slate-200 truncate max-w-[230px]">
                    {smtpStatus.from}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SMTP_USER Secret</span>
                  <span className="font-mono-data text-slate-200">
                    {smtpStatus.user_configured ? 'Set (hidden)' : 'Missing'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">SMTP_PASS Secret</span>
                  <span className="font-mono-data text-slate-200">
                    {smtpStatus.pass_configured ? 'Set (hidden)' : 'Missing'}
                  </span>
                </div>
                {smtpStatus.missing_vars.length > 0 && (
                  <div className="mt-3 p-3 rounded-lg bg-amber-950/60 border border-amber-700 text-amber-200">
                    Missing environment variables: {smtpStatus.missing_vars.join(', ')}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-100 mb-1">
              Verify Connection &amp; Send Test Email
            </h2>
            <p className="text-xs text-slate-400 mb-5">
              Verifies the SMTP connection and authentication via{' '}
              <span className="font-mono-data">transporter.verify()</span> before dispatching a real
              test message. Success is reported only if the SMTP server accepts the recipient.
            </p>

            <form onSubmit={handleRunSmtpTest} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Test Recipient Email Address
                </label>
                <input
                  type="email"
                  required
                  value={smtpRecipient}
                  onChange={(e) => setSmtpRecipient(e.target.value)}
                  placeholder="Enter a controlled test inbox address"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-900 border border-slate-700 text-slate-100 rounded-lg focus:outline-none focus:border-sky-500"
                />
              </div>
              <button
                type="submit"
                disabled={smtpTesting}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-sky-500 text-slate-950 text-xs font-semibold rounded-lg hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {smtpTesting ? 'Verifying SMTP & Sending...' : 'Verify SMTP & Send Test Email'}
              </button>
            </form>

            {smtpRequestError && (
              <div className="mt-5 p-4 rounded-lg bg-red-950/60 border border-red-700 text-xs text-red-200 flex items-start gap-2.5">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{smtpRequestError}</span>
              </div>
            )}

            {smtpResult && (
              <div
                className={`mt-5 p-4 rounded-lg border text-xs space-y-2 ${
                  smtpResult.success
                    ? 'bg-emerald-950/60 border-emerald-700 text-emerald-100'
                    : 'bg-red-950/60 border-red-700 text-red-200'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  {smtpResult.success ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-400 shrink-0" />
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
                  <div className="pt-1 font-medium text-red-200">{smtpResult.error}</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
