'use client';

import React, { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { HospitalLayout } from '@chikitsaalye/ui';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { SYSTEM_ROLES } from '@chikitsaalye/auth/permissions';

export interface ClientShellProps {
  children: React.ReactNode;
}

// Pages anyone can open without signing in (store reviewers and patients must reach these).
const PUBLIC_PATHS = ['/auth/login', '/privacy', '/account-deletion'];

const ShellContent: React.FC<ClientShellProps> = ({ children }) => {
  const { user, isLoading, logout, hospital, hospitals, switchHospital } = useAuth();
  const [switching, setSwitching] = React.useState(false);
  const pathname = usePathname() || '/';
  const router = useRouter();
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
  const signingOut = useRef(false);

  // Every page except the login page requires a signed-in user. After an expired session we
  // remember the page so the same user can continue; after an explicit sign-out we do not,
  // so the next person to sign in on this computer starts from their own home page.
  useEffect(() => {
    if (!isLoading && !user && !isPublic) {
      router.replace(signingOut.current ? '/auth/login' : `/auth/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [isLoading, user, isPublic, pathname, router]);

  if (isPublic) return <>{children}</>;

  if (isLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500" role="status">
        Checking your session…
      </div>
    );
  }

  const isPatient = user.roles.includes(SYSTEM_ROLES.PATIENT) && user.roles.length === 1;

  // Everything on screen belongs to one hospital, so switching reloads the page in the new one.
  const onSwitch = async (id: string) => {
    if (!hospital || id === hospital.id) return;
    setSwitching(true);
    try {
      await switchHospital(id);
      window.location.reload();
    } catch (err) {
      setSwitching(false);
      window.alert(err instanceof Error ? err.message : 'Could not switch hospital');
    }
  };

  const hospitalSwitcher =
    !isPatient && hospitals.length > 1 && hospital ? (
      <label className="inline-flex items-center gap-1 text-[10px] font-mono">
        <span className="sr-only">Working at</span>
        <select
          value={hospital.id}
          disabled={switching}
          onChange={(e) => onSwitch(e.target.value)}
          title="Switch hospital"
          className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold border border-blue-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          {hospitals.map((h) => (
            <option key={h.id} value={h.id}>
              {h.code} — {h.shortName || h.name}
            </option>
          ))}
        </select>
      </label>
    ) : undefined;

  const handleSignOut = async () => {
    signingOut.current = true;
    await logout();
    router.replace('/auth/login');
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden">
      <div className="flex-1 overflow-hidden">
        <HospitalLayout
          currentPath={pathname}
          onNavigate={(href) => router.push(href)}
          userRoles={user.roles}
          userPermissions={user.permissions}
          headerProps={{
            hospitalName: isPatient
              ? 'Chikitsaalye Patient Portal'
              : hospital?.name || 'Chikitsaalye',
            facilityCode: hospital?.code || user.hospitalId || user.organizationId || '',
            hospitalSwitcher,
            activeDepartment: isPatient ? 'My Health Record' : user.department || 'Hospital Operations',
            currentUser: {
              name: user.fullName,
              role: isPatient ? 'Patient' : user.roles.join(', '),
              department: isPatient ? 'Self-Service Portal' : user.department || undefined,
            },
            // Alerts will be wired to a real alerts feed; no hard-coded counts.
            emergencyAlertCount: 0,
            onSignOut: handleSignOut,
          }}
        >
          {children}
        </HospitalLayout>
      </div>
    </div>
  );
};

export const ClientShell: React.FC<ClientShellProps> = ({ children }) => {
  return (
    <AuthProvider>
      <ShellContent>{children}</ShellContent>
    </AuthProvider>
  );
};
