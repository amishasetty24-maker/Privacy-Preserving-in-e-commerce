import React, { useEffect, useState } from 'react';
import { getPhishingToken, phishingApi, setPhishingToken } from '../../api/client.ts';
import type { MlModelInfo, PhishingUser } from '../../types/index.ts';
import { PhishingAdminPortal } from './PhishingAdminPortal.tsx';

export const SecurityAdminApp: React.FC = () => {
  const [adminUser, setAdminUser] = useState<PhishingUser | null>(null);
  const [modelInfo, setModelInfo] = useState<MlModelInfo | null>(null);
  const [authInitializing, setAuthInitializing] = useState(true);

  useEffect(() => {
    phishingApi
      .get<MlModelInfo>('/model-info')
      .then(setModelInfo)
      .catch(() => {});

    if (!getPhishingToken()) {
      setAuthInitializing(false);
      return;
    }

    phishingApi
      .get<{ user: PhishingUser }>('/auth/me', true)
      .then(({ user }) => {
        if (user.role === 'admin') {
          setAdminUser(user);
        }
      })
      .catch(() => setPhishingToken(null))
      .finally(() => setAuthInitializing(false));
  }, []);

  const returnToCustomerApp = () => {
    window.location.replace('/?app=phishing');
  };

  const handleLogout = () => {
    setPhishingToken(null);
    returnToCustomerApp();
  };

  if (authInitializing) {
    return (
      <main className="min-h-screen bg-[#0B1120] text-slate-300 flex items-center justify-center">
        <p className="text-sm">Checking administrator access...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#0B1120] text-slate-100 font-body-sec">
      <PhishingAdminPortal
        adminUser={adminUser}
        modelInfo={modelInfo}
        onAdminLogin={setAdminUser}
        onLogout={handleLogout}
        onBackToUserPortal={returnToCustomerApp}
      />
    </main>
  );
};
