import React, { createContext, useContext, useState, useEffect } from 'react';
import { authService, eventService, keepSignInFresh, onSignedOut } from '../services/api';
import { endSession, keepSession } from '../services/session';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [activeEvent, setActiveEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  // Set when the server ended the sign-in, so the sign-in page can say why
  const [signedOutReason, setSignedOutReason] = useState(null);

  useEffect(() => {
    const token = localStorage.getItem('token');
    const savedUser = localStorage.getItem('user');
    
    if (token && savedUser) {
      setUser(JSON.parse(savedUser));
      
      // Load user and active event in parallel
      Promise.all([
        authService.me(),
        eventService.getActive().catch(() => ({ event: null }))
      ]).then(([userRes, eventRes]) => {
        setUser(userRes.user);
        localStorage.setItem('user', JSON.stringify(userRes.user));
        setActiveEvent(eventRes?.event || null);
      }).catch((error) => {
        // Only the server refusing the sign-in ends it: 401 refuses the token, 403 the account.
        // A server that cannot be reached, or that failed on this call, leaves the person signed
        // in with what was saved; the dashboard then says its numbers are as of the last answer.
        const status = error?.status;

        if (status !== 401 && status !== 403) return;

        if (status === 403) {
          setSignedOutReason(error.error === 'account_not_active' ? 'account_not_active' : 'token_unusable');
        }

        endSession(localStorage);
        setUser(null);
      }).finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  // The server can end a sign-in at any time: the person is told why and the
  // app returns to the sign-in page, instead of failing request by request.
  useEffect(() => onSignedOut((reason) => {
    setUser(null);
    setSignedOutReason(reason);
  }), []);

  // While the dashboard is open, its token is replaced before it runs out
  useEffect(() => {
    const timer = setInterval(() => void keepSignInFresh(), 60_000);
    return () => clearInterval(timer);
  }, []);

  const refreshActiveEvent = async () => {
    try {
      const response = await eventService.getActive();
      setActiveEvent(response?.event || null);
      return response?.event || null;
    } catch (e) {
      setActiveEvent(null);
      return null;
    }
  };

  const login = async (email, password) => {
    const response = await authService.login({ email, password });
    keepSession(localStorage, response.authorization);
    localStorage.setItem('user', JSON.stringify(response.user));
    setUser(response.user);
    setSignedOutReason(null);
    await refreshActiveEvent();
    return response;
  };

  const logout = async () => {
    try {
      await authService.logout();
    } catch (e) {
      // Ignore logout errors
    }
    endSession(localStorage);
    setUser(null);
    setSignedOutReason(null);
  };

  const getRoleNames = () => {
    const roles = user?.roles;
    if (!Array.isArray(roles)) return [];
    return roles
      .map((r) => {
        if (!r) return null;
        if (typeof r === 'string') return r;
        if (typeof r === 'object') return r.name || r.slug || r.code || null;
        return null;
      })
      .filter(Boolean);
  };

  const hasRole = (role) => {
    return getRoleNames().includes(role);
  };

  const hasAnyRole = (roles) => {
    const roleNames = getRoleNames();
    return roles.some((role) => roleNames.includes(role));
  };

  const isAdmin = () => hasRole('admin');
  const isTeamLead = () => hasRole('team-lead');
  const isGroupLeader = () => hasRole('group-leader');
  const isQALead = () => hasRole('qa-lead');
  const isQA = () => hasRole('qa');
  const isBackupLead = () => hasRole('backup-lead');
  const isBackup = () => hasRole('backup');
  const isEditor = () => hasRole('editor');
  
  // Helper: Has operational admin rights (admin or team-lead)
  const hasOperationalAccess = () => isAdmin() || isTeamLead();

  // What a person changes of themselves on Profile is kept here and on this device at once, so the shell says the new name without a sign-in
  const updateUser = (next) => {
    const merged = { ...user, ...next };

    setUser(merged);
    localStorage.setItem('user', JSON.stringify(merged));
  };
  
  // Helper: Can manage users (any lead role)
  const canManageUsers = () => isAdmin() || isTeamLead() || isGroupLeader() || isQALead() || isBackupLead();

  return (
    <AuthContext.Provider value={{
      user,
      activeEvent,
      loading,
      signedOutReason,
      login,
      logout,
      refreshActiveEvent,
      getRoleNames,
      hasRole,
      hasAnyRole,
      isAdmin,
      isTeamLead,
      isGroupLeader,
      isQALead,
      isQA,
      isBackupLead,
      isBackup,
      isEditor,
      hasOperationalAccess,
      canManageUsers,
      updateUser,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
