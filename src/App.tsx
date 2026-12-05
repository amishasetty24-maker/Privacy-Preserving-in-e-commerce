import React, { lazy, Suspense, useEffect, useState } from 'react';
import { ShoppingBag, ShieldCheck } from 'lucide-react';
import { EcommerceApp } from './apps/ecommerce/EcommerceApp.tsx';
import { PhishingApp } from './apps/phishing/PhishingApp.tsx';
import { readFeedbackInvitationId } from './apps/ecommerce/feedbackRoute.ts';

type ActiveApplication = 'ecommerce' | 'phishing';
const SecurityAdminApp = lazy(() =>
  import('./apps/phishing/SecurityAdminApp.tsx').then(({ SecurityAdminApp: component }) => ({
    default: component,
  }))
);

export default function App() {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  return pathname === '/security-admin' ? (
    <Suspense
      fallback={
        <main className="min-h-screen bg-[#0B1120] text-slate-300 flex items-center justify-center">
          <p className="text-sm">Loading administrator portal...</p>
        </main>
      }
    >
      <SecurityAdminApp />
    </Suspense>
  ) : (
    <ApplicationSwitcher />
  );
}

function ApplicationSwitcher() {
  const [activeApp, setActiveApp] = useState<ActiveApplication>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('app') === 'phishing' ? 'phishing' : 'ecommerce';
  });
  const [trackOrderId, setTrackOrderId] = useState<string | undefined>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('track') || undefined;
  });
  const [feedbackInvitationId] = useState<string | undefined>(() => {
    return readFeedbackInvitationId(window.location.search);
  });
  const [forwardedEmailText, setForwardedEmailText] = useState<string | undefined>(undefined);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('app', activeApp);
    window.history.replaceState({}, '', url.toString());
  }, [activeApp]);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Slim Dual-Application Switcher Bar */}
      <div className="bg-zinc-950 text-zinc-300 border-b border-zinc-800 px-4 h-10 flex items-center justify-between text-xs">
        <span className="hidden sm:inline font-medium text-zinc-400 truncate">
          Privacy-Preserving Email Phishing Detection System
        </span>
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={() => setActiveApp('ecommerce')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
              activeApp === 'ecommerce'
                ? 'bg-stone-100 text-zinc-950 font-semibold'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            App 1: Kanso Goods (E-Commerce)
          </button>
          <button
            type="button"
            onClick={() => setActiveApp('phishing')}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
              activeApp === 'phishing'
                ? 'bg-sky-500 text-slate-950 font-semibold'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            App 2: AegisMail (Phishing Detection)
          </button>
        </div>
      </div>

      {activeApp === 'ecommerce' ? (
        <EcommerceApp
          initialTrackOrderId={trackOrderId}
          initialFeedbackInvitationId={feedbackInvitationId}
          onSendEmailToPhishingChecker={(rawEmail) => {
            setForwardedEmailText(rawEmail);
            setTrackOrderId(undefined);
            setActiveApp('phishing');
          }}
        />
      ) : (
        <PhishingApp
          incomingEmailText={forwardedEmailText}
          onConsumeIncomingEmail={() => setForwardedEmailText(undefined)}
        />
      )}
    </div>
  );
}
